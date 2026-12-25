# Dice Game

A real-time multiplayer tabletop dice game inspired by rural Indian Sankranthi Gundata, built with **Cloudflare Workers**, **SQLite-backed Durable Objects**, **Vite**, **TypeScript**, and **Three.js**.

**Play live:** https://dice-game.kartikk.workers.dev

## Highlights

- **Overhead 3D Tabletop**: Fixed 90° orthographic table view with linen board sheets, mineral sand texture, carved centre dice pit, articulated low-poly player avatars, and engraved `GAME` banknotes (`₹100` to `₹2,000`).
- **Three Selectable Layouts**: `Classic`, `Split`, and `Columns` table arrangements sharing a single source of geometry for textures, hitboxes, and dice landing slots.
- **Multiplayer Rooms & Host Controls**: Public or private tables, 6-character codes, custom brown QR invite ticket, optional room PIN (4–8 alphanumeric), lock/unlock, host kick, host room-code rotation, and read-only spectator watching (`?watch=1`).
- **Live Notes with Private Wallets**: Physical notes placed on the sheet are visible anonymously to the whole table during active play; every player's balance, debt, and credit stay strictly private server-side until match end.
- **Provably Fair, Anti-Spoiler Rolls**: Each round commits a `SHA-256` hash before betting locks, tumbles without sending `diceResults` or seed during `ROLLING`, and reveals both in `PAYOUT` with a one-click browser **Verify** button in the `Rolls` drawer.
- **Credit & Automatic Debt Repayment**: Players at `₹0` can request game credit up to the room limit; incoming positive payouts repay outstanding debt atomically before crediting spendable balance.
- **Peer-to-Peer Voice Chat, Reactions & Chat**: Optional WebRTC mesh audio chat signaled over the room WebSocket (zero audio passes through Workers), character animation reactions, and short text chat bubbles.
- **Subtle Ambience & Time-of-Day Lighting**: Local device time selects morning, day, evening, or night lighting; procedural Web Audio wind, sparse birds, and faint murmur stop automatically on match end or leave.
- **Mobile-Ready & Fast**: Lazy-loads Three.js only on `/play/:code`, adjusts seating to top/bottom on portrait phones, and uses a compact 2-row mobile game header.

## Rules at a Glance

- Each round rolls **6 fair dice** (`1–6`).
- Select a denomination (`₹100`, `₹200`, `₹500`, `₹1,000`, `₹2,000`) and tap or click a number on the board.
- **2 or more matches**: pays `Bet × Count` (board highlights `×2`, `×3`, etc. — e.g., `₹500` on `4` with two `4`s returns `₹1,000`, net `+₹500`).
- **0 or 1 match**: that note loses.
- **All unique (`1-2-3-4-5-6`)**: every note on the board loses that round.
- Highest net score (`Balance − Debt`) at the end wins.

## Repository Structure

```text
src/            Cloudflare Worker router, Durable Objects, game rules, and shared types
client/         Vite + TypeScript SPA, CSS design system, and Three.js tabletop renderer
public/         Static favicon served alongside the built client
tests/          Unit tests covering validation, payouts, debt repayment, and fairness
docs/           Architecture notes, file-by-file reference, user manual, and protocol spec
```

## Documentation

- [User Manual](docs/user-manual.md) — Joining, hosting, betting, voice chat, verification, and controls.
- [Architecture](docs/architecture.md) — Worker + Durable Object design, state machine, privacy, and fairness.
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
