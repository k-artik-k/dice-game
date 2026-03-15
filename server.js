const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const QRCode = require('qrcode');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.set('trust proxy', true);
app.use(express.static(path.join(__dirname, 'public')));

// ── Constants ──────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 10;
const STARTING_COINS = 1000;
const BET_INCREMENT = 100;
const BETTING_DURATION = 20000; // 20 seconds
const MATCH_DURATION = 30 * 60 * 1000; // 30 minutes
const DICE_COUNT = 6;
const REVEAL_DURATION = 6000; // dice animation time
const PAYOUT_DISPLAY_DURATION = 4000;
const RECONNECT_GRACE = 60000; // 60s
const MIN_MATCHES_FOR_PAYOUT = 2; // single appearances do not pay

const CHIP_COLORS = [
  '#8B5CF6', // violet
  '#06B6D4', // cyan
  '#84CC16', // lime
  '#F97316', // orange
  '#EAB308', // gold
  '#14B8A6', // teal
  '#EC4899', // pink
  '#D946EF', // magenta
  '#6366F1', // indigo
  '#3B82F6', // blue
];

const ADJECTIVES = ['Lucky','Silent','Neon','Rapid','Bold','Mystic','Bright','Swift','Noble','Fierce','Happy','Cosmic','Royal','Storm','Iron','Shadow','Golden','Crystal','Blaze','Thunder'];
const NOUNS = ['Tiger','Banana','Fox','Eagle','Cobra','Falcon','Dragon','Panda','Wolf','Hawk','Lion','Bear','Shark','Flame','Star','Moon','Rider','Phoenix','Viper','Bolt'];

// ── Room State ─────────────────────────────────────────────
const rooms = new Map();
const sessionToPlayer = new Map(); // sessionToken -> { roomId, playerId }

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[crypto.randomInt(chars.length)];
  return code;
}

function generateRandomName() {
  const adj = ADJECTIVES[crypto.randomInt(ADJECTIVES.length)];
  const noun = NOUNS[crypto.randomInt(NOUNS.length)];
  const num = crypto.randomInt(100, 999);
  return `${adj}${noun}${num}`;
}

function rollDice() {
  const results = [];
  for (let i = 0; i < DICE_COUNT; i++) {
    results.push(crypto.randomInt(1, 7));
  }
  return results;
}

function countDice(results) {
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
  for (const d of results) counts[d]++;
  return counts;
}

function isAllUnique(results) {
  return new Set(results).size === 6;
}

function getAvailableColor(room) {
  const usedColors = new Set(Object.values(room.players).map(p => p.color));
  return CHIP_COLORS.find(c => !usedColors.has(c)) || CHIP_COLORS[0];
}

function createRoom() {
  let code = generateRoomCode();
  while (rooms.has(code)) code = generateRoomCode();

  const room = {
    code,
    players: {},        // playerId -> player state
    bets: {},           // playerId -> { [number]: amount }
    round: 0,
    phase: 'WAITING',   // WAITING | BETTING | LOCKED | ROLLING | PAYOUT
    diceResults: null,
    diceCounts: null,
    chat: [],
    createdAt: Date.now(),
    matchStart: null,
    matchEnd: null,
    timers: {},
    lastResults: null,
    lastCounts: null,
    payouts: null,
    phaseStartedAt: null,
    phaseEndsAt: null,
  };

  rooms.set(code, room);
  return room;
}

function getPublicPlayerData(player) {
  return {
    id: player.id,
    name: player.name,
    color: player.color,
    connected: player.connected,
  };
}

function getRoomState(room, playerId) {
  const players = {};
  for (const [id, p] of Object.entries(room.players)) {
    players[id] = getPublicPlayerData(p);
  }

  const elapsed = room.matchStart ? Date.now() - room.matchStart : 0;
  const remaining = room.matchStart ? Math.max(0, MATCH_DURATION - elapsed) : MATCH_DURATION;
  const phaseTimeRemaining = room.phaseEndsAt ? Math.max(0, room.phaseEndsAt - Date.now()) : 0;
  const activeResults = room.phase === 'ROLLING' || room.phase === 'PAYOUT'
    ? room.diceResults
    : room.lastResults;
  const activeCounts = room.phase === 'ROLLING' || room.phase === 'PAYOUT'
    ? room.diceCounts
    : room.lastCounts;

  return {
    code: room.code,
    players,
    bets: room.bets,
    round: room.round,
    phase: room.phase,
    diceResults: activeResults,
    diceCounts: activeCounts,
    payouts: room.payouts,
    myBalance: room.players[playerId]?.balance ?? 0,
    matchRemaining: remaining,
    matchDuration: MATCH_DURATION,
    bettingDuration: BETTING_DURATION,
    phaseTimeRemaining,
  };
}

function broadcastRoomState(room) {
  for (const [id, player] of Object.entries(room.players)) {
    if (player.socketId) {
      io.to(player.socketId).emit('room:state', getRoomState(room, id));
    }
  }
}

function broadcastBalances(room) {
  for (const [id, player] of Object.entries(room.players)) {
    if (player.socketId) {
      io.to(player.socketId).emit('balance:update', { balance: player.balance });
    }
  }
}

function broadcastToRoom(room, event, data) {
  for (const player of Object.values(room.players)) {
    if (player.socketId) {
      io.to(player.socketId).emit(event, data);
    }
  }
}

// ── Game Loop ──────────────────────────────────────────────
function startMatch(room) {
  room.matchStart = Date.now();
  room.matchEnd = room.matchStart + MATCH_DURATION;

  // Master match timer
  room.timers.match = setTimeout(() => endMatch(room, 'time'), MATCH_DURATION);

  startBettingPhase(room);
}

function startBettingPhase(room) {
  room.round++;
  room.phase = 'BETTING';
  room.bets = {};
  room.payouts = null;
  room.phaseStartedAt = Date.now();
  room.phaseEndsAt = room.phaseStartedAt + BETTING_DURATION;

  broadcastToRoom(room, 'phase:betting', {
    round: room.round,
    duration: BETTING_DURATION,
    lastResults: room.lastResults,
    lastCounts: room.lastCounts,
  });
  broadcastRoomState(room);

  room.timers.betting = setTimeout(() => lockBets(room), BETTING_DURATION);
}

function lockBets(room) {
  room.phase = 'LOCKED';
  room.phaseStartedAt = Date.now();
  room.phaseEndsAt = room.phaseStartedAt + 1000;
  broadcastToRoom(room, 'phase:locked', {});

  // Short pause before rolling
  room.timers.lockPause = setTimeout(() => startDiceRoll(room), 1000);
}

function startDiceRoll(room) {
  room.phase = 'ROLLING';
  room.phaseStartedAt = Date.now();
  room.phaseEndsAt = room.phaseStartedAt + REVEAL_DURATION;
  const results = rollDice();
  const counts = countDice(results);
  room.diceResults = results;
  room.diceCounts = counts;
  room.lastResults = results;
  room.lastCounts = counts;

  broadcastToRoom(room, 'phase:rolling', {
    results,
    counts,
    duration: REVEAL_DURATION,
  });

  room.timers.reveal = setTimeout(() => calculatePayouts(room, results, counts), REVEAL_DURATION);
}

function calculatePayouts(room, results, counts) {
  room.phase = 'PAYOUT';
  room.phaseStartedAt = Date.now();
  room.phaseEndsAt = room.phaseStartedAt + PAYOUT_DISPLAY_DURATION;
  const allUnique = isAllUnique(results);
  const payouts = {}; // playerId -> { winnings, credited, details }

  for (const [playerId, playerBets] of Object.entries(room.bets)) {
    const player = room.players[playerId];
    if (!player) continue;

    let totalWin = 0;
    let totalCredit = 0;
    const details = [];

    for (const [numStr, amount] of Object.entries(playerBets)) {
      const num = parseInt(numStr, 10);
      if (allUnique) {
        // House discard — all bets lost
        details.push({ number: num, bet: amount, count: 0, payout: -amount, credit: 0 });
        totalWin -= amount;
      } else {
        const count = counts[num] || 0;
        if (count >= MIN_MATCHES_FOR_PAYOUT) {
          const winAmount = amount * count;
          const credit = winAmount;
          details.push({ number: num, bet: amount, count, payout: winAmount, credit });
          totalWin += winAmount - amount;
          totalCredit += credit;
        } else {
          details.push({ number: num, bet: amount, count: 0, payout: -amount, credit: 0 });
          totalWin -= amount;
        }
      }
    }

    player.balance += totalCredit;
    payouts[playerId] = { winnings: totalWin, credited: totalCredit, details };
  }

  room.payouts = payouts;

  broadcastToRoom(room, 'phase:payout', {
    payouts,
    allUnique,
    results,
    counts,
  });
  broadcastBalances(room);

  // Check match timer
  const elapsed = Date.now() - room.matchStart;
  if (elapsed >= MATCH_DURATION) {
    endMatch(room, 'time');
  } else {
    room.timers.nextRound = setTimeout(() => startBettingPhase(room), PAYOUT_DISPLAY_DURATION);
  }
}

function endMatch(room, reason) {
  clearAllTimers(room);
  room.phase = 'ENDED';
  room.phaseStartedAt = Date.now();
  room.phaseEndsAt = room.phaseStartedAt;

  // Rank players by balance
  const leaderboard = Object.values(room.players)
    .map(p => ({ id: p.id, name: p.name, color: p.color, balance: p.balance }))
    .sort((a, b) => b.balance - a.balance);

  broadcastToRoom(room, 'game:ended', { reason, leaderboard });

  // Clean up room after a delay
  setTimeout(() => {
    for (const player of Object.values(room.players)) {
      if (player.sessionToken) sessionToPlayer.delete(player.sessionToken);
    }
    rooms.delete(room.code);
  }, 60000);
}

function clearAllTimers(room) {
  for (const key of Object.keys(room.timers)) {
    clearTimeout(room.timers[key]);
  }
  room.timers = {};
}

function checkSoloWin(room) {
  const connectedPlayers = Object.values(room.players).filter(p => p.connected);
  if (connectedPlayers.length <= 1 && Object.keys(room.players).length > 1 && room.matchStart) {
    endMatch(room, connectedPlayers.length === 1 ? 'solo' : 'empty');
  }
}

// ── QR Code Endpoint ───────────────────────────────────────
app.get('/api/qr/:roomCode', async (req, res) => {
  try {
    const url = `${req.protocol}://${req.get('host')}/?room=${req.params.roomCode}`;
    const qr = await QRCode.toDataURL(url, { width: 256, margin: 1 });
    res.json({ qr, url });
  } catch (e) {
    res.status(500).json({ error: 'QR generation failed' });
  }
});

// ── Socket.IO ──────────────────────────────────────────────
io.on('connection', (socket) => {
  let currentRoom = null;
  let currentPlayerId = null;

  // Create room
  socket.on('room:create', ({ name, sessionToken }) => {
    const room = createRoom();
    const playerId = uuidv4();
    const playerName = name?.trim() || generateRandomName();
    const token = sessionToken || uuidv4();

    const player = {
      id: playerId,
      socketId: socket.id,
      name: playerName,
      color: getAvailableColor(room),
      balance: STARTING_COINS,
      connected: true,
      sessionToken: token,
      lastChat: 0,
    };

    room.players[playerId] = player;
    currentRoom = room;
    currentPlayerId = playerId;
    sessionToPlayer.set(token, { roomId: room.code, playerId });

    socket.emit('room:created', {
      code: room.code,
      playerId,
      sessionToken: token,
      state: getRoomState(room, playerId),
    });

    // Auto-start match
    startMatch(room);
  });

  // Join room
  socket.on('room:join', ({ code, name, sessionToken }) => {
    const normalizedCode = code?.toUpperCase();
    const room = rooms.get(normalizedCode);
    if (!room) {
      socket.emit('error:room', { message: 'Room not found' });
      return;
    }

    if (room.phase === 'ENDED') {
      socket.emit('error:room', { message: 'Game has ended' });
      return;
    }

    // Check if reconnecting
    if (sessionToken && sessionToPlayer.has(sessionToken)) {
      const { roomId, playerId } = sessionToPlayer.get(sessionToken);
      if (roomId === normalizedCode && room.players[playerId]) {
        const player = room.players[playerId];
        player.socketId = socket.id;
        player.connected = true;
        currentRoom = room;
        currentPlayerId = playerId;

        clearTimeout(player.disconnectTimer);

        socket.emit('room:joined', {
          code: room.code,
          playerId,
          sessionToken,
          state: getRoomState(room, playerId),
          reconnected: true,
        });

        broadcastToRoom(room, 'player:reconnected', {
          player: getPublicPlayerData(player),
        });
        return;
      }
    }

    // New player join
    const connectedCount = Object.values(room.players).filter(p => p.connected).length;
    if (connectedCount >= MAX_PLAYERS) {
      socket.emit('error:room', { message: 'Room is full (max 10 players)' });
      return;
    }

    const playerId = uuidv4();
    const playerName = name?.trim() || generateRandomName();
    const token = sessionToken || uuidv4();

    const player = {
      id: playerId,
      socketId: socket.id,
      name: playerName,
      color: getAvailableColor(room),
      balance: STARTING_COINS,
      connected: true,
      sessionToken: token,
      lastChat: 0,
    };

    room.players[playerId] = player;
    currentRoom = room;
    currentPlayerId = playerId;
    sessionToPlayer.set(token, { roomId: room.code, playerId });

    socket.emit('room:joined', {
      code: room.code,
      playerId,
      sessionToken: token,
      state: getRoomState(room, playerId),
      reconnected: false,
    });

    broadcastToRoom(room, 'player:joined', {
      player: getPublicPlayerData(player),
    });
  });

  // Place bet
  socket.on('bet:place', ({ number, amount }) => {
    if (!currentRoom || !currentPlayerId) return;
    const room = currentRoom;
    const player = room.players[currentPlayerId];
    if (!player) return;

    if (room.phase !== 'BETTING') {
      socket.emit('error:bet', { message: 'Betting is closed' });
      return;
    }

    const num = parseInt(number, 10);
    const wager = parseInt(amount, 10);
    if (num < 1 || num > 6) return;
    if (!wager || wager % BET_INCREMENT !== 0 || wager < BET_INCREMENT) return;
    // Initialize bets
    if (!room.bets[currentPlayerId]) room.bets[currentPlayerId] = {};
    const currentBet = room.bets[currentPlayerId][num] || 0;
    room.bets[currentPlayerId][num] = currentBet + wager;
    player.balance -= wager;

    socket.emit('balance:update', { balance: player.balance });

    broadcastToRoom(room, 'bet:placed', {
      playerId: currentPlayerId,
      playerName: player.name,
      playerColor: player.color,
      number: num,
      amount: room.bets[currentPlayerId][num],
      totalBet: wager,
    });
  });

  // Remove bet
  socket.on('bet:remove', ({ number }) => {
    if (!currentRoom || !currentPlayerId) return;
    const room = currentRoom;
    if (room.phase !== 'BETTING') return;

    const num = parseInt(number, 10);
    if (room.bets[currentPlayerId] && room.bets[currentPlayerId][num]) {
      const refund = room.bets[currentPlayerId][num];
      delete room.bets[currentPlayerId][num];
      const player = room.players[currentPlayerId];
      if (player) {
        player.balance += refund;
        socket.emit('balance:update', { balance: player.balance });
      }
      if (Object.keys(room.bets[currentPlayerId]).length === 0) {
        delete room.bets[currentPlayerId];
      }
    }

    broadcastToRoom(room, 'bet:removed', {
      playerId: currentPlayerId,
      number: num,
    });
  });

  // Chat
  socket.on('chat:message', ({ text }) => {
    if (!currentRoom || !currentPlayerId) return;
    const room = currentRoom;
    const player = room.players[currentPlayerId];
    if (!player) return;

    // Spam protection
    const now = Date.now();
    if (now - player.lastChat < 1500) {
      socket.emit('error:chat', { message: 'Please wait before sending another message' });
      return;
    }

    const cleanText = String(text || '').trim().slice(0, 200);
    if (!cleanText) return;

    player.lastChat = now;

    const msg = {
      id: uuidv4(),
      playerId: currentPlayerId,
      name: player.name,
      color: player.color,
      text: cleanText,
      timestamp: now,
    };

    room.chat.push(msg);
    if (room.chat.length > 100) room.chat.shift();

    broadcastToRoom(room, 'chat:message', msg);
  });

  // Disconnect
  socket.on('disconnect', () => {
    if (!currentRoom || !currentPlayerId) return;
    const room = currentRoom;
    const player = room.players[currentPlayerId];
    if (!player) return;

    player.connected = false;
    player.socketId = null;

    broadcastToRoom(room, 'player:disconnected', {
      playerId: currentPlayerId,
      playerName: player.name,
    });

    // Grace period
    player.disconnectTimer = setTimeout(() => {
      if (!player.connected) {
        // Mark as permanently gone
        broadcastToRoom(room, 'player:left', {
          playerId: currentPlayerId,
          playerName: player.name,
        });
        checkSoloWin(room);
      }
    }, RECONNECT_GRACE);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\nDice Game is live on port ${PORT}\n`);
});
