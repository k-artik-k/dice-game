import { DurableObject } from 'cloudflare:workers';
import {
  GAME_CONSTANTS,
  type ChatMessage,
  type ClientMessage,
  type Env,
  type PlayerState,
  type RoomConfig,
  type RoomSnapshot,
  type RoomSummary,
  type StoredRoom,
  type WsAttachment,
} from './types.ts';
import {
  buildLeaderboard,
  buildMatchHighlights,
  calculateRoundPayouts,
  countDice,
  isAllUnique,
  isValidBetAmount,
  isValidDieNumber,
  normalizeRoomCode,
  pickAvailableColor,
  rollDice,
  sanitizeChatText,
  sanitizeConfig,
  sanitizeName,
  sha256Hex,
  sumBets,
  toPublicPlayers,
} from './rules.ts';

const STORAGE_KEY = 'room';

export class GameRoom extends DurableObject<Env> {
  private room: StoredRoom | null = null;
  private loaded = false;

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

  private async destroyRoom(): Promise<void> {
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
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Internal: initialize a newly created room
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
        config?: Partial<RoomConfig>;
        hostToken?: string;
      };
      const code = normalizeRoomCode(body.code);
      const hostToken = body.hostToken;
      if (!code || !hostToken || typeof hostToken !== 'string' || hostToken.trim().length < 16) {
        return Response.json({ error: 'INVALID_INIT' }, { status: 400 });
      }

      const now = Date.now();
      const config = sanitizeConfig(body.config);
      const hostTokenHash = await sha256Hex(hostToken.trim().slice(0, 128));

      this.room = {
        code,
        version: 1,
        config,
        hostId: '',
        hostTokenHash,
        creatorJoined: false,
        phase: 'LOBBY',
        round: 0,
        createdAt: now,
        matchStartedAt: null,
        matchEndsAt: null,
        phaseStartedAt: now,
        phaseEndsAt: null,
        rollStartedAt: null,
        isFinalRound: false,
        emptyRounds: 0,
        endReason: null,
        players: {},
        bets: {},
        readyPlayerIds: [],
        diceResults: null,
        diceCounts: null,
        allUnique: false,
        lastResults: null,
        lastCounts: null,
        payouts: null,
        history: [],
        chat: [],
        expiresAt: now + GAME_CONSTANTS.LOBBY_TTL_MS,
      };
      this.loaded = true;
      await this.save();
      await this.ctx.storage.setAlarm(this.room.expiresAt);

      return Response.json({ ok: true, code, config });
    }

    // Internal: summary check
    if (request.method === 'GET' && url.pathname === '/summary') {
      const room = await this.ensureLoaded();
      if (!room) {
        const summary: RoomSummary = { exists: false, code: url.searchParams.get('code') || '' };
        return Response.json(summary, { status: 404 });
      }
      const activeCount = this.countActiveSeats(room);
      const summary: RoomSummary = {
        exists: true,
        code: room.code,
        phase: room.phase,
        playerCount: activeCount,
        maxPlayers: GAME_CONSTANTS.MAX_PLAYERS,
        config: room.config,
      };
      return Response.json(summary);
    }

    // WebSocket upgrade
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
    if (message.length > 4096) {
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

    const room = await this.ensureLoaded();
    if (!room) {
      this.sendWs(ws, { type: 'error', code: 'ROOM_NOT_FOUND', message: 'This room no longer exists.' });
      try {
        ws.close(4004, 'Room not found');
      } catch {
        // ignore
      }
      return;
    }

    if (payload.type === 'auth') {
      const existingAtt = this.getAttachment(ws);
      if (existingAtt) {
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

    const player = room.players[attachment.playerId];
    if (!player || player.tokenHash !== attachment.tokenHash) {
      this.sendWs(ws, { type: 'error', code: 'UNAUTHORIZED', message: 'Invalid session.' });
      return;
    }

    switch (payload.type) {
      case 'room:config':
        await this.handleUpdateConfig(room, player, payload.config);
        break;
      case 'match:start':
        await this.handleStartMatch(room, player);
        break;
      case 'match:rematch':
        await this.handleRematch(room, player);
        break;
      case 'host:claim':
        await this.handleClaimHost(room, player);
        break;
      case 'room:leave':
        await this.handleLeave(ws, room, player);
        break;
      case 'bet:place':
        await this.handlePlaceBet(room, player, payload.number, payload.amount);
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
      case 'round:ready':
        await this.handleReadyToggle(room, player, Boolean(payload.ready));
        break;
      case 'chat:send':
        await this.handleChat(room, player, payload.text);
        break;
      default:
        break;
    }
  }

  async webSocketClose(ws: WebSocket, _code: number, _reason: string, _wasClean: boolean): Promise<void> {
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
      if (now >= room.expiresAt) {
        await this.destroyRoom();
      } else {
        await this.ctx.storage.setAlarm(room.expiresAt);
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

  // ── Auth & Presence ──────────────────────────────────────

  private async handleAuth(
    ws: WebSocket,
    room: StoredRoom,
    payload: { name?: string; sessionToken?: string }
  ): Promise<void> {
    const now = Date.now();
    const rawToken =
      typeof payload.sessionToken === 'string' && payload.sessionToken.trim().length >= 16
        ? payload.sessionToken.trim().slice(0, 128)
        : crypto.randomUUID();
    const tokenHash = await sha256Hex(rawToken);

    // Check existing player reconnect
    const existing = Object.values(room.players).find(p => p.tokenHash === tokenHash);
    if (existing) {
      if (existing.left && this.countActiveSeats(room) >= GAME_CONSTANTS.MAX_PLAYERS) {
        this.sendWs(ws, {
          type: 'error',
          code: 'ROOM_FULL',
          message: `Room is full (max ${GAME_CONSTANTS.MAX_PLAYERS} players).`,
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
        existing.name = sanitizeName(payload.name, existing.name);
      }

      // Attach before closing superseded sockets so close handler sees the new live socket
      const attachment: WsAttachment = { playerId: existing.id, tokenHash };
      ws.serializeAttachment(attachment);

      for (const oldWs of this.ctx.getWebSockets()) {
        if (oldWs === ws) continue;
        const att = this.getAttachment(oldWs);
        if (att && att.playerId === existing.id) {
          this.sendWs(oldWs, {
            type: 'session:replaced',
            message: 'Opened in another tab or window.',
          });
          try {
            oldWs.close(4001, 'Session replaced');
          } catch {
            // ignore
          }
        }
      }

      // Only restore host when host slot is empty (never override intentional host transfer)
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
        this.addSystemChat(room, `${existing.name} reconnected`);
        await this.save();
        this.broadcastRosterUpdate(room, now);
      }
      return;
    }

    // New player join
    if (room.phase === 'ENDED') {
      this.sendWs(ws, {
        type: 'error',
        code: 'ROOM_ENDED',
        message: 'This match has already ended.',
      });
      try {
        ws.close(4003, 'Room ended');
      } catch {
        // ignore
      }
      return;
    }

    const activeSeats = this.countActiveSeats(room);
    if (activeSeats >= GAME_CONSTANTS.MAX_PLAYERS) {
      this.sendWs(ws, {
        type: 'error',
        code: 'ROOM_FULL',
        message: `Room is full (max ${GAME_CONSTANTS.MAX_PLAYERS} players).`,
      });
      try {
        ws.close(4002, 'Room full');
      } catch {
        // ignore
      }
      return;
    }

    const playerId = crypto.randomUUID();
    const isFirstCreatorJoin = !room.creatorJoined && tokenHash === room.hostTokenHash;
    if (isFirstCreatorJoin) {
      room.creatorJoined = true;
    }
    const player: PlayerState = {
      id: playerId,
      tokenHash,
      name: sanitizeName(payload.name),
      color: pickAvailableColor(room.players),
      balance: room.config.startingCoins,
      connected: true,
      left: false,
      joinedAt: now,
      disconnectedAt: null,
      lastChatAt: 0,
      lastBets: {},
      totalWon: 0,
      totalLost: 0,
      roundsPlayed: 0,
      roundsWon: 0,
      bestRoundNet: 0,
      lastRoundNet: 0,
    };

    room.players[playerId] = player;
    if (isFirstCreatorJoin || !room.hostId || !room.players[room.hostId]) {
      room.hostId = playerId;
    }

    const attachment: WsAttachment = { playerId, tokenHash };
    ws.serializeAttachment(attachment);

    this.addSystemChat(room, `${player.name} joined the table`);
    await this.save();

    this.sendWs(ws, {
      type: 'room:joined',
      reconnected: false,
      sessionToken: rawToken,
      state: this.buildSnapshot(room, playerId, now),
    });

    this.broadcastRosterUpdate(room, now, playerId);
  }

  private async handleDisconnect(ws: WebSocket): Promise<void> {
    const attachment = this.getAttachment(ws);
    if (!attachment) return;

    const room = await this.ensureLoaded();
    if (!room) return;

    const player = room.players[attachment.playerId];
    if (!player) return;

    // Only mark disconnected if no other open socket belongs to this player
    const remainingOpen = this.ctx.getWebSockets().filter(sock => {
      if (sock === ws) return false;
      const att = this.getAttachment(sock);
      return att?.playerId === player.id;
    });
    if (remainingOpen.length > 0) return;

    if (!player.connected) return;
    player.connected = false;
    player.disconnectedAt = Date.now();
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);

    this.addSystemChat(room, `${player.name} disconnected`);
    await this.save();
    this.broadcastRosterUpdate(room, Date.now());

    // If remaining players are all ready during BETTING, proceed immediately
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
      room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);
    } else {
      // Refund pending unrolled bets during BETTING so leaving feels fair
      if (room.phase === 'BETTING' && room.bets[player.id]) {
        player.balance += sumBets(room.bets[player.id]);
        delete room.bets[player.id];
      }
      player.connected = false;
      player.left = true;
      player.disconnectedAt = now;
      room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);
    }

    // Transfer host immediately if leaving player was host
    if (room.hostId === player.id) {
      const nextHost = Object.values(room.players)
        .filter(p => !p.left && p.connected)
        .sort((a, b) => a.joinedAt - b.joinedAt)[0];
      if (nextHost) {
        room.hostId = nextHost.id;
        this.addSystemChat(room, `${nextHost.name} is now the host`);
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

    this.broadcastRosterUpdate(room, now);
    if (room.phase === 'BETTING') {
      await this.maybeAdvanceIfAllReady(room, now);
    }
  }

  // ── Room Controls ────────────────────────────────────────

  private async handleUpdateConfig(
    room: StoredRoom,
    player: PlayerState,
    rawConfig: Partial<RoomConfig>
  ): Promise<void> {
    if (room.phase !== 'LOBBY') {
      this.sendToPlayer(player.id, { type: 'error', code: 'LOCKED', message: 'Settings can only be changed in the lobby.' });
      return;
    }
    if (room.hostId !== player.id) {
      this.sendToPlayer(player.id, { type: 'error', code: 'NOT_HOST', message: 'Only the host can change table settings.' });
      return;
    }

    const updated = sanitizeConfig(rawConfig, room.config);
    room.config = updated;
    // Update seated players' starting balance to stay synced in lobby
    for (const p of Object.values(room.players)) {
      p.balance = updated.startingCoins;
    }
    await this.save();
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
        message: `You can claim host in ${waitSec}s if they don't reconnect.`,
      });
      return;
    }

    room.hostId = player.id;
    this.addSystemChat(room, `${player.name} took over as host`);
    await this.save();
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
    room.round = 0;
    room.history = [];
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
      p.lastBets = {};
      p.totalWon = 0;
      p.totalLost = 0;
      p.roundsPlayed = 0;
      p.roundsWon = 0;
      p.bestRoundNet = 0;
      p.lastRoundNet = 0;
    }

    this.addSystemChat(room, `Match started · ${room.config.durationMinutes} min`);
    await this.startBettingRound(room, now);
  }

  private async handleRematch(room: StoredRoom, player: PlayerState): Promise<void> {
    if (room.phase !== 'ENDED') return;
    if (room.hostId !== player.id) {
      this.sendToPlayer(player.id, { type: 'error', code: 'NOT_HOST', message: 'Only the host can return to the lobby.' });
      return;
    }

    const now = Date.now();
    room.phase = 'LOBBY';
    room.round = 0;
    room.matchStartedAt = null;
    room.matchEndsAt = null;
    room.phaseStartedAt = now;
    room.phaseEndsAt = null;
    room.rollStartedAt = null;
    room.isFinalRound = false;
    room.emptyRounds = 0;
    room.endReason = null;
    room.bets = {};
    room.readyPlayerIds = [];
    room.diceResults = null;
    room.diceCounts = null;
    room.allUnique = false;
    room.lastResults = null;
    room.lastCounts = null;
    room.payouts = null;
    room.history = [];
    room.expiresAt = now + GAME_CONSTANTS.LOBBY_TTL_MS;

    // Remove players who explicitly left or disconnected long ago
    for (const [pid, p] of Object.entries(room.players)) {
      if (p.left && !p.connected) {
        delete room.players[pid];
        continue;
      }
      p.balance = room.config.startingCoins;
      p.lastBets = {};
      p.totalWon = 0;
      p.totalLost = 0;
      p.roundsPlayed = 0;
      p.roundsWon = 0;
      p.bestRoundNet = 0;
      p.lastRoundNet = 0;
    }

    this.addSystemChat(room, 'Back in lobby for a rematch');
    await this.save();
    await this.ctx.storage.setAlarm(room.expiresAt);
    this.broadcastSnapshots(room, now);
  }

  // ── State Machine ────────────────────────────────────────

  private async startBettingRound(room: StoredRoom, now: number): Promise<void> {
    const bettingMs = room.config.bettingSeconds * 1000;
    const minFullRoundMs =
      bettingMs + GAME_CONSTANTS.LOCKED_MS + GAME_CONSTANTS.ROLLING_MS + GAME_CONSTANTS.PAYOUT_MS;
    const connectedCount = Object.values(room.players).filter(p => p.connected && !p.left).length;

    if (connectedCount === 0) {
      room.emptyRounds += 1;
    } else {
      room.emptyRounds = 0;
    }

    room.round += 1;
    room.phase = 'BETTING';
    room.phaseStartedAt = now;
    room.phaseEndsAt = now + bettingMs;
    room.rollStartedAt = null;
    room.bets = {};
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
    const results = rollDice();
    const counts = countDice(results);
    const allUnique = isAllUnique(results);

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
    const results = room.diceResults ?? rollDice();
    const { counts, allUnique, payouts, biggestWin } = calculateRoundPayouts(room.bets, room.players, results);

    for (const [playerId, playerBets] of Object.entries(room.bets)) {
      const player = room.players[playerId];
      if (!player) continue;
      const betTotal = sumBets(playerBets);
      if (betTotal <= 0) continue;
      player.lastBets = { ...playerBets };
      player.roundsPlayed += 1;

      const summary = payouts[playerId];
      if (summary) {
        player.balance += summary.credited;
        player.lastRoundNet = summary.net;
        if (summary.net > 0) {
          player.totalWon += summary.net;
          player.roundsWon += 1;
          if (summary.net > player.bestRoundNet) player.bestRoundNet = summary.net;
        } else if (summary.net < 0) {
          player.totalLost += Math.abs(summary.net);
        }
      }
    }

    // Clear lastRoundNet for players who sat out this round
    for (const [playerId, player] of Object.entries(room.players)) {
      if (!payouts[playerId]) {
        player.lastRoundNet = 0;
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
    room.endReason = reason;
    room.expiresAt = now + GAME_CONSTANTS.ENDED_TTL_MS;

    this.addSystemChat(room, reason === 'time' ? 'Time is up — Final standings!' : 'Match ended (table empty)');
    await this.save();
    await this.ctx.storage.setAlarm(room.expiresAt);
    this.broadcastSnapshots(room, now);
  }

  // ── Betting ──────────────────────────────────────────────

  private async handlePlaceBet(
    room: StoredRoom,
    player: PlayerState,
    rawNum: number,
    rawAmount: number
  ): Promise<void> {
    if (room.phase !== 'BETTING') {
      this.sendToPlayer(player.id, { type: 'error', code: 'BETTING_CLOSED', message: 'Betting is closed for this round.' });
      return;
    }
    if (!isValidDieNumber(rawNum) || !isValidBetAmount(rawAmount)) {
      this.sendToPlayer(player.id, { type: 'error', code: 'INVALID_BET', message: 'Invalid bet selection or amount.' });
      return;
    }
    if (!room.config.allowDebt && player.balance < rawAmount) {
      this.sendToPlayer(player.id, { type: 'error', code: 'INSUFFICIENT_FUNDS', message: 'Not enough coins for that chip.' });
      return;
    }

    if (!room.bets[player.id]) room.bets[player.id] = {};
    const existing = room.bets[player.id][rawNum] || 0;
    if (existing + rawAmount > GAME_CONSTANTS.MAX_BET_PER_CELL) {
      this.sendToPlayer(player.id, {
        type: 'error',
        code: 'BET_CAP',
        message: `Max bet per number is ${GAME_CONSTANTS.MAX_BET_PER_CELL.toLocaleString()}.`,
      });
      return;
    }

    room.bets[player.id][rawNum] = existing + rawAmount;
    player.balance -= rawAmount;
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);

    await this.save();
    this.broadcastBetState(room);
  }

  private async handleRemoveBet(room: StoredRoom, player: PlayerState, rawNum: number): Promise<void> {
    if (room.phase !== 'BETTING') {
      this.sendToPlayer(player.id, { type: 'error', code: 'BETTING_CLOSED', message: 'Betting is closed.' });
      return;
    }
    if (!isValidDieNumber(rawNum)) return;

    const current = room.bets[player.id]?.[rawNum] || 0;
    if (current <= 0) return;

    delete room.bets[player.id][rawNum];
    if (Object.keys(room.bets[player.id]).length === 0) {
      delete room.bets[player.id];
    }
    player.balance += current;
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);

    await this.save();
    this.broadcastBetState(room);
  }

  private async handleClearBets(room: StoredRoom, player: PlayerState): Promise<void> {
    if (room.phase !== 'BETTING') {
      this.sendToPlayer(player.id, { type: 'error', code: 'BETTING_CLOSED', message: 'Betting is closed.' });
      return;
    }
    const existing = room.bets[player.id];
    if (!existing) return;

    const refund = sumBets(existing);
    if (refund <= 0) return;

    delete room.bets[player.id];
    player.balance += refund;
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);

    await this.save();
    this.broadcastBetState(room);
  }

  private async handleRepeatBets(room: StoredRoom, player: PlayerState): Promise<void> {
    if (room.phase !== 'BETTING') {
      this.sendToPlayer(player.id, { type: 'error', code: 'BETTING_CLOSED', message: 'Betting is closed.' });
      return;
    }
    const lastEntries = Object.entries(player.lastBets || {}).filter(([, amt]) => amt > 0);
    if (lastEntries.length === 0) {
      this.sendToPlayer(player.id, { type: 'error', code: 'NO_LAST_BET', message: 'No previous round bets to repeat.' });
      return;
    }
    if (sumBets(room.bets[player.id]) > 0) {
      this.sendToPlayer(player.id, { type: 'error', code: 'CLEAR_FIRST', message: 'Clear your current bets before repeating.' });
      return;
    }

    const totalNeeded = sumBets(player.lastBets);
    if (!room.config.allowDebt && player.balance < totalNeeded) {
      this.sendToPlayer(player.id, {
        type: 'error',
        code: 'INSUFFICIENT_FUNDS',
        message: `Need ${totalNeeded.toLocaleString()} coins to repeat your last bets.`,
      });
      return;
    }

    const cloned: Record<number, number> = {};
    for (const [numStr, amt] of lastEntries) {
      const num = Number(numStr);
      if (isValidDieNumber(num) && isValidBetAmount(amt)) {
        cloned[num] = amt;
      }
    }
    if (Object.keys(cloned).length === 0) {
      this.sendToPlayer(player.id, { type: 'error', code: 'NO_LAST_BET', message: 'No previous round bets to repeat.' });
      return;
    }
    room.bets[player.id] = cloned;
    player.balance -= sumBets(cloned);
    room.readyPlayerIds = room.readyPlayerIds.filter(id => id !== player.id);

    await this.save();
    this.broadcastBetState(room);
  }

  private async handleReadyToggle(room: StoredRoom, player: PlayerState, ready: boolean): Promise<void> {
    if (room.phase !== 'BETTING') return;
    const set = new Set(room.readyPlayerIds);
    if (ready) set.add(player.id);
    else set.delete(player.id);
    room.readyPlayerIds = Array.from(set);

    await this.save();
    this.broadcastBetState(room);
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

  // ── Chat ─────────────────────────────────────────────────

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
      color: player.color,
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
      color: null,
      text,
      timestamp: Date.now(),
      system: true,
    };
    room.chat.push(msg);
    if (room.chat.length > GAME_CONSTANTS.CHAT_HISTORY_LIMIT) {
      room.chat.shift();
    }
  }

  // ── Snapshots & Broadcasts ───────────────────────────────

  private countActiveSeats(room: StoredRoom): number {
    const now = Date.now();
    return Object.values(room.players).filter(p => {
      if (p.left) return false;
      if (p.connected) return true;
      return p.disconnectedAt !== null && now - p.disconnectedAt < GAME_CONSTANTS.INACTIVE_SEAT_GRACE_MS;
    }).length;
  }

  private buildSnapshot(room: StoredRoom, forPlayerId: string, now: number): RoomSnapshot {
    const player = room.players[forPlayerId];
    const host = room.players[room.hostId];
    const hostCanBeClaimedAt =
      host && !host.connected && host.disconnectedAt !== null
        ? host.disconnectedAt + GAME_CONSTANTS.HOST_CLAIM_GRACE_MS
        : null;

    const showCurrentRoll = room.phase === 'ROLLING' || room.phase === 'PAYOUT';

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
      players: toPublicPlayers(room.players, room.bets, room.hostId, room.readyPlayerIds),
      bets: room.bets,
      readyPlayerIds: room.readyPlayerIds,
      myPlayerId: forPlayerId,
      myBalance: player?.balance ?? 0,
      myLastBets: player?.lastBets ?? {},
      diceResults: showCurrentRoll ? room.diceResults : room.lastResults,
      diceCounts: showCurrentRoll ? room.diceCounts : room.lastCounts,
      allUnique: showCurrentRoll ? room.allUnique : (room.history[room.history.length - 1]?.allUnique ?? false),
      payouts: room.phase === 'PAYOUT' ? room.payouts : null,
      history: room.history,
      chat: room.chat,
      leaderboard: buildLeaderboard(room.players, room.config.startingCoins),
      highlights: buildMatchHighlights(room.history),
      hostCanBeClaimedAt,
      durations: {
        lockedMs: GAME_CONSTANTS.LOCKED_MS,
        rollingMs: GAME_CONSTANTS.ROLLING_MS,
        payoutMs: GAME_CONSTANTS.PAYOUT_MS,
      },
    };
  }

  private broadcastSnapshots(room: StoredRoom, now: number): void {
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (!att || !room.players[att.playerId]) continue;
      this.sendWs(ws, {
        type: 'room:state',
        state: this.buildSnapshot(room, att.playerId, now),
      });
    }
  }

  private broadcastBetState(room: StoredRoom): void {
    const publicPlayers = toPublicPlayers(room.players, room.bets, room.hostId, room.readyPlayerIds);
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (!att || !room.players[att.playerId]) continue;
      this.sendWs(ws, {
        type: 'bets:update',
        bets: room.bets,
        readyPlayerIds: room.readyPlayerIds,
        players: publicPlayers,
        myBalance: room.players[att.playerId].balance,
      });
    }
  }

  private broadcastRosterUpdate(room: StoredRoom, now: number, excludePlayerId?: string): void {
    const host = room.players[room.hostId];
    const hostCanBeClaimedAt =
      host && !host.connected && host.disconnectedAt !== null
        ? host.disconnectedAt + GAME_CONSTANTS.HOST_CLAIM_GRACE_MS
        : null;
    const publicPlayers = toPublicPlayers(room.players, room.bets, room.hostId, room.readyPlayerIds);
    const lastChat = room.chat[room.chat.length - 1] ?? null;

    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (!att || !room.players[att.playerId]) continue;
      if (excludePlayerId && att.playerId === excludePlayerId) continue;
      this.sendWs(ws, {
        type: 'roster:update',
        serverNow: now,
        hostId: room.hostId,
        hostCanBeClaimedAt,
        players: publicPlayers,
        readyPlayerIds: room.readyPlayerIds,
        bets: room.bets,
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
