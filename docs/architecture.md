# Architecture

## Overview

Dice Game runs as a single Cloudflare Worker serving both static SPA assets (`dist/client`) and stateful real-time multiplayer rooms powered by SQLite-backed Durable Objects.

```text
Browser SPA (Vite + TypeScript + Three.js)
  ├── HTTP  ──► Worker router (src/index.ts)
  │               ├── /api/health, /api/rooms, /api/rooms/:code
  │               ├── /api/rooms/:code/ws  ──► Origin check ──► GameRoom DO
  │               └── Static assets / SPA routes (real 404 on unknown paths)
  ├── WSS   ──► GameRoom DO (WebSocket Hibernation + SQLite + DO Alarms)
  │               └── Best-effort directory sync ──► RoomDirectory DO ("global")
  └── WebRTC ──► Peer-to-peer audio mesh (SDP/ICE relayed via GameRoom WS)
```

## Durable Objects

- **`GameRoom` (`src/game-room.ts`)**: One instance per 6-character room code (`idFromName(code)`). Persists the complete `StoredRoom` in SQLite storage under key `'room'`, uses the WebSocket Hibernation API (`setWebSocketAutoResponse('ping', 'pong')` + `serializeAttachment`), and schedules phase transitions via Durable Object Alarms.
- **`RoomDirectory` (`src/room-directory.ts`)**: Single global instance (`idFromName('global')`) tracking public, non-ended rooms with `tableLayout`, `isLocked`, `hasPin`, player counts, and automatic 3-hour stale pruning.

## Authoritative State Machine

```mermaid
stateDiagram-v2
    [*] --> LOBBY
    LOBBY --> BETTING: Host starts match
    BETTING --> LOCKED: Timer expires or all connected ready
    LOCKED --> ROLLING: LOCKED_MS (1.2s)
    ROLLING --> PAYOUT: ROLLING_MS (2.8s)
    PAYOUT --> BETTING: Time remains
    PAYOUT --> ENDED: Match time expired or empty table
    ENDED --> LOBBY: Host rematch or rematch vote countdown (5s)
```

- **Final round guarantee**: `isFinalRound` is computed when starting `BETTING`; a round that begins before `matchEndsAt` always finishes `LOCKED → ROLLING → PAYOUT` before transitioning to `ENDED`.
- **Idempotency**: `room.settledRounds` guards `transitionToPayout()` so payouts and debt repayments can never run twice for the same round.
- **Credit idempotency**: `player.processedCreditIds` prevents duplicate credit grants on retried requests.
- **Room TTL**: `LOBBY` expires after 2 hours, `ENDED` after 30 minutes, and rotated rooms expire 10 seconds after broadcasting `room:rotated`.

## Privacy & Financial Isolation

- **`PublicPlayer` projection** (`toPublicPlayers()` in `src/rules.ts`) strips `balance`, `debt`, `totalWagered`, `totalEarnings`, `creditReceived`, and `bets`.
- **Private wallet updates** (`finance:update` and `credit:granted`) are sent exclusively to the owning player's sockets via `sendToPlayer()`.
- **Anonymous live notes** (`table:notes`) broadcast only `{ id, number, denomination, offsetX, offsetZ, rotation, layer }` so the table sees physical notes without leaking ownership or bankroll.
- **Final disclosure** (`finalDisclosure` inside `ENDED` snapshot) publishes the leaderboard, match highlights, and deterministically shuffled anonymous note piles using `disclosureSeed`.

## Fairness & Anti-Cheat

1. **Commit-reveal**: `startBettingRound()` creates a 16-byte random hex seed (`generateRoundSeed()`) and stores `SHA-256(seed)` as `currentRoundCommit` before betting locks.
2. **Deterministic rolling**: `rollDiceFromSeed(seed)` hashes `${seed}:${index}` with `SHA-256` and uses rejection sampling (`byte < 252`) to map uniformly onto `1..6`.
3. **Anti-spoiler `ROLLING`**: `buildSnapshot()` withholds both `diceResults` and `revealedRoundSeed` until `PAYOUT`. During `ROLLING`, the 3D scene tumbles dice freely; in `PAYOUT`, dice settle onto the revealed authoritative faces.
4. **Input & session hardening**:
   - WebSocket `Origin` header check rejects cross-origin upgrades (HTTP `403`, prevents CSWSH).
   - Per-IP sliding-window cap on `POST /api/rooms` (`12 / 60s` per isolate; HTTP `429`). Global edge WAF/Turnstile is recommended in Cloudflare Dashboard for production abuse protection.
   - Per-player WebSocket flood caps (`25 msg / 2s` gameplay; `60 msg / 2s` for `rtc:signal`) and payload size limits (`4 KB` general, `16 KB` for `rtc:signal`).
   - Config update (`250 ms`) and appearance update (`350 ms`) cooldowns.
   - `sanitizeName()` strips control, zero-width, and bidi spoofing characters; `sanitizeAppearance()` enforces curated hex palettes.
   - `room:rotate-code` initializes a fresh DO preserving `config`, `hostTokenHash`, `pinHash`, and `kickedTokenHashes` without exposing raw hashes externally.

## Voice Chat Architecture

- Peer-to-peer WebRTC mesh managed by `client/src/game/voice-chat.ts` using public STUN servers (`stun.cloudflare.com:3478`, `stun.l.google.com:19302`).
- `GameRoom` stores transient `voiceActive` and `voiceMuted` flags inside WebSocket attachments (survives hibernation with zero SQLite writes) and broadcasts `voice:roster`.
- Deterministic offerer selection (`myPlayerId.localeCompare(peerId) < 0`) prevents SDP glare.
- Server validates target existence/connection, blocks spectators, and stamps `fromPlayerId` authoritatively on every relayed `rtc:signal`.
- Remote/local audio activity is sampled via Web Audio `AnalyserNode` to drive green speaking indicators.

## Rendering & Performance

- **Route-level splitting**: `client/src/main.ts` dynamically imports `pages/play.ts` only for `/play/:code`. `three` is isolated into the `three-vendor` chunk so `/`, `/rooms`, `/create`, `/rules`, and error pages never download Three.js.
- **Bundled fonts**: Only Latin subsets (`@fontsource/bitter` 600/700 and `@fontsource/ibm-plex-sans` 400–700) are imported.
- **Procedural 3D assets**: Zero `.glb` network requests; board sheets (`2048px`), mineral sand + bump map (`768px`), engraved `GAME` banknotes (`1024×480`), shaded dice (`512px`), and `×2`–`×6` badges are generated once via offscreen canvases with max GPU anisotropy.
- **Fixed camera & responsive seats**: Orthographic camera stays locked exactly 90° overhead; portrait screens switch `computeSeatTransforms()` to top/bottom seating so the board remains full width.
- **Resource & tab hygiene**: Stops rendering when `document.hidden`, disposes Three.js geometries/materials/renderer on exit, and stops ambient audio nodes cleanly on `ENDED` or unmount.
