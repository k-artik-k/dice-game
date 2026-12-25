# File Reference

Every tracked file in the repository and its exact responsibility.

## Root Configuration & Tests

| File | Purpose |
| --- | --- |
| `package.json` | Project metadata (`dice-game` v3.0.0), dependencies (`three`, `@fontsource/bitter`, `@fontsource/ibm-plex-sans`, `qrcode-generator`, `vite`, `wrangler`, `typescript`), and npm scripts (`dev`, `dev:client`, `build`, `deploy`, `typecheck`, `test`). |
| `package-lock.json` | Locked npm dependency tree. |
| `tsconfig.json` | Strict TypeScript configuration with `allowImportingTsExtensions` and `noEmit` (shared across Worker and client). |
| `vite.config.ts` | Vite config rooted at `client/`, outputting to `dist/client`, with `three-vendor` manual chunk splitting and `/api` WebSocket dev proxy to `127.0.0.1:8787`. |
| `wrangler.jsonc` | Cloudflare Workers config naming the Worker `dice-game`, binding static `ASSETS` (`run_worker_first: true`), and declaring SQLite-backed Durable Objects `GameRoom` (`v1`) and `RoomDirectory` (`v2`). |
| `.gitignore` | Excludes `node_modules/`, `.wrangler/`, `dist/`, logs, env files, and IDE/OS artifacts. |
| `public/favicon.svg` | Custom SVG die favicon served from `/favicon.svg`. |
| `tests/rules.test.ts` | Node built-in test runner suite (10 tests) verifying room codes, denominations, validation/sanitization, dice bounds, `PublicPlayer` field isolation, automatic debt repayment, payout math, deterministic note mixing, `rollDiceFromSeed`, and leaderboard ranking. |

## Backend (`src/`)

| File | Purpose |
| --- | --- |
| `src/config.ts` | Shared source of truth for `APP_CONFIG`, `DENOMINATIONS` (`100..2000`), `REACTIONS`, curated `SHIRT_COLORS`/`TROUSER_COLORS`, `TABLE_LAYOUTS`, and `GAME_CONSTANTS` (limits, durations, TTLs, defaults). |
| `src/types.ts` | TypeScript interfaces for rooms, players, private finances, anonymous notes, snapshots, leaderboard, directory listings, Durable Object bindings (`Env`), `ClientMessage` union, and `WsAttachment`. |
| `src/rules.ts` | Pure game & crypto helpers: room code gen/normalization, sanitization (`sanitizeName`, `sanitizePin`, `sanitizeRoomName`, `sanitizeChatText`, `sanitizeAppearance`, `sanitizeConfig`), `generateRoundSeed`, `sha256Hex`, `rollDiceFromSeed`, `applyCreditRepayment`, `calculateRoundPayouts`, deterministic Mulberry32 `buildDisclosedMixedNotes`, `buildLeaderboard`, `buildMatchHighlights`, and `toPublicPlayers`. |
| `src/room-directory.ts` | Global `RoomDirectory` Durable Object storing active public room listings (`GET /list`, `POST /upsert`, `DELETE /room/:code`), validating 6-character codes, and pruning ended or stale entries (> 3 hours). |
| `src/game-room.ts` | Authoritative `GameRoom` Durable Object managing SQLite persistence, WebSocket Hibernation, alarms, auth/PIN/lock/kick/spectator/reconnect flows, room-code rotation, live config & appearance updates, betting/undo/repeat/clear, credit & atomic debt repayment, commit-reveal & anti-spoiler transitions, rematch voting, anonymous `table:notes`, private `finance:update`, reactions/chat, and WebRTC signaling (`voice:state`, `rtc:signal`). |
| `src/index.ts` | Worker entry point exporting `GameRoom` and `RoomDirectory`. Routes `/api/health`, `GET /api/rooms`, `POST /api/rooms` (with per-isolate IP rate limiting), `GET /api/rooms/:code`, and `GET /api/rooms/:code/ws` (with CSWSH `Origin` validation). Serves `dist/client` assets with SPA fallback (`200` for valid app routes, real `404` HTML for unknown routes). |

## Frontend Core (`client/`)

| File | Purpose |
| --- | --- |
| `client/index.html` | Minimal HTML shell loading `/favicon.svg`, `#app`, `#toast-region`, and `/src/main.ts`. |
| `client/src/main.ts` | Client-side History router (`/`, `/rooms`, `/create`, `/rules`, `/play/:code`, `/error/*`), Latin font CSS imports, `?room=` redirect handling, and lazy dynamic import of `pages/play.ts`. |
| `client/src/config.ts` | Re-exports `src/config.ts` and adds client-only `BOARD_SPEC` world dimensions and `CURRENCY_META` banknote palettes/labels. |
| `client/src/styles/main.css` | Classic walnut-brown & paper design system: tokens, hidden scrollbars, rectangular buttons/inputs, lobby hero bar, custom modal styling, rules bullet list, rolls drawer, voice status indicators, scoreboard, error pages, desktop HUD, and responsive 2-row mobile header. |

## Frontend Components & Utilities

| File | Purpose |
| --- | --- |
| `client/src/components/brand.ts` | Renders `site-header` (`Rooms · Create · Rules`), lightweight SVG character avatar preview, and wireframe mini icons for `classic`/`split`/`columns` layouts. |
| `client/src/lib/qr.ts` | Generates custom rounded-dot espresso/brown SVG QR invite tickets using `qrcode-generator` at error correction level `H`, with terracotta finder pupils, a centre 4-pip die emblem, and printed room code. |
| `client/src/lib/session.ts` | `localStorage` helpers for session token, player name (no defaults), shirt/trouser colours, `formatRupees()`, `escapeHtml()`, and `copyToClipboard()`. |
| `client/src/lib/toast.ts` | Lightweight ephemeral toast notification helper targeting `#toast-region`. |

## Frontend Pages (`client/src/pages/`)

| File | Purpose |
| --- | --- |
| `client/src/pages/home.ts` | Minimal classic-brown home card with `Create room`, `Rooms`, and 6-character code join form. |
| `client/src/pages/rooms.ts` | Live public rooms directory (`GET /api/rooms`) with `Locked`/`PIN` badges, layout labels, and `Join`/`Watch` actions. |
| `client/src/pages/create.ts` | Room creation form with required player name, optional PIN, visibility, layout picker, player limit, quick presets (`Quick 3m`, `Standard 10m`, `Long 30m`), granular match settings, and live SVG character customizer. |
| `client/src/pages/rules.ts` | **How to Play & Rules** presented as 9 clear bullet points. |
| `client/src/pages/error-pages.ts` | Six bespoke SVG error screens (`404`, `500`, `offline`, `not-found`, `full` with optional `Watch table` link, and `expired`). |
| `client/src/pages/play.ts` | Full room experience: name/PIN gate, spectator onboarding, redesigned lobby hero bar (QR ticket, copy/lock/new code/mic/kick/settings/swatches), WebSocket lifecycle & reconnect, game shell & 2-row mobile header, custom `#leave-confirm-modal`, `Rolls` drawer with client-side **Verify** button, credit modal, audio popover, voice integration, `aria-live` announcements, keyboard shortcuts, scoreboard with rematch vote countdown, and Canvas 2D **Save PNG** exporter. |

## 3D Scene, Audio & Voice (`client/src/game/`)

| File | Purpose |
| --- | --- |
| `client/src/game/layout.ts` | Pure shared geometry math: `getBoardCellBounds()`, `getDicePitBounds()`, deterministic `getDiceLandingSlots()`, and landscape/portrait `computeSeatTransforms()` for 1–10 players. |
| `client/src/game/lighting.ts` | Local device-time lighting profiles (`morning`, `day`, `evening`, `night`) tuned to keep sand, board, and avatars clearly readable at all hours. |
| `client/src/game/textures.ts` | Procedural offscreen canvas generators: `2048px` linen board sheet, `768×768` mineral sand diffuse + bump map, `1024×480` engraved `GAME` banknotes, `512×512` shaded die faces, and `256×168` green `×2`–`×6` multiplier badges. |
| `client/src/game/ambient-audio.ts` | Procedural Web Audio beds (gentle wind, faint distant crowd murmur, occasional birds) plus subtle foley SFX (note place, die tap, payout chords). Supports independent ambience volume/mute, `enableAmbience()`, `stopAmbience()`, and `dispose()`. |
| `client/src/game/voice-chat.ts` | Peer-to-peer WebRTC mesh voice client (`RTCPeerConnection` + STUN, mic toggle, deterministic offerer rule, hidden `<audio>` playback, Web Audio speaking level meter, and clean teardown). |
| `client/src/game/tabletop-scene.ts` | Fixed 90° overhead orthographic Three.js scene: ground/table/board/timber dice pit, raycast hitboxes & hover/confirm borders, articulated humanoid rigs (`idle` + 6 animation reactions, no reaction text bubbles), anonymous live & disclosed note rendering, anti-spoiler tumbling dice + `PAYOUT` settle, `×2`–`×6` badges, screen-space player labels (with speaking highlight & chat bubbles), DPR/shadow tuning, tab-visibility pause, and GPU cleanup. |
