/* ══════════════════════════════════════════════════════════
   Roll & Stake – Client Game Logic
   ══════════════════════════════════════════════════════════ */

(() => {
'use strict';

// ── DOM ────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const $$ = sel => document.querySelectorAll(sel);

const screenLobby = $('screen-lobby');
const screenGame = $('screen-game');
const screenLB = $('screen-leaderboard');

const playerNameInput = $('player-name');
const roomCodeInput = $('room-code-input');
const btnCreate = $('btn-create');
const btnJoin = $('btn-join');
const btnRandomName = $('btn-random-name');

const balanceValue = $('balance-value');
const roundValue = $('round-value');
const hudPhase = $('hud-phase');
const bettingTimerBar = $('betting-timer-bar');
const bettingTimerFill = $('betting-timer-fill');
const bettingTimerText = $('betting-timer-text');
const matchTimerText = $('match-timer-text');
const chipSelector = $('chip-selector');

const boardCells = $$('.board-cell');
const diceArea = $('dice-area');
const payoutOverlay = $('payout-overlay');
const payoutContent = $('payout-content');
const playersBar = $('players-bar');

const chatPanel = $('chat-panel');
const chatMessages = $('chat-messages');
const chatInput = $('chat-input');
const btnChatSend = $('btn-chat-send');
const btnChatToggle = $('btn-chat-toggle');
const btnChatClose = $('btn-chat-close');
const chatUnread = $('chat-unread');

const btnShare = $('btn-share');
const shareModal = $('share-modal');
const roomCodeDisplay = $('room-code-display');
const qrContainer = $('qr-code-container');
const btnCopyLink = $('btn-copy-link');
const btnCloseModal = $('btn-close-modal');

const btnSound = $('btn-sound');
const btnThemeLobby = $('btn-theme-lobby');
const btnThemeGame = $('btn-theme-game');

const leaderboardPodium = $('leaderboard-podium');
const leaderboardList = $('leaderboard-list');
const btnPlayAgain = $('btn-play-again');
const confettiCanvas = $('confetti-canvas');

// ── State ──────────────────────────────────────────────────
let socket = null;
let myPlayerId = null;
let sessionToken = localStorage.getItem('gundata_session') || null;
let roomCode = null;
let currentPhase = 'WAITING';
let selectedChipValue = 100;
let bettingEndTime = 0;
let bettingTimer = null;
let matchEndTime = 0;
let matchTimer = null;
let soundEnabled = true;
let chatOpen = false;
let unreadCount = 0;
let myBalance = 1000;
let gameState = {};

// ── Audio (Web Audio API) ──────────────────────────────────
const AudioCtx = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;

function ensureAudio() {
  if (!audioCtx) audioCtx = new AudioCtx();
}

function playTone(freq, duration, type = 'sine', vol = 0.12) {
  if (!soundEnabled) return;
  ensureAudio();
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(vol, audioCtx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start();
  osc.stop(audioCtx.currentTime + duration);
}

function playChipSound() { playTone(900, 0.06); setTimeout(() => playTone(1300, 0.04, 'sine', 0.07), 30); }
function playDiceSound() { for (let i = 0; i < 6; i++) setTimeout(() => playTone(200 + Math.random() * 400, 0.04, 'square', 0.06), i * 70); }
function playWinSound() { playTone(523, 0.12); setTimeout(() => playTone(659, 0.12), 120); setTimeout(() => playTone(784, 0.2), 240); }
function playLossSound() { playTone(250, 0.25, 'sawtooth', 0.08); }
function playChatSound() { playTone(1000, 0.06, 'sine', 0.05); }
function playBowlSound() { for (let i = 0; i < 8; i++) setTimeout(() => playTone(150 + Math.random() * 200, 0.04, 'triangle', 0.05), i * 100); }

// ── Theme ──────────────────────────────────────────────────
let darkMode = localStorage.getItem('gundata_theme') === 'dark';

function applyTheme() {
  document.documentElement.setAttribute('data-theme', darkMode ? 'dark' : 'light');
}

function toggleTheme() {
  darkMode = !darkMode;
  localStorage.setItem('gundata_theme', darkMode ? 'dark' : 'light');
  applyTheme();
}

btnThemeLobby.addEventListener('click', toggleTheme);
btnThemeGame.addEventListener('click', toggleTheme);
applyTheme();

// ── Sound Toggle ───────────────────────────────────────────
btnSound.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  const icon = $('sound-icon');
  if (icon) icon.style.opacity = soundEnabled ? '1' : '0.4';
});

// ── Random Name ────────────────────────────────────────────
const ADJ = ['Lucky','Silent','Neon','Rapid','Bold','Mystic','Bright','Swift','Noble','Fierce','Happy','Cosmic','Royal','Storm','Iron','Shadow','Golden','Crystal','Blaze','Thunder'];
const NOUN = ['Tiger','Banana','Fox','Eagle','Cobra','Falcon','Dragon','Panda','Wolf','Hawk','Lion','Bear','Shark','Flame','Star','Moon','Rider','Phoenix','Viper','Bolt'];

function randomName() {
  return ADJ[Math.floor(Math.random()*ADJ.length)] + NOUN[Math.floor(Math.random()*NOUN.length)] + (100 + Math.floor(Math.random()*900));
}

btnRandomName.addEventListener('click', () => { playerNameInput.value = randomName(); });
if (!playerNameInput.value) playerNameInput.value = randomName();

// ── Screen Management ──────────────────────────────────────
function showScreen(screen) {
  [screenLobby, screenGame, screenLB].forEach(s => s.classList.remove('active'));
  screen.classList.add('active');
}

// ── Socket ─────────────────────────────────────────────────
function connectSocket() {
  socket = io({ transports: ['websocket', 'polling'] });

  socket.on('room:created', onRoomCreated);
  socket.on('room:joined', onRoomJoined);
  socket.on('room:state', onRoomState);
  socket.on('error:room', onError);
  socket.on('error:bet', onError);
  socket.on('error:chat', onError);

  socket.on('phase:betting', onBettingPhase);
  socket.on('phase:locked', onLockedPhase);
  socket.on('phase:rolling', onRollingPhase);
  socket.on('phase:payout', onPayoutPhase);

  socket.on('bet:placed', onBetPlaced);
  socket.on('bet:removed', onBetRemoved);

  socket.on('balance:update', ({ balance }) => {
    myBalance = balance;
    updateBalanceDisplay();
  });

  socket.on('player:joined', ({ player }) => {
    addChatSystem(player.name + ' joined the game');
    if (gameState.players) gameState.players[player.id] = player;
    renderPlayers();
  });

  socket.on('player:disconnected', ({ playerId, playerName }) => {
    addChatSystem(playerName + ' disconnected');
    if (gameState.players?.[playerId]) {
      gameState.players[playerId].connected = false;
      renderPlayers();
    }
  });

  socket.on('player:reconnected', ({ player }) => {
    addChatSystem(player.name + ' reconnected');
    if (gameState.players) gameState.players[player.id] = player;
    renderPlayers();
  });

  socket.on('player:left', ({ playerId, playerName }) => {
    addChatSystem(playerName + ' left the game');
    if (gameState.players?.[playerId]) {
      gameState.players[playerId].connected = false;
      renderPlayers();
    }
  });

  socket.on('chat:message', onChatMessage);
  socket.on('game:ended', onGameEnded);

  socket.on('disconnect', () => { addChatSystem('Connection lost. Reconnecting...'); });

  socket.on('connect', () => {
    if (roomCode && sessionToken) {
      socket.emit('room:join', { code: roomCode, sessionToken, name: playerNameInput.value });
    }
  });
}

// ── Lobby ──────────────────────────────────────────────────
btnCreate.addEventListener('click', () => {
  ensureAudio();
  if (!socket) connectSocket();
  socket.emit('room:create', { name: playerNameInput.value, sessionToken });
  btnCreate.disabled = true;
  btnCreate.textContent = 'Creating...';
});

btnJoin.addEventListener('click', () => {
  ensureAudio();
  const code = roomCodeInput.value.trim().toUpperCase();
  if (code.length < 4) return;
  if (!socket) connectSocket();
  socket.emit('room:join', { code, name: playerNameInput.value, sessionToken });
  btnJoin.disabled = true;
  btnJoin.textContent = 'Joining...';
});

const urlParams = new URLSearchParams(window.location.search);
const urlRoom = urlParams.get('room');
if (urlRoom) roomCodeInput.value = urlRoom.toUpperCase();

// ── Room Events ────────────────────────────────────────────
function onRoomCreated(data) {
  myPlayerId = data.playerId;
  sessionToken = data.sessionToken;
  roomCode = data.code;
  localStorage.setItem('gundata_session', sessionToken);
  localStorage.setItem('gundata_room', roomCode);
  enterGame(data.state);
}

function onRoomJoined(data) {
  myPlayerId = data.playerId;
  sessionToken = data.sessionToken;
  roomCode = data.code;
  localStorage.setItem('gundata_session', sessionToken);
  localStorage.setItem('gundata_room', roomCode);
  enterGame(data.state);
  if (data.reconnected) addChatSystem('Reconnected to game');
}

function enterGame(state) {
  showScreen(screenGame);
  syncGameState(state, { hydratePhase: true });

  btnCreate.disabled = false;
  btnCreate.textContent = 'Create Private Room';
  btnJoin.disabled = false;
  btnJoin.textContent = 'Join Room';
}

function onRoomState(state) {
  syncGameState(state, { hydratePhase: true });
}

function syncGameState(state, { hydratePhase = false } = {}) {
  gameState = state;
  myBalance = state.myBalance;
  updateBalanceDisplay();
  updateRound(state.round);
  renderPlayers();
  renderAllBets();
  startMatchTimer(state.matchRemaining, state.matchDuration);
  if (hydratePhase) applyPhaseSnapshot(state);
}

function onError({ message }) {
  alert(message);
  btnCreate.disabled = false;
  btnCreate.textContent = 'Create Private Room';
  btnJoin.disabled = false;
  btnJoin.textContent = 'Join Room';
}

// ── HUD ────────────────────────────────────────────────────
function updateBalanceDisplay() {
  balanceValue.textContent = myBalance.toLocaleString();
  balanceValue.classList.toggle('negative', myBalance < 0);
}

function updateRound(round) { roundValue.textContent = round; }

function updatePhase(phase) {
  currentPhase = phase;
  const labels = {
    WAITING: 'WAITING', BETTING: 'PLACE BETS', LOCKED: 'BETS LOCKED',
    ROLLING: 'ROLLING', PAYOUT: 'PAYOUT', ENDED: 'FINISHED',
  };
  hudPhase.textContent = labels[phase] || phase;
}

// ── Timers ─────────────────────────────────────────────────
function stopBettingTimer() {
  clearInterval(bettingTimer);
  bettingTimer = null;
  bettingTimerBar.classList.remove('active');
  bettingTimerFill.style.width = '0%';
  bettingTimerText.textContent = '0s';
}

function startBettingTimer(remaining, total = remaining) {
  if (!remaining || remaining <= 0) {
    stopBettingTimer();
    return;
  }
  bettingEndTime = Date.now() + remaining;
  bettingTimerBar.classList.add('active');
  clearInterval(bettingTimer);
  bettingTimer = setInterval(() => {
    const rem = Math.max(0, bettingEndTime - Date.now());
    const pct = (rem / Math.max(total, 1)) * 100;
    bettingTimerFill.style.width = pct + '%';
    bettingTimerText.textContent = Math.ceil(rem / 1000) + 's';
    if (rem <= 0) stopBettingTimer();
  }, 100);
}

function renderMatchTimer(remaining) {
  const m = Math.floor(remaining / 60000);
  const s = Math.floor((remaining % 60000) / 1000);
  matchTimerText.textContent = m + ':' + s.toString().padStart(2, '0');
}

function startMatchTimer(remaining, total = 30 * 60 * 1000) {
  matchEndTime = Date.now() + remaining;
  clearInterval(matchTimer);
  renderMatchTimer(Math.max(0, remaining));
  matchTimer = setInterval(() => {
    const rem = Math.max(0, matchEndTime - Date.now());
    renderMatchTimer(rem);
    if (rem <= 0) clearInterval(matchTimer);
  }, 1000);
}

// ── Board ──────────────────────────────────────────────────
function lockBoard() { boardCells.forEach(c => c.classList.add('locked')); }
function unlockBoard() { boardCells.forEach(c => c.classList.remove('locked')); }
function showChipSelector() { chipSelector.style.display = 'flex'; }
function hideChipSelector() { chipSelector.style.display = 'none'; }

$$('.chip-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    selectedChipValue = parseInt(btn.dataset.value, 10);
    $$('.chip-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

boardCells.forEach(cell => {
  const number = cell.dataset.number;
  if (!number) return;

  cell.addEventListener('click', () => {
    if (currentPhase !== 'BETTING') return;
    playChipSound();
    socket.emit('bet:place', { number: parseInt(number, 10), amount: selectedChipValue });
    cell.classList.add('highlight');
    setTimeout(() => cell.classList.remove('highlight'), 500);
  });

  let pressTimer;
  cell.addEventListener('touchstart', () => {
    pressTimer = setTimeout(() => { socket.emit('bet:remove', { number: parseInt(number, 10) }); }, 600);
  }, { passive: true });
  cell.addEventListener('touchend', () => clearTimeout(pressTimer));
  cell.addEventListener('touchmove', () => clearTimeout(pressTimer));

  cell.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (currentPhase !== 'BETTING') return;
    socket.emit('bet:remove', { number: parseInt(number, 10) });
  });
});

// ── Chips ──────────────────────────────────────────────────
function renderAllBets() {
  $$('.chip-stack').forEach(s => { s.innerHTML = ''; });
  if (!gameState.bets) return;
  for (const [pid, playerBets] of Object.entries(gameState.bets)) {
    const p = gameState.players?.[pid];
    if (!p) continue;
    for (const [num, amt] of Object.entries(playerBets)) {
      addChipToStack(parseInt(num, 10), p.color, amt, p.name);
    }
  }
}

function addChipToStack(number, color, amount, name) {
  const stack = document.querySelector('.chip-stack[data-number="' + number + '"]');
  if (!stack) return;
  const chip = document.createElement('div');
  chip.className = 'chip';
  chip.style.background = color;
  chip.textContent = amount;
  chip.title = name + ': ' + amount;
  stack.appendChild(chip);
}

function onBetPlaced(data) {
  if (!gameState.bets) gameState.bets = {};
  if (!gameState.bets[data.playerId]) gameState.bets[data.playerId] = {};
  gameState.bets[data.playerId][data.number] = data.amount;

  const stack = document.querySelector('.chip-stack[data-number="' + data.number + '"]');
  if (!stack) return;
  stack.innerHTML = '';
  for (const [pid, pb] of Object.entries(gameState.bets)) {
    if (pb[data.number]) {
      const p = gameState.players?.[pid];
      if (p) addChipToStack(data.number, p.color, pb[data.number], p.name);
    }
  }
}

function onBetRemoved(data) {
  if (gameState.bets?.[data.playerId]) {
    delete gameState.bets[data.playerId][data.number];
    if (!Object.keys(gameState.bets[data.playerId]).length) delete gameState.bets[data.playerId];
  }
  const stack = document.querySelector('.chip-stack[data-number="' + data.number + '"]');
  if (stack) {
    stack.innerHTML = '';
    for (const [pid, pb] of Object.entries(gameState.bets || {})) {
      if (pb[data.number]) {
        const p = gameState.players?.[pid];
        if (p) addChipToStack(data.number, p.color, pb[data.number], p.name);
      }
    }
  }
}

// ── Phases ─────────────────────────────────────────────────
function onBettingPhase(data) {
  updatePhase('BETTING');
  updateRound(data.round);
  gameState.round = data.round;
  gameState.bets = {};
  gameState.phase = 'BETTING';
  gameState.diceResults = data.lastResults || null;
  gameState.diceCounts = data.lastCounts || null;
  $$('.chip-stack').forEach(s => { s.innerHTML = ''; });
  showChipSelector();
  unlockBoard();
  renderDiceSnapshot(data.lastResults);
  startBettingTimer(data.duration, data.duration);
}

function onLockedPhase() {
  updatePhase('LOCKED');
  gameState.phase = 'LOCKED';
  lockBoard();
  hideChipSelector();
  stopBettingTimer();
}

function onRollingPhase(data) {
  updatePhase('ROLLING');
  gameState.phase = 'ROLLING';
  gameState.diceResults = data.results;
  gameState.diceCounts = data.counts;
  hideChipSelector();
  lockBoard();
  stopBettingTimer();
  clearDice();
  playBowlSound();

  // Reveal dice one by one with bounce
  data.results.forEach((val, idx) => {
    setTimeout(() => {
      const die = $('die-' + idx);
      die.querySelector('img').src = '/assets/die_' + val + '.svg';
      die.classList.add('revealed', 'bouncing');
      playDiceSound();
      setTimeout(() => die.classList.remove('bouncing'), 400);
    }, idx * 350 + 500);
  });
}

function onPayoutPhase(data) {
  updatePhase('PAYOUT');
  gameState.phase = 'PAYOUT';
  gameState.payouts = data.payouts;
  gameState.diceResults = data.results;
  gameState.diceCounts = data.counts;
  hideChipSelector();
  lockBoard();
  stopBettingTimer();
  const myPayout = data.payouts[myPlayerId];
  if (myPayout) {
    const payout = myPayout.credited || 0;
    const net = myPayout.winnings || 0;

    if (payout > 0) {
      let text = '+' + payout + ' payout';
      if (net > 0) text += ' / net +' + net;
      else if (net < 0) text += ' / net ' + net;
      else text += ' / break-even';

      showPayoutMessage(text, net < 0 ? 'loss' : 'win');
      if (net < 0) playLossSound();
      else playWinSound();
    } else if (net < 0) {
      showPayoutMessage(net + ' coins', 'loss');
      playLossSound();
    }
  }

  highlightWinningCells(data.counts);
  return;
  if (myPayout) {
    const w = myPayout.winnings;
    if (data.allUnique) {
      showPayoutMessage('House Discard — All bets lost', 'house');
      playLossSound();
    } else if (w > 0) {
      showPayoutMessage('+' + w + ' coins', 'win');
      playWinSound();
    } else if (w < 0) {
      showPayoutMessage(w + ' coins', 'loss');
      playLossSound();
    }
  } else if (data.allUnique) {
    showPayoutMessage('House Discard — 1 2 3 4 5 6', 'house');
  }

  if (!data.allUnique) highlightWinningCells(data.counts);
}

function showPayoutMessage(text, type) {
  payoutContent.textContent = text;
  payoutContent.className = type;
  payoutOverlay.style.display = 'block';
  setTimeout(() => { payoutOverlay.style.display = 'none'; }, 3500);
}

function showResults(results) {
  results.forEach((val, idx) => {
    const die = $('die-' + idx);
    die.querySelector('img').src = '/assets/die_' + val + '.svg';
    die.classList.add('revealed');
  });
}

function clearDice() {
  for (let i = 0; i < 6; i++) {
    const die = $('die-' + i);
    die.className = 'die';
    die.querySelector('img').src = '/assets/die_1.svg';
  }
}

function renderDiceSnapshot(results) {
  clearDice();
  if (Array.isArray(results) && results.length) showResults(results);
}

function highlightWinningCells(counts) {
  if (!counts) return;
  for (const [num, count] of Object.entries(counts)) {
    if (count > 0) {
      const cell = document.querySelector('.board-cell[data-number="' + num + '"]');
      if (cell) {
        cell.classList.add('highlight');
        setTimeout(() => cell.classList.remove('highlight'), 1200);
      }
    }
  }
}

function applyPhaseSnapshot(state) {
  updatePhase(state.phase);

  switch (state.phase) {
    case 'BETTING':
      showChipSelector();
      unlockBoard();
      renderDiceSnapshot(state.diceResults);
      startBettingTimer(state.phaseTimeRemaining, state.bettingDuration);
      break;
    case 'LOCKED':
      hideChipSelector();
      lockBoard();
      stopBettingTimer();
      renderDiceSnapshot(state.diceResults);
      break;
    case 'ROLLING':
      hideChipSelector();
      lockBoard();
      stopBettingTimer();
      renderDiceSnapshot(state.diceResults);
      break;
    case 'PAYOUT':
      hideChipSelector();
      lockBoard();
      stopBettingTimer();
      renderDiceSnapshot(state.diceResults);
      highlightWinningCells(state.diceCounts);
      break;
    default:
      hideChipSelector();
      lockBoard();
      stopBettingTimer();
      renderDiceSnapshot(state.diceResults);
      break;
  }
}

// ── Players ────────────────────────────────────────────────
function renderPlayers() {
  if (!gameState.players) return;
  playersBar.innerHTML = '';
  for (const p of Object.values(gameState.players)) {
    const tag = document.createElement('div');
    tag.className = 'player-tag' + (p.connected ? '' : ' disconnected');
    tag.style.borderColor = p.color;
    tag.innerHTML = '<span class="player-dot" style="background:' + p.color + '"></span>' + escapeHtml(p.name);
    playersBar.appendChild(tag);
  }
}

// ── Chat ───────────────────────────────────────────────────
btnChatToggle.addEventListener('click', () => {
  chatOpen = !chatOpen;
  chatPanel.classList.toggle('chat-visible', chatOpen);
  chatPanel.classList.toggle('chat-hidden', !chatOpen);
  if (chatOpen) { unreadCount = 0; chatUnread.style.display = 'none'; chatInput.focus(); }
});

btnChatClose.addEventListener('click', () => {
  chatOpen = false;
  chatPanel.classList.remove('chat-visible');
  chatPanel.classList.add('chat-hidden');
});

btnChatSend.addEventListener('click', sendChat);
chatInput.addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });

function sendChat() {
  const text = chatInput.value.trim();
  if (!text || !socket) return;
  socket.emit('chat:message', { text });
  chatInput.value = '';
}

function onChatMessage(msg) {
  const div = document.createElement('div');
  div.className = 'chat-msg';
  div.innerHTML = '<span class="chat-name" style="color:' + msg.color + '">' + escapeHtml(msg.name) + '</span><span class="chat-text">' + escapeHtml(msg.text) + '</span>';
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  if (!chatOpen) {
    unreadCount++;
    chatUnread.textContent = unreadCount;
    chatUnread.style.display = 'flex';
    playChatSound();
  }
}

function addChatSystem(text) {
  const div = document.createElement('div');
  div.className = 'chat-msg';
  div.innerHTML = '<span class="chat-text" style="color:var(--text-muted);font-style:italic;font-size:0.75rem">' + escapeHtml(text) + '</span>';
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// ── Share ──────────────────────────────────────────────────
btnShare.addEventListener('click', async () => {
  if (!roomCode) return;
  roomCodeDisplay.textContent = roomCode;
  try {
    const res = await fetch('/api/qr/' + roomCode);
    const data = await res.json();
    qrContainer.innerHTML = '<img src="' + data.qr + '" alt="QR Code">';
  } catch (e) { qrContainer.innerHTML = '<p style="color:var(--text-muted)">QR unavailable</p>'; }
  shareModal.style.display = 'flex';
});

btnCloseModal.addEventListener('click', () => { shareModal.style.display = 'none'; });
shareModal.addEventListener('click', e => { if (e.target === shareModal) shareModal.style.display = 'none'; });

btnCopyLink.addEventListener('click', () => {
  const url = window.location.origin + '/?room=' + roomCode;
  navigator.clipboard.writeText(url).then(() => {
    btnCopyLink.textContent = 'Copied!';
    setTimeout(() => { btnCopyLink.textContent = 'Copy Invite Link'; }, 2000);
  });
});

// ── Leaderboard ────────────────────────────────────────────
function onGameEnded({ reason, leaderboard }) {
  clearInterval(matchTimer);
  stopBettingTimer();
  updatePhase('ENDED');
  showScreen(screenLB);
  renderLeaderboard(leaderboard);
  startConfetti();
}

function renderLeaderboard(lb) {
  leaderboardPodium.innerHTML = '';
  leaderboardList.innerHTML = '';

  const defaultColors = ['#EAB308', '#94A3B8', '#D97706'];
  const heights = [140, 110, 90];
  const ranks = ['1st', '2nd', '3rd'];

  const order = [1, 0, 2];
  order.forEach(idx => {
    if (!lb[idx]) return;
    const p = lb[idx];
    const item = document.createElement('div');
    item.className = 'podium-item';
    item.innerHTML =
      '<span class="podium-rank">' + ranks[idx] + '</span>' +
      '<div class="podium-bar" style="height:' + heights[idx] + 'px;background:' + (p.color || defaultColors[idx]) + '">' +
      '<span class="podium-name">' + escapeHtml(p.name) + '</span>' +
      '<span class="podium-coins">' + p.balance.toLocaleString() + '</span></div>';
    leaderboardPodium.appendChild(item);
  });

  lb.slice(3).forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'lb-row';
    row.innerHTML =
      '<span class="lb-rank">#' + (i + 4) + '</span>' +
      '<span class="lb-name" style="color:' + p.color + '">' + escapeHtml(p.name) + '</span>' +
      '<span class="lb-coins">' + p.balance.toLocaleString() + '</span>';
    leaderboardList.appendChild(row);
  });
}

btnPlayAgain.addEventListener('click', () => {
  clearInterval(matchTimer);
  stopBettingTimer();
  roomCode = null;
  sessionToken = null;
  myPlayerId = null;
  gameState = {};
  localStorage.removeItem('gundata_session');
  localStorage.removeItem('gundata_room');
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  showScreen(screenLobby);
});

// ── Confetti ───────────────────────────────────────────────
function startConfetti() {
  const canvas = confettiCanvas;
  const ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const pieces = [];
  const colors = ['#c0392b','#e67e22','#f1c40f','#27ae60','#2980b9','#8e44ad','#e74c3c'];
  for (let i = 0; i < 100; i++) {
    pieces.push({
      x: Math.random() * canvas.width, y: Math.random() * -canvas.height,
      w: 5 + Math.random() * 5, h: 3 + Math.random() * 3,
      color: colors[Math.floor(Math.random() * colors.length)],
      vy: 1 + Math.random() * 2.5, vx: (Math.random() - 0.5) * 1.5,
      r: Math.random() * 360, rv: (Math.random() - 0.5) * 6,
    });
  }
  let f = 0;
  (function draw() {
    if (f > 280) { ctx.clearRect(0, 0, canvas.width, canvas.height); return; }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of pieces) {
      p.y += p.vy; p.x += p.vx; p.r += p.rv;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r * Math.PI / 180);
      ctx.fillStyle = p.color; ctx.fillRect(-p.w/2, -p.h/2, p.w, p.h);
      ctx.restore();
    }
    f++;
    requestAnimationFrame(draw);
  })();
}

// ── Util ───────────────────────────────────────────────────
function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

// ── Auto-reconnect ─────────────────────────────────────────
window.addEventListener('load', () => {
  const savedRoom = localStorage.getItem('gundata_room');
  const savedSession = localStorage.getItem('gundata_session');
  if (savedRoom && savedSession) {
    sessionToken = savedSession;
    roomCode = savedRoom;
    connectSocket();
  }
});

})();
