# Roll & Stake (Gundata)

A real-time multiplayer Gundata dice tabletop game rebuilt on **Cloudflare Workers**, **SQLite-backed Durable Objects (WebSocket Hibernation API)**, and **Static Assets**.

## Features

- **Cloudflare Workers + Durable Objects**: Zero-Express, serverless real-time rooms with SQLite persistence and Durable Object Alarms driving the authoritative state machine (`LOBBY → BETTING → LOCKED → ROLLING → PAYOUT → ENDED`).
- **Selectable Match Settings**:
  - Match length: **3m · 5m (default) · 10m · 15m · 30m**
  - Betting window: **15s · 20s (default) · 30s**
  - Starting coins: **500 · 1,000 (default) · 2,000 · 5,000**
  - Optional **Allow Debt (Overdraft)** toggle (off by default — prevents betting below 0)
- **Waiting Lobby & Same-Room Rematch**: Share the 6-character code, invite link, or client-side SVG QR code before the host starts the match; tweak rules live in the lobby; rematch in the same room after standings.
- **Redesigned Festive Tabletop UI**: Sandstone & Crimson Lacquer light mode and Midnight Rosewood & Brass dark mode, preserving the Gundata banana-and-incense centerpiece with tactile chips, synced 6-dice reveal animations, itemized payout breakdowns, live standings, hot/cold frequency bars, round history, and room chat.
- **Smooth Controls**: Chip rack (`50 / 100 / 200 / 500 / 1K`), Repeat last round, Clear all, click-to-clear stake pill, and optional **Ready** toggle to roll early when everyone is ready.

## Game Rules

- Players bet virtual coins on numbers **1–6**.
- Each round rolls **6 fair dice** on the server using `crypto.getRandomValues()` with rejection sampling.
- **2 or more matches**: payout is `bet × count` total credit (e.g., bet **100** on **4**, roll two 4s → get **200** back, net **+100**; three 4s → **300** back, net **+200**).
- **0 or 1 match**: that bet loses.
- **House Discard (`1-2-3-4-5-6`)**: if all 6 dice are unique, all bets lose that round.
- **Final Round Guarantee**: the active round always completes cleanly after time expires—no mid-round cutoffs or lost bets.
- Highest coin balance at the end wins.

## Local Development

```bash
npm install
npm run dev
```

Open the local URL printed by Wrangler (typically `http://localhost:8787`).

## Testing & Typecheck

```bash
npm run typecheck
npm test
```

## Deploy to Cloudflare

```bash
npx wrangler login
npm run deploy
```

> **Note:** This configuration uses SQLite-backed Durable Objects (`new_sqlite_classes`), which are supported on Cloudflare Workers' **Free** and **Paid** plans.
