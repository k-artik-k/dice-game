# Dice Game

A real-time multiplayer tabletop dice game inspired by rural Indian Sankranthi Gundata, built with **Cloudflare Workers**, **SQLite-backed Durable Objects**, **Vite**, **TypeScript**, **Three.js**, and **Blender 5.3.1** PBR low-poly assets.

**Play live:** https://dice-game.kartikk.workers.dev

## Highlights

- **Dual 3D POV & Top-Down Views**: Switch instantly between **POV** (standing eye-level at your fixed seat looking across the table with bounded drag-to-look) and **Top** (fixed 90° orthographic overhead view).
- **Blender PBR Low-Poly Assets (`~498 KB` total)**: Beveled dark-walnut table with aged brass feet and baked wood grain, rounded ivory dice with recessed pip normal maps, **8 physical banknote shapes** (flat, arched, wallet-creased, tri-folded, corner-curled, crumpled, half-folded, half-fold crumpled), and rigged blocky human characters (`Idle`, `LeanPit`, and 6 reaction animations).
- **Fixed Seats, Gaze Sync & Lobby Seat Picker**: Seats are interleaved across opposing edges so players stay face-to-face and never shift when others join or leave. Dragging your POV camera broadcasts throttled head/chest gaze (`look:update`) live to everyone else. Players can click any open seat on the lobby mini-table before starting.
- **Living Sankranthi Courtyard**: Four roaming roosters (`Walk`/`Peck` outside the player ring), four muted strolling villager NPCs, distant curved coconut palms, low horizon sand dunes, time-of-day sky dome (`morning`, `day`, `evening`, `night`), and soft procedural wind, birds, distant murmur, and rare rooster crow.
- **Three Selectable Layouts**: `Classic`, `Split`, and `Columns` table arrangements with dual-orientation corner indices so opposite seats read `1–6` upright.
- **Multiplayer Rooms & Safety**: Public or private tables, 6-character codes, custom brown QR ticket, optional PIN (`4–8`), lock/unlock, host kick, host room-code rotation, and read-only spectator mode (`?watch=1`).
- **Live Notes with Private Wallets**: Physical notes placed on the sheet are visible anonymously to the whole table; balances, debt, and credit stay strictly private server-side until match end.
- **Provably Fair, Anti-Spoiler Rolls & Pacing**: Commits a `SHA-256` hash before lock, hides `diceResults` and seed during `ROLLING`, lands dice one by one in `PAYOUT` with a tension pause when the first 5 are unique, and includes a one-click browser **Verify** button.
- **Credit & Automatic Debt Repayment**: Request game credit at `₹0` up to the room limit; incoming positive payouts repay debt atomically first.
- **Voice Chat, Reactions & Flow Polish**: Peer-to-peer WebRTC mesh audio (`Mic`, zero audio routed through Workers), character animation reactions, text chat bubbles, bet-timer progress hairline, hot/cold last-10 roll strip, private win streak and personal-best tracking, end-of-match story cards, rematch vote countdown, and `Save PNG`.

## Rules at a Glance

- Each round rolls **6 fair dice** (`1–6`).
- Select a denomination (`₹100`, `₹200`, `₹500`, `₹1,000`, `₹2,000`) and tap or click a number on the board.
- **2 or more matches**: pays `Bet × Count` (`×2`, `×3`, … shown on the board — e.g., `₹500` on `4` with two `4`s returns `₹1,000`, net `+₹500`).
- **0 or 1 match**: that note loses.
- **All unique (`1-2-3-4-5-6`)**: every note on the board loses that round.
- Highest net score (`Balance − Debt`) at the end wins.

## Repository Structure

```text
src/            Cloudflare Worker router, Durable Objects, game rules, and shared types
client/         Vite + TypeScript SPA, CSS design system, and Three.js dual-view renderer
blender/        Editable Blender 5.3.1 source files (.blend)
public/         Favicon and exported optimized GLB assets (public/assets/game/)
tests/          Unit tests covering validation, payouts, debt repayment, and fairness
docs/           Architecture notes, file-by-file reference, user manual, and protocol spec
```

## Documentation

- [User Manual](docs/user-manual.md) — Joining, hosting, seat switching, POV/Top controls, betting, voice chat, and verification.
- [Architecture](docs/architecture.md) — Worker + Durable Object design, Blender GLB pipeline, gaze sync, state machine, privacy, and fairness.
- [File Reference](docs/file-reference.md) — What every file in the repository does.
- [Protocol Reference](docs/protocol.md) — HTTP endpoints, WebSocket messages, error codes, and close codes.

## Local Scripts

```bash
npm install        # Install dependencies
npm run dev        # Build client and run local Worker via Wrangler
npm run typecheck  # Type-check backend and client (tsc --noEmit)
npm test           # Run unit tests (node --test tests/rules.test.ts)
npm run build      # Build frontend assets into dist/client
```

## Notes

- Original legacy Node/Express/Socket.IO implementation is preserved on the `legacy` branch.
- Banknote graphics are original non-redeemable `GAME` play-note artwork created purely for in-game display.
