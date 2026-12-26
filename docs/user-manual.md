# User Manual

## Getting Started

1. Open **Dice Game** (`/`).
2. Choose **Create room**, browse **Rooms**, or enter a 6-character **room code** to join directly.
3. Choose your player name (required — no default names are assigned) and pick your **shirt** and **trouser** colours.

## Creating & Configuring a Room (`/create`)

- **Table name**: Optional display title (up to 32 characters).
- **Your name**: Required display name (up to 20 characters).
- **Visibility**:
  - **Private**: Hidden from `/rooms`; players join by code, invite link, or QR ticket.
  - **Public**: Listed in `/rooms` with `Locked` and `PIN` badges when enabled.
- **PIN (optional)**: 4–8 alphanumeric characters required for guests (and spectators) to enter.
- **Table layout**:
  - **Classic**: `1 2 3 4` across the top row, `5` and `6` flanking the centre dice pit.
  - **Split**: `1 2 3` on top, wide dice pit across the middle, `4 5 6` on the bottom.
  - **Columns**: `1 2 3` along the left, tall dice pit in the centre, `4 5 6` along the right.
- **Players**: Seat capacity from `2` to `10`.
- **Presets & Match Settings**:
  - Quick presets: `Quick 3m`, `Standard 10m`, `Long 30m`.
  - Match duration: `3m`, `5m`, `10m`, `15m`, `30m`.
  - Betting window: `15s`, `20s`, `30s`.
  - Starting balance: `₹1,000`, `₹2,000`, `₹5,000`, `₹10,000`.
  - Credit limit: `Off`, `₹1,000`, `₹2,000`, `₹5,000`.

## Lobby Controls

After creating or joining a room in `LOBBY`:

- **Share invite**: Use **Copy code**, **Copy link**, or scan the custom **QR ticket**.
- **Seats (mini-table picker)**: Click or tap any dashed empty seat (`Seat 1`…`Seat N`) around the mini-table diagram to move there immediately before the match starts. Seats stay fixed in world space across all players once chosen (if the host reduces `maxPlayers`, affected players are re-seated automatically).
- **Lock / Unlock** (host): Prevents new seated guests from joining while letting existing players stay or reconnect.
- **New code** (host): Rotates the room to a brand-new 6-character code, disconnects the old invite link, and redirects everyone in the lobby automatically.
- **Kick** (host): Removes a player and prevents that session from rejoining the room.
- **Claim host**: Available to seated players if the current host disconnects for more than 45 seconds.
- **Character colours**: Every player can update their shirt and trouser colours live in the lobby.
- **Settings** (host): Layouts, duration, betting window, starting balance, and credit limit can be adjusted before starting.
- **Mic**: Optional voice chat can be toggled on right inside the lobby.
- **Start match** (host): Begins Round 1 immediately.

## Camera Views (`POV` / `Top`) & Gaze Sync

- Toggle live mid-round using the **`Top` / `POV`** button in the top game bar (saved in `localStorage`; defaults to **POV** on desktop and **Top** on small portrait phones).
- **3D POV**: Stands at your fixed seat looking down across the table. Your own avatar is hidden; everyone else stands at their exact seat facing inward.
  - **Drag** (past a small deadzone so taps always bet) to look around (`yaw ±34°`, clamped pitch). Other players see your character's head and upper chest turn in real time.
  - **Double-click** the canvas or click **Reset view** to return to centre.
  - Hovering a cell in POV shows a compact **`#number · ₹denom`** pill directly above it.
  - Dual-orientation corner digits printed inside each cell keep `1–6` readable from opposite seats.
- **Top-down**: Fixed 90° orthographic overhead view (no fog or tree canopies).

## Playing a Match

1. **Select a note** from the bottom bar: `₹100`, `₹200`, `₹500`, `₹1,000`, or `₹2,000`.
2. **Tap or click a number (`1–6`)** on the printed board sheet. A green border flash confirms acceptance from the server.
3. **Anonymous live table notes**: Everyone sees physical notes placed on the board immediately, without showing who placed them or anyone's balance/debt.
4. **Controls while betting is open**:
   - **Undo**: Removes your most recently placed note and refunds it.
   - **Repeat**: Re-places your exact note set from the previous round (requires clearing current notes first).
   - **Clear**: Removes and refunds all your notes for the current round.
   - **Ready**: When all connected seated players tap **Ready**, the round locks immediately instead of waiting for the countdown.
5. **Dice throw & payout**:
   - After betting locks, 6 dice tumble in the centre pit (`ROLLING`). Results stay hidden until `PAYOUT` to prevent network-tab spoilers.
   - In `PAYOUT`, dice land one by one (`125 ms` stagger) with rising-pitch taps. If the first 5 dice are all unique, die #6 holds for an extra `360 ms` pause for tension.
   - Winning numbers (`2+` occurrences) show green `×2`, `×3`, … badges on the board (never `×1`) and pay `Bet × Count`.
   - `0` or `1` match loses that note.
   - Rolling all six unique numbers (`1-2-3-4-5-6`) discards all notes for that round.
   - Disconnected seated players appear as translucent **`Away`** silhouettes so their seat stays clear until they return.
   - Physical banknotes placed on the board use 8 realistic folded, creased, curled, and crumpled low-poly shapes consistently across every client.

## Credit & Debt Repayment

- When your balance reaches **`₹0`** during an active match (and credit limit allows), the **Credit** button appears in the bottom bar.
- Choose `₹500`, `₹1,000`, or `₹2,000` (capped by remaining credit limit).
- Any positive payout automatically repays outstanding debt first:
  - `repayment = min(incomingEarnings, debt)`
  - `remaining = incomingEarnings − repayment`
  - `newDebt = debt − repayment`
  - `newBalance = previousBalance + remaining`

## Voice Chat, Reactions & Text Chat

- **Voice chat (`Mic`)**: Starts off/muted until you click **Mic** in the lobby or game header and grant microphone access. Green dots/rings highlight active speakers on the lobby roster and tabletop nameplates. Audio flows peer-to-peer via WebRTC.
- **Reactions (`React`)**: Triggers an overhead 3D character animation (`Laugh`, `Shock`, `Celebrate`, `Sigh`, `Angry`, `Facepalm`) with no text bubble.
- **Chat (`Chat`)**: Sends a short message (up to 160 characters) shown briefly as a bubble beside your character.

## Audio Controls

Open **Audio** in the game header to independently adjust:
- **Ambience** mute toggle and volume slider (wind, occasional birds, faint distant murmur, and rare soft rooster crow).
- **Effects** mute toggle (note placement, staggered dice taps, payout tones).

Ambience plays only during active matches and stops automatically when a match finishes or when you leave the table.

## Spectator Mode (`?watch=1`)

- On `/rooms`, full or locked public rooms offer **Watch** (also available as **Watch table** on the full-room error screen).
- Spectators see the live 3D board, physical notes, dice rolls, and `Rolls` drawer without occupying a seat or receiving any private financial fields.
- Spectators cannot bet, chat, react, or publish microphone audio.

## Provably Fair Verification (`Rolls` Drawer)

1. Open **Rolls** in the top game bar (also shows your private match stats: **Played**, **Won**, **Best** round).
2. Each round shows its current **Commit** hash (published before betting locks) and revealed **Seed** (released in `PAYOUT`).
3. Click **Verify** beside any completed round to recompute `SHA-256(seed)` and deterministically re-roll the 6 dice in your browser. It marks the round **Verified** or **Mismatch**.

## Match End & Rematch

- **Story cards** summarize real match highlights above the standings (*Top Winner / Table Leader*, *Hot Number*, *Boldest Player*).
- Final standings display everyone's rank (ordered by `Balance − Debt`), balance, wagered total, earnings, credit received, debt repaid, remaining debt, and net result.
- **Save PNG**: Exports a clean image of the final standings table.
- **Rematch vote**: Any connected player can toggle ready (`"<Name> wants a rematch"`); when everyone votes ready, a **5-second countdown** resets the room to the lobby automatically.
- **Play again** (host): Resets the table to the lobby immediately.
- **Home / Leave**: Exits cleanly to `/`. Leaving an active lobby or match prompts a custom in-app confirmation modal (`Stay` / `Leave`).

## Keyboard Shortcuts & Mobile Tips

- **`1`–`5`**: Select note denomination (`₹100` to `₹2,000`).
- **`Z`**: Undo last note during `BETTING`.
- **`Escape`**: Close open popovers, drawers, or modals.
- **Mobile**: Portrait screens place players above and below the table in **Top** mode so the board fills phone width. The header uses a compact 2-row layout (`status/timers/balance` on row 1; `POV/Top / Mic / Rolls / Audio / Leave` on row 2), and the bottom action bar stays on a single horizontally scrollable row on short phones.
