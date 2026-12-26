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

## Rendering, Blender Assets & Performance

- **Route-level splitting**: `client/src/main.ts` dynamically imports `pages/play.ts` only for `/play/:code`. `three` is isolated into the `three-vendor` chunk so `/`, `/rooms`, `/create`, `/rules`, and error pages never download Three.js or GLBs.
- **Bundled fonts**: Only Latin subsets (`@fontsource/bitter` 600/700 and `@fontsource/ibm-plex-sans` 400–700) are imported.
- **Blender 5.3.1 PBR low-poly GLBs (`public/assets/game/`, `~498 KB` total)** cached across room switches via `client/src/game/assets.ts` with instant procedural fallback:
  - `table.glb`: Beveled dark walnut plank table (`5.0 × 2.8 × 0.77 m`) with aged brass feet and baked `512×512` straight walnut grain albedo, roughness, and normal maps.
  - `die.glb`: Rounded beveled ivory die (`188` tris) with embedded `768×512` pip albedo/roughness/normal atlas matching Three.js `DIE_UP_ROTATIONS`.
  - `notes.glb`: 8 distinct folded/creased/curled/crumpled cotton banknote meshes (`34.2 KB`) mapped onto `1024×480` denomination `CanvasTexture`s (`flipY = false` for glTF UV orientation) chosen deterministically per `note.id` hash.
  - `character.glb`: Rigged beveled low-poly human (`1,236` tris) with separate `Shirt`, `Trousers`, `Skin`, `Hair`, `Shoes`, `Eyes` material slots and 8 NLA actions (`Idle`, `LeanPit`, `Celebrate`, `Laugh`, `Shock`, `Disappointed`, `Angry`, `Facepalm`).
  - `rooster.glb`, `npc.glb`, `palm.glb`: Animated roaming roosters (`Walk`/`Peck`, safe keep-out box outside table & player ring), strolling earth-toned villager NPCs (`Walk`), and distant curved coconut palms (hidden in `Top` mode).
- **Fixed world seats & live gaze sync**: `computeSeatTransforms(maxPlayers)` interleaves seats across `bottom → top → left → right` so 2 players always face each other. `POV` anchors at the viewer's fixed seat (hiding self-avatar; widening FOV for side seats). Dragging emits throttled `look:update` (`±0.65 / ±0.35`, zero SQLite writes) stored on WS attachments and applied smoothly to each character's `Head` (`local +Y` yaw, `local +X` pitch) and `Chest` (`24%`) bones after `mixer.update(dt)`.
- **Dual-view framing & hygiene**: `Top` stays fixed 90° orthographic with no fog/palms; `POV` adds a time-of-day sky dome gradient and `FogExp2`. Pauses rendering when `document.hidden`, protects shared cached GLB buffers during `dispose()`, keeps disconnected players as translucent `Away` silhouettes, and stops ambient audio/rooster timers cleanly on `ENDED` or unmount.
