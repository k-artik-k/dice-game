import { DurableObject } from 'cloudflare:workers';
import { GAME_CONSTANTS, type Denomination, type ReactionType } from './config.ts';
import type {
  ChatMessage,
  ClientMessage,
  DieValue,
  Env,
  FinalDisclosure,
  PlayerAppearance,
  PlayerState,
  PublicRoundHistoryEntry,
  RoomConfig,
  RoomSnapshot,
  RoomSummary,
  StoredRoom,
  WsAttachment,
} from './types.ts';
import {
  applyCreditRepayment,
  buildDisclosedMixedNotes,
  buildLeaderboard,
  buildMatchHighlights,
  calculateRoundPayouts,
  countDice,
  createWagerNote,
  generateRoundSeed,
  generateRoomCode,
  isAllUnique,
  isValidCreditAmount,
  isValidDenomination,
  isValidDieNumber,
  isValidReaction,
  normalizeRoomCode,
  pickDefaultAppearance,
  pickNextSeatIndex,
  rollDice,
  rollDiceFromSeed,
  sanitizeAppearance,
  sanitizeChatText,
  sanitizeConfig,
  sanitizeName,
  sanitizePin,
  sha256Hex,
  sumBets,
  toPublicPlayers,
} from './rules.ts';

const STORAGE_KEY = 'room';
const MAX_ARCHIVE_NOTES = 900;

export class GameRoom extends DurableObject<Env> {
  private room: StoredRoom | null = null;
  private loaded = false;
  private rateBuckets = new Map<string, { count: number; resetAt: number }>();
  private signalBuckets = new Map<string, { count: number; resetAt: number }>();
  private lookBuckets = new Map<string, { count: number; resetAt: number }>();
  private lastAppearanceAt = new Map<string, number>();
  private lastConfigAt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private async ensureLoaded(): Promise<StoredRoom | null> {
    if (!this.loaded) {
      this.room = (await this.ctx.storage.get<StoredRoom>(STORAGE_KEY)) ?? null;
      this.loaded = true;
    }
    if (this.room && Date.now() >= this.room.expiresAt && (this.room.phase === 'LOBBY' || this.room.phase === 'ENDED')) {
      await this.destroyRoom();
      return null;
    }
    return this.room;
  }

  private async save(): Promise<void> {
    if (this.room) {
      await this.ctx.storage.put(STORAGE_KEY, this.room);
    }
  }

  private async syncDirectory(room: StoredRoom): Promise<void> {
    try {
      const dir = this.env.ROOM_DIRECTORY.get(this.env.ROOM_DIRECTORY.idFromName('global'));
      if (!room.config.isPublic || room.phase === 'ENDED') {
        await dir.fetch(`https://dir.internal/room/${room.code}`, { method: 'DELETE' });
        return;
      }
      await dir.fetch('https://dir.internal/upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: room.code,
          roomName: room.config.roomName || `Table ${room.code}`,
          phase: room.phase,
          playerCount: this.countActiveSeats(room),
          maxPlayers: room.config.maxPlayers,
          durationMinutes: room.config.durationMinutes,
          startingCoins: room.config.startingCoins,
          tableLayout: room.config.tableLayout,
          isLocked: room.config.isLocked,
          hasPin: room.config.hasPin,
          createdAt: room.createdAt,
        }),
      });
    } catch {
      // Directory updates are best-effort and must never break gameplay
    }
  }

  private async destroyRoom(): Promise<void> {
    const oldCode = this.room?.code;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, 'Room expired');
      } catch {
        // ignore closed sockets
      }
    }
    this.room = null;
    this.loaded = true;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    if (oldCode) {
      try {
        const dir = this.env.ROOM_DIRECTORY.get(this.env.ROOM_DIRECTORY.idFromName('global'));
        await dir.fetch(`https://dir.internal/room/${oldCode}`, { method: 'DELETE' });
      } catch {
        // ignore
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/init') {
      const existing = await this.ensureLoaded();
      if (existing) {
        return Response.json({ error: 'ROOM_EXISTS' }, { status: 409 });
      }
      const rawBody = await request.json().catch(() => null);
      if (!rawBody || typeof rawBody !== 'object') {
        return Response.json({ error: 'INVALID_INIT' }, { status: 400 });
      }
      const body = rawBody as {
        code?: string;
        config?: Partial<RoomConfig> & { pin?: string };
        hostToken?: string;
        hostTokenHash?: string;
        pinHash?: string | null;
        kickedTokenHashes?: string[];
      };
      const code = normalizeRoomCode(body.code);
      const hasDirectHash = typeof body.hostTokenHash === 'string' && /^[a-f0-9]{64}$/.test(body.hostTokenHash);
      const hostToken = body.hostToken;
      if (!code || (!hasDirectHash && (!hostToken || typeof hostToken !== 'string' || hostToken.trim().length < 16))) {
        return Response.json({ error: 'INVALID_INIT' }, { status: 400 });
      }

      const now = Date.now();
      let pinHash: string | null = null;
      if (body.pinHash !== undefined) {
        pinHash = typeof body.pinHash === 'string' && /^[a-f0-9]{64}$/.test(body.pinHash) ? body.pinHash : null;
      } else {
        const rawPin = sanitizePin(body.config?.pin);
        pinHash = rawPin ? await sha256Hex(rawPin) : null;
      }
      const config = sanitizeConfig({ ...body.config, hasPin: Boolean(pinHash) });
      const hostTokenHash = hasDirectHash ? body.hostTokenHash! : await sha256Hex(hostToken!.trim().slice(0, 128));

      this.room = {
        code,
        version: 3,
        config,
        pinHash,
        kickedTokenHashes: Array.isArray(body.kickedTokenHashes) ? body.kickedTokenHashes.slice(0, 50) : [],
        hostId: '',
        hostTokenHash,
        creatorJoined: false,
        phase: 'LOBBY',
        round: 0,
        currentRoundSeed: null,
        currentRoundCommit: null,
        revealedRoundSeed: null,
        settledRounds: [],
        createdAt: now,
        matchStartedAt: null,
        matchEndsAt: null,
        phaseStartedAt: now,
        phaseEndsAt: null,
        rollStartedAt: null,
        isFinalRound: false,
        emptyRounds: 0,
        endReason: null,
        rematchVoteIds: [],
        rematchEndsAt: null,
        players: {},
        bets: {},
        notes: {},
        matchNotesArchive: [],
        readyPlayerIds: [],
        diceResults: null,
        diceCounts: null,
        allUnique: false,
        lastResults: null,
        lastCounts: null,
        payouts: null,
        history: [],
        chat: [],
        disclosureSeed: `${code}:${now}`,
        expiresAt: now + GAME_CONSTANTS.LOBBY_TTL_MS,
      };
      this.loaded = true;
      await this.save();
      await this.ctx.storage.setAlarm(this.room.expiresAt);
      await this.syncDirectory(this.room);

      return Response.json({ ok: true, code, config });
    }

    if (request.method === 'GET' && url.pathname === '/summary') {
      const room = await this.ensureLoaded();
      if (!room) {
        const summary: RoomSummary = { exists: false, code: url.searchParams.get('code') || '' };
        return Response.json(summary, { status: 404 });
      }
      const summary: RoomSummary = {
        exists: true,
        code: room.code,
        phase: room.phase,
        playerCount: this.countActiveSeats(room),
        maxPlayers: room.config.maxPlayers,
        config: room.config,
      };
      return Response.json(summary);
    }

    if (url.pathname === '/ws') {
      const upgrade = request.headers.get('Upgrade');
      if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }
      const room = await this.ensureLoaded();
      if (!room) {
        return Response.json({ error: 'Room not found' }, { status: 404 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('Not Found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    if (message === 'ping') {
      this.sendWs(ws, { type: 'pong' });
      return;
    }
    if (message.length > 16384) {
      this.sendWs(ws, { type: 'error', code: 'PAYLOAD_TOO_LARGE', message: 'Message too large.' });
      return;
    }

    let payload: ClientMessage;
    try {
      payload = JSON.parse(message) as ClientMessage;
    } catch {
      this.sendWs(ws, { type: 'error', code: 'BAD_JSON', message: 'Invalid message format.' });
      return;
    }
    if (!payload || typeof payload.type !== 'string') return;
    if (message.length > 4096 && payload.type !== 'rtc:signal') {
      this.sendWs(ws, { type: 'error', code: 'PAYLOAD_TOO_LARGE', message: 'Message too large.' });
      return;
    }

    const room = await this.ensureLoaded();
    if (!room) {
      this.sendWs(ws, { type: 'error', code: 'ROOM_NOT_FOUND', message: 'This table no longer exists.' });
      try {
        ws.close(4004, 'Room not found');
      } catch {
        // ignore
      }
      return;
    }

    if (payload.type === 'auth') {
      if (this.getAttachment(ws)) {
        this.sendWs(ws, { type: 'error', code: 'ALREADY_AUTH', message: 'Already joined on this connection.' });
        return;
      }
      await this.handleAuth(ws, room, payload);
      return;
    }

    const attachment = this.getAttachment(ws);
    if (!attachment) {
      this.sendWs(ws, { type: 'error', code: 'UNAUTHENTICATED', message: 'Please join the room first.' });
      return;
    }

    const nowMs = Date.now();
    if (payload.type === 'rtc:signal') {
      if (attachment.isSpectator) return;
      const sb = this.signalBuckets.get(attachment.playerId);
      if (!sb || nowMs >= sb.resetAt) {
        this.signalBuckets.set(attachment.playerId, { count: 1, resetAt: nowMs + 2000 });
      } else {
        sb.count += 1;
        if (sb.count > 60) return;
      }
      this.handleRtcSignal(room, attachment, payload.toPlayerId, payload.signal);
      return;
    }

    if (payload.type === 'look:update') {
      if (attachment.isSpectator) return;
      const lb = this.lookBuckets.get(attachment.playerId);
      if (!lb || nowMs >= lb.resetAt) {
        this.lookBuckets.set(attachment.playerId, { count: 1, resetAt: nowMs + 2000 });
      } else {
        lb.count += 1;
        if (lb.count > 45) return;
      }
      this.handleLookUpdate(ws, attachment, payload.yaw, payload.pitch);
      return;
    }

    // Per-player flood protection (max 25 messages per 2s)
    const bucket = this.rateBuckets.get(attachment.playerId);
    if (!bucket || nowMs >= bucket.resetAt) {
      this.rateBuckets.set(attachment.playerId, { count: 1, resetAt: nowMs + 2000 });
    } else {
      bucket.count += 1;
      if (bucket.count > 25) {
        this.sendWs(ws, { type: 'error', code: 'RATE_LIMIT', message: 'Too many requests.' });
        return;
      }
    }

    if (attachment.isSpectator) {
      if (payload.type === 'room:leave') {
        this.sendWs(ws, { type: 'room:left' });
        try {
          ws.close(1000, 'Left room');
        } catch {
          // ignore
        }
        this.broadcastRosterUpdate(room, nowMs);
      }
      return;
    }

    const player = room.players[attachment.playerId];
    if (!player || player.tokenHash !== attachment.tokenHash) {
      this.sendWs(ws, { type: 'error', code: 'UNAUTHORIZED', message: 'Invalid session.' });
      return;
    }

    switch (payload.type) {
      case 'appearance:update':
        await this.handleAppearanceUpdate(room, player, payload.appearance);
        break;
      case 'seat:pick':
        await this.handleSeatPick(room, player, payload.seatIndex);
        break;
      case 'room:config':
        await this.handleUpdateConfig(room, player, payload.config);
        break;
      case 'room:rotate-code':
        await this.handleRotateCode(room, player);
        break;
      case 'player:kick':
        await this.handleKickPlayer(room, player, payload.playerId);
        break;
      case 'match:start':
        await this.handleStartMatch(room, player);
        break;
      case 'match:rematch':
        await this.handleRematch(room, player);
        break;
      case 'rematch:vote':
        await this.handleRematchVote(room, player, Boolean(payload.ready));
        break;
      case 'host:claim':
        await this.handleClaimHost(room, player);
        break;
      case 'room:leave':
        await this.handleLeave(ws, room, player);
        break;
      case 'bet:place':
        await this.handlePlaceBet(room, player, payload.number, payload.denomination);
        break;
      case 'bet:undo':
        await this.handleUndoBet(room, player);
        break;
      case 'bet:remove':
        await this.handleRemoveBet(room, player, payload.number);
        break;
      case 'bet:clear':
        await this.handleClearBets(room, player);
        break;
      case 'bet:repeat':
        await this.handleRepeatBets(room, player);
        break;
      case 'credit:request':
        await this.handleCreditRequest(room, player, payload.amount, payload.requestId);
        break;
      case 'round:ready':
        await this.handleReadyToggle(room, player, Boolean(payload.ready));
        break;
      case 'reaction:send':
        await this.handleReaction(room, player, payload.reaction);
        break;
      case 'chat:send':
        await this.handleChat(room, player, payload.text);
        break;
      case 'voice:state':
        this.handleVoiceState(ws, attachment, Boolean(payload.active), Boolean(payload.muted));
        break;
      default:
        break;
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.handleDisconnect(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleDisconnect(ws);
  }

  async alarm(): Promise<void> {
    const room = await this.ensureLoaded();
    if (!room) return;

    const now = Date.now();
    if (room.phase === 'LOBBY' || room.phase === 'ENDED') {
      if (room.phase === 'ENDED' && room.rematchEndsAt !== null && now >= room.rematchEndsAt) {
        await this.resetToLobby(room, now);
        return;
      }
      if (now >= room.expiresAt) {
        await this.destroyRoom();
      } else {
        const nextAlarm =
          room.phase === 'ENDED' && room.rematchEndsAt !== null
            ? Math.min(room.expiresAt, room.rematchEndsAt)
            : room.expiresAt;
        await this.ctx.storage.setAlarm(nextAlarm);
      }
      return;
    }
    if (room.phase === 'BETTING') {
      await this.transitionToLocked(room, now);
      return;
    }
    if (room.phase === 'LOCKED') {
      await this.transitionToRolling(room, now);
      return;
    }
    if (room.phase === 'ROLLING') {
      await this.transitionToPayout(room, now);
      return;
    }
    if (room.phase === 'PAYOUT') {
      const connectedCount = Object.values(room.players).filter(p => p.connected && !p.left).length;
      if (connectedCount === 0 && room.emptyRounds >= 2) {
        await this.transitionToEnded(room, now, 'empty');
        return;
      }
      if (room.isFinalRound || (room.matchEndsAt !== null && now >= room.matchEndsAt)) {
        await this.transitionToEnded(room, now, 'time');
        return;
      }
      await this.startBettingRound(room, now);
    }
  }

  // ── Auth, Presence & Appearance ──────────────────────────

  private async handleAuth(
    ws: WebSocket,
    room: StoredRoom,
    payload: { name?: string; sessionToken?: string; pin?: string; spectate?: boolean; appearance?: Partial<PlayerAppearance> }
  ): Promise<void> {
    const now = Date.now();
    const rawToken =
      typeof payload.sessionToken === 'string' && payload.sessionToken.trim().length >= 16
        ? payload.sessionToken.trim().slice(0, 128)
        : crypto.randomUUID();
    const tokenHash = await sha256Hex(rawToken);

    if (room.kickedTokenHashes.includes(tokenHash)) {
      this.sendWs(ws, { type: 'error', code: 'KICKED', message: 'Removed from this table.' });
      try {
        ws.close(4005, 'Kicked');
      } catch {
        // ignore
      }
      return;
    }

    const existing = Object.values(room.players).find(p => p.tokenHash === tokenHash);
    if (existing) {
      if (existing.left && this.countActiveSeats(room) >= room.config.maxPlayers) {
        this.sendWs(ws, {
          type: 'error',
          code: 'ROOM_FULL',
          message: `This table is full (max ${room.config.maxPlayers} players).`,
        });
        try {
          ws.close(4002, 'Room full');
        } catch {
          // ignore
        }
        return;
      }

      const wasConnected = existing.connected && !existing.left;
      existing.connected = true;
      existing.left = false;
      existing.disconnectedAt = null;
      if (payload.name && room.phase === 'LOBBY') {
        const cleaned = sanitizeName(payload.name);
        if (cleaned) existing.name = cleaned;
      }
      if (payload.appearance) {
        existing.appearance = sanitizeAppearance(payload.appearance, existing.appearance);
      }

      const attachment: WsAttachment = { playerId: existing.id, tokenHash };
      ws.serializeAttachment(attachment);

      for (const oldWs of this.ctx.getWebSockets()) {
        if (oldWs === ws) continue;
        const att = this.getAttachment(oldWs);
        if (att && att.playerId === existing.id) {
          this.sendWs(oldWs, { type: 'session:replaced', message: 'Opened in another tab or window.' });
          try {
            oldWs.close(4001, 'Session replaced');
          } catch {
            // ignore
          }
        }
      }

      if (!room.hostId || !room.players[room.hostId]) {
        room.hostId = existing.id;
      }

      await this.save();

      this.sendWs(ws, {
        type: 'room:joined',
        reconnected: true,
        sessionToken: rawToken,
        state: this.buildSnapshot(room, existing.id, now),
      });

      if (!wasConnected) {
        this.addSystemChat(room, `${existing.name} returned`);
        await this.save();
        this.broadcastTableNotes(room);
    this.broadcastVoiceRoster();
    this.broadcastRosterUpdate(room, now);
        await this.syncDirectory(room);
      }
      return;
    }

    if (payload.spectate && !existing) {
      if (room.phase === 'ENDED') {
        this.sendWs(ws, { type: 'error', code: 'ROOM_ENDED', message: 'This gathering is over.' });
        try {
          ws.close(4003, 'Room ended');
        } catch {
          // ignore
        }
        return;
      }
      if (room.pinHash && tokenHash !== room.hostTokenHash) {
        const provided = sanitizePin(payload.pin);
        if (!provided) {
          this.sendWs(ws, { type: 'error', code: 'PIN_REQUIRED', message: 'PIN required.' });
          return;
        }
        const providedHash = await sha256Hex(provided);
        if (providedHash !== room.pinHash) {
          this.sendWs(ws, { type: 'error', code: 'WRONG_PIN', message: 'Incorrect PIN.' });
          return;
        }
      }
      const specId = `spec:${crypto.randomUUID()}`;
      ws.serializeAttachment({ playerId: specId, tokenHash, isSpectator: true } satisfies WsAttachment);
      this.sendWs(ws, {
        type: 'room:joined',
        reconnected: false,
        sessionToken: rawToken,
        state: this.buildSnapshot(room, specId, now, true),
      });
      this.broadcastRosterUpdate(room, now, specId);
      return;
    }

    if (room.phase === 'ENDED') {
      this.sendWs(ws, {
        type: 'error',
        code: 'ROOM_ENDED',
        message: 'This gathering is over.',
      });
      try {
        ws.close(4003, 'Room ended');
      } catch {
        // ignore
      }
      return;
    }

    if (room.config.isLocked && tokenHash !== room.hostTokenHash) {
      this.sendWs(ws, { type: 'error', code: 'ROOM_LOCKED', message: 'This table is locked.' });
      try {
        ws.close(4006, 'Room locked');
      } catch {
        // ignore
      }
      return;
    }

    if (room.pinHash && tokenHash !== room.hostTokenHash) {
      const provided = sanitizePin(payload.pin);
      if (!provided) {
        this.sendWs(ws, { type: 'error', code: 'PIN_REQUIRED', message: 'PIN required.' });
        return;
      }
      const providedHash = await sha256Hex(provided);
      if (providedHash !== room.pinHash) {
        this.sendWs(ws, { type: 'error', code: 'WRONG_PIN', message: 'Incorrect PIN.' });
        return;
      }
    }

    if (this.countActiveSeats(room) >= room.config.maxPlayers) {
      this.sendWs(ws, {
        type: 'error',
        code: 'ROOM_FULL',
        message: `Absolutely no room left at this table (max ${room.config.maxPlayers}).`,
      });
      try {
        ws.close(4002, 'Room full');
      } catch {
        // ignore
      }
      return;
    }

    const playerName = sanitizeName(payload.name);
    if (!playerName) {
      this.sendWs(ws, {
        type: 'error',
        code: 'NAME_REQUIRED',
        message: 'Enter your name to join.',
      });
      return;
    }

    // Guard against ghost-entry storage bloat in long-lived rooms
    if (Object.keys(room.players).length >= 30) {
      for (const [pid, p] of Object.entries(room.players)) {
        if (p.left && !p.connected && p.totalWagered === 0) delete room.players[pid];
      }
      if (Object.keys(room.players).length >= 40) {
        this.sendWs(ws, { type: 'error', code: 'ROOM_FULL', message: 'Table reached seat limit.' });
        return;
      }
    }

    const playerId = crypto.randomUUID();
    const isFirstCreatorJoin = !room.creatorJoined && tokenHash === room.hostTokenHash;
    if (isFirstCreatorJoin) {
      room.creatorJoined = true;
    }
    const seatIndex = pickNextSeatIndex(room.players, room.config.maxPlayers);
    const appearance = sanitizeAppearance(payload.appearance, pickDefaultAppearance(seatIndex));

    const player: PlayerState = {
      id: playerId,
      tokenHash,
      name: playerName,
      seatIndex,
      appearance,
      balance: room.config.startingCoins,
      debt: 0,
      totalCreditReceived: 0,
      totalDebtRepaid: 0,
      totalWagered: 0,
      totalEarnings: 0,
      processedCreditIds: [],
      connected: true,
      left: false,
      joinedAt: now,
      disconnectedAt: null,
      lastChatAt: 0,
      lastReactionAt: 0,
      lastRoundNotes: [],
      roundsPlayed: 0,
      roundsWon: 0,
      bestRoundNet: 0,
    };

    room.players[playerId] = player;
    if (isFirstCreatorJoin || !room.hostId || !room.players[room.hostId]) {
      room.hostId = playerId;
    }

    ws.serializeAttachment({ playerId, tokenHash } satisfies WsAttachment);

    this.addSystemChat(room, `${player.name} joined the table`);
    await this.save();

    this.sendWs(ws, {
      type: 'room:joined',
      reconnected: false,
      sessionToken: rawToken,
      state: this.buildSnapshot(room, playerId, now),
    });

    this.broadcastRosterUpdate(room, now, playerId);
    await this.syncDirectory(room);
  }

  private async handleSeatPick(room: StoredRoom, player: PlayerState, rawSeat: unknown): Promise<void> {
    if (room.phase !== 'LOBBY') {
      this.sendToPlayer(player.id, { type: 'error', code: 'LOCKED', message: 'Seats lock after the match starts.' });
      return;
    }
    if (typeof rawSeat !== 'number' || !Number.isInteger(rawSeat) || rawSeat < 0 || rawSeat >= room.config.maxPlayers) {
      this.sendToPlayer(player.id, { type: 'error', code: 'INVALID_SEAT', message: 'Invalid seat.' });
      return;
    }
    if (player.seatIndex === rawSeat) return;
    const occupied = Object.values(room.players).some(p => !p.left && p.id !== player.id && p.seatIndex === rawSeat);
    if (occupied) {
      this.sendToPlayer(player.id, { type: 'error', code: 'SEAT_TAKEN', message: 'That seat is already taken.' });
      return;
    }
    player.seatIndex = rawSeat;
    await this.save();
    this.broadcastRosterUpdate(room, Date.now());
  }

  private async handleAppearanceUpdate(
    room: StoredRoom,
    player: PlayerState,
    rawAppearance: Partial<PlayerAppearance>
  ): Promise<void> {
    const now = Date.now();
    const prev = this.lastAppearanceAt.get(player.id) ?? 0;
    if (now - prev < 350) return;
    this.lastAppearanceAt.set(player.id, now);
    player.appearance = sanitizeAppearance(rawAppearance, player.appearance);
    await this.save();
    this.broadcastTableNotes(room);
    this.broadcastVoiceRoster();
    this.broadcastRosterUpdate(room, now);
  }

  private async handleDisconnect(ws: WebSocket): Promise<void> {
    const attachment = this.getAttachment(ws);
    if (!attachment) return;
    const room = await this.ensureLoaded();
    if (!room) return;
    if (attachment.isSpectator) {
      this.broadcastRosterUpdate(room, Date.now());
      return;
    }
    const player = room.players[attachment.playerId];
    if (!player) return;

    const remainingOpen = this.ctx.getWebSockets().filter(sock => {
      if (sock === ws) return false;
      const att = this.getAttachment(sock);
      return att?.playerId === player.id;
    });
    if (remainingOpen.length > 0 || !player.connected) return;

    player.connected = false;
    player.disconnectedAt = Date.now();
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);
    if (room.phase === 'ENDED') {
      room.rematchVoteIds = (room.rematchVoteIds ?? []).filter(id => id !== player.id);
      await this.syncRematchCountdown(room, Date.now());
    }

    this.addSystemChat(room, `${player.name} disconnected`);
    await this.save();
    this.broadcastRosterUpdate(room, Date.now());
    this.broadcastVoiceRoster();
    await this.syncDirectory(room);

    if (room.phase === 'BETTING') {
      await this.maybeAdvanceIfAllReady(room, Date.now());
    }
  }

  private async handleLeave(ws: WebSocket, room: StoredRoom, player: PlayerState): Promise<void> {
    const now = Date.now();
    const playerName = player.name;

    if (room.phase === 'LOBBY') {
      delete room.players[player.id];
      delete room.bets[player.id];
      delete room.notes[player.id];
      room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);
    } else {
      if (room.phase === 'BETTING' && room.bets[player.id]) {
        player.balance += sumBets(room.bets[player.id]);
        delete room.bets[player.id];
        delete room.notes[player.id];
      }
      player.connected = false;
      player.left = true;
      player.disconnectedAt = now;
      room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);
    }

    if (room.hostId === player.id) {
      const nextHost = Object.values(room.players)
        .filter(p => !p.left && p.connected)
        .sort((a, b) => a.joinedAt - b.joinedAt)[0];
      if (nextHost) {
        room.hostId = nextHost.id;
        this.addSystemChat(room, `${nextHost.name} is now host`);
      } else {
        room.hostId = '';
      }
    }

    this.addSystemChat(room, `${playerName} left the table`);
    await this.save();

    this.sendWs(ws, { type: 'room:left' });
    try {
      ws.close(1000, 'Left room');
    } catch {
      // ignore
    }

    this.broadcastTableNotes(room);
    this.broadcastVoiceRoster();
    this.broadcastRosterUpdate(room, now);
    await this.syncDirectory(room);
    if (room.phase === 'BETTING') {
      await this.maybeAdvanceIfAllReady(room, now);
    }
  }

  // ── Room Controls ────────────────────────────────────────

  private async handleKickPlayer(room: StoredRoom, host: PlayerState, targetId: string): Promise<void> {
    if (room.hostId !== host.id) {
      this.sendToPlayer(host.id, { type: 'error', code: 'NOT_HOST', message: 'Host only.' });
      return;
    }
    if (!targetId || targetId === host.id) return;
    const target = room.players[targetId];
    if (!target) return;

    const targetName = target.name;
    room.kickedTokenHashes.push(target.tokenHash);
    if (room.kickedTokenHashes.length > 50) room.kickedTokenHashes.shift();

    // Notify and close target sockets
    for (const sock of this.ctx.getWebSockets()) {
      const att = this.getAttachment(sock);
      if (att?.playerId === target.id) {
        this.sendWs(sock, { type: 'error', code: 'KICKED', message: 'Removed by host.' });
        try {
          sock.close(4005, 'Kicked');
        } catch {
          // ignore
        }
      }
    }

    if (room.phase === 'LOBBY') {
      delete room.players[target.id];
      delete room.bets[target.id];
      delete room.notes[target.id];
    } else {
      if (room.phase === 'BETTING' && room.bets[target.id]) {
        target.balance += sumBets(room.bets[target.id]);
        delete room.bets[target.id];
        delete room.notes[target.id];
      }
      target.connected = false;
      target.left = true;
      target.disconnectedAt = Date.now();
    }
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== target.id);
    this.addSystemChat(room, `${targetName} was removed`);
    await this.save();
    this.broadcastTableNotes(room);
    this.broadcastRosterUpdate(room, Date.now());
    await this.syncDirectory(room);
    if (room.phase === 'BETTING') {
      await this.maybeAdvanceIfAllReady(room, Date.now());
    }
  }

  private async handleUpdateConfig(
    room: StoredRoom,
    player: PlayerState,
    rawConfig: Partial<RoomConfig> & { pin?: string }
  ): Promise<void> {
    if (room.phase !== 'LOBBY') {
      this.sendToPlayer(player.id, { type: 'error', code: 'LOCKED', message: 'Settings locked after start.' });
      return;
    }
    if (room.hostId !== player.id) {
      this.sendToPlayer(player.id, { type: 'error', code: 'NOT_HOST', message: 'Host only.' });
      return;
    }
    const now = Date.now();
    if (now - this.lastConfigAt < 250) return;
    this.lastConfigAt = now;
    if (typeof rawConfig?.pin === 'string') {
      const cleaned = sanitizePin(rawConfig.pin);
      room.pinHash = cleaned ? await sha256Hex(cleaned) : null;
    }
    const updated = sanitizeConfig({ ...rawConfig, hasPin: Boolean(room.pinHash) }, room.config);
    const activeCount = this.countActiveSeats(room);
    if (updated.maxPlayers < activeCount) {
      updated.maxPlayers = Math.min(GAME_CONSTANTS.MAX_PLAYERS, activeCount);
    }
    room.config = updated;
    // Keep all seated players inside valid 0..maxPlayers-1 indices when capacity shrinks
    const over = Object.values(room.players).filter(p => !p.left && p.seatIndex >= updated.maxPlayers);
    for (const p of over) {
      p.seatIndex = pickNextSeatIndex(room.players, updated.maxPlayers);
    }
    for (const p of Object.values(room.players)) {
      p.balance = updated.startingCoins;
      p.debt = 0;
      p.totalCreditReceived = 0;
      p.totalDebtRepaid = 0;
    }
    await this.save();
    await this.syncDirectory(room);
    this.broadcastSnapshots(room, Date.now());
  }

  private async handleClaimHost(room: StoredRoom, player: PlayerState): Promise<void> {
    const now = Date.now();
    const currentHost = room.players[room.hostId];
    if (currentHost && currentHost.connected && !currentHost.left) {
      this.sendToPlayer(player.id, { type: 'error', code: 'HOST_ONLINE', message: 'The current host is still connected.' });
      return;
    }
    if (
      currentHost &&
      currentHost.disconnectedAt !== null &&
      now - currentHost.disconnectedAt < GAME_CONSTANTS.HOST_CLAIM_GRACE_MS
    ) {
      const waitSec = Math.ceil((GAME_CONSTANTS.HOST_CLAIM_GRACE_MS - (now - currentHost.disconnectedAt)) / 1000);
      this.sendToPlayer(player.id, {
        type: 'error',
        code: 'HOST_GRACE',
        message: `Host can be claimed in ${waitSec}s if they do not return.`,
      });
      return;
    }

    room.hostId = player.id;
    this.addSystemChat(room, `${player.name} took over as host`);
    await this.save();
    this.broadcastTableNotes(room);
    this.broadcastVoiceRoster();
    this.broadcastRosterUpdate(room, now);
  }

  private async handleStartMatch(room: StoredRoom, player: PlayerState): Promise<void> {
    if (room.phase !== 'LOBBY') return;
    if (room.hostId !== player.id) {
      this.sendToPlayer(player.id, { type: 'error', code: 'NOT_HOST', message: 'Only the host can start the match.' });
      return;
    }

    const now = Date.now();
    const durationMs = room.config.durationMinutes * 60 * 1000;
    room.matchStartedAt = now;
    room.matchEndsAt = now + durationMs;
    room.disclosureSeed = `${room.code}:${now}`;
    room.round = 0;
    room.settledRounds = [];
    room.history = [];
    room.matchNotesArchive = [];
    room.lastResults = null;
    room.lastCounts = null;
    room.diceResults = null;
    room.diceCounts = null;
    room.allUnique = false;
    room.payouts = null;
    room.endReason = null;
    room.emptyRounds = 0;
    room.isFinalRound = false;
    room.expiresAt = now + durationMs + GAME_CONSTANTS.ENDED_TTL_MS;

    for (const p of Object.values(room.players)) {
      p.balance = room.config.startingCoins;
      p.debt = 0;
      p.totalCreditReceived = 0;
      p.totalDebtRepaid = 0;
      p.totalWagered = 0;
      p.totalEarnings = 0;
      p.processedCreditIds = [];
      p.lastRoundNotes = [];
      p.roundsPlayed = 0;
      p.roundsWon = 0;
      p.bestRoundNet = 0;
    }

    this.addSystemChat(room, `Match started · ${room.config.durationMinutes} min`);
    await this.startBettingRound(room, now);
    await this.syncDirectory(room);
  }

  private async handleRotateCode(room: StoredRoom, host: PlayerState): Promise<void> {
    if (room.phase !== 'LOBBY') {
      this.sendToPlayer(host.id, { type: 'error', code: 'LOCKED', message: 'Cannot rotate after start.' });
      return;
    }
    if (room.hostId !== host.id) {
      this.sendToPlayer(host.id, { type: 'error', code: 'NOT_HOST', message: 'Host only.' });
      return;
    }
    for (let attempt = 0; attempt < 6; attempt++) {
      const newCode = generateRoomCode();
      if (newCode === room.code) continue;
      const stub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(newCode));
      const res = await stub.fetch('https://room.internal/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: newCode,
          config: room.config,
          hostTokenHash: room.hostTokenHash,
          pinHash: room.pinHash,
          kickedTokenHashes: room.kickedTokenHashes,
        }),
      });
      if (res.ok) {
        const oldCode = room.code;
        room.expiresAt = Date.now() + 10_000;
        await this.save();
        await this.ctx.storage.setAlarm(room.expiresAt);
        try {
          const dir = this.env.ROOM_DIRECTORY.get(this.env.ROOM_DIRECTORY.idFromName('global'));
          await dir.fetch(`https://dir.internal/room/${oldCode}`, { method: 'DELETE' });
        } catch {
          // ignore
        }
        this.broadcastAll({ type: 'room:rotated', code: newCode });
        return;
      }
    }
    this.sendToPlayer(host.id, { type: 'error', code: 'ROTATE_FAILED', message: 'Could not generate a new code.' });
  }

  private async handleRematchVote(room: StoredRoom, player: PlayerState, ready: boolean): Promise<void> {
    if (room.phase !== 'ENDED') return;
    const set = new Set(room.rematchVoteIds ?? []);
    if (ready) set.add(player.id);
    else set.delete(player.id);
    room.rematchVoteIds = Array.from(set);
    const now = Date.now();
    await this.syncRematchCountdown(room, now);
    await this.save();
    this.broadcastSnapshots(room, now);
  }

  private async syncRematchCountdown(room: StoredRoom, now: number): Promise<void> {
    const connected = Object.values(room.players).filter(p => p.connected && !p.left);
    const voteSet = new Set(room.rematchVoteIds ?? []);
    if (connected.length > 0 && connected.every(p => voteSet.has(p.id))) {
      if (room.rematchEndsAt === null) {
        room.rematchEndsAt = now + 5000;
        await this.ctx.storage.setAlarm(Math.min(room.expiresAt, room.rematchEndsAt));
      }
    } else if (room.rematchEndsAt !== null) {
      room.rematchEndsAt = null;
      await this.ctx.storage.setAlarm(room.expiresAt);
    }
  }

  private async handleRematch(room: StoredRoom, player: PlayerState): Promise<void> {
    if (room.phase !== 'ENDED') return;
    if (room.hostId !== player.id) {
      this.sendToPlayer(player.id, { type: 'error', code: 'NOT_HOST', message: 'Only the host can start a rematch.' });
      return;
    }
    await this.resetToLobby(room, Date.now());
  }

  private async resetToLobby(room: StoredRoom, now: number): Promise<void> {
    room.phase = 'LOBBY';
    room.round = 0;
    room.settledRounds = [];
    room.matchStartedAt = null;
    room.matchEndsAt = null;
    room.phaseStartedAt = now;
    room.phaseEndsAt = null;
    room.rollStartedAt = null;
    room.isFinalRound = false;
    room.emptyRounds = 0;
    room.endReason = null;
    room.rematchVoteIds = [];
    room.rematchEndsAt = null;
    room.bets = {};
    room.notes = {};
    room.matchNotesArchive = [];
    room.readyPlayerIds = [];
    room.diceResults = null;
    room.diceCounts = null;
    room.allUnique = false;
    room.lastResults = null;
    room.lastCounts = null;
    room.payouts = null;
    room.history = [];
    room.expiresAt = now + GAME_CONSTANTS.LOBBY_TTL_MS;

    for (const [pid, p] of Object.entries(room.players)) {
      if (p.left && !p.connected) {
        delete room.players[pid];
        continue;
      }
      p.balance = room.config.startingCoins;
      p.debt = 0;
      p.totalCreditReceived = 0;
      p.totalDebtRepaid = 0;
      p.totalWagered = 0;
      p.totalEarnings = 0;
      p.processedCreditIds = [];
      p.lastRoundNotes = [];
      p.roundsPlayed = 0;
      p.roundsWon = 0;
      p.bestRoundNet = 0;
    }

    this.addSystemChat(room, 'Table reset for another match');
    await this.save();
    await this.ctx.storage.setAlarm(room.expiresAt);
    await this.syncDirectory(room);
    this.broadcastSnapshots(room, now);
  }

  // ── State Machine ────────────────────────────────────────

  private async startBettingRound(room: StoredRoom, now: number): Promise<void> {
    const bettingMs = room.config.bettingSeconds * 1000;
    const minFullRoundMs =
      bettingMs + GAME_CONSTANTS.LOCKED_MS + GAME_CONSTANTS.ROLLING_MS + GAME_CONSTANTS.PAYOUT_MS;
    const connectedCount = Object.values(room.players).filter(p => p.connected && !p.left).length;

    room.emptyRounds = connectedCount === 0 ? room.emptyRounds + 1 : 0;
    room.round += 1;
    room.currentRoundSeed = generateRoundSeed();
    room.currentRoundCommit = await sha256Hex(room.currentRoundSeed);
    room.revealedRoundSeed = null;
    room.phase = 'BETTING';
    room.phaseStartedAt = now;
    room.phaseEndsAt = now + bettingMs;
    room.rollStartedAt = null;
    room.bets = {};
    room.notes = {};
    room.readyPlayerIds = [];
    room.payouts = null;
    room.diceResults = null;
    room.diceCounts = null;
    room.allUnique = false;
    room.isFinalRound = room.matchEndsAt !== null && now + minFullRoundMs >= room.matchEndsAt;

    await this.save();
    await this.ctx.storage.setAlarm(room.phaseEndsAt);
    this.broadcastSnapshots(room, now);
  }

  private async transitionToLocked(room: StoredRoom, now: number): Promise<void> {
    room.phase = 'LOCKED';
    room.phaseStartedAt = now;
    room.phaseEndsAt = now + GAME_CONSTANTS.LOCKED_MS;
    room.readyPlayerIds = [];

    await this.save();
    await this.ctx.storage.setAlarm(room.phaseEndsAt);
    this.broadcastSnapshots(room, now);
  }

  private async transitionToRolling(room: StoredRoom, now: number): Promise<void> {
    const seed = room.currentRoundSeed || generateRoundSeed();
    const results = room.currentRoundSeed ? await rollDiceFromSeed(seed) : rollDice();
    const counts = countDice(results);
    const allUnique = isAllUnique(results);

    room.revealedRoundSeed = seed;
    room.phase = 'ROLLING';
    room.phaseStartedAt = now;
    room.rollStartedAt = now;
    room.phaseEndsAt = now + GAME_CONSTANTS.ROLLING_MS;
    room.diceResults = results;
    room.diceCounts = counts;
    room.allUnique = allUnique;

    await this.save();
    await this.ctx.storage.setAlarm(room.phaseEndsAt);
    this.broadcastSnapshots(room, now);
  }

  private async transitionToPayout(room: StoredRoom, now: number): Promise<void> {
    // Idempotency guard: prevent duplicate settlement or double debt repayment
    if (room.settledRounds.includes(room.round)) {
      return;
    }
    room.settledRounds.push(room.round);

    const results = room.diceResults ?? rollDice();
    const { counts, allUnique, payouts, biggestWin } = calculateRoundPayouts(room.bets, room.players, results);

    // Archive confirmed wager notes for deterministic final disclosure (no owner stored!)
    for (const playerNotes of Object.values(room.notes)) {
      for (const note of playerNotes) {
        room.matchNotesArchive.push({ number: note.number, denomination: note.denomination });
      }
    }
    if (room.matchNotesArchive.length > MAX_ARCHIVE_NOTES) {
      room.matchNotesArchive = room.matchNotesArchive.slice(-MAX_ARCHIVE_NOTES);
    }

    for (const [playerId, playerBets] of Object.entries(room.bets)) {
      const player = room.players[playerId];
      if (!player) continue;
      const betTotal = sumBets(playerBets);
      if (betTotal <= 0) continue;

      const noteList = room.notes[playerId] ?? [];
      player.lastRoundNotes = noteList.map(n => ({ number: n.number, denomination: n.denomination }));
      player.roundsPlayed += 1;
      player.totalWagered += betTotal;

      const summary = payouts[playerId];
      if (summary) {
        const applied = applyCreditRepayment(player.balance, player.debt, summary.incomingEarnings);
        player.debt = applied.newDebt;
        player.totalDebtRepaid += applied.repayment;
        player.balance = applied.newBalance;
        player.totalEarnings += summary.incomingEarnings;

        // Sync final authoritative numbers back onto summary
        summary.debtRepaid = applied.repayment;
        summary.creditedToBalance = applied.remainingEarnings;
        summary.debtAfter = applied.newDebt;
        summary.balanceAfter = applied.newBalance;

        if (summary.net > 0) {
          player.roundsWon += 1;
          if (summary.net > player.bestRoundNet) player.bestRoundNet = summary.net;
        }
      }
    }

    room.phase = 'PAYOUT';
    room.phaseStartedAt = now;
    room.phaseEndsAt = now + GAME_CONSTANTS.PAYOUT_MS;
    room.diceResults = results;
    room.diceCounts = counts;
    room.allUnique = allUnique;
    room.lastResults = results;
    room.lastCounts = counts;
    room.payouts = payouts;

    room.history.push({
      round: room.round,
      timestamp: now,
      results,
      counts,
      allUnique,
      commitHash: room.currentRoundCommit,
      revealedSeed: room.revealedRoundSeed,
      biggestWin,
    });
    if (room.history.length > GAME_CONSTANTS.ROUND_HISTORY_LIMIT) {
      room.history.shift();
    }

    await this.save();
    await this.ctx.storage.setAlarm(room.phaseEndsAt);
    this.broadcastSnapshots(room, now);
  }

  private async transitionToEnded(room: StoredRoom, now: number, reason: 'time' | 'empty'): Promise<void> {
    room.phase = 'ENDED';
    room.phaseStartedAt = now;
    room.phaseEndsAt = null;
    room.rollStartedAt = null;
    room.readyPlayerIds = [];
    room.rematchVoteIds = [];
    room.rematchEndsAt = null;
    room.endReason = reason;
    room.expiresAt = now + GAME_CONSTANTS.ENDED_TTL_MS;

    this.addSystemChat(room, reason === 'time' ? 'Match complete — all notes revealed.' : 'Match ended (table empty).');
    await this.save();
    await this.ctx.storage.setAlarm(room.expiresAt);
    await this.syncDirectory(room);
    this.broadcastSnapshots(room, now);
  }

  // ── Betting & Physical Note Creation ─────────────────────

  private syncPlayerBetMapFromNotes(room: StoredRoom, playerId: string): void {
    const notes = room.notes[playerId] ?? [];
    if (notes.length === 0) {
      delete room.notes[playerId];
      delete room.bets[playerId];
      return;
    }
    const map: Record<number, number> = {};
    for (const n of notes) {
      map[n.number] = (map[n.number] || 0) + n.denomination;
    }
    room.bets[playerId] = map;
  }

  private async handlePlaceBet(
    room: StoredRoom,
    player: PlayerState,
    rawNum: number,
    rawDenom: number
  ): Promise<void> {
    if (room.phase !== 'BETTING') {
      this.sendToPlayer(player.id, { type: 'error', code: 'BETTING_CLOSED', message: 'Betting is closed for this round.' });
      return;
    }
    if (!isValidDieNumber(rawNum) || !isValidDenomination(rawDenom)) {
      this.sendToPlayer(player.id, { type: 'error', code: 'INVALID_BET', message: 'Invalid number or note denomination.' });
      return;
    }
    if (player.balance < rawDenom) {
      const hint =
        player.balance === 0 && room.config.creditLimit > player.totalCreditReceived
          ? 'Balance is ₹0. Request credit to keep playing.'
          : 'Not enough balance for this note.';
      this.sendToPlayer(player.id, { type: 'error', code: 'INSUFFICIENT_FUNDS', message: hint });
      return;
    }

    const existingNotes = room.notes[player.id] ?? [];
    if (existingNotes.length >= GAME_CONSTANTS.MAX_NOTES_PER_PLAYER_ROUND) {
      this.sendToPlayer(player.id, {
        type: 'error',
        code: 'NOTE_CAP',
        message: `Max ${GAME_CONSTANTS.MAX_NOTES_PER_PLAYER_ROUND} notes per round.`,
      });
      return;
    }

    const cellCurrent = room.bets[player.id]?.[rawNum] || 0;
    if (cellCurrent + rawDenom > GAME_CONSTANTS.MAX_BET_PER_CELL) {
      this.sendToPlayer(player.id, {
        type: 'error',
        code: 'BET_CAP',
        message: `Maximum ₹${GAME_CONSTANTS.MAX_BET_PER_CELL.toLocaleString('en-IN')} per number.`,
      });
      return;
    }

    const onCellCount = existingNotes.filter(n => n.number === rawNum).length;
    const note = createWagerNote(rawNum, rawDenom as Denomination, onCellCount);
    existingNotes.push(note);
    room.notes[player.id] = existingNotes;
    this.syncPlayerBetMapFromNotes(room, player.id);

    player.balance -= rawDenom;
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);

    await this.save();
    // Privacy: balance/debt strictly private to owning player; physical table notes visible to all (no owner info)
    this.sendPrivateFinance(room, player);
    this.broadcastTableNotes(room);
    this.broadcastReadyState(room);
  }

  private async handleUndoBet(room: StoredRoom, player: PlayerState): Promise<void> {
    if (room.phase !== 'BETTING') {
      this.sendToPlayer(player.id, { type: 'error', code: 'BETTING_CLOSED', message: 'Betting is closed.' });
      return;
    }
    const existingNotes = room.notes[player.id];
    if (!existingNotes || existingNotes.length === 0) return;

    const removed = existingNotes.pop()!;
    player.balance += removed.denomination;
    this.syncPlayerBetMapFromNotes(room, player.id);
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);

    await this.save();
    this.sendPrivateFinance(room, player);
    this.broadcastTableNotes(room);
    this.broadcastReadyState(room);
  }

  private async handleRemoveBet(room: StoredRoom, player: PlayerState, rawNum: number): Promise<void> {
    if (room.phase !== 'BETTING') {
      this.sendToPlayer(player.id, { type: 'error', code: 'BETTING_CLOSED', message: 'Betting is closed.' });
      return;
    }
    if (!isValidDieNumber(rawNum)) return;
    const existingNotes = room.notes[player.id];
    if (!existingNotes || existingNotes.length === 0) return;

    const kept = [];
    let refund = 0;
    for (const note of existingNotes) {
      if (note.number === rawNum) refund += note.denomination;
      else kept.push(note);
    }
    if (refund <= 0) return;

    room.notes[player.id] = kept;
    this.syncPlayerBetMapFromNotes(room, player.id);
    player.balance += refund;
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);

    await this.save();
    this.sendPrivateFinance(room, player);
    this.broadcastTableNotes(room);
    this.broadcastReadyState(room);
  }

  private async handleClearBets(room: StoredRoom, player: PlayerState): Promise<void> {
    if (room.phase !== 'BETTING') {
      this.sendToPlayer(player.id, { type: 'error', code: 'BETTING_CLOSED', message: 'Betting is closed.' });
      return;
    }
    const refund = sumBets(room.bets[player.id]);
    if (refund <= 0) return;

    delete room.notes[player.id];
    delete room.bets[player.id];
    player.balance += refund;
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);

    await this.save();
    this.sendPrivateFinance(room, player);
    this.broadcastTableNotes(room);
    this.broadcastReadyState(room);
  }

  private async handleRepeatBets(room: StoredRoom, player: PlayerState): Promise<void> {
    if (room.phase !== 'BETTING') {
      this.sendToPlayer(player.id, { type: 'error', code: 'BETTING_CLOSED', message: 'Betting is closed.' });
      return;
    }
    if (!player.lastRoundNotes || player.lastRoundNotes.length === 0) {
      this.sendToPlayer(player.id, { type: 'error', code: 'NO_LAST_BET', message: 'No previous round notes to repeat.' });
      return;
    }
    if ((room.notes[player.id]?.length ?? 0) > 0) {
      this.sendToPlayer(player.id, { type: 'error', code: 'CLEAR_FIRST', message: 'Clear current notes before repeating.' });
      return;
    }

    const totalNeeded = player.lastRoundNotes.reduce((sum, n) => sum + n.denomination, 0);
    if (player.balance < totalNeeded) {
      this.sendToPlayer(player.id, {
        type: 'error',
        code: 'INSUFFICIENT_FUNDS',
        message: `Need ₹${totalNeeded.toLocaleString('en-IN')} to repeat last round.`,
      });
      return;
    }

    const cellCounts: Record<number, number> = {};
    const newNotes = [];
    for (const item of player.lastRoundNotes.slice(0, GAME_CONSTANTS.MAX_NOTES_PER_PLAYER_ROUND)) {
      if (!isValidDieNumber(item.number) || !isValidDenomination(item.denomination)) continue;
      const layer = cellCounts[item.number] || 0;
      cellCounts[item.number] = layer + 1;
      newNotes.push(createWagerNote(item.number as DieValue, item.denomination as Denomination, layer));
    }
    if (newNotes.length === 0) {
      this.sendToPlayer(player.id, { type: 'error', code: 'NO_LAST_BET', message: 'No previous round notes to repeat.' });
      return;
    }

    room.notes[player.id] = newNotes;
    this.syncPlayerBetMapFromNotes(room, player.id);
    player.balance -= sumBets(room.bets[player.id]);
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);

    await this.save();
    this.sendPrivateFinance(room, player);
    this.broadcastTableNotes(room);
    this.broadcastReadyState(room);
  }

  // ── Credit Facility ──────────────────────────────────────

  private async handleCreditRequest(
    room: StoredRoom,
    player: PlayerState,
    rawAmount: unknown,
    rawRequestId: unknown
  ): Promise<void> {
    if (room.phase === 'LOBBY' || room.phase === 'ENDED') {
      this.sendToPlayer(player.id, { type: 'error', code: 'INVALID_PHASE', message: 'Credit is available only during an active match.' });
      return;
    }
    if (room.config.creditLimit <= 0) {
      this.sendToPlayer(player.id, { type: 'error', code: 'CREDIT_DISABLED', message: 'Credit is disabled for this table.' });
      return;
    }
    if (typeof rawRequestId !== 'string' || rawRequestId.trim().length < 8 || rawRequestId.length > 64) {
      this.sendToPlayer(player.id, { type: 'error', code: 'INVALID_REQUEST', message: 'Invalid credit request ID.' });
      return;
    }
    const requestId = rawRequestId.trim();
    if (player.processedCreditIds.includes(requestId)) {
      // Idempotent duplicate guard — do not grant twice
      this.sendPrivateFinance(room, player);
      return;
    }
    if (player.balance !== 0) {
      this.sendToPlayer(player.id, { type: 'error', code: 'BALANCE_NOT_ZERO', message: 'Credit can only be requested when balance is ₹0.' });
      return;
    }
    if (!isValidCreditAmount(rawAmount)) {
      this.sendToPlayer(player.id, { type: 'error', code: 'INVALID_AMOUNT', message: 'Invalid credit amount.' });
      return;
    }

    const remainingLimit = Math.max(0, room.config.creditLimit - player.totalCreditReceived);
    if (rawAmount > remainingLimit) {
      this.sendToPlayer(player.id, {
        type: 'error',
        code: 'CREDIT_LIMIT',
        message: remainingLimit > 0
          ? `Only ₹${remainingLimit.toLocaleString('en-IN')} credit remaining.`
          : 'Credit limit reached for this match.',
      });
      return;
    }

    player.balance += rawAmount;
    player.debt += rawAmount;
    player.totalCreditReceived += rawAmount;
    player.processedCreditIds.push(requestId);
    if (player.processedCreditIds.length > 32) {
      player.processedCreditIds.shift();
    }

    await this.save();
    // Privacy: strictly private update to requester only
    this.sendPrivateFinance(room, player);
    this.sendToPlayer(player.id, {
      type: 'credit:granted',
      amount: rawAmount,
      debt: player.debt,
      balance: player.balance,
    });
  }

  // ── Ready, Reactions & Chat ──────────────────────────────

  private async handleReadyToggle(room: StoredRoom, player: PlayerState, ready: boolean): Promise<void> {
    if (room.phase !== 'BETTING') return;
    const set = new Set(room.readyPlayerIds);
    if (ready) set.add(player.id);
    else set.delete(player.id);
    room.readyPlayerIds = Array.from(set);

    await this.save();
    this.broadcastReadyState(room);
    await this.maybeAdvanceIfAllReady(room, Date.now());
  }

  private async maybeAdvanceIfAllReady(room: StoredRoom, now: number): Promise<void> {
    if (room.phase !== 'BETTING') return;
    const connected = Object.values(room.players).filter(p => p.connected && !p.left);
    if (connected.length === 0) return;
    const readySet = new Set(room.readyPlayerIds);
    if (connected.every(p => readySet.has(p.id))) {
      await this.transitionToLocked(room, now);
    }
  }

  private async handleReaction(_room: StoredRoom, player: PlayerState, rawReaction: ReactionType): Promise<void> {
    const now = Date.now();
    if (!isValidReaction(rawReaction)) return;
    if (now - player.lastReactionAt < GAME_CONSTANTS.REACTION_COOLDOWN_MS) {
      this.sendToPlayer(player.id, { type: 'error', code: 'RATE_LIMIT', message: 'Wait a moment before reacting again.' });
      return;
    }
    player.lastReactionAt = now;
    await this.save();
    this.broadcastAll({
      type: 'reaction:event',
      event: {
        id: crypto.randomUUID(),
        playerId: player.id,
        name: player.name,
        reaction: rawReaction,
        timestamp: now,
      },
    });
  }

  private async handleChat(room: StoredRoom, player: PlayerState, rawText: unknown): Promise<void> {
    const now = Date.now();
    if (now - player.lastChatAt < GAME_CONSTANTS.CHAT_COOLDOWN_MS) {
      this.sendToPlayer(player.id, { type: 'error', code: 'RATE_LIMIT', message: 'Slow down a moment before chatting again.' });
      return;
    }
    const text = sanitizeChatText(rawText);
    if (!text) return;

    player.lastChatAt = now;
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      playerId: player.id,
      name: player.name,
      text,
      timestamp: now,
    };
    room.chat.push(msg);
    if (room.chat.length > GAME_CONSTANTS.CHAT_HISTORY_LIMIT) {
      room.chat.shift();
    }
    await this.save();
    this.broadcastAll({ type: 'chat:message', message: msg });
  }

  private addSystemChat(room: StoredRoom, text: string): void {
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      playerId: null,
      name: 'Table',
      text,
      timestamp: Date.now(),
      system: true,
    };
    room.chat.push(msg);
    if (room.chat.length > GAME_CONSTANTS.CHAT_HISTORY_LIMIT) {
      room.chat.shift();
    }
  }

  // ── Voice Chat Signaling (P2P WebRTC via DO WS) ─────────

  private handleVoiceState(ws: WebSocket, att: WsAttachment, active: boolean, muted: boolean): void {
    ws.serializeAttachment({ ...att, voiceActive: active, voiceMuted: muted } satisfies WsAttachment);
    this.broadcastVoiceRoster();
  }

  private handleLookUpdate(ws: WebSocket, att: WsAttachment, rawYaw: unknown, rawPitch: unknown): void {
    const yaw = typeof rawYaw === 'number' && Number.isFinite(rawYaw)
      ? Math.max(-0.65, Math.min(0.65, Number(rawYaw.toFixed(3))))
      : 0;
    const pitch = typeof rawPitch === 'number' && Number.isFinite(rawPitch)
      ? Math.max(-0.35, Math.min(0.35, Number(rawPitch.toFixed(3))))
      : 0;
    ws.serializeAttachment({ ...att, lookYaw: yaw, lookPitch: pitch } satisfies WsAttachment);
    const json = JSON.stringify({ type: 'look:update', playerId: att.playerId, yaw, pitch });
    for (const sock of this.ctx.getWebSockets()) {
      if (sock === ws) continue;
      if (!this.getAttachment(sock)) continue;
      try {
        sock.send(json);
      } catch {
        // ignore closed sockets
      }
    }
  }

  private collectLookStates(): Array<{ playerId: string; yaw: number; pitch: number }> {
    const out: Array<{ playerId: string; yaw: number; pitch: number }> = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (!att || att.isSpectator) continue;
      if ((att.lookYaw ?? 0) === 0 && (att.lookPitch ?? 0) === 0) continue;
      out.push({ playerId: att.playerId, yaw: att.lookYaw ?? 0, pitch: att.lookPitch ?? 0 });
    }
    return out;
  }

  private handleRtcSignal(
    room: StoredRoom,
    sender: WsAttachment,
    toPlayerId: string,
    signal: { sdp?: { type: string; sdp: string }; candidate?: Record<string, unknown> | null }
  ): void {
    if (!toPlayerId || toPlayerId === sender.playerId) return;
    const target = room.players[toPlayerId];
    if (!target || !target.connected || target.left) return;
    if (!signal || typeof signal !== 'object') return;
    // Server stamps fromPlayerId authoritatively
    this.sendToPlayer(toPlayerId, {
      type: 'rtc:signal',
      fromPlayerId: sender.playerId,
      signal,
    });
  }

  private collectVoiceStates(): Array<{ playerId: string; active: boolean; muted: boolean }> {
    const out: Array<{ playerId: string; active: boolean; muted: boolean }> = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (!att || att.isSpectator || !att.voiceActive) continue;
      out.push({ playerId: att.playerId, active: true, muted: Boolean(att.voiceMuted) });
    }
    return out;
  }

  private broadcastVoiceRoster(): void {
    this.broadcastAll({ type: 'voice:roster', voiceStates: this.collectVoiceStates() });
  }

  private countSpectators(): number {
    let n = 0;
    for (const ws of this.ctx.getWebSockets()) {
      if (this.getAttachment(ws)?.isSpectator) n += 1;
    }
    return n;
  }

  // ── Snapshots & Privacy-Safe Broadcasts ──────────────────

  private countActiveSeats(room: StoredRoom): number {
    const now = Date.now();
    return Object.values(room.players).filter(p => {
      if (p.left) return false;
      if (p.connected) return true;
      return p.disconnectedAt !== null && now - p.disconnectedAt < GAME_CONSTANTS.INACTIVE_SEAT_GRACE_MS;
    }).length;
  }

  private buildPrivateFinance(room: StoredRoom, player: PlayerState) {
    return {
      balance: player.balance,
      debt: player.debt,
      creditReceived: player.totalCreditReceived,
      creditRepaid: player.totalDebtRepaid,
      creditLimit: room.config.creditLimit,
      totalWagered: player.totalWagered,
      totalEarnings: player.totalEarnings,
      bets: room.bets[player.id] ?? {},
      notes: room.notes[player.id] ?? [],
      lastRoundNotes: player.lastRoundNotes ?? [],
      lastPayout: room.phase === 'PAYOUT' ? (room.payouts?.[player.id] ?? null) : null,
    };
  }

  private buildFinalDisclosure(room: StoredRoom): FinalDisclosure {
    return {
      leaderboard: buildLeaderboard(room.players, room.config.startingCoins),
      highlights: buildMatchHighlights(room.history),
      mixedNotesByRegion: buildDisclosedMixedNotes(room.matchNotesArchive, room.disclosureSeed),
    };
  }

  private buildSnapshot(room: StoredRoom, forPlayerId: string, now: number, isSpectator = false): RoomSnapshot {
    const player = isSpectator ? undefined : room.players[forPlayerId];
    const host = room.players[room.hostId];
    const hostCanBeClaimedAt =
      host && !host.connected && host.disconnectedAt !== null
        ? host.disconnectedAt + GAME_CONSTANTS.HOST_CLAIM_GRACE_MS
        : null;

    // Anti-spoiler: diceResults and revealedRoundSeed are held back until PAYOUT
    const showCurrentRoll = room.phase === 'PAYOUT';
    // Strip private win info from round history during active play
    const publicHistory: PublicRoundHistoryEntry[] = room.history.map(h => ({
      round: h.round,
      timestamp: h.timestamp,
      results: h.results,
      counts: h.counts,
      allUnique: h.allUnique,
      commitHash: h.commitHash ?? null,
      revealedSeed: h.revealedSeed ?? null,
    }));

    return {
      code: room.code,
      config: room.config,
      hostId: room.hostId,
      phase: room.phase,
      round: room.round,
      serverNow: now,
      matchStartedAt: room.matchStartedAt,
      matchEndsAt: room.matchEndsAt,
      phaseStartedAt: room.phaseStartedAt,
      phaseEndsAt: room.phaseEndsAt,
      rollStartedAt: room.rollStartedAt,
      isFinalRound: room.isFinalRound,
      endReason: room.endReason,
      isSpectator,
      spectatorCount: this.countSpectators(),
      voiceStates: this.collectVoiceStates(),
      lookStates: this.collectLookStates(),
      rematchVoteIds: room.rematchVoteIds ?? [],
      rematchEndsAt: room.rematchEndsAt ?? null,
      players: toPublicPlayers(room.players, room.hostId, room.readyPlayerIds),
      readyPlayerIds: room.readyPlayerIds,
      myPlayerId: isSpectator ? '' : forPlayerId,
      myFinance: player
        ? this.buildPrivateFinance(room, player)
        : {
            balance: 0,
            debt: 0,
            creditReceived: 0,
            creditRepaid: 0,
            creditLimit: room.config.creditLimit,
            totalWagered: 0,
            totalEarnings: 0,
            bets: {},
            notes: [],
            lastRoundNotes: [],
            lastPayout: null,
          },
      tableNotes: this.buildAnonymousTableNotes(room),
      roundCommitHash: room.currentRoundCommit,
      revealedRoundSeed: showCurrentRoll ? room.revealedRoundSeed : null,
      diceResults: showCurrentRoll ? room.diceResults : room.lastResults,
      diceCounts: showCurrentRoll ? room.diceCounts : room.lastCounts,
      allUnique: showCurrentRoll ? room.allUnique : (room.history[room.history.length - 1]?.allUnique ?? false),
      history: publicHistory,
      chat: room.chat,
      hostCanBeClaimedAt,
      finalDisclosure: room.phase === 'ENDED' ? this.buildFinalDisclosure(room) : null,
      durations: {
        lockedMs: GAME_CONSTANTS.LOCKED_MS,
        rollingMs: GAME_CONSTANTS.ROLLING_MS,
        payoutMs: GAME_CONSTANTS.PAYOUT_MS,
      },
    };
  }

  /** Anonymous physical notes placed on the board (zero owner/balance/debt exposure). */
  private buildAnonymousTableNotes(room: StoredRoom) {
    const cellLayer: Record<number, number> = {};
    const flat: Array<{
      id: string;
      number: DieValue;
      denomination: Denomination;
      offsetX: number;
      offsetZ: number;
      rotation: number;
      layer: number;
    }> = [];
    for (const notes of Object.values(room.notes)) {
      for (const n of notes) {
        const layer = cellLayer[n.number] || 0;
        cellLayer[n.number] = layer + 1;
        flat.push({
          id: n.id,
          number: n.number,
          denomination: n.denomination,
          offsetX: n.offsetX,
          offsetZ: n.offsetZ,
          rotation: n.rotation,
          layer,
        });
      }
    }
    flat.sort((a, b) => a.number - b.number || a.layer - b.layer || a.id.localeCompare(b.id));
    return flat;
  }

  private broadcastTableNotes(room: StoredRoom): void {
    this.broadcastAll({
      type: 'table:notes',
      tableNotes: this.buildAnonymousTableNotes(room),
    });
  }

  private sendPrivateFinance(room: StoredRoom, player: PlayerState): void {
    this.sendToPlayer(player.id, {
      type: 'finance:update',
      myFinance: this.buildPrivateFinance(room, player),
    });
  }

  private broadcastReadyState(room: StoredRoom): void {
    this.broadcastAll({
      type: 'ready:update',
      readyPlayerIds: room.readyPlayerIds,
      players: toPublicPlayers(room.players, room.hostId, room.readyPlayerIds),
    });
  }

  private broadcastSnapshots(room: StoredRoom, now: number): void {
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (!att) continue;
      if (!att.isSpectator && !room.players[att.playerId]) continue;
      this.sendWs(ws, {
        type: 'room:state',
        state: this.buildSnapshot(room, att.playerId, now, Boolean(att.isSpectator)),
      });
    }
  }

  private broadcastRosterUpdate(room: StoredRoom, now: number, excludePlayerId?: string): void {
    const host = room.players[room.hostId];
    const hostCanBeClaimedAt =
      host && !host.connected && host.disconnectedAt !== null
        ? host.disconnectedAt + GAME_CONSTANTS.HOST_CLAIM_GRACE_MS
        : null;
    const publicPlayers = toPublicPlayers(room.players, room.hostId, room.readyPlayerIds);
    const lastChat = room.chat[room.chat.length - 1] ?? null;
    const spectatorCount = this.countSpectators();

    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (!att) continue;
      if (!att.isSpectator && !room.players[att.playerId]) continue;
      if (excludePlayerId && att.playerId === excludePlayerId) continue;
      this.sendWs(ws, {
        type: 'roster:update',
        serverNow: now,
        hostId: room.hostId,
        hostCanBeClaimedAt,
        players: publicPlayers,
        readyPlayerIds: room.readyPlayerIds,
        spectatorCount,
        systemMessage: lastChat?.system ? lastChat : null,
      });
    }
  }

  private broadcastAll(data: unknown): void {
    const json = JSON.stringify(data);
    for (const ws of this.ctx.getWebSockets()) {
      if (!this.getAttachment(ws)) continue;
      try {
        ws.send(json);
      } catch {
        // ignore closed sockets
      }
    }
  }

  private sendToPlayer(playerId: string, data: unknown): void {
    const json = JSON.stringify(data);
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (att?.playerId === playerId) {
        try {
          ws.send(json);
        } catch {
          // ignore
        }
      }
    }
  }

  private sendWs(ws: WebSocket, data: unknown): void {
    try {
      ws.send(JSON.stringify(data));
    } catch {
      // ignore closed socket
    }
  }

  private getAttachment(ws: WebSocket): WsAttachment | null {
    try {
      const raw = ws.deserializeAttachment() as WsAttachment | null;
      if (raw && typeof raw.playerId === 'string' && typeof raw.tokenHash === 'string') {
        return raw;
      }
      return null;
    } catch {
      return null;
    }
  }
}
