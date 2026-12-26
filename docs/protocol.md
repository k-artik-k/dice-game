# HTTP & WebSocket Protocol

## HTTP Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Returns `200` `{ "ok": true, "service": "dice-game" }`. |
| `GET` | `/api/rooms` | Lists up to 40 active public rooms from `RoomDirectory` (`{ rooms: PublicRoomListing[] }`). |
| `POST` | `/api/rooms` | Creates a new room with `{ hostToken?, config: { ...RoomConfig, pin? } }`. Returns `201` `{ code, config }` (never returns `pin`, `pinHash`, or `hostToken`). Rate-limited (`12 / 60s` per isolate IP → `429`). |
| `GET` | `/api/rooms/:code` | Returns room summary (`{ exists, code, phase?, playerCount?, maxPlayers?, config? }`) or `404`/`400`. |
| `GET` | `/api/rooms/:code/ws` | Upgrades to a room WebSocket. Rejects mismatched `Origin` headers with HTTP `403`. |

Non-API paths serve static files from `dist/client`; known SPA routes return `index.html` with `200`, and unknown paths return `index.html` with HTTP `404`.

## Client → Server WebSocket Messages

Keepalive text frame `"ping"` returns `"pong"` via Durable Object auto-response without waking hibernation. JSON messages are capped at `4 KB` (`16 KB` for `rtc:signal`).

| Type | Key Fields | Notes |
| --- | --- | --- |
| `auth` | `name?, sessionToken?, pin?, spectate?, appearance?` | Must be the first message on a socket. Omit `name` when `spectate: true`. |
| `appearance:update` | `appearance: { shirtColor, trouserColor }` | Curated palette only; `350 ms` cooldown. |
| `seat:pick` | `seatIndex (0..maxPlayers-1)` | `LOBBY` only. Moves player to an unoccupied seat (`SEAT_TAKEN`, `INVALID_SEAT`). |
| `room:config` | `config: Partial<RoomConfig> & { pin? }` | Host only, `LOBBY` only; `250 ms` cooldown. Re-seats players cleanly if `maxPlayers` shrinks. |
| `room:rotate-code` | — | Host only, `LOBBY` only. Spawns a fresh room DO and redirects all sockets. |
| `player:kick` | `playerId` | Host only. Refunds pending `BETTING` wagers and blocks rejoin by token hash. |
| `match:start` | — | Host only, `LOBBY` only. |
| `match:rematch` | — | Host only, `ENDED` only. Resets immediately to `LOBBY`. |
| `rematch:vote` | `ready: boolean` | Seated connected players at `ENDED`. Unanimous vote starts a 5s countdown. |
| `host:claim` | — | Allowed only if current host is disconnected ≥ 45 seconds. |
| `room:leave` | — | Leaves table cleanly and triggers `room:left`. |
| `bet:place` | `number (1–6), denomination` | `BETTING` only; valid denominations: `100, 200, 500, 1000, 2000`. |
| `bet:undo` | — | Removes and refunds last placed note in `BETTING`. |
| `bet:remove` | `number (1–6)` | Removes and refunds all your notes on one number in `BETTING`. |
| `bet:clear` | — | Removes and refunds all your notes in `BETTING`. |
| `bet:repeat` | — | Re-places previous round's notes if current round is empty and balance suffices. |
| `credit:request` | `amount (500\|1000\|2000), requestId` | Active match only, balance must equal `0`, idempotent per `requestId`. |
| `round:ready` | `ready: boolean` | Unanimous connected ready locks the round immediately. |
| `reaction:send` | `reaction` | `laugh`, `shock`, `celebrate`, `disappointed`, `angry`, `facepalm`; `1500 ms` cooldown. |
| `chat:send` | `text` | Sanitized, max 160 chars; `1000 ms` cooldown. |
| `voice:state` | `active: boolean, muted: boolean` | Seated players only. Stored on WS attachment. |
| `look:update` | `yaw (-0.65..0.65), pitch (-0.35..0.35)` | Seated players only; `45 msg / 2s` cap. Ephemeral WS attachment (zero SQLite writes). |
| `rtc:signal` | `toPlayerId, signal: { sdp?, candidate? }` | Seated players only; `60 msg / 2s` cap. Server stamps `fromPlayerId`. |

## Server → Client WebSocket Messages

| Type | Key Fields | Audience |
| --- | --- | --- |
| `room:joined` | `reconnected, sessionToken, state` | Joining socket |
| `room:state` | `state: RoomSnapshot` | All seated + spectator sockets (`diceResults` & `revealedRoundSeed` hidden until `PAYOUT`) |
| `room:rotated` | `code` | All sockets (client navigates to `/play/:code`) |
| `room:left` | — | Leaving socket |
| `roster:update` | `serverNow, hostId, hostCanBeClaimedAt, players, readyPlayerIds, spectatorCount, systemMessage` | All sockets |
| `table:notes` | `tableNotes: DisclosedNote[]` | All sockets (anonymous — zero owner or financial fields) |
| `finance:update` | `myFinance: PrivateFinance` | Owning player only |
| `credit:granted` | `amount, debt, balance` | Requesting player only |
| `ready:update` | `readyPlayerIds, players` | All sockets |
| `reaction:event` | `event: { id, playerId, name, reaction, timestamp }` | All sockets |
| `chat:message` | `message: ChatMessage` | All sockets |
| `voice:roster` | `voiceStates: [{ playerId, active, muted }]` | All sockets |
| `look:update` | `playerId, yaw, pitch` | All other sockets (`lookStates` also included in `RoomSnapshot`) |
| `rtc:signal` | `fromPlayerId, signal` | Target seated player only |
| `session:replaced` | `message` | Previous socket when same session reconnects elsewhere |
| `error` | `code, message` | Offending socket |

## Error & Close Codes

- **Common `error.code` values**: `NAME_REQUIRED`, `PIN_REQUIRED`, `WRONG_PIN`, `ROOM_LOCKED`, `ROOM_FULL`, `ROOM_ENDED`, `ROOM_NOT_FOUND`, `KICKED`, `NOT_HOST`, `HOST_ONLINE`, `HOST_GRACE`, `LOCKED`, `INVALID_SEAT`, `SEAT_TAKEN`, `BETTING_CLOSED`, `INVALID_BET`, `INSUFFICIENT_FUNDS`, `NOTE_CAP`, `BET_CAP`, `NO_LAST_BET`, `CLEAR_FIRST`, `INVALID_PHASE`, `CREDIT_DISABLED`, `CREDIT_LIMIT`, `BALANCE_NOT_ZERO`, `INVALID_AMOUNT`, `INVALID_REQUEST`, `RATE_LIMIT`, `PAYLOAD_TOO_LARGE`, `BAD_JSON`, `UNAUTHENTICATED`, `UNAUTHORIZED`, `ALREADY_AUTH`, `ROTATE_FAILED`.
- **WebSocket close codes**:
  - `1000`: Normal leave / room expired
  - `4001`: Session replaced in another tab
  - `4002`: Room full
  - `4003`: Room ended
  - `4004`: Room not found
  - `4005`: Removed (kicked) by host
  - `4006`: Room locked
