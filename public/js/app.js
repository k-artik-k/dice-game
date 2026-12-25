import { sound } from './audio.js';
import { renderQrSvg } from './qr.js';

(() => {
  'use strict';

  const STORAGE_KEYS = {
    session: 'rs_session',
    room: 'rs_room',
    name: 'rs_name',
    theme: 'rs_theme',
  };

  const SUN_SVG =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
  const MOON_SVG =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

  const ADJECTIVES = [
    'Lucky', 'Golden', 'Swift', 'Bold', 'Royal', 'Bright', 'Clever', 'Cosmic',
    'Mighty', 'Merry', 'Silent', 'Silver', 'Crimson', 'Jade', 'Saffron', 'Sunny',
  ];
  const NOUNS = [
    'Tiger', 'Lotus', 'Falcon', 'Dragon', 'Panda', 'Peacock', 'Hawk', 'Lion',
    'Fox', 'Spark', 'Comet', 'Star', 'Flame', 'Viper', 'Rider', 'Crown',
  ];

  const PHASE_LABELS = {
    LOBBY: 'WAITING',
    BETTING: 'PLACE BETS',
    LOCKED: 'LOCKED',
    ROLLING: 'ROLLING',
    PAYOUT: 'PAYOUT',
    ENDED: 'FINISHED',
  };

  const $ = id => document.getElementById(id);
  const $$ = sel => Array.from(document.querySelectorAll(sel));

  // Screens
  const screens = {
    lobby: $('screen-lobby'),
    waiting: $('screen-waiting'),
    game: $('screen-game'),
    leaderboard: $('screen-leaderboard'),
  };

  // DOM references
  const toastContainer = $('toast-container');
  const playerNameInput = $('player-name');
  const btnRandomName = $('btn-random-name');
  const tabCreate = $('tab-create');
  const tabJoin = $('tab-join');
  const panelCreate = $('panel-create');
  const panelJoin = $('panel-join');
  const toggleDebtCreate = $('toggle-debt-create');
  const debtHintCreate = $('debt-hint-create');
  const btnCreate = $('btn-create');
  const roomCodeInput = $('room-code-input');
  const roomPreview = $('room-preview');
  const btnJoin = $('btn-join');

  // Waiting room DOM
  const waitingCode = $('waiting-code');
  const waitingQr = $('waiting-qr');
  const waitingRoleBadge = $('waiting-role-badge');
  const waitingPlayerCount = $('waiting-player-count');
  const waitingPlayersList = $('waiting-players-list');
  const toggleDebtWaiting = $('toggle-debt-waiting');
  const debtLabelWaiting = $('debt-label-waiting');
  const btnStartMatch = $('btn-start-match');
  const waitingHostStatus = $('waiting-host-status');
  const btnClaimHost = $('btn-claim-host');

  // Game DOM
  const hudBalanceChip = $('hud-balance-chip');
  const balanceValue = $('balance-value');
  const hudRoomCode = $('hud-room-code');
  const roundValue = $('round-value');
  const finalRoundTag = $('final-round-tag');
  const phaseBadge = $('phase-badge');
  const matchTimerText = $('match-timer-text');
  const matchClockEl = matchTimerText.closest('.match-clock');
  const bettingTimerFill = $('betting-timer-fill');
  const bettingTimerText = $('betting-timer-text');
  const trayStatusLabel = $('tray-status-label');
  const houseDiscardBanner = $('house-discard-banner');
  const payoutCard = $('payout-card');
  const betControls = $('bet-controls');
  const btnRepeatBet = $('btn-repeat-bet');
  const btnClearBets = $('btn-clear-bets');
  const btnReadyToggle = $('btn-ready-toggle');
  const readyBtnLabel = $('ready-btn-label');
  const readyCountBadge = $('ready-count-badge');
  const recentRollsStrip = $('recent-rolls-strip');
  const liveStandingsList = $('live-standings-list');
  const frequencyBars = $('frequency-bars');
  const historyLogList = $('history-log-list');
  const boardCells = $$('.board-cell');
  const dieSlots = [0, 1, 2, 3, 4, 5].map(i => $('die-' + i));

  // Leaderboard DOM
  const lbEndReason = $('lb-end-reason');
  const leaderboardPodium = $('leaderboard-podium');
  const matchHighlights = $('match-highlights');
  const leaderboardList = $('leaderboard-list');
  const btnRematch = $('btn-rematch');
  const btnClaimHostEnded = $('btn-claim-host-ended');
  const btnBackLobby = $('btn-back-lobby');
  const confettiCanvas = $('confetti-canvas');

  // Chat DOM
  const chatDrawer = $('chat-drawer');
  const chatDrawerBackdrop = $('chat-drawer-backdrop');
  const chatWidget = $('chat-widget');
  const chatInlineSlot = $('chat-inline-slot');
  const chatMessages = $('chat-messages');
  const chatForm = $('chat-form');
  const chatInput = $('chat-input');
  const btnChatClose = $('btn-chat-close');

  // Modals DOM
  const shareModal = $('share-modal');
  const shareRoomCode = $('share-room-code');
  const shareQrBox = $('share-qr-box');
  const rulesModal = $('rules-modal');
  const replacedModal = $('replaced-modal');

  // ── Client State ─────────────────────────────────────────
  const createConfig = {
    durationMinutes: 5,
    bettingSeconds: 20,
    startingCoins: 1000,
    allowDebt: false,
  };

  let sessionToken = getOrCreateSessionToken();
  let roomCode = null;
  let ws = null;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let pingTimer = null;
  let intentionalClose = false;
  let autoReconnecting = false;

  let gameState = null;
  let clockOffsetMs = 0;
  let selectedChip = 100;
  let lastBalance = null;
  let lastUrgentSecond = null;
  let prevPhaseKey = null;

  let timerRafId = null;
  let revealTimers = [];
  let hostClaimTimer = null;
  let confettiRafId = null;
  let previewAbort = null;
  let chatOpen = false;
  let unreadCount = 0;
  let renderedChatIds = new Set();
  let lastWaitingQrCode = null;

  // ── Helpers ──────────────────────────────────────────────
  function getOrCreateSessionToken() {
    let token = localStorage.getItem(STORAGE_KEYS.session);
    if (token && token.length >= 16) return token;
    if (crypto?.randomUUID) {
      token = crypto.randomUUID();
    } else {
      token = Array.from(crypto.getRandomValues(new Uint8Array(16)))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
    }
    localStorage.setItem(STORAGE_KEYS.session, token);
    return token;
  }

  function serverNow() {
    return Date.now() + clockOffsetMs;
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  function formatCompact(n) {
    const abs = Math.abs(n);
    if (abs >= 1000) {
      const k = n / 1000;
      return Number.isInteger(k) ? `${k}K` : `${k.toFixed(1)}K`;
    }
    return String(n);
  }

  function formatClock(ms) {
    const clamped = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function randomName() {
    const a = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
    const n = NOUNS[Math.floor(Math.random() * NOUNS.length)];
    const num = 10 + Math.floor(Math.random() * 90);
    return `${a}${n}${num}`;
  }

  function showToast(message, kind = 'info', duration = 3200) {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = message;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, duration);
  }

  function copyText(text, label = 'Copied!') {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => showToast(label, 'success', 2000),
        () => fallbackCopy(text, label)
      );
    } else {
      fallbackCopy(text, label);
    }
  }

  function fallbackCopy(text, label) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(label, 'success', 2000);
    } catch {
      showToast('Copy failed — please copy manually', 'error');
    }
    ta.remove();
  }

  function getInviteUrl(code) {
    return `${window.location.origin}/?room=${encodeURIComponent(code)}`;
  }

  function showScreen(key) {
    for (const [name, el] of Object.entries(screens)) {
      el.classList.toggle('active', name === key);
    }
    if (key !== 'leaderboard') stopConfetti();
    if (key !== 'game') stopTimerLoop();
    mountChatWidget();
  }

  // ── Theme & Sound ────────────────────────────────────────
  function applyTheme(mode) {
    const theme = mode === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_KEYS.theme, theme);
    $$('.theme-toggle').forEach(btn => {
      btn.innerHTML = theme === 'dark' ? SUN_SVG : MOON_SVG;
      btn.title = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    });
  }

  $$('.theme-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
    });
  });

  const savedTheme =
    localStorage.getItem(STORAGE_KEYS.theme) ||
    (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyTheme(savedTheme);

  function syncSoundIcon() {
    $('icon-sound-on').hidden = !sound.enabled;
    $('icon-sound-off').hidden = sound.enabled;
  }

  $('btn-sound').addEventListener('click', () => {
    sound.setEnabled(!sound.enabled);
    syncSoundIcon();
    if (sound.enabled) sound.chipPlace();
  });
  syncSoundIcon();

  // ── Modals ───────────────────────────────────────────────
  function openRules() {
    rulesModal.hidden = false;
  }
  function closeRules() {
    rulesModal.hidden = true;
  }
  ['btn-rules-lobby', 'btn-rules-link', 'btn-rules-waiting', 'btn-rules-game'].forEach(id => {
    $(id).addEventListener('click', openRules);
  });
  $('btn-close-rules').addEventListener('click', closeRules);
  $('btn-rules-done').addEventListener('click', closeRules);
  rulesModal.addEventListener('click', e => {
    if (e.target === rulesModal) closeRules();
  });

  function openShareModal() {
    if (!roomCode) return;
    shareRoomCode.textContent = roomCode;
    shareQrBox.innerHTML = renderQrSvg(getInviteUrl(roomCode));
    shareModal.hidden = false;
  }
  function closeShareModal() {
    shareModal.hidden = true;
  }
  $('btn-share-game').addEventListener('click', openShareModal);
  $('btn-close-share').addEventListener('click', closeShareModal);
  shareModal.addEventListener('click', e => {
    if (e.target === shareModal) closeShareModal();
  });
  $('btn-copy-link-modal').addEventListener('click', () => {
    if (roomCode) copyText(getInviteUrl(roomCode), 'Invite link copied!');
  });

  $('btn-reload-session').addEventListener('click', () => {
    replacedModal.hidden = true;
    intentionalClose = false;
    connectWebSocket();
  });

  // ── Chat Drawer / Desktop Mount ──────────────────────────
  function isDesktopChatSlotVisible() {
    return (
      window.innerWidth >= 960 &&
      screens.game.classList.contains('active') &&
      $('side-chat').classList.contains('active')
    );
  }

  function mountChatWidget() {
    if (isDesktopChatSlotVisible()) {
      closeChatDrawer();
      if (chatWidget.parentElement !== chatInlineSlot) {
        chatInlineSlot.appendChild(chatWidget);
      }
      resetUnread();
    } else if (chatWidget.parentElement !== chatDrawer) {
      chatDrawer.appendChild(chatWidget);
    }
  }

  function openChatDrawer() {
    chatOpen = true;
    if (chatWidget.parentElement !== chatDrawer) {
      chatDrawer.appendChild(chatWidget);
    }
    chatDrawerBackdrop.hidden = false;
    chatDrawer.classList.add('open');
    resetUnread();
    setTimeout(() => chatInput.focus(), 180);
  }

  function closeChatDrawer() {
    chatOpen = false;
    chatDrawer.classList.remove('open');
    chatDrawerBackdrop.hidden = true;
  }

  function resetUnread() {
    unreadCount = 0;
    $$('.unread-badge').forEach(el => {
      el.hidden = true;
      el.textContent = '0';
    });
  }

  function bumpUnread() {
    unreadCount += 1;
    $$('.unread-badge').forEach(el => {
      el.hidden = false;
      el.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
    });
  }

  $$('.chat-btn-trigger').forEach(btn => {
    btn.addEventListener('click', () => {
      if (window.innerWidth >= 960 && screens.game.classList.contains('active')) {
        activateSideTab('chat');
        chatInput.focus();
      } else {
        openChatDrawer();
      }
    });
  });

  btnChatClose.addEventListener('click', closeChatDrawer);
  chatDrawerBackdrop.addEventListener('click', closeChatDrawer);
  window.addEventListener('resize', () => {
    mountChatWidget();
    if (gameState && screens.game.classList.contains('active')) {
      renderBoard();
    }
  });

  chatForm.addEventListener('submit', e => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    if (send({ type: 'chat:send', text })) {
      chatInput.value = '';
    }
  });

  // Side tabs
  function activateSideTab(name) {
    $$('.side-tab').forEach(tab => {
      const active = tab.dataset.sideTab === name;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    ['standings', 'history', 'chat'].forEach(key => {
      $('side-' + key).classList.toggle('active', key === name);
    });
    mountChatWidget();
  }

  $$('.side-tab').forEach(tab => {
    tab.addEventListener('click', () => activateSideTab(tab.dataset.sideTab));
  });

  // ── Lobby Interactions ───────────────────────────────────
  const storedName = localStorage.getItem(STORAGE_KEYS.name);
  playerNameInput.value = storedName || randomName();
  playerNameInput.addEventListener('input', () => {
    localStorage.setItem(STORAGE_KEYS.name, playerNameInput.value.trim());
  });
  btnRandomName.addEventListener('click', () => {
    playerNameInput.value = randomName();
    localStorage.setItem(STORAGE_KEYS.name, playerNameInput.value);
  });

  function switchLobbyTab(mode) {
    const isCreate = mode === 'create';
    tabCreate.classList.toggle('active', isCreate);
    tabCreate.setAttribute('aria-selected', String(isCreate));
    tabJoin.classList.toggle('active', !isCreate);
    tabJoin.setAttribute('aria-selected', String(!isCreate));
    panelCreate.classList.toggle('active', isCreate);
    panelJoin.classList.toggle('active', !isCreate);
  }
  tabCreate.addEventListener('click', () => switchLobbyTab('create'));
  tabJoin.addEventListener('click', () => switchLobbyTab('join'));

  $$('[data-config-group]').forEach(row => {
    const key = row.dataset.configGroup;
    row.querySelectorAll('.option-pill').forEach(pill => {
      pill.addEventListener('click', () => {
        createConfig[key] = Number(pill.dataset.value);
        row.querySelectorAll('.option-pill').forEach(p => p.classList.toggle('active', p === pill));
      });
    });
  });

  toggleDebtCreate.addEventListener('change', () => {
    createConfig.allowDebt = toggleDebtCreate.checked;
    debtHintCreate.textContent = toggleDebtCreate.checked
      ? 'On — classic overdraft credit allowed below 0'
      : 'Off — players cannot bet below 0 coins';
  });

  btnCreate.addEventListener('click', async () => {
    sound.unlock();
    const name = playerNameInput.value.trim() || randomName();
    playerNameInput.value = name;
    localStorage.setItem(STORAGE_KEYS.name, name);

    btnCreate.disabled = true;
    btnCreate.textContent = 'Creating…';
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: createConfig, hostToken: sessionToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.code) {
        throw new Error(data.error || 'Could not create room');
      }
      roomCode = data.code;
      autoReconnecting = false;
      localStorage.setItem(STORAGE_KEYS.room, roomCode);
      resetRoomUiState();
      intentionalClose = false;
      connectWebSocket();
    } catch (err) {
      showToast(err.message || 'Could not create room', 'error');
    } finally {
      btnCreate.disabled = false;
      btnCreate.textContent = 'Create Private Table';
    }
  });

  async function lookupRoomPreview(code) {
    if (previewAbort) previewAbort.abort();
    const cleaned = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned.length !== 6) {
      roomPreview.hidden = true;
      return;
    }
    previewAbort = new AbortController();
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(cleaned)}`, {
        signal: previewAbort.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.exists) {
        roomPreview.hidden = false;
        roomPreview.className = 'room-preview bad';
        roomPreview.innerHTML =
          res.status === 400
            ? '<span>Invalid code format (avoid 0, O, 1, I)</span>'
            : '<span>Room not found or expired</span>';
        return;
      }
      const statusText =
        data.phase === 'LOBBY'
          ? 'Waiting in lobby'
          : data.phase === 'ENDED'
            ? 'Match ended'
            : `Live · ${data.config?.durationMinutes ?? 5}m`;
      roomPreview.hidden = false;
      roomPreview.className = data.phase === 'ENDED' ? 'room-preview bad' : 'room-preview ok';
      roomPreview.innerHTML = `<span>${escapeHtml(statusText)}</span><span class="mono-num">${data.playerCount ?? 0}/${data.maxPlayers ?? 10} players</span>`;
    } catch (err) {
      if (err.name !== 'AbortError') roomPreview.hidden = true;
    }
  }

  roomCodeInput.addEventListener('input', () => {
    const cleaned = roomCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    roomCodeInput.value = cleaned;
    lookupRoomPreview(cleaned);
  });

  async function joinRoomByCode(code, isAutoReconnect = false) {
    roomCode = code;
    autoReconnecting = isAutoReconnect;
    if (!isAutoReconnect) {
      btnJoin.disabled = true;
      btnJoin.textContent = 'Checking…';
    }
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.exists) {
        localStorage.removeItem(STORAGE_KEYS.room);
        roomCode = null;
        if (!isAutoReconnect) {
          showToast(
            res.status === 400 ? 'Invalid room code format' : 'Room not found or expired',
            'error'
          );
        }
        autoReconnecting = false;
        return;
      }
      // For ENDED rooms, proceed to WebSocket so returning players can view standings while strangers get ROOM_ENDED
    } catch {
      // Proceed to WebSocket attempt if summary fetch hits a transient error
    } finally {
      btnJoin.disabled = false;
      btnJoin.textContent = 'Join Table';
    }

    localStorage.setItem(STORAGE_KEYS.room, code);
    resetRoomUiState();
    if (!isAutoReconnect) {
      btnJoin.disabled = true;
      btnJoin.textContent = 'Joining…';
    }
    intentionalClose = false;
    connectWebSocket();
  }

  btnJoin.addEventListener('click', () => {
    sound.unlock();
    const code = roomCodeInput.value.trim().toUpperCase();
    if (code.length !== 6) {
      showToast('Enter a 6-character room code', 'error');
      roomCodeInput.focus();
      return;
    }
    const name = playerNameInput.value.trim() || randomName();
    playerNameInput.value = name;
    localStorage.setItem(STORAGE_KEYS.name, name);

    joinRoomByCode(code, false);
  });

  roomCodeInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') btnJoin.click();
  });

  // ── Waiting Room Interactions ────────────────────────────
  $('btn-copy-code').addEventListener('click', () => {
    if (roomCode) copyText(roomCode, 'Room code copied!');
  });
  $('btn-copy-link-waiting').addEventListener('click', () => {
    if (roomCode) copyText(getInviteUrl(roomCode), 'Invite link copied!');
  });

  $$('[data-waiting-config]').forEach(row => {
    const key = row.dataset.waitingConfig;
    row.querySelectorAll('.option-pill').forEach(pill => {
      pill.addEventListener('click', () => {
        if (!gameState || gameState.hostId !== gameState.myPlayerId) return;
        send({ type: 'room:config', config: { [key]: Number(pill.dataset.value) } });
      });
    });
  });

  toggleDebtWaiting.addEventListener('change', () => {
    if (!gameState || gameState.hostId !== gameState.myPlayerId) return;
    send({ type: 'room:config', config: { allowDebt: toggleDebtWaiting.checked } });
  });

  btnStartMatch.addEventListener('click', () => {
    sound.unlock();
    send({ type: 'match:start' });
  });

  btnClaimHost.addEventListener('click', () => send({ type: 'host:claim' }));
  btnClaimHostEnded.addEventListener('click', () => send({ type: 'host:claim' }));

  function leaveRoom() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      send({ type: 'room:leave' });
    }
    cleanupConnectionAndReset();
  }
  $('btn-leave-waiting').addEventListener('click', leaveRoom);
  $('btn-leave-game').addEventListener('click', leaveRoom);

  btnRematch.addEventListener('click', () => {
    sound.unlock();
    send({ type: 'match:rematch' });
  });
  btnBackLobby.addEventListener('click', leaveRoom);

  // ── Board & Betting Interactions ─────────────────────────
  $$('.casino-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      sound.unlock();
      selectedChip = Number(btn.dataset.chip);
      $$('.casino-chip').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  boardCells.forEach(cell => {
    const num = Number(cell.dataset.number);
    const clearBtn = cell.querySelector('.my-stake-pill');

    clearBtn.addEventListener('click', e => {
      e.stopPropagation();
      sound.unlock();
      if (!gameState || gameState.phase !== 'BETTING') return;
      sound.chipRemove();
      send({ type: 'bet:remove', number: num });
    });

    const place = () => {
      sound.unlock();
      if (!gameState || gameState.phase !== 'BETTING') return;
      if (!gameState.config.allowDebt && gameState.myBalance < selectedChip) {
        showToast('Not enough coins for that chip.', 'error', 2000);
        return;
      }
      sound.chipPlace();
      send({ type: 'bet:place', number: num, amount: selectedChip });
      cell.classList.remove('placed-flash');
      void cell.offsetWidth;
      cell.classList.add('placed-flash');
    };

    cell.addEventListener('click', place);
    cell.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        place();
      }
    });
    cell.addEventListener('contextmenu', e => {
      e.preventDefault();
      sound.unlock();
      if (!gameState || gameState.phase !== 'BETTING') return;
      if (gameState.bets?.[gameState.myPlayerId]?.[num]) {
        sound.chipRemove();
        send({ type: 'bet:remove', number: num });
      }
    });
  });

  btnRepeatBet.addEventListener('click', () => {
    sound.unlock();
    send({ type: 'bet:repeat' });
  });

  btnClearBets.addEventListener('click', () => {
    sound.unlock();
    sound.chipRemove();
    send({ type: 'bet:clear' });
  });

  btnReadyToggle.addEventListener('click', () => {
    sound.unlock();
    if (!gameState || gameState.phase !== 'BETTING') return;
    const amReady = (gameState.readyPlayerIds || []).includes(gameState.myPlayerId);
    send({ type: 'round:ready', ready: !amReady });
  });

  // ── WebSocket Lifecycle ──────────────────────────────────
  function connectWebSocket() {
    clearTimeout(reconnectTimer);
    clearInterval(pingTimer);
    if (ws) {
      try {
        ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }

    if (!roomCode) return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${proto}//${window.location.host}/api/rooms/${encodeURIComponent(roomCode)}/ws`);
    ws = socket;

    socket.onopen = () => {
      reconnectAttempts = 0;
      const name = playerNameInput.value.trim() || undefined;
      socket.send(JSON.stringify({ type: 'auth', name, sessionToken }));

      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send('ping');
        }
      }, 25_000);
    };

    socket.onmessage = ev => {
      if (ev.data === 'pong') return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      handleServerMessage(msg);
    };

    socket.onclose = ev => {
      clearInterval(pingTimer);
      btnJoin.disabled = false;
      btnJoin.textContent = 'Join Table';
      if (intentionalClose) return;
      if (ev.code === 4001 || ev.code === 4002 || ev.code === 4003 || ev.code === 4004) {
        if (ev.code === 4004 || ev.code === 4003) {
          localStorage.removeItem(STORAGE_KEYS.room);
          roomCode = null;
          showScreen('lobby');
        }
        return;
      }
      if (!roomCode) return;
      // Avoid infinite retry loops if room expired or disappeared (HTTP 404 surfaces as 1006)
      if (ev.code === 1006 && reconnectAttempts >= 1) {
        const checkCode = roomCode;
        fetch(`/api/rooms/${encodeURIComponent(checkCode)}`)
          .then(res => {
            if (res.status === 404 && roomCode === checkCode && !intentionalClose) {
              showToast('This room no longer exists.', 'error');
              cleanupConnectionAndReset();
            }
          })
          .catch(() => {});
      }
      const delay = Math.min(5000, 600 * Math.pow(1.6, reconnectAttempts));
      reconnectAttempts += 1;
      reconnectTimer = setTimeout(() => {
        if (!intentionalClose && roomCode) connectWebSocket();
      }, delay);
    };
  }

  function send(payload) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      showToast('Reconnecting to table…', 'info', 1800);
      return false;
    }
    ws.send(JSON.stringify(payload));
    return true;
  }

  function resetRoomUiState() {
    gameState = null;
    prevPhaseKey = null;
    lastBalance = null;
    lastUrgentSecond = null;
    renderedChatIds.clear();
    lastWaitingQrCode = null;
    payoutCard.hidden = true;
    houseDiscardBanner.hidden = true;
    chatMessages.innerHTML = '';
    resetUnread();
    cancelDiceRevealTimers();
    stopTimerLoop();
    stopConfetti();
    clearTimeout(hostClaimTimer);
  }

  function cleanupConnectionAndReset() {
    intentionalClose = true;
    clearTimeout(reconnectTimer);
    clearInterval(pingTimer);
    if (ws) {
      try {
        ws.close(1000, 'Left');
      } catch {
        // ignore
      }
      ws = null;
    }
    roomCode = null;
    localStorage.removeItem(STORAGE_KEYS.room);
    if (window.location.search.includes('room=')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
    resetRoomUiState();
    btnJoin.disabled = false;
    btnJoin.textContent = 'Join Table';
    showScreen('lobby');
  }

  // ── Message Dispatcher ───────────────────────────────────
  function handleServerMessage(msg) {
    switch (msg.type) {
      case 'pong':
        return;

      case 'room:joined':
        sessionToken = msg.sessionToken || sessionToken;
        localStorage.setItem(STORAGE_KEYS.session, sessionToken);
        btnJoin.disabled = false;
        btnJoin.textContent = 'Join Table';
        if (msg.reconnected && !autoReconnecting) {
          showToast('Reconnected to your seat', 'success', 2000);
        }
        autoReconnecting = false;
        applyFullState(msg.state, true);
        break;

      case 'room:state':
        applyFullState(msg.state, false);
        break;

      case 'bets:update':
        if (!gameState) return;
        gameState.bets = msg.bets;
        gameState.readyPlayerIds = msg.readyPlayerIds;
        gameState.players = msg.players;
        gameState.myBalance = msg.myBalance;
        renderBalance();
        renderBoard();
        renderBetControls();
        renderStandings();
        break;

      case 'roster:update':
        if (!gameState) return;
        clockOffsetMs = msg.serverNow - Date.now();
        gameState.hostId = msg.hostId;
        gameState.hostCanBeClaimedAt = msg.hostCanBeClaimedAt;
        gameState.players = msg.players;
        gameState.readyPlayerIds = msg.readyPlayerIds;
        gameState.bets = msg.bets;
        if (msg.systemMessage) appendChatMessage(msg.systemMessage, false);
        if (gameState.phase === 'LOBBY') {
          renderWaitingRoom();
        } else if (gameState.phase === 'ENDED') {
          renderLeaderboard();
        } else {
          renderStandings();
          renderBetControls();
        }
        scheduleHostClaimCheck();
        break;

      case 'chat:message':
        if (gameState) {
          gameState.chat = [...(gameState.chat || []), msg.message].slice(-100);
        }
        appendChatMessage(msg.message, true);
        break;

      case 'session:replaced':
        intentionalClose = true;
        replacedModal.hidden = false;
        break;

      case 'room:left':
        cleanupConnectionAndReset();
        break;

      case 'error':
        if (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'ROOM_ENDED') {
          localStorage.removeItem(STORAGE_KEYS.room);
          if (!autoReconnecting) {
            showToast(msg.message, 'error');
          }
          autoReconnecting = false;
          cleanupConnectionAndReset();
        } else if (msg.code === 'ROOM_FULL') {
          localStorage.removeItem(STORAGE_KEYS.room);
          showToast(msg.message, 'error');
          cleanupConnectionAndReset();
        } else {
          showToast(msg.message || 'Action failed', 'error');
        }
        break;

      default:
        break;
    }
  }

  // ── Full State Application ───────────────────────────────
  function applyFullState(state, isInitialJoin) {
    gameState = state;
    roomCode = state.code;
    clockOffsetMs = state.serverNow - Date.now();
    localStorage.setItem(STORAGE_KEYS.room, state.code);

    // Sync chat history cleanly
    for (const msg of state.chat || []) {
      appendChatMessage(msg, false);
    }

    const phaseKey = `${state.phase}:${state.round}:${state.phaseStartedAt}`;
    const phaseChanged = phaseKey !== prevPhaseKey;
    prevPhaseKey = phaseKey;

    if (state.phase === 'LOBBY') {
      cancelDiceRevealTimers();
      showScreen('waiting');
      renderWaitingRoom();
      scheduleHostClaimCheck();
      return;
    }

    if (state.phase === 'ENDED') {
      cancelDiceRevealTimers();
      showScreen('leaderboard');
      renderLeaderboard();
      scheduleHostClaimCheck();
      if (phaseChanged) startConfetti();
      return;
    }

    showScreen('game');
    hudRoomCode.textContent = state.code;
    roundValue.textContent = `R${state.round}`;
    finalRoundTag.hidden = !state.isFinalRound;

    phaseBadge.textContent = PHASE_LABELS[state.phase] || state.phase;
    phaseBadge.className = `phase-badge phase-${state.phase.toLowerCase()}`;

    renderBalance();
    renderBoard();
    renderBetControls();
    renderRecentRolls();
    renderStandings();
    renderStatsAndHistory();

    if (phaseChanged || isInitialJoin) {
      lastUrgentSecond = null;
      handlePhaseEffects(state, isInitialJoin);
    }

    startTimerLoop();
  }

  function handlePhaseEffects(state, isInitialJoin) {
    cancelDiceRevealTimers();
    houseDiscardBanner.hidden = true;
    payoutCard.hidden = true;

    if (state.phase === 'BETTING') {
      trayStatusLabel.textContent = state.lastResults || state.diceResults ? 'Previous roll' : 'Waiting for bets';
      renderStaticDice(state.diceResults, false);
      return;
    }

    if (state.phase === 'LOCKED') {
      trayStatusLabel.textContent = 'Bets locked — shaking dice…';
      if (!isInitialJoin) sound.lockBets();
      dieSlots.forEach(slot => {
        slot.className = 'die-slot tumbling';
      });
      return;
    }

    if (state.phase === 'ROLLING') {
      trayStatusLabel.textContent = 'Rolling six dice…';
      startSyncedDiceReveal(state);
      return;
    }

    if (state.phase === 'PAYOUT') {
      trayStatusLabel.textContent = state.allUnique ? 'All dice unique!' : `Round ${state.round} result`;
      houseDiscardBanner.hidden = !state.allUnique;
      renderStaticDice(state.diceResults, true, state.diceCounts, state.allUnique);
      renderPayoutSummary(state, !isInitialJoin);
    }
  }

  // ── Waiting Room Rendering ───────────────────────────────
  function renderWaitingRoom() {
    if (!gameState) return;
    const isHost = gameState.hostId === gameState.myPlayerId;
    const cfg = gameState.config;

    waitingCode.textContent = gameState.code;
    if (lastWaitingQrCode !== gameState.code) {
      waitingQr.innerHTML = renderQrSvg(getInviteUrl(gameState.code));
      lastWaitingQrCode = gameState.code;
    }
    waitingRoleBadge.textContent = isHost ? 'Host Controls' : 'Host Managed';
    waitingPlayerCount.textContent = `${gameState.players.length} / 10`;

    // Sync config pills
    const map = {
      durationMinutes: 'waiting-duration-pills',
      bettingSeconds: 'waiting-betting-pills',
      startingCoins: 'waiting-coins-pills',
    };
    for (const [key, id] of Object.entries(map)) {
      const container = $(id);
      container.querySelectorAll('.option-pill').forEach(pill => {
        pill.classList.toggle('active', Number(pill.dataset.value) === cfg[key]);
        pill.disabled = !isHost;
      });
    }

    toggleDebtWaiting.checked = Boolean(cfg.allowDebt);
    toggleDebtWaiting.disabled = !isHost;
    debtLabelWaiting.textContent = cfg.allowDebt ? 'Allow overdraft (< 0)' : 'Prevent below 0';

    btnStartMatch.hidden = !isHost;
    waitingHostStatus.hidden = isHost;

    // Players roster
    waitingPlayersList.innerHTML = '';
    for (const p of gameState.players) {
      const row = document.createElement('div');
      row.className = `roster-row${p.connected ? '' : ' offline'}`;
      const badges = [];
      if (p.isHost) badges.push('<span class="tag-badge tag-host">Host</span>');
      if (p.id === gameState.myPlayerId) badges.push('<span class="tag-badge tag-you">You</span>');

      row.innerHTML =
        `<div class="player-identity">` +
          `<span class="color-chip-dot" style="background:${escapeHtml(p.color)}"></span>` +
          `<div class="player-name-wrap">` +
            `<span class="player-name-text">${escapeHtml(p.name)}</span>` +
            badges.join('') +
          `</div>` +
        `</div>` +
        `<span class="status-dot${p.connected ? '' : ' offline'}" title="${p.connected ? 'Online' : 'Offline'}"></span>`;
      waitingPlayersList.appendChild(row);
    }
  }

  function scheduleHostClaimCheck() {
    clearTimeout(hostClaimTimer);
    if (!gameState) return;
    const isHost = gameState.hostId === gameState.myPlayerId;
    const claimAt = gameState.hostCanBeClaimedAt;

    const updateButtons = canClaim => {
      btnClaimHost.hidden = !canClaim || gameState.phase !== 'LOBBY' || isHost;
      btnClaimHostEnded.hidden = !canClaim || gameState.phase !== 'ENDED' || isHost;
    };

    if (isHost || !claimAt) {
      updateButtons(false);
      return;
    }

    const wait = claimAt - serverNow();
    if (wait <= 0) {
      updateButtons(true);
    } else {
      updateButtons(false);
      hostClaimTimer = setTimeout(() => updateButtons(true), wait + 100);
    }
  }

  // ── Game Rendering ───────────────────────────────────────
  function renderBalance() {
    if (!gameState) return;
    const bal = gameState.myBalance;
    balanceValue.textContent = bal.toLocaleString();
    hudBalanceChip.classList.toggle('negative', bal < 0);
    if (lastBalance !== null && bal !== lastBalance) {
      hudBalanceChip.classList.remove('bump');
      void hudBalanceChip.offsetWidth;
      hudBalanceChip.classList.add('bump');
    }
    lastBalance = bal;
  }

  function renderBoard() {
    if (!gameState) return;
    const isBetting = gameState.phase === 'BETTING';
    const isPayout = gameState.phase === 'PAYOUT';
    const myId = gameState.myPlayerId;
    const playerMap = new Map(gameState.players.map(p => [p.id, p]));
    const myBets = gameState.bets?.[myId] || {};

    for (const cell of boardCells) {
      const num = Number(cell.dataset.number);
      const myAmt = myBets[num] || 0;
      const count = gameState.diceCounts?.[num] || 0;

      cell.classList.toggle('locked', !isBetting);
      cell.classList.toggle('has-my-bet', myAmt > 0 && isBetting);

      cell.classList.remove('cell-win', 'cell-single', 'cell-miss', 'cell-discard');
      const matchBadge = cell.querySelector('.cell-match-badge');
      if (isPayout) {
        if (gameState.allUnique) {
          cell.classList.add('cell-discard');
          matchBadge.hidden = false;
          matchBadge.className = 'cell-match-badge';
          matchBadge.textContent = '×1';
        } else if (count >= 2) {
          cell.classList.add('cell-win');
          matchBadge.hidden = false;
          matchBadge.className = 'cell-match-badge win';
          matchBadge.textContent = `×${count}`;
        } else if (count === 1) {
          cell.classList.add('cell-single');
          matchBadge.hidden = false;
          matchBadge.className = 'cell-match-badge single';
          matchBadge.textContent = '×1';
        } else {
          cell.classList.add('cell-miss');
          matchBadge.hidden = true;
        }
      } else {
        matchBadge.hidden = true;
      }

      const pill = cell.querySelector('.my-stake-pill');
      if (myAmt > 0) {
        pill.hidden = false;
        pill.disabled = !isBetting;
        pill.textContent = isBetting ? `${formatCompact(myAmt)} ×` : formatCompact(myAmt);
      } else {
        pill.hidden = true;
      }

      // Render player chip stack (my chip first, compact cap + overflow indicator)
      const stack = cell.querySelector('.chip-stack');
      stack.innerHTML = '';
      const entries = [];
      for (const [pid, pb] of Object.entries(gameState.bets || {})) {
        const amt = pb?.[num] || 0;
        if (amt > 0) {
          const player = playerMap.get(pid);
          if (player) entries.push({ player, amt, isMe: pid === myId });
        }
      }
      entries.sort((a, b) => (a.isMe === b.isMe ? b.amt - a.amt : a.isMe ? -1 : 1));

      const maxVisible = window.innerWidth < 640 ? 2 : 3;
      const shown = entries.slice(0, maxVisible);
      for (const entry of shown) {
        const chip = document.createElement('span');
        chip.className = `table-chip${entry.isMe ? ' mine' : ''}`;
        chip.style.background = entry.player.color;
        chip.textContent = formatCompact(entry.amt);
        chip.title = `${entry.player.name}: ${entry.amt.toLocaleString()}`;
        stack.appendChild(chip);
      }
      if (entries.length > maxVisible) {
        const more = document.createElement('span');
        more.className = 'table-chip more';
        more.textContent = `+${entries.length - maxVisible}`;
        more.title = entries.slice(maxVisible).map(e => `${e.player.name}: ${e.amt}`).join(', ');
        stack.appendChild(more);
      }
    }
  }

  function renderBetControls() {
    if (!gameState) return;
    const isBetting = gameState.phase === 'BETTING';
    const myBets = gameState.bets?.[gameState.myPlayerId] || {};
    const myBetTotal = Object.values(myBets).reduce((a, b) => a + b, 0);
    const hasLastBets = Object.values(gameState.myLastBets || {}).some(v => v > 0);
    const amReady = (gameState.readyPlayerIds || []).includes(gameState.myPlayerId);
    const connectedCount = gameState.players.filter(p => p.connected && !p.left).length;
    const readyCount = (gameState.readyPlayerIds || []).length;

    betControls.classList.toggle('disabled', !isBetting);
    $$('.casino-chip').forEach(btn => {
      const val = Number(btn.dataset.chip);
      const unaffordable = !gameState.config.allowDebt && gameState.myBalance < val;
      btn.disabled = !isBetting;
      btn.style.opacity = isBetting && unaffordable ? '0.45' : '';
    });

    btnRepeatBet.disabled = !isBetting || !hasLastBets || myBetTotal > 0;
    btnClearBets.disabled = !isBetting || myBetTotal <= 0;
    btnReadyToggle.disabled = !isBetting;
    btnReadyToggle.classList.toggle('active', isBetting && amReady);
    readyBtnLabel.textContent = amReady ? 'Ready ✓' : 'Ready';
    readyCountBadge.textContent = connectedCount > 0 ? `${readyCount}/${connectedCount}` : '';
  }

  function renderStaticDice(results, highlightMatches, counts = null, allUnique = false) {
    dieSlots.forEach((slot, idx) => {
      const val = results?.[idx];
      if (!val) {
        slot.className = 'die-slot';
        return;
      }
      const img = slot.querySelector('img');
      img.src = `/assets/die_${val}.svg`;
      img.alt = `Die ${val}`;
      if (!highlightMatches) {
        slot.className = 'die-slot revealed';
      } else if (allUnique) {
        slot.className = 'die-slot revealed unmatched';
      } else if ((counts?.[val] || 0) >= 2) {
        slot.className = 'die-slot revealed matched';
      } else {
        slot.className = 'die-slot revealed unmatched';
      }
    });
  }

  function cancelDiceRevealTimers() {
    for (const id of revealTimers) clearTimeout(id);
    revealTimers = [];
  }

  function startSyncedDiceReveal(state) {
    const results = state.diceResults || [];
    const elapsed = Math.max(0, serverNow() - (state.rollStartedAt || state.phaseStartedAt));
    const stepMs = 460;
    const initialDelay = 320;

    results.forEach((val, idx) => {
      const slot = dieSlots[idx];
      const img = slot.querySelector('img');
      const revealAt = initialDelay + idx * stepMs;

      if (elapsed >= revealAt) {
        img.src = `/assets/die_${val}.svg`;
        img.alt = `Die ${val}`;
        slot.className = 'die-slot revealed';
        return;
      }

      slot.className = 'die-slot tumbling';
      const delay = Math.max(0, revealAt - elapsed);
      const tid = setTimeout(() => {
        img.src = `/assets/die_${val}.svg`;
        img.alt = `Die ${val}`;
        slot.className = 'die-slot revealed bouncing';
        sound.dieReveal();
      }, delay);
      revealTimers.push(tid);
    });
  }

  function renderPayoutSummary(state, playAudio) {
    const myPayout = state.payouts?.[state.myPlayerId];
    payoutCard.hidden = false;

    if (!myPayout) {
      if (state.allUnique) {
        payoutCard.className = 'payout-card loss';
        payoutCard.innerHTML =
          `<div class="payout-head"><span class="payout-headline-loss">House Discard — 1 2 3 4 5 6</span><span>No bet placed</span></div>`;
        if (playAudio) sound.houseDiscard();
      } else {
        payoutCard.className = 'payout-card';
        payoutCard.innerHTML =
          `<div class="payout-head"><span>Sat out this round</span><span class="muted-note">Place chips next round!</span></div>`;
      }
      return;
    }

    const net = myPayout.net;
    const tone = net > 0 ? 'win' : net < 0 ? 'loss' : 'even';
    const headline = state.allUnique
      ? 'House Discard — All bets lost'
      : net > 0
        ? `Won +${net.toLocaleString()} net`
        : net < 0
          ? `Lost ${net.toLocaleString()}`
          : 'Break-even (0 net)';

    const chipsHtml = myPayout.details
      .map(d => {
        if (d.won) {
          return `<span class="payout-detail-chip won">${d.number}: ${d.bet}×${d.count} → ${d.credit}</span>`;
        }
        const tag = d.reason === 'house_discard' ? 'discard' : d.reason === 'single' ? '×1 no pay' : 'miss';
        return `<span class="payout-detail-chip lost">${d.number}: −${d.bet} (${tag})</span>`;
      })
      .join('');

    payoutCard.className = `payout-card ${tone}`;
    payoutCard.innerHTML =
      `<div class="payout-head">` +
        `<span class="payout-headline-${tone}">${escapeHtml(headline)}</span>` +
        `<span class="mono-num" style="font-size:0.78rem">Payout ${myPayout.credited.toLocaleString()}</span>` +
      `</div>` +
      `<div class="payout-details">${chipsHtml}</div>`;

    if (playAudio) {
      if (state.allUnique) sound.houseDiscard();
      else if (net > 0) sound.win();
      else if (net < 0) sound.loss();
    }
  }

  function renderRecentRolls() {
    const hist = gameState?.history || [];
    if (hist.length === 0) {
      recentRollsStrip.innerHTML = '<span class="muted-note">No rolls yet</span>';
      return;
    }
    const latest = hist.slice(-10).reverse();
    recentRollsStrip.innerHTML = latest
      .map(r => {
        const cls = r.allUnique ? 'roll-pill discard' : 'roll-pill';
        const txt = r.allUnique ? `R${r.round}: 1-6!` : `R${r.round}: ${r.results.join('·')}`;
        return `<span class="${cls}" title="${r.allUnique ? 'House Discard' : 'Roll result'}">${txt}</span>`;
      })
      .join('');
  }

  function renderStandings() {
    if (!gameState) return;
    const readySet = new Set(gameState.readyPlayerIds || []);
    const sorted = [...gameState.players].sort((a, b) => {
      if (b.balance !== a.balance) return b.balance - a.balance;
      return b.totalWon - a.totalWon;
    });

    liveStandingsList.innerHTML = '';
    sorted.forEach((p, idx) => {
      const row = document.createElement('div');
      row.className = `standing-row${p.id === gameState.myPlayerId ? ' me' : ''}${p.connected ? '' : ' offline'}`;
      const tags = [];
      if (p.isHost) tags.push('<span class="tag-badge tag-host">H</span>');
      if (readySet.has(p.id) && gameState.phase === 'BETTING') {
        tags.push('<span class="tag-badge tag-ready">Ready</span>');
      }

      const subParts = [];
      if (p.left) subParts.push('Left');
      else if (!p.connected) subParts.push('Offline');
      else if (p.currentBetTotal > 0 && gameState.phase !== 'PAYOUT') {
        subParts.push(`Bet ${formatCompact(p.currentBetTotal)}`);
      } else {
        subParts.push(`${p.roundsWon}W`);
      }

      const deltaHtml =
        p.lastRoundNet > 0
          ? `<span class="delta-pos">+${p.lastRoundNet.toLocaleString()}</span>`
          : p.lastRoundNet < 0
            ? `<span class="delta-neg">${p.lastRoundNet.toLocaleString()}</span>`
            : '';

      row.innerHTML =
        `<span class="standing-rank">${idx + 1}</span>` +
        `<span class="color-chip-dot" style="background:${escapeHtml(p.color)}"></span>` +
        `<div class="standing-meta">` +
          `<div class="player-name-wrap"><span class="player-name-text">${escapeHtml(p.name)}</span>${tags.join('')}</div>` +
          `<div class="standing-sub">${subParts.join(' · ')}</div>` +
        `</div>` +
        `<div class="standing-right">` +
          `<span class="standing-coins${p.balance < 0 ? ' negative' : ''}">${p.balance.toLocaleString()}</span>` +
          deltaHtml +
        `</div>`;
      liveStandingsList.appendChild(row);
    });
  }

  function renderStatsAndHistory() {
    if (!gameState) return;
    const freq = gameState.highlights?.frequencies || { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
    const maxFreq = Math.max(1, ...Object.values(freq));
    const hotNum = gameState.highlights?.hotNumber;

    frequencyBars.innerHTML = [1, 2, 3, 4, 5, 6]
      .map(n => {
        const count = freq[n] || 0;
        const pct = Math.round((count / maxFreq) * 100);
        const isHot = hotNum === n && count > 0;
        return (
          `<div class="freq-col">` +
            `<span class="freq-val">${count}</span>` +
            `<div class="freq-bar-track"><div class="freq-bar-fill${isHot ? ' hot' : ''}" style="height:${pct}%"></div></div>` +
            `<span class="freq-num">${n}</span>` +
          `</div>`
        );
      })
      .join('');

    const hist = gameState.history || [];
    if (hist.length === 0) {
      historyLogList.innerHTML = '<span class="muted-note">Rounds will appear here after the first roll.</span>';
      return;
    }

    historyLogList.innerHTML = hist
      .slice(-20)
      .reverse()
      .map(r => {
        const diceHtml = r.results
          .map(val => {
            const matched = !r.allUnique && (r.counts?.[val] || 0) >= 2;
            return `<span class="mini-die${matched ? ' match' : ''}">${val}</span>`;
          })
          .join('');
        const tag = r.allUnique
          ? '<span class="delta-neg">Discard</span>'
          : r.biggestWin
            ? `<span class="delta-pos">+${formatCompact(r.biggestWin.net)}</span>`
            : '<span class="muted-note">—</span>';
        return `<div class="history-row"><span class="mono-num" style="font-weight:700">R${r.round}</span><div class="history-dice">${diceHtml}</div>${tag}</div>`;
      })
      .join('');
  }

  // ── Leaderboard Rendering ────────────────────────────────
  function renderLeaderboard() {
    if (!gameState) return;
    const isHost = gameState.hostId === gameState.myPlayerId;
    const lb = gameState.leaderboard || [];
    const hl = gameState.highlights || {};

    lbEndReason.textContent = gameState.endReason === 'empty' ? 'Match Ended · Table Empty' : 'Time Up · Final Standings';

    // Podium (2nd, 1st, 3rd visual layout)
    leaderboardPodium.innerHTML = '';
    const order = [1, 0, 2];
    for (const idx of order) {
      const entry = lb[idx];
      if (!entry) continue;
      const visualRank = Math.min(3, entry.rank);
      const slot = document.createElement('div');
      slot.className = 'podium-slot';
      slot.innerHTML =
        `<span class="podium-rank-label">#${entry.rank}</span>` +
        `<div class="podium-pillar rank-${visualRank}">` +
          `<span class="podium-name">${escapeHtml(entry.name)}</span>` +
          `<span class="podium-score">${entry.balance.toLocaleString()}</span>` +
        `</div>`;
      leaderboardPodium.appendChild(slot);
    }

    // Highlights
    const bigWin = hl.biggestRoundWin;
    matchHighlights.innerHTML =
      `<div class="highlight-card"><span class="highlight-label">Rounds</span><span class="highlight-val">${hl.totalRounds || 0}</span><span class="highlight-sub">Played</span></div>` +
      `<div class="highlight-card"><span class="highlight-label">Hot Number</span><span class="highlight-val">${hl.hotNumber ?? '—'}</span><span class="highlight-sub">${hl.hotCount || 0} rolled</span></div>` +
      `<div class="highlight-card"><span class="highlight-label">Discards</span><span class="highlight-val">${hl.houseDiscards || 0}</span><span class="highlight-sub">1-2-3-4-5-6</span></div>` +
      `<div class="highlight-card"><span class="highlight-label">Top Round</span><span class="highlight-val">${bigWin ? '+' + formatCompact(bigWin.net) : '—'}</span><span class="highlight-sub">${bigWin ? escapeHtml(bigWin.playerName) : 'No win'}</span></div>`;

    // Full table
    leaderboardList.innerHTML = lb
      .map(entry => {
        const netSign = entry.netFromStart > 0 ? '+' : '';
        const netClass = entry.netFromStart > 0 ? 'delta-pos' : entry.netFromStart < 0 ? 'delta-neg' : 'muted-note';
        return (
          `<div class="lb-row">` +
            `<span class="standing-rank">#${entry.rank}</span>` +
            `<div class="player-identity">` +
              `<span class="color-chip-dot" style="background:${escapeHtml(entry.color)}"></span>` +
              `<span class="player-name-text">${escapeHtml(entry.name)}</span>` +
            `</div>` +
            `<span class="lb-stats">${entry.roundsWon}W · <span class="${netClass}">${netSign}${entry.netFromStart.toLocaleString()}</span></span>` +
            `<span class="lb-coins">${entry.balance.toLocaleString()}</span>` +
          `</div>`
        );
      })
      .join('');

    btnRematch.disabled = !isHost;
    btnRematch.textContent = isHost ? 'Rematch in Same Room' : 'Waiting for Host Rematch…';
  }

  // ── Chat Rendering ───────────────────────────────────────
  function appendChatMessage(msg, notify) {
    if (!msg?.id || renderedChatIds.has(msg.id)) return;
    renderedChatIds.add(msg.id);

    const el = document.createElement('div');
    if (msg.system) {
      el.className = 'chat-msg system';
      el.textContent = msg.text;
    } else {
      el.className = 'chat-msg';
      const author = document.createElement('span');
      author.className = 'chat-msg-author';
      author.style.color = msg.color || 'var(--crimson)';
      author.textContent = msg.name;
      const body = document.createElement('span');
      body.textContent = msg.text;
      el.appendChild(author);
      el.appendChild(body);
    }

    chatMessages.appendChild(el);
    chatMessages.scrollTop = chatMessages.scrollHeight;

    if (notify && !msg.system) {
      const visible = chatOpen || isDesktopChatSlotVisible();
      if (!visible) {
        bumpUnread();
        sound.chat();
      }
    }
  }

  // ── Smooth Server-Synced Timers ──────────────────────────
  function stopTimerLoop() {
    if (timerRafId !== null) {
      cancelAnimationFrame(timerRafId);
      timerRafId = null;
    }
  }

  function startTimerLoop() {
    stopTimerLoop();
    const tick = () => {
      if (!gameState || gameState.phase === 'LOBBY' || gameState.phase === 'ENDED') {
        stopTimerLoop();
        return;
      }

      const now = serverNow();

      // Match countdown clock
      if (gameState.matchEndsAt !== null) {
        const matchRem = Math.max(0, gameState.matchEndsAt - now);
        matchTimerText.textContent = formatClock(matchRem);
        matchClockEl.classList.toggle('urgent', matchRem <= 30_000 || gameState.isFinalRound);
      }

      // Phase progress strip
      const phaseTotal = Math.max(1, (gameState.phaseEndsAt || now) - (gameState.phaseStartedAt || now));
      const phaseRem = Math.max(0, (gameState.phaseEndsAt || now) - now);
      const pct = Math.min(100, (phaseRem / phaseTotal) * 100);
      const sec = Math.ceil(phaseRem / 1000);

      bettingTimerFill.style.width = `${pct}%`;
      if (gameState.phase === 'BETTING') {
        bettingTimerText.textContent = `${sec}s`;
        bettingTimerFill.className = `timer-fill${sec <= 5 ? ' urgent' : sec <= 10 ? ' warn' : ''}`;
        bettingTimerText.className = `timer-pill mono-num${sec <= 5 ? ' urgent' : ''}`;
        if (sec > 0 && sec <= 3 && sec !== lastUrgentSecond) {
          lastUrgentSecond = sec;
          sound.tickUrgent();
        }
      } else {
        bettingTimerText.textContent = gameState.phase === 'ROLLING' ? '🎲' : '—';
        bettingTimerFill.className = 'timer-fill warn';
        bettingTimerText.className = 'timer-pill mono-num';
      }

      timerRafId = requestAnimationFrame(tick);
    };
    timerRafId = requestAnimationFrame(tick);
  }

  // ── Confetti ─────────────────────────────────────────────
  function stopConfetti() {
    if (confettiRafId !== null) {
      cancelAnimationFrame(confettiRafId);
      confettiRafId = null;
    }
    const ctx = confettiCanvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
  }

  function startConfetti() {
    stopConfetti();
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = confettiCanvas.getContext('2d');
    if (!ctx) return;
    confettiCanvas.width = window.innerWidth;
    confettiCanvas.height = window.innerHeight;

    const palette = ['#b82925', '#e3ae45', '#1e7e4d', '#1e6f8c', '#c2410c', '#f6efe4'];
    const pieces = Array.from({ length: 90 }, () => ({
      x: Math.random() * confettiCanvas.width,
      y: Math.random() * -confettiCanvas.height * 0.8,
      w: 6 + Math.random() * 6,
      h: 4 + Math.random() * 4,
      color: palette[Math.floor(Math.random() * palette.length)],
      vx: (Math.random() - 0.5) * 2.2,
      vy: 1.8 + Math.random() * 2.8,
      r: Math.random() * 360,
      rv: (Math.random() - 0.5) * 7,
    }));

    let frame = 0;
    const draw = () => {
      if (frame > 240) {
        stopConfetti();
        return;
      }
      ctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.r += p.rv;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.r * Math.PI) / 180);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      frame += 1;
      confettiRafId = requestAnimationFrame(draw);
    };
    confettiRafId = requestAnimationFrame(draw);
  }

  // ── Visibility recovery ──────────────────────────────────
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && roomCode && !intentionalClose) {
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        connectWebSocket();
      }
    }
  });

  // ── Startup: deep link (?room=) or saved session reconnect ─
  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  const savedRoom = localStorage.getItem(STORAGE_KEYS.room);

  if (urlRoom) {
    const cleaned = urlRoom.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    roomCodeInput.value = cleaned;
    switchLobbyTab('join');
    lookupRoomPreview(cleaned);
    // Clean URL without losing state if user wants to share later
  } else if (savedRoom && savedRoom.length === 6) {
    joinRoomByCode(savedRoom, true);
  }
})();
