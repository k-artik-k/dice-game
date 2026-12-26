import {
  CURRENCY_META,
  DENOMINATIONS,
  GAME_CONSTANTS,
  REACTIONS,
  REACTION_LABELS,
  SHIRT_COLORS,
  TABLE_LAYOUTS,
  TABLE_LAYOUT_LABELS,
  TROUSER_COLORS,
  type Denomination,
  type TableLayout,
} from '../config.ts';
import { renderCharacterPreviewSvg, renderHeader, renderLayoutIconSvg } from '../components/brand.ts';
import { renderCustomQrSvg } from '../lib/qr.ts';
import {
  copyToClipboard,
  escapeHtml,
  formatRupees,
  getAppearance,
  getPlayerName,
  getSessionToken,
  setAppearance,
  setPlayerName,
} from '../lib/session.ts';
import { showToast } from '../lib/toast.ts';
import { tabletopAudio } from '../game/ambient-audio.ts';
import { VoiceChat, type VoicePeerState } from '../game/voice-chat.ts';
import { computeSeatTransforms } from '../game/layout.ts';
import { TabletopScene, type ViewMode } from '../game/tabletop-scene.ts';
import { renderErrorPage, type ErrorKind } from './error-pages.ts';
import { rollDiceFromSeed, sha256Hex } from '../../../src/rules.ts';
import type { ChatMessage, DieValue, LeaderboardEntry, ReactionEvent, RoomSnapshot } from '../../../src/types.ts';

const PHASE_LABELS: Record<string, string> = {
  LOBBY: 'Waiting',
  BETTING: 'Betting',
  LOCKED: 'Locked',
  ROLLING: 'Rolling',
  PAYOUT: 'Payout',
  ENDED: 'Finished',
};

function formatClock(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

function downloadStandingsPng(roomCode: string, entries: LeaderboardEntry[], totalRounds: number): void {
  const rowH = 44;
  const w = 920;
  const h = 140 + entries.length * rowH + 40;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#FAF7F2';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#2C1B12';
  ctx.fillRect(0, 0, w, 82);

  ctx.fillStyle = '#FAF7F2';
  ctx.font = '700 30px "Bitter", Georgia, serif';
  ctx.fillText(`Dice Game · ${roomCode}`, 32, 48);
  ctx.font = '600 16px "IBM Plex Sans", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`${totalRounds} rounds`, w - 32, 46);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#544236';
  ctx.font = '700 13px "IBM Plex Sans", sans-serif';
  const cols = [
    ['#', 32], ['PLAYER', 76], ['BALANCE', 360], ['WAGERED', 485], ['EARNINGS', 610], ['DEBT', 725], ['NET', 830],
  ] as const;
  for (const [label, x] of cols) ctx.fillText(label, x, 114);
  ctx.fillStyle = '#2C1B12';
  ctx.fillRect(28, 124, w - 56, 2);

  entries.forEach((e, idx) => {
    const y = 158 + idx * rowH;
    if (idx % 2 === 1) {
      ctx.fillStyle = '#F1ECE3';
      ctx.fillRect(28, y - 24, w - 56, rowH);
    }
    ctx.font = '700 16px "IBM Plex Sans", sans-serif';
    ctx.fillStyle = '#221710';
    ctx.fillText(`#${e.rank}`, 32, y);
    ctx.fillText(e.name, 76, y);
    ctx.font = '500 15px "IBM Plex Sans", sans-serif';
    ctx.fillText(formatRupees(e.finalBalance), 360, y);
    ctx.fillText(formatRupees(e.totalWagered), 485, y);
    ctx.fillText(formatRupees(e.totalEarnings), 610, y);
    ctx.fillText(formatRupees(e.remainingDebt), 725, y);
    ctx.font = '700 15px "IBM Plex Sans", sans-serif';
    ctx.fillStyle = e.netResult > 0 ? '#33593E' : e.netResult < 0 ? '#8F2D24' : '#221710';
    ctx.fillText(`${e.netResult > 0 ? '+' : ''}${formatRupees(e.netResult)}`, 830, y);
  });

  const a = document.createElement('a');
  a.download = `dice-game-${roomCode}.png`;
  a.href = canvas.toDataURL('image/png');
  a.click();
}

export function mountPlayPage(
  roomCode: string,
  navigate: (path: string, replace?: boolean) => void
): { element: HTMLElement; cleanup: () => void } {
  const root = document.createElement('div');
  let disposed = false;
  let ws: WebSocket | null = null;
  let pingTimer: number | null = null;
  let reconnectTimer: number | null = null;
  let reconnectAttempts = 0;
  let intentionalClose = false;
  let clockRaf: number | null = null;

  let state: RoomSnapshot | null = null;
  let clockOffsetMs = 0;
  let selectedDenom: Denomination = 100;
  let scene: TabletopScene | null = null;
  let mountedMode: 'none' | 'name-gate' | 'lobby' | 'game' | 'error' = 'none';
  let reactionOpen = false;
  let chatOpen = false;
  let audioOpen = false;
  let rollsOpen = false;
  let lastRoundAudible = -1;
  let lastRollSfxKey = '';
  let lastAnnouncedKey = '';
  let cachedQrUrl = '';
  let cachedQrSvg = '';
  let creditModalOpen = false;
  let enteredPin = '';
  let pinNeeded = false;
  let pendingConfirmCell: DieValue | null = null;
  let isSpectating = new URLSearchParams(window.location.search).get('watch') === '1';
  let pendingLeavePath: string | null = null;
  let verifiedRounds = new Map<number, 'ok' | 'fail'>();
  let lastAmbienceMatchKey = '';
  let lastBalanceShown: number | null = null;
  let winStreak = 0;
  let lastStreakRound = -1;
  let bestRoundNetSeen = 0;
  let roundsPlayedSeen = 0;
  let roundsWonSeen = 0;
  let povHintDismissed = localStorage.getItem('dg_pov_hint_seen') === '1';
  let lastLookSentAt = 0;
  let pendingLook: { yaw: number; pitch: number } | null = null;
  let lookFlushTimer: number | null = null;
  const savedView = localStorage.getItem('dg_view_mode');
  const isSmallPortrait = window.innerWidth <= 720 && window.innerWidth < window.innerHeight;
  let viewMode: ViewMode = savedView === 'top' || savedView === 'pov' ? savedView : isSmallPortrait ? 'top' : 'pov';

  const sessionToken = getSessionToken();

  const send = (payload: unknown): boolean => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      showToast('Reconnecting…', 'info', 1600);
      return false;
    }
    ws.send(JSON.stringify(payload));
    return true;
  };

  const syncVoiceButtons = () => {
    const label = !voice.isActive() ? 'Mic' : voice.isMuted() ? 'Muted' : 'Mic on';
    const clsOn = voice.isActive() && !voice.isMuted();
    for (const sel of ['#btn-voice-toggle', '#btn-lobby-mic']) {
      const btn = root.querySelector(sel) as HTMLButtonElement | null;
      if (!btn) continue;
      btn.textContent = label;
      btn.classList.toggle('btn-voice-on', clsOn);
      btn.classList.toggle('btn-voice-muted', voice.isActive() && voice.isMuted());
    }
    const speaking = voice.getSpeakingIds();
    root.querySelectorAll<HTMLElement>('[data-roster-pid]').forEach(el => {
      const pid = el.dataset.rosterPid || '';
      const dot = el.querySelector('.voice-dot') as HTMLElement | null;
      if (!dot) return;
      const peer = voice.getPeerStates().get(pid);
      const isMe = state && pid === state.myPlayerId;
      const isOn = isMe ? voice.isActive() : Boolean(peer?.active);
      const isSpk = speaking.has(pid) || (isMe && speaking.has('me'));
      dot.hidden = !isOn;
      dot.classList.toggle('speaking', isSpk);
      dot.classList.toggle('muted', Boolean(isMe ? voice.isMuted() : peer?.muted));
    });
  };

  const voice = new VoiceChat({
    send,
    onStatusChange: syncVoiceButtons,
    onSpeakingChange: ids => {
      if (scene && state) {
        const mapped = new Set<string>(ids);
        if (mapped.has('me') && state.myPlayerId) mapped.add(state.myPlayerId);
        scene.setSpeakingPlayers(mapped);
      }
      syncVoiceButtons();
    },
    onNotice: (msg, kind) => showToast(msg, kind, 2400),
  });

  const announce = (text: string) => {
    const live = root.querySelector('#sr-live-region') as HTMLElement | null;
    if (live) live.textContent = text;
  };

  const ensureLeaveModal = (): HTMLElement => {
    let modal = document.getElementById('leave-confirm-modal') as HTMLElement | null;
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'leave-confirm-modal';
      modal.className = 'modal-backdrop';
      modal.hidden = true;
      modal.innerHTML = `
        <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="leave-modal-title">
          <h2 id="leave-modal-title">Leave table?</h2>
          <p class="stat-label" style="color:var(--ink-secondary);text-transform:none;letter-spacing:0;font-size:0.86rem;font-weight:400">You will leave this room and return home.</p>
          <div style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:0.25rem">
            <button id="btn-leave-cancel" class="btn btn-sm" type="button">Stay</button>
            <button id="btn-leave-confirm" class="btn btn-sm btn-accent" type="button">Leave</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
      modal.addEventListener('click', e => {
        if (e.target === modal) closeLeaveModal();
      });
      modal.querySelector('#btn-leave-cancel')?.addEventListener('click', closeLeaveModal);
      modal.querySelector('#btn-leave-confirm')?.addEventListener('click', () => {
        const dest = pendingLeavePath || '/';
        closeLeaveModal();
        leaveAndGo(dest);
      });
    }
    return modal;
  };

  const closeLeaveModal = () => {
    pendingLeavePath = null;
    const modal = document.getElementById('leave-confirm-modal');
    if (modal) modal.hidden = true;
  };

  const requestLeave = (path: string) => {
    if (!state || state.phase === 'ENDED' || state.isSpectator) {
      leaveAndGo(path);
      return;
    }
    pendingLeavePath = path;
    const modal = ensureLeaveModal();
    modal.hidden = false;
    (modal.querySelector('#btn-leave-cancel') as HTMLButtonElement | null)?.focus();
  };

  const destroyScene = () => {
    if (clockRaf !== null) {
      cancelAnimationFrame(clockRaf);
      clockRaf = null;
    }
    if (scene) {
      scene.dispose();
      scene = null;
    }
  };

  const showError = (kind: ErrorKind) => {
    if (disposed) return;
    tabletopAudio.stopAmbience();
    destroyScene();
    mountedMode = 'error';
    root.innerHTML = '';
    root.appendChild(renderErrorPage(kind, navigate, roomCode));
  };

  const showNameGate = (requirePin = false, pinErr = '') => {
    if (disposed) return;
    tabletopAudio.stopAmbience();
    destroyScene();
    pinNeeded = requirePin;
    mountedMode = 'name-gate';
    const app = getAppearance();
    let chosenShirt = app.shirtColor;
    let chosenTrouser = app.trouserColor;

    root.innerHTML = '';
    root.appendChild(renderHeader('', path => navigate(path)));

    const main = document.createElement('main');
    main.className = 'home-minimal';
    main.innerHTML = `
      <form class="name-gate-card" id="name-gate-form" novalidate>
        <h1 class="page-title" style="font-size:1.45rem">${isSpectating ? `Watch ${escapeHtml(roomCode)}` : `Table ${escapeHtml(roomCode)}`}</h1>
        ${
          isSpectating
            ? ''
            : `<div>
                <label class="field-label" for="gate-name-input">Your name</label>
                <input id="gate-name-input" class="text-input" type="text" maxlength="20" value="${escapeHtml(getPlayerName())}" placeholder="Enter your name" required autocomplete="nickname">
              </div>`
        }
        ${
          requirePin
            ? `<div>
                <label class="field-label" for="gate-pin-input">Room PIN</label>
                <input id="gate-pin-input" class="text-input" type="text" maxlength="8" placeholder="PIN" value="${escapeHtml(enteredPin)}" required autocomplete="off">
                ${pinErr ? `<span class="stat-label" style="color:var(--danger);margin-top:0.25rem">${escapeHtml(pinErr)}</span>` : ''}
              </div>`
            : ''
        }
        ${
          isSpectating
            ? ''
            : `<div class="appearance-box">
                <div class="char-preview-frame" id="gate-preview">${renderCharacterPreviewSvg({ shirtColor: chosenShirt, trouserColor: chosenTrouser })}</div>
                <div style="display:flex;flex-direction:column;gap:0.6rem">
                  <div>
                    <span class="field-label">Shirt</span>
                    <div class="swatch-row" id="gate-shirts">
                      ${SHIRT_COLORS.map(
                        c => `<button type="button" class="swatch-btn${c.hex === chosenShirt ? ' selected' : ''}" data-hex="${c.hex}" aria-label="Shirt ${c.label}" style="background:${c.hex}"></button>`
                      ).join('')}
                    </div>
                  </div>
                  <div>
                    <span class="field-label">Trousers</span>
                    <div class="swatch-row" id="gate-trousers">
                      ${TROUSER_COLORS.map(
                        c => `<button type="button" class="swatch-btn${c.hex === chosenTrouser ? ' selected' : ''}" data-hex="${c.hex}" aria-label="Trousers ${c.label}" style="background:${c.hex}"></button>`
                      ).join('')}
                    </div>
                  </div>
                </div>
              </div>`
        }
        <button type="submit" class="btn btn-primary">${isSpectating ? 'Watch table' : 'Enter table'}</button>
      </form>
    `;

    const refreshPreview = () => {
      setAppearance({ shirtColor: chosenShirt, trouserColor: chosenTrouser });
      const prevEl = main.querySelector('#gate-preview') as HTMLElement | null;
      if (prevEl) {
        prevEl.innerHTML = renderCharacterPreviewSvg({
          shirtColor: chosenShirt,
          trouserColor: chosenTrouser,
        });
      }
    };

    main.querySelectorAll('#gate-shirts .swatch-btn').forEach(b => {
      b.addEventListener('click', () => {
        chosenShirt = (b as HTMLElement).dataset.hex!;
        main.querySelectorAll('#gate-shirts .swatch-btn').forEach(x => x.classList.toggle('selected', x === b));
        refreshPreview();
      });
    });
    main.querySelectorAll('#gate-trousers .swatch-btn').forEach(b => {
      b.addEventListener('click', () => {
        chosenTrouser = (b as HTMLElement).dataset.hex!;
        main.querySelectorAll('#gate-trousers .swatch-btn').forEach(x => x.classList.toggle('selected', x === b));
        refreshPreview();
      });
    });

    const nameEl = main.querySelector('#gate-name-input') as HTMLInputElement | null;
    const pinEl = main.querySelector('#gate-pin-input') as HTMLInputElement | null;
    main.querySelector('#name-gate-form')?.addEventListener('submit', e => {
      e.preventDefault();
      if (!isSpectating && nameEl) {
        const val = nameEl.value.trim();
        if (!val) {
          showToast('Enter your name', 'error');
          nameEl.focus();
          return;
        }
        setPlayerName(val);
        setAppearance({ shirtColor: chosenShirt, trouserColor: chosenTrouser });
      }
      if (requirePin && pinEl) {
        enteredPin = pinEl.value.trim();
        if (!enteredPin) {
          showToast('Enter room PIN', 'error');
          pinEl.focus();
          return;
        }
      }
      connect();
    });

    root.appendChild(main);
    (nameEl && !nameEl.value ? nameEl : pinEl || nameEl)?.focus();
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && pendingLeavePath !== null) {
      closeLeaveModal();
      return;
    }
    if (mountedMode !== 'game' || !state) return;
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (ev.key === 'Escape') {
      reactionOpen = false;
      chatOpen = false;
      audioOpen = false;
      rollsOpen = false;
      creditModalOpen = false;
      ['#reaction-strip', '#chat-pop', '#audio-popover', '#rolls-drawer', '#credit-modal'].forEach(sel => {
        const el = root.querySelector(sel) as HTMLElement | null;
        if (el) el.hidden = true;
      });
      return;
    }

    if (state.isSpectator) return;

    const idx = Number(ev.key) - 1;
    if (ev.key >= '1' && ev.key <= '5' && idx >= 0 && idx < DENOMINATIONS.length) {
      selectedDenom = DENOMINATIONS[idx];
      root.querySelectorAll('.denom-btn').forEach(b => {
        b.classList.toggle('selected', Number((b as HTMLElement).dataset.denom) === selectedDenom);
      });
      return;
    }

    if ((ev.key === 'z' || ev.key === 'Z') && state.phase === 'BETTING') {
      send({ type: 'bet:undo' });
    }
  };
  window.addEventListener('keydown', onKeyDown);

  // ── Pre-Match Lobby ──────────────────────────────────────

  const renderLobby = () => {
    if (!state) return;
    tabletopAudio.stopAmbience();
    if (mountedMode !== 'lobby') {
      destroyScene();
      mountedMode = 'lobby';
      root.innerHTML = '';
      root.appendChild(renderHeader('', path => requestLeave(path)));

      const main = document.createElement('main');
      main.className = 'page-wrap wide';
      main.id = 'lobby-main';
      root.appendChild(main);
    }

    const main = root.querySelector('#lobby-main') as HTMLElement;
    const isHost = !state.isSpectator && state.hostId === state.myPlayerId;
    const me = state.players.find(p => p.id === state!.myPlayerId);
    const myAppearance = me?.appearance ?? getAppearance();
    const inviteUrl = `${window.location.origin}/play/${state.code}`;

    if (cachedQrUrl !== inviteUrl) {
      cachedQrUrl = inviteUrl;
      cachedQrSvg = renderCustomQrSvg(inviteUrl, state.code);
    }

    const seatedPlayers = state.players.filter(p => !p.left);

    main.innerHTML = `
      <div class="lobby-hero-bar">
        <div class="lobby-hero-info">
          <div class="lobby-kicker">${state.config.isPublic ? 'Public' : 'Private'}${state.config.hasPin ? ' · PIN' : ''}${state.config.isLocked ? ' · Locked' : ''} · ${TABLE_LAYOUT_LABELS[state.config.tableLayout]} · ${state.config.durationMinutes}m${state.spectatorCount > 0 ? ` · ${state.spectatorCount} watching` : ''}</div>
          <h1 class="lobby-hero-title">${escapeHtml(state.config.roomName || `Table ${state.code}`)}</h1>
          <div class="lobby-code-actions">
            <span class="lobby-code tabular">${escapeHtml(state.code)}</span>
            <button id="btn-copy-code" class="btn btn-sm" type="button">Copy code</button>
            <button id="btn-copy-link" class="btn btn-sm" type="button">Copy link</button>
            ${isHost ? `<button id="btn-lock-room" class="btn btn-sm" type="button">${state.config.isLocked ? 'Unlock' : 'Lock'}</button>` : ''}
            ${isHost ? `<button id="btn-rotate-code" class="btn btn-sm" type="button">New code</button>` : ''}
            ${!state.isSpectator ? `<button id="btn-lobby-mic" class="btn btn-sm" type="button">Mic</button>` : ''}
            <button id="btn-leave-lobby" class="btn btn-sm" type="button">Leave</button>
          </div>
        </div>

        <div class="lobby-hero-right">
          <div class="qr-ticket">${cachedQrSvg}</div>
          <div class="lobby-start-slot">
            ${
              state.isSpectator
                ? '<span class="roster-tag">Watching</span>'
                : isHost
                  ? '<button id="btn-start-match" class="btn btn-primary btn-lg" type="button">Start match</button>'
                  : '<span class="roster-tag">Waiting for host</span>'
            }
            <button id="btn-claim-host" class="btn btn-sm" type="button" hidden>Claim host</button>
          </div>
        </div>
      </div>

      <div class="lobby-body-grid">
        <div class="lobby-col">
          <div class="panel-box">
            <div class="page-head-row" style="margin-bottom:0.65rem">
              <h2 style="margin-bottom:0">Players</h2>
              <span class="stat-label tabular">${seatedPlayers.length} / ${state.config.maxPlayers}</span>
            </div>
            <div>
              ${seatedPlayers
                .map(
                  p => `
                <div class="roster-item" data-roster-pid="${escapeHtml(p.id)}">
                  <div class="roster-person">
                    <span class="swatch-pair"><span style="background:${escapeHtml(p.appearance.shirtColor)}"></span><span style="background:${escapeHtml(p.appearance.trouserColor)}"></span></span>
                    <span style="font-weight:600;font-size:0.9rem">${escapeHtml(p.name)}</span>
                    <span class="voice-dot" hidden title="Voice"></span>
                  </div>
                  <div style="display:flex;gap:0.35rem;align-items:center">
                    ${p.isHost ? '<span class="roster-tag host">Host</span>' : ''}
                    ${p.id === state!.myPlayerId ? '<span class="roster-tag">You</span>' : ''}
                    ${!p.connected ? '<span class="roster-tag">Offline</span>' : ''}
                    ${isHost && p.id !== state!.myPlayerId ? `<button class="btn btn-sm" data-kick-id="${escapeHtml(p.id)}" type="button">Kick</button>` : ''}
                  </div>
                </div>`
                )
                .join('')}
            </div>
          </div>

          ${
            state.isSpectator
              ? ''
              : `<div class="panel-box">
                  <h2>Character</h2>
                  <div class="appearance-box">
                    <div class="char-preview-frame">${renderCharacterPreviewSvg(myAppearance)}</div>
                    <div style="display:flex;flex-direction:column;gap:0.65rem">
                      <div>
                        <span class="field-label">Shirt</span>
                        <div class="swatch-row" id="lobby-shirt-swatches">
                          ${SHIRT_COLORS.map(
                            c => `<button type="button" class="swatch-btn${c.hex.toUpperCase() === myAppearance.shirtColor.toUpperCase() ? ' selected' : ''}" data-hex="${c.hex}" aria-label="Shirt ${c.label}" style="background:${c.hex}"></button>`
                          ).join('')}
                        </div>
                      </div>
                      <div>
                        <span class="field-label">Trousers</span>
                        <div class="swatch-row" id="lobby-trouser-swatches">
                          ${TROUSER_COLORS.map(
                            c => `<button type="button" class="swatch-btn${c.hex.toUpperCase() === myAppearance.trouserColor.toUpperCase() ? ' selected' : ''}" data-hex="${c.hex}" aria-label="Trousers ${c.label}" style="background:${c.hex}"></button>`
                          ).join('')}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>`
          }
        </div>

        <div class="lobby-col">
          <div class="panel-box">
            <div class="page-head-row" style="margin-bottom:0.55rem">
              <h2 style="margin-bottom:0">Seats</h2>
              <span class="stat-label">${state.isSpectator ? 'View only' : 'Click an empty seat to move'}</span>
            </div>
            <div class="seat-map" aria-label="Table seats">
              <div class="seat-map-table">${TABLE_LAYOUT_LABELS[state.config.tableLayout]}</div>
              ${(() => {
                const slots = computeSeatTransforms(state!.config.maxPlayers, false);
                return slots
                  .map((s, idx) => {
                    const occupant = seatedPlayers.find(p => p.seatIndex === idx);
                    const leftPct = 50 + (s.x / 8.2) * 100;
                    const topPct = 50 + (s.z / 5.4) * 100;
                    const isMe = occupant?.id === state!.myPlayerId;
                    if (occupant) {
                      return `<button type="button" class="seat-slot occupied${isMe ? ' me' : ''}" style="left:${leftPct.toFixed(1)}%;top:${topPct.toFixed(1)}%" disabled title="${escapeHtml(occupant.name)}">
                        <span class="swatch-pair"><span style="background:${escapeHtml(occupant.appearance.shirtColor)}"></span><span style="background:${escapeHtml(occupant.appearance.trouserColor)}"></span></span>
                        <span class="seat-name">${escapeHtml(occupant.name)}</span>
                      </button>`;
                    }
                    return `<button type="button" class="seat-slot empty" data-pick-seat="${idx}" style="left:${leftPct.toFixed(1)}%;top:${topPct.toFixed(1)}%" ${state!.isSpectator ? 'disabled' : ''}>Seat ${idx + 1}</button>`;
                  })
                  .join('');
              })()}
            </div>
          </div>

          <div class="panel-box">
            <h2>Settings</h2>
            <div style="margin-bottom:0.9rem">
              <span class="field-label">Table layout</span>
              <div class="layout-picker compact" data-lobby-layout>
                ${TABLE_LAYOUTS.map(
                  l => `
                  <button type="button" class="layout-card${l === state!.config.tableLayout ? ' selected' : ''}" data-layout="${l}" ${isHost ? '' : 'disabled'}>
                    ${renderLayoutIconSvg(l)}
                    <span>${TABLE_LAYOUT_LABELS[l]}</span>
                  </button>`
                ).join('')}
              </div>
            </div>

            <div class="setup-row-2">
              <div>
                <span class="field-label">Duration</span>
                <div class="option-strip" data-lobby-cfg="durationMinutes">
                  ${GAME_CONSTANTS.ALLOWED_DURATIONS_MIN.map(
                    m => `<button type="button" class="option-box tabular${m === state!.config.durationMinutes ? ' selected' : ''}" data-val="${m}" ${isHost ? '' : 'disabled'}>${m}m</button>`
                  ).join('')}
                </div>
              </div>
              <div>
                <span class="field-label">Bet window</span>
                <div class="option-strip" data-lobby-cfg="bettingSeconds">
                  ${GAME_CONSTANTS.ALLOWED_BETTING_SEC.map(
                    s => `<button type="button" class="option-box tabular${s === state!.config.bettingSeconds ? ' selected' : ''}" data-val="${s}" ${isHost ? '' : 'disabled'}>${s}s</button>`
                  ).join('')}
                </div>
              </div>
            </div>

            <div class="setup-row-2" style="margin-top:0.85rem">
              <div>
                <span class="field-label">Starting balance</span>
                <div class="option-strip" data-lobby-cfg="startingCoins">
                  ${GAME_CONSTANTS.ALLOWED_STARTING_COINS.map(
                    c => `<button type="button" class="option-box tabular${c === state!.config.startingCoins ? ' selected' : ''}" data-val="${c}" ${isHost ? '' : 'disabled'}>₹${c.toLocaleString('en-IN')}</button>`
                  ).join('')}
                </div>
              </div>
              <div>
                <span class="field-label">Credit limit</span>
                <div class="option-strip" data-lobby-cfg="creditLimit">
                  ${GAME_CONSTANTS.ALLOWED_CREDIT_LIMITS.map(
                    l => `<button type="button" class="option-box tabular${l === state!.config.creditLimit ? ' selected' : ''}" data-val="${l}" ${isHost ? '' : 'disabled'}>${l === 0 ? 'Off' : `₹${l.toLocaleString('en-IN')}`}</button>`
                  ).join('')}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    main.querySelector('#btn-leave-lobby')?.addEventListener('click', () => requestLeave('/'));
    main.querySelector('#btn-copy-code')?.addEventListener('click', async () => {
      if (await copyToClipboard(state!.code)) showToast('Copied', 'ok', 1400);
    });
    main.querySelector('#btn-copy-link')?.addEventListener('click', async () => {
      if (await copyToClipboard(inviteUrl)) showToast('Copied', 'ok', 1400);
    });
    main.querySelector('#btn-lock-room')?.addEventListener('click', () => {
      send({ type: 'room:config', config: { isLocked: !state!.config.isLocked } });
    });
    main.querySelector('#btn-rotate-code')?.addEventListener('click', () => {
      send({ type: 'room:rotate-code' });
    });
    main.querySelector('#btn-lobby-mic')?.addEventListener('click', () => {
      voice.toggleMic();
    });
    main.querySelector('#btn-start-match')?.addEventListener('click', () => {
      tabletopAudio.enableAmbience();
      send({ type: 'match:start' });
    });
    syncVoiceButtons();

    main.querySelectorAll('[data-kick-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const pid = (btn as HTMLElement).dataset.kickId;
        if (pid) send({ type: 'player:kick', playerId: pid });
      });
    });

    main.querySelectorAll('[data-pick-seat]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number((btn as HTMLElement).dataset.pickSeat);
        if (Number.isInteger(idx)) send({ type: 'seat:pick', seatIndex: idx });
      });
    });

    const claimBtn = main.querySelector('#btn-claim-host') as HTMLButtonElement;
    if (!isHost && state.hostCanBeClaimedAt && Date.now() + clockOffsetMs >= state.hostCanBeClaimedAt) {
      claimBtn.hidden = false;
    }
    claimBtn.addEventListener('click', () => send({ type: 'host:claim' }));

    main.querySelectorAll('[data-lobby-layout] .layout-card').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!isHost) return;
        send({ type: 'room:config', config: { tableLayout: (btn as HTMLElement).dataset.layout as TableLayout } });
      });
    });

    main.querySelectorAll('[data-lobby-cfg]').forEach(group => {
      const key = (group as HTMLElement).dataset.lobbyCfg as
        | 'durationMinutes'
        | 'bettingSeconds'
        | 'startingCoins'
        | 'creditLimit';
      group.querySelectorAll('.option-box').forEach(btn => {
        btn.addEventListener('click', () => {
          if (!isHost) return;
          send({ type: 'room:config', config: { [key]: Number((btn as HTMLElement).dataset.val) } });
        });
      });
    });

    main.querySelectorAll('#lobby-shirt-swatches .swatch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const next = { shirtColor: (btn as HTMLElement).dataset.hex!, trouserColor: myAppearance.trouserColor };
        setAppearance(next);
        send({ type: 'appearance:update', appearance: next });
      });
    });
    main.querySelectorAll('#lobby-trouser-swatches .swatch-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const next = { shirtColor: myAppearance.shirtColor, trouserColor: (btn as HTMLElement).dataset.hex! };
        setAppearance(next);
        send({ type: 'appearance:update', appearance: next });
      });
    });
  };

  // ── Game Table Shell ─────────────────────────────────────

  const ensureGameShell = () => {
    if (mountedMode === 'game') return;
    mountedMode = 'game';
    root.innerHTML = `
      <div class="game-shell">
        <div id="sr-live-region" class="sr-only" aria-live="polite" aria-atomic="true"></div>
        <header class="game-header">
          <div class="gh-left">
            <div class="stat-inline" id="hud-bal-wrap">
              <span class="stat-label">Bal</span>
              <span id="hud-balance" class="stat-value tabular">₹0</span>
              <span id="hud-streak" class="streak-tag" hidden></span>
            </div>
            <div class="stat-inline" id="hud-debt-wrap" hidden>
              <span class="stat-label">Debt</span>
              <span id="hud-debt" class="stat-value debt tabular">₹0</span>
            </div>
            <span id="hud-spectator-tag" class="roster-tag" hidden>Watching</span>
          </div>

          <div class="gh-center">
            <span id="hud-state-tag" class="state-tag">Waiting</span>
            <span id="hud-round-num" class="stat-label tabular">R1</span>
            <span id="hud-match-timer" class="stat-value tabular">00:00</span>
            <span id="hud-bet-timer" class="stat-value tabular muted">--</span>
          </div>

          <div class="gh-right">
            <button id="btn-view-toggle" class="btn btn-sm" type="button" title="Switch camera view">${viewMode === 'pov' ? 'Top' : 'POV'}</button>
            <button id="btn-voice-toggle" class="btn btn-sm" type="button">Mic</button>
            <button id="btn-rolls-toggle" class="btn btn-sm" type="button">Rolls</button>
            <button id="btn-audio-toggle" class="btn btn-sm" type="button">Audio</button>
            <button id="btn-leave-game" class="btn btn-sm" type="button">Leave</button>
          </div>
          <div class="header-timer-track" aria-hidden="true"><div id="hud-timer-bar" class="header-timer-fill"></div></div>
        </header>

        <div class="scene-stage" id="scene-stage">
          <canvas id="tabletop-canvas" aria-label="Dice table"></canvas>
          <div class="stage-overlay" id="stage-labels"></div>
          <div id="hot-cold-strip" class="hot-cold-strip" hidden></div>
          <div id="pov-cell-pill" class="pov-cell-pill tabular" hidden></div>
          <div id="pov-drag-hint" class="pov-drag-hint" ${viewMode === 'pov' && !povHintDismissed ? '' : 'hidden'}>Drag to look · double-click to reset</div>
          <div id="payout-banner" class="payout-banner" hidden></div>
          <button id="btn-pov-reset" class="btn btn-sm btn-pov-reset" type="button" hidden>Reset view</button>

          <div class="audio-pop" id="audio-popover" hidden>
            <div class="audio-row">
              <span>Ambience</span>
              <button id="btn-amb-mute" class="btn btn-sm" type="button">On</button>
            </div>
            <input id="range-amb-vol" type="range" min="0" max="1" step="0.05" aria-label="Ambience volume">
            <div class="audio-row">
              <span>Effects</span>
              <button id="btn-sfx-mute" class="btn btn-sm" type="button">On</button>
            </div>
          </div>

          <div class="rolls-drawer" id="rolls-drawer" hidden></div>

          <div id="reaction-strip" class="reaction-strip" hidden>
            ${REACTIONS.map(
              r => `<button type="button" class="btn btn-sm" data-react="${r}">${REACTION_LABELS[r]}</button>`
            ).join('')}
          </div>

          <div id="chat-pop" class="chat-pop" hidden>
            <form id="chat-pop-form" class="chat-pop-form">
              <input id="chat-pop-input" class="text-input" type="text" maxlength="160" placeholder="Message" aria-label="Message" autocomplete="off">
              <button type="submit" class="btn btn-primary btn-sm">Send</button>
            </form>
          </div>

          <div id="webgl-error" class="scene-loading" hidden>
            <h2>WebGL unavailable</h2>
          </div>

          <div id="scoreboard-wrap" class="scoreboard-wrap" hidden></div>
        </div>

        <footer class="betting-dock" id="betting-dock" aria-label="Notes">
          <div class="denom-bar" role="radiogroup" aria-label="Note denominations">
            ${DENOMINATIONS.map(
              d => `
              <button type="button" class="denom-btn${d === selectedDenom ? ' selected' : ''}" data-denom="${d}">
                <span class="denom-amt tabular">${CURRENCY_META[d].label}</span>
              </button>`
            ).join('')}
          </div>

          <div class="dock-bottom-row">
            <div class="dock-actions">
              <button id="btn-undo" class="btn btn-sm" type="button">Undo</button>
              <button id="btn-repeat" class="btn btn-sm" type="button">Repeat</button>
              <button id="btn-clear" class="btn btn-sm" type="button">Clear</button>
              <button id="btn-ready" class="btn btn-sm" type="button">Ready</button>
              <button id="btn-credit" class="btn btn-sm btn-accent" type="button" hidden>Credit</button>
            </div>
            <div class="dock-right">
              <button id="btn-toggle-react" class="btn btn-sm" type="button">React</button>
              <button id="btn-toggle-chat" class="btn btn-sm" type="button">Chat</button>
            </div>
          </div>
        </footer>

        <div id="credit-modal" class="modal-backdrop" hidden>
          <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="credit-title">
            <h2 id="credit-title">Credit</h2>
            <p id="credit-modal-copy" class="stat-label tabular"></p>
            <div class="credit-amounts" id="credit-amounts"></div>
            <button id="btn-credit-close" class="btn btn-sm" type="button">Cancel</button>
          </div>
        </div>
      </div>
    `;

    root.querySelector('#btn-leave-game')?.addEventListener('click', () => requestLeave('/'));
    root.querySelector('#btn-view-toggle')?.addEventListener('click', () => {
      viewMode = viewMode === 'pov' ? 'top' : 'pov';
      localStorage.setItem('dg_view_mode', viewMode);
      const toggleBtn = root.querySelector('#btn-view-toggle') as HTMLButtonElement | null;
      if (toggleBtn) toggleBtn.textContent = viewMode === 'pov' ? 'Top' : 'POV';
      scene?.setViewMode(viewMode);
      const resetBtn = root.querySelector('#btn-pov-reset') as HTMLElement | null;
      if (resetBtn) resetBtn.hidden = viewMode !== 'pov' || !(scene?.isPovMoved() ?? false);
      const hintEl = root.querySelector('#pov-drag-hint') as HTMLElement | null;
      if (hintEl) hintEl.hidden = viewMode !== 'pov' || povHintDismissed;
      const pill = root.querySelector('#pov-cell-pill') as HTMLElement | null;
      if (pill && viewMode === 'top') pill.hidden = true;
    });
    root.querySelector('#btn-pov-reset')?.addEventListener('click', () => {
      scene?.resetPovCamera();
    });
    root.querySelector('#btn-voice-toggle')?.addEventListener('click', () => {
      voice.toggleMic();
    });

    root.querySelector('#btn-rolls-toggle')?.addEventListener('click', () => {
      rollsOpen = !rollsOpen;
      audioOpen = false;
      (root.querySelector('#audio-popover') as HTMLElement).hidden = true;
      renderRollsDrawer();
    });

    root.querySelector('#btn-audio-toggle')?.addEventListener('click', () => {
      if (state && state.phase !== 'ENDED') tabletopAudio.enableAmbience();
      else tabletopAudio.unlock();
      audioOpen = !audioOpen;
      rollsOpen = false;
      (root.querySelector('#rolls-drawer') as HTMLElement).hidden = true;
      (root.querySelector('#audio-popover') as HTMLElement).hidden = !audioOpen;
      syncAudioControls();
    });
    root.querySelector('#btn-amb-mute')?.addEventListener('click', () => {
      tabletopAudio.unlock();
      tabletopAudio.setAmbienceMuted(!tabletopAudio.ambienceMuted);
      syncAudioControls();
    });
    root.querySelector('#btn-sfx-mute')?.addEventListener('click', () => {
      tabletopAudio.unlock();
      tabletopAudio.setSfxMuted(!tabletopAudio.sfxMuted);
      syncAudioControls();
    });
    root.querySelector('#range-amb-vol')?.addEventListener('input', e => {
      tabletopAudio.unlock();
      tabletopAudio.setAmbienceVolume(Number((e.target as HTMLInputElement).value));
    });

    root.querySelectorAll('.denom-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        tabletopAudio.unlock();
        selectedDenom = Number((btn as HTMLElement).dataset.denom) as Denomination;
        root.querySelectorAll('.denom-btn').forEach(b => b.classList.toggle('selected', b === btn));
      });
    });

    root.querySelector('#btn-undo')?.addEventListener('click', () => {
      tabletopAudio.unlock();
      send({ type: 'bet:undo' });
    });
    root.querySelector('#btn-repeat')?.addEventListener('click', () => {
      tabletopAudio.unlock();
      send({ type: 'bet:repeat' });
    });
    root.querySelector('#btn-clear')?.addEventListener('click', () => {
      tabletopAudio.unlock();
      send({ type: 'bet:clear' });
    });
    root.querySelector('#btn-ready')?.addEventListener('click', () => {
      tabletopAudio.unlock();
      if (!state) return;
      const amReady = state.readyPlayerIds.includes(state.myPlayerId);
      send({ type: 'round:ready', ready: !amReady });
    });
    root.querySelector('#btn-credit')?.addEventListener('click', () => {
      creditModalOpen = true;
      renderCreditModal();
    });
    root.querySelector('#btn-credit-close')?.addEventListener('click', () => {
      creditModalOpen = false;
      (root.querySelector('#credit-modal') as HTMLElement).hidden = true;
    });

    root.querySelector('#btn-toggle-react')?.addEventListener('click', () => {
      tabletopAudio.unlock();
      reactionOpen = !reactionOpen;
      chatOpen = false;
      (root.querySelector('#reaction-strip') as HTMLElement).hidden = !reactionOpen;
      (root.querySelector('#chat-pop') as HTMLElement).hidden = true;
    });
    root.querySelectorAll('[data-react]').forEach(btn => {
      btn.addEventListener('click', () => {
        tabletopAudio.unlock();
        send({ type: 'reaction:send', reaction: (btn as HTMLElement).dataset.react });
        reactionOpen = false;
        (root.querySelector('#reaction-strip') as HTMLElement).hidden = true;
      });
    });

    root.querySelector('#btn-toggle-chat')?.addEventListener('click', () => {
      tabletopAudio.unlock();
      chatOpen = !chatOpen;
      reactionOpen = false;
      (root.querySelector('#chat-pop') as HTMLElement).hidden = !chatOpen;
      (root.querySelector('#reaction-strip') as HTMLElement).hidden = true;
      if (chatOpen) (root.querySelector('#chat-pop-input') as HTMLInputElement).focus();
    });
    root.querySelector('#chat-pop-form')?.addEventListener('submit', e => {
      e.preventDefault();
      const input = root.querySelector('#chat-pop-input') as HTMLInputElement;
      const text = input.value.trim();
      if (!text) return;
      if (send({ type: 'chat:send', text })) {
        input.value = '';
        chatOpen = false;
        (root.querySelector('#chat-pop') as HTMLElement).hidden = true;
      }
    });

    const stage = root.querySelector('#scene-stage') as HTMLElement;
    const canvas = root.querySelector('#tabletop-canvas') as HTMLCanvasElement;
    const labels = root.querySelector('#stage-labels') as HTMLElement;
    const webglErr = root.querySelector('#webgl-error') as HTMLElement;

    scene = new TabletopScene(stage, canvas, labels, {
      onCellClick: num => {
        tabletopAudio.unlock();
        if (!state || state.phase !== 'BETTING') return;
        if (state.myFinance.balance < selectedDenom) {
          showToast('Insufficient balance', 'error', 1800);
          return;
        }
        pendingConfirmCell = num;
        send({ type: 'bet:place', number: num, denomination: selectedDenom });
      },
      onReady: () => {
        webglErr.hidden = true;
      },
      onWebglError: message => {
        webglErr.hidden = false;
        webglErr.innerHTML = `<h2>${escapeHtml(message)}</h2>`;
      },
      onPovOffsetChange: isMoved => {
        const resetBtn = root.querySelector('#btn-pov-reset') as HTMLElement | null;
        if (resetBtn) resetBtn.hidden = !isMoved || viewMode !== 'pov';
        if (isMoved && !povHintDismissed) {
          povHintDismissed = true;
          localStorage.setItem('dg_pov_hint_seen', '1');
          const hintEl = root.querySelector('#pov-drag-hint') as HTMLElement | null;
          if (hintEl) hintEl.hidden = true;
        }
      },
      onDieLand: (idx, tension) => {
        tabletopAudio.playDieTap(tension ? idx + 2 : idx * 0.7);
      },
      onHoverCellChange: (cell, px, py) => {
        const pill = root.querySelector('#pov-cell-pill') as HTMLElement | null;
        if (!pill) return;
        if (!cell || viewMode !== 'pov' || !state || state.phase !== 'BETTING' || state.isSpectator) {
          pill.hidden = true;
          return;
        }
        pill.hidden = false;
        pill.textContent = `#${cell} · ${CURRENCY_META[selectedDenom].label}`;
        pill.style.left = `${px}px`;
        pill.style.top = `${Math.max(26, py - 18)}px`;
      },
      onLookChange: (yaw, pitch) => {
        if (!state || state.isSpectator) return;
        const sendLookNow = (y: number, p: number) => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'look:update', yaw: Number(y.toFixed(3)), pitch: Number(p.toFixed(3)) }));
          }
          lastLookSentAt = performance.now();
        };
        const now = performance.now();
        if (now - lastLookSentAt >= 85) {
          if (lookFlushTimer !== null) {
            clearTimeout(lookFlushTimer);
            lookFlushTimer = null;
          }
          pendingLook = null;
          sendLookNow(yaw, pitch);
        } else {
          pendingLook = { yaw, pitch };
          if (lookFlushTimer === null) {
            lookFlushTimer = window.setTimeout(() => {
              lookFlushTimer = null;
              if (pendingLook) {
                const p = pendingLook;
                pendingLook = null;
                sendLookNow(p.yaw, p.pitch);
              }
            }, 90);
          }
        }
      },
    });
    scene.init(state?.config.tableLayout ?? 'classic', viewMode);
    startClockLoop();
  };

  const renderRollsDrawer = () => {
    const el = root.querySelector('#rolls-drawer') as HTMLElement | null;
    if (!el) return;
    el.hidden = !rollsOpen;
    if (!rollsOpen || !state) return;

    const commit = state.roundCommitHash ? state.roundCommitHash.slice(0, 12) : '—';
    const seed = state.revealedRoundSeed ? state.revealedRoundSeed.slice(0, 12) : 'hidden';
    const rows = state.history
      .slice(-12)
      .reverse()
      .map(r => {
        const status = verifiedRounds.get(r.round);
        let rightCell = `<span class="stat-label">${r.allUnique ? 'Unique' : 'Fair'}</span>`;
        if (status === 'ok') {
          rightCell = `<span class="verify-ok">Verified</span>`;
        } else if (status === 'fail') {
          rightCell = `<span class="verify-fail">Mismatch</span>`;
        } else if (r.commitHash && r.revealedSeed) {
          rightCell = `<button type="button" class="btn btn-verify" data-verify-round="${r.round}">Verify</button>`;
        }
        return `
        <div class="roll-row">
          <span class="tabular"><strong>R${r.round}</strong></span>
          <span class="tabular">${r.results.join(' · ')}</span>
          ${rightCell}
        </div>`;
      })
      .join('');

    const myStatsHtml =
      state.isSpectator || roundsPlayedSeen === 0
        ? ''
        : `<div class="roll-my-stats tabular"><span>Played <strong>${roundsPlayedSeen}</strong></span><span>Won <strong>${roundsWonSeen}</strong></span><span>Best <strong>${bestRoundNetSeen > 0 ? `+${formatRupees(bestRoundNetSeen)}` : '—'}</strong></span></div>`;

    el.innerHTML = `
      <div class="page-head-row" style="margin-bottom:0.45rem">
        <strong style="font-size:0.84rem">Recent rolls</strong>
        <button id="btn-rolls-close" class="btn btn-sm" type="button">×</button>
      </div>
      ${myStatsHtml}
      <div class="roll-commit tabular">Commit: ${escapeHtml(commit)}…<br>Seed: ${escapeHtml(seed)}${state.revealedRoundSeed ? '…' : ''}</div>
      <div class="roll-list">${rows || '<span class="muted" style="font-size:0.8rem">No rolls yet</span>'}</div>
    `;
    el.querySelector('#btn-rolls-close')?.addEventListener('click', () => {
      rollsOpen = false;
      el.hidden = true;
    });
    el.querySelectorAll('[data-verify-round]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const rNum = Number((btn as HTMLElement).dataset.verifyRound);
        const entry = state?.history.find(h => h.round === rNum);
        if (!entry?.commitHash || !entry.revealedSeed) return;
        const hash = await sha256Hex(entry.revealedSeed);
        const dice = await rollDiceFromSeed(entry.revealedSeed);
        const ok =
          hash === entry.commitHash &&
          dice.length === entry.results.length &&
          dice.every((v, i) => v === entry.results[i]);
        verifiedRounds.set(rNum, ok ? 'ok' : 'fail');
        renderRollsDrawer();
      });
    });
  };

  const syncAudioControls = () => {
    const ambBtn = root.querySelector('#btn-amb-mute') as HTMLButtonElement | null;
    const sfxBtn = root.querySelector('#btn-sfx-mute') as HTMLButtonElement | null;
    const volRange = root.querySelector('#range-amb-vol') as HTMLInputElement | null;
    if (ambBtn) ambBtn.textContent = tabletopAudio.ambienceMuted ? 'Muted' : 'On';
    if (sfxBtn) sfxBtn.textContent = tabletopAudio.sfxMuted ? 'Muted' : 'On';
    if (volRange) volRange.value = String(tabletopAudio.ambienceVolume);
  };

  const renderCreditModal = () => {
    if (!state || !creditModalOpen) return;
    const modal = root.querySelector('#credit-modal') as HTMLElement | null;
    if (!modal) return;
    const remaining = Math.max(0, state.myFinance.creditLimit - state.myFinance.creditReceived);
    (modal.querySelector('#credit-modal-copy') as HTMLElement).textContent =
      `${formatRupees(remaining)} / ${formatRupees(state.myFinance.creditLimit)}`;

    const row = modal.querySelector('#credit-amounts') as HTMLElement;
    row.innerHTML = GAME_CONSTANTS.CREDIT_REQUEST_AMOUNTS.map(amt => {
      const ok = amt <= remaining && state!.myFinance.balance === 0;
      return `<button type="button" class="btn${ok ? ' btn-primary' : ''}" data-credit-amt="${amt}" ${ok ? '' : 'disabled'}>${formatRupees(amt)}</button>`;
    }).join('');
    row.querySelectorAll('[data-credit-amt]').forEach(btn => {
      btn.addEventListener('click', () => {
        const amt = Number((btn as HTMLElement).dataset.creditAmt);
        const requestId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
        send({ type: 'credit:request', amount: amt, requestId });
        creditModalOpen = false;
        modal.hidden = true;
      });
    });
    modal.hidden = false;
  };

  const syncGameUi = () => {
    if (!state || mountedMode !== 'game') return;
    const fin = state.myFinance;
    const isBetting = !state.isSpectator && state.phase === 'BETTING';

    // Ambient sound runs strictly during active match phases and stops on ENDED
    const matchKey = `${state.code}:${state.matchStartedAt ?? 0}`;
    if (state.phase === 'ENDED') {
      tabletopAudio.stopAmbience();
      lastAmbienceMatchKey = '';
    } else if (matchKey !== lastAmbienceMatchKey) {
      lastAmbienceMatchKey = matchKey;
      tabletopAudio.enableAmbience();
    }

    const balWrap = root.querySelector('#hud-bal-wrap') as HTMLElement;
    const debtWrap = root.querySelector('#hud-debt-wrap') as HTMLElement;
    const specTag = root.querySelector('#hud-spectator-tag') as HTMLElement;
    const dock = root.querySelector('#betting-dock') as HTMLElement;
    const voiceBtn = root.querySelector('#btn-voice-toggle') as HTMLElement;
    balWrap.hidden = state.isSpectator;
    specTag.hidden = !state.isSpectator;
    if (state.isSpectator) {
      specTag.textContent = state.spectatorCount > 1 ? `Watching (${state.spectatorCount})` : 'Watching';
    }
    dock.hidden = state.isSpectator;
    voiceBtn.hidden = state.isSpectator;

    const balEl = root.querySelector('#hud-balance') as HTMLElement;
    balEl.textContent = formatRupees(fin.balance);
    if (lastBalanceShown !== null && fin.balance !== lastBalanceShown) {
      balEl.classList.remove('bal-pulse-up', 'bal-pulse-down');
      void balEl.offsetWidth;
      balEl.classList.add(fin.balance > lastBalanceShown ? 'bal-pulse-up' : 'bal-pulse-down');
    }
    lastBalanceShown = fin.balance;
    debtWrap.hidden = state.isSpectator || fin.debt <= 0;
    (root.querySelector('#hud-debt') as HTMLElement).textContent = formatRupees(fin.debt);

    // Private win-streak & personal-best mastery tracking
    const streakEl = root.querySelector('#hud-streak') as HTMLElement | null;
    if (state.phase === 'PAYOUT' && fin.lastPayout && lastStreakRound !== state.round) {
      lastStreakRound = state.round;
      roundsPlayedSeen += 1;
      if (fin.lastPayout.net > 0) {
        winStreak += 1;
        roundsWonSeen += 1;
        if (fin.lastPayout.net > bestRoundNetSeen) {
          const prevBest = bestRoundNetSeen;
          bestRoundNetSeen = fin.lastPayout.net;
          if (prevBest > 0) showToast(`New best round: +${formatRupees(bestRoundNetSeen)}`, 'ok', 2200);
        }
      } else {
        winStreak = 0;
      }
    } else if (state.phase === 'LOBBY') {
      winStreak = 0;
      lastStreakRound = -1;
      bestRoundNetSeen = 0;
      roundsPlayedSeen = 0;
      roundsWonSeen = 0;
    }
    if (streakEl) {
      streakEl.hidden = state.isSpectator || winStreak < 2;
      streakEl.textContent = `${winStreak}W`;
    }

    // Subtle Hot/Cold frequency strip from last 10 rolls
    const hcEl = root.querySelector('#hot-cold-strip') as HTMLElement | null;
    if (hcEl) {
      const recent = state.history.slice(-10);
      if (recent.length === 0 || state.phase === 'ENDED') {
        hcEl.hidden = true;
      } else {
        const totals = [0, 0, 0, 0, 0, 0, 0];
        for (const r of recent) {
          for (const v of r.results) totals[v] = (totals[v] || 0) + 1;
        }
        const maxC = Math.max(...totals.slice(1));
        const minC = Math.min(...totals.slice(1));
        hcEl.hidden = false;
        hcEl.innerHTML = ([1, 2, 3, 4, 5, 6] as const)
          .map(n => {
            const cls = totals[n] === maxC && maxC > minC ? ' hot' : totals[n] === minC && maxC > minC ? ' cold' : '';
            return `<span class="hc-cell tabular${cls}"><strong>${n}</strong><em>${totals[n]}</em></span>`;
          })
          .join('');
      }
    }
    syncVoiceButtons();

    const tag = root.querySelector('#hud-state-tag') as HTMLElement;
    tag.textContent = state.isFinalRound && isBetting ? 'Final' : PHASE_LABELS[state.phase] || state.phase;
    tag.className = `state-tag ${state.phase.toLowerCase()}`;
    (root.querySelector('#hud-round-num') as HTMLElement).textContent = `R${state.round}`;

    const aKey = `${state.phase}:${state.round}`;
    if (aKey !== lastAnnouncedKey) {
      lastAnnouncedKey = aKey;
      if (state.phase === 'LOCKED') announce(`Round ${state.round} locked.`);
      if (state.phase === 'PAYOUT' && state.diceResults) {
        announce(`Round ${state.round} rolled ${state.diceResults.join(', ')}.`);
      }
    }

    root.querySelectorAll('.denom-btn').forEach(btn => {
      const d = Number((btn as HTMLElement).dataset.denom);
      (btn as HTMLButtonElement).disabled = !isBetting || fin.balance < d;
    });

    (root.querySelector('#btn-undo') as HTMLButtonElement).disabled = !isBetting || fin.notes.length === 0;
    (root.querySelector('#btn-clear') as HTMLButtonElement).disabled = !isBetting || fin.notes.length === 0;
    (root.querySelector('#btn-repeat') as HTMLButtonElement).disabled =
      !isBetting || fin.notes.length > 0 || fin.lastRoundNotes.length === 0;

    const readyBtn = root.querySelector('#btn-ready') as HTMLButtonElement;
    const amReady = state.readyPlayerIds.includes(state.myPlayerId);
    const connectedCount = state.players.filter(p => p.connected && !p.left).length;
    readyBtn.disabled = !isBetting;
    readyBtn.textContent = `${amReady ? 'Ready ✓' : 'Ready'} ${state.readyPlayerIds.length}/${connectedCount}`;

    const creditBtn = root.querySelector('#btn-credit') as HTMLButtonElement;
    const creditLeft = fin.creditLimit - fin.creditReceived;
    creditBtn.hidden = !(
      state.phase !== 'ENDED' &&
      fin.balance === 0 &&
      fin.creditLimit > 0 &&
      creditLeft > 0
    );

    if (rollsOpen) renderRollsDrawer();

    if (state.phase === 'ROLLING' && state.rollStartedAt) {
      const rKey = `${state.round}:${state.rollStartedAt}`;
      if (rKey !== lastRollSfxKey) {
        lastRollSfxKey = rKey;
        // Soft initial toss rattle; staggered landing taps play via onDieLand in PAYOUT
        tabletopAudio.playDieTap(-1);
        setTimeout(() => tabletopAudio.playDieTap(0.2), 180);
      }
    }

    const banner = root.querySelector('#payout-banner') as HTMLElement;
    if (state.phase === 'PAYOUT') {
      const p = fin.lastPayout;
      if (p) {
        const cls = p.net > 0 ? 'win' : p.net < 0 ? 'loss' : '';
        banner.hidden = false;
        banner.className = `payout-banner ${cls}`;
        const repayCopy = p.debtRepaid > 0 ? `<span>Repaid ${formatRupees(p.debtRepaid)}</span>` : '';
        const title = state.allUnique
          ? '1–6 unique'
          : p.net > 0
            ? `+${formatRupees(p.net)}`
            : p.net < 0
              ? `−${formatRupees(Math.abs(p.net))}`
              : 'Even';
        banner.innerHTML = `<strong class="${cls}">${title}</strong><span class="tabular">Payout ${formatRupees(p.incomingEarnings)}</span>${repayCopy}`;
        if (lastRoundAudible !== state.round) {
          lastRoundAudible = state.round;
          tabletopAudio.playPayout(p.net > 0);
        }
      } else if (state.allUnique) {
        banner.hidden = false;
        banner.className = 'payout-banner loss';
        banner.innerHTML = '<strong class="loss">1–6 unique</strong>';
      } else {
        banner.hidden = true;
      }
    } else {
      banner.hidden = true;
    }

    const sbWrap = root.querySelector('#scoreboard-wrap') as HTMLElement;
    if (state.phase === 'ENDED' && state.finalDisclosure) {
      renderScoreboard(sbWrap);
      sbWrap.hidden = false;
    } else {
      sbWrap.hidden = true;
    }

    if (scene) {
      scene.updateState({
        layout: state.config.tableLayout,
        maxPlayers: state.config.maxPlayers,
        players: state.players,
        myPlayerId: state.myPlayerId,
        phase: state.phase,
        round: state.round,
        interactive: isBetting,
        clockOffsetMs,
        rollStartedAt: state.rollStartedAt,
        diceResults: state.diceResults,
        diceCounts: state.diceCounts,
        allUnique: state.allUnique,
        tableNotes: state.tableNotes ?? [],
        disclosedNotes: state.finalDisclosure?.mixedNotesByRegion ?? null,
      });
      if (Array.isArray(state.lookStates)) {
        for (const ls of state.lookStates) {
          scene.setPlayerLook(ls.playerId, ls.yaw, ls.pitch);
        }
      }
    }
  };

  const renderScoreboard = (wrap: HTMLElement) => {
    if (!state?.finalDisclosure) return;
    const isHost = state.hostId === state.myPlayerId;
    const rows = state.finalDisclosure.leaderboard
      .map(
        e => `
      <tr>
        <td class="tabular">#${e.rank}</td>
        <td>
          <span class="swatch-pair" style="vertical-align:middle;margin-right:0.4rem">
            <span style="background:${escapeHtml(e.appearance.shirtColor)}"></span>
            <span style="background:${escapeHtml(e.appearance.trouserColor)}"></span>
          </span>
          <strong>${escapeHtml(e.name)}</strong>
        </td>
        <td class="tabular">${formatRupees(e.finalBalance)}</td>
        <td class="tabular">${formatRupees(e.totalWagered)}</td>
        <td class="tabular">${formatRupees(e.totalEarnings)}</td>
        <td class="tabular">${formatRupees(e.totalCreditReceived)}</td>
        <td class="tabular">${formatRupees(e.totalDebtRepaid)}</td>
        <td class="tabular">${formatRupees(e.remainingDebt)}</td>
        <td class="tabular ${e.netResult > 0 ? 'sb-pos' : e.netResult < 0 ? 'sb-neg' : ''}">${e.netResult > 0 ? '+' : ''}${formatRupees(e.netResult)}</td>
      </tr>`
      )
      .join('');

    const lb = state.finalDisclosure.leaderboard;
    const hl = state.finalDisclosure.highlights;
    const leader = lb[0];
    const boldest = [...lb].sort((a, b) => b.totalWagered - a.totalWagered)[0];
    const storyCards: string[] = [];
    if (leader) {
      storyCards.push(`<div class="story-card"><span class="story-kicker">${leader.netResult > 0 ? 'Top Winner' : 'Table Leader'}</span><strong>${escapeHtml(leader.name)}</strong><em class="tabular">${leader.netResult > 0 ? '+' : ''}${formatRupees(leader.netResult)}</em></div>`);
    }
    if (hl.hotNumber && hl.hotCount > 0) {
      storyCards.push(`<div class="story-card"><span class="story-kicker">Hot Number</span><strong>Number ${hl.hotNumber}</strong><em class="tabular">${hl.hotCount} hits</em></div>`);
    }
    if (boldest && boldest.totalWagered > 0) {
      storyCards.push(`<div class="story-card"><span class="story-kicker">Boldest Player</span><strong>${escapeHtml(boldest.name)}</strong><em class="tabular">${formatRupees(boldest.totalWagered)} staked</em></div>`);
    }

    const voterNames = (state.rematchVoteIds ?? [])
      .map(id => state!.players.find(p => p.id === id)?.name)
      .filter((n): n is string => Boolean(n));
    const voterHint = voterNames.length > 0 && state.rematchEndsAt === null ? `${voterNames[0]} wants a rematch` : '';

    wrap.innerHTML = `
      <div class="scoreboard-card">
        <div class="page-head-row" style="margin-bottom:0">
          <h2>Standings</h2>
          <span class="stat-label tabular">${hl.totalRounds} rounds</span>
        </div>

        ${storyCards.length > 0 ? `<div class="story-row">${storyCards.join('')}</div>` : ''}

        <div class="sb-table-wrap">
          <table class="sb-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Player</th>
                <th>Balance</th>
                <th>Wagered</th>
                <th>Earnings</th>
                <th>Credit</th>
                <th>Repaid</th>
                <th>Debt</th>
                <th>Net</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>

        <div class="sb-footer-row">
          <div id="sb-rematch-status" class="stat-label tabular">${escapeHtml(voterHint)}</div>
          <div class="sb-actions">
            <button id="btn-sb-png" class="btn btn-sm" type="button">Save PNG</button>
            <button id="btn-sb-home" class="btn btn-sm" type="button">Home</button>
            ${
              state.isSpectator
                ? ''
                : (() => {
                    const votes = state!.rematchVoteIds ?? [];
                    const connectedCount = state!.players.filter(p => p.connected && !p.left).length;
                    const voted = votes.includes(state!.myPlayerId);
                    return `<button id="btn-sb-vote" class="btn btn-sm${voted ? ' btn-voice-on' : ''}" type="button">${voted ? 'Ready ✓' : 'Rematch vote'} ${votes.length}/${connectedCount}</button>`;
                  })()
            }
            ${
              isHost && !state.isSpectator
                ? '<button id="btn-sb-rematch" class="btn btn-primary btn-sm" type="button">Play again</button>'
                : ''
            }
          </div>
        </div>
      </div>
    `;

    wrap.querySelector('#btn-sb-png')?.addEventListener('click', () => {
      if (state?.finalDisclosure) {
        downloadStandingsPng(state.code, state.finalDisclosure.leaderboard, state.finalDisclosure.highlights.totalRounds);
      }
    });
    wrap.querySelector('#btn-sb-home')?.addEventListener('click', () => leaveAndGo('/'));
    wrap.querySelector('#btn-sb-vote')?.addEventListener('click', () => {
      if (!state) return;
      const voted = (state.rematchVoteIds ?? []).includes(state.myPlayerId);
      send({ type: 'rematch:vote', ready: !voted });
    });
    wrap.querySelector('#btn-sb-rematch')?.addEventListener('click', () => send({ type: 'match:rematch' }));
  };

  const startClockLoop = () => {
    if (clockRaf !== null) cancelAnimationFrame(clockRaf);
    const loop = () => {
      if (disposed || mountedMode !== 'game') return;
      if (state) {
        const now = Date.now() + clockOffsetMs;
        const mEl = root.querySelector('#hud-match-timer') as HTMLElement | null;
        const bEl = root.querySelector('#hud-bet-timer') as HTMLElement | null;
        if (mEl && state.matchEndsAt !== null) mEl.textContent = formatClock(state.matchEndsAt - now);
        if (bEl) {
          bEl.textContent =
            state.phase === 'BETTING' && state.phaseEndsAt !== null
              ? `${Math.max(0, Math.ceil((state.phaseEndsAt - now) / 1000))}s`
              : '--';
        }
        const rmEl = root.querySelector('#sb-rematch-status') as HTMLElement | null;
        if (rmEl && state.phase === 'ENDED' && state.rematchEndsAt !== null) {
          rmEl.textContent = `Next match in ${Math.max(0, Math.ceil((state.rematchEndsAt - now) / 1000))}s`;
        }
        // Smooth bet-timer progress hairline along header bottom
        const barEl = root.querySelector('#hud-timer-bar') as HTMLElement | null;
        if (barEl) {
          if (state.phase === 'BETTING' && state.phaseEndsAt !== null) {
            const totalMs = Math.max(1000, state.config.bettingSeconds * 1000);
            const leftMs = Math.max(0, state.phaseEndsAt - now);
            const pct = Math.min(100, (leftMs / totalMs) * 100);
            barEl.style.width = `${pct.toFixed(1)}%`;
            barEl.className = `header-timer-fill${leftMs < 5000 ? ' urgent' : pct < 45 ? ' warn' : ''}`;
          } else {
            barEl.style.width = '0%';
            barEl.className = 'header-timer-fill';
          }
        }
      }
      clockRaf = requestAnimationFrame(loop);
    };
    clockRaf = requestAnimationFrame(loop);
  };

  const applySnapshot = (snapshot: RoomSnapshot) => {
    state = snapshot;
    clockOffsetMs = snapshot.serverNow - Date.now();
    isSpectating = Boolean(snapshot.isSpectator);
    voice.setIdentity(snapshot.myPlayerId || '');
    if (Array.isArray(snapshot.voiceStates)) {
      voice.updateRoster(snapshot.voiceStates);
    }
    if (snapshot.phase === 'LOBBY') {
      verifiedRounds.clear();
      renderLobby();
    } else {
      ensureGameShell();
      syncGameUi();
    }
  };

  const connect = async () => {
    if (!navigator.onLine) {
      showError('offline');
      return;
    }

    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}`);
      if (disposed) return;
      if (res.status === 400 || res.status === 404) {
        showError('not-found');
        return;
      }
      const summary = (await res.json().catch(() => ({}))) as { config?: { hasPin?: boolean } };
      if (summary.config?.hasPin && !enteredPin) {
        pinNeeded = true;
      }
    } catch {
      if (disposed) return;
      showError('offline');
      return;
    }

    const playerName = getPlayerName();
    if ((!isSpectating && !playerName) || (pinNeeded && !enteredPin)) {
      showNameGate(pinNeeded);
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${proto}//${window.location.host}/api/rooms/${encodeURIComponent(roomCode)}/ws`);
    ws = socket;

    socket.onopen = () => {
      reconnectAttempts = 0;
      socket.send(
        JSON.stringify({
          type: 'auth',
          name: isSpectating ? undefined : getPlayerName(),
          sessionToken,
          pin: enteredPin || undefined,
          spectate: isSpectating || undefined,
          appearance: isSpectating ? undefined : getAppearance(),
        })
      );
      pingTimer = window.setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) ws.send('ping');
      }, 25_000);
    };

    socket.onmessage = ev => {
      if (ev.data === 'pong') return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'room:joined' || msg.type === 'room:state') {
        applySnapshot(msg.state as RoomSnapshot);
        return;
      }
      if (msg.type === 'table:notes' && state) {
        state.tableNotes = msg.tableNotes as RoomSnapshot['tableNotes'];
        syncGameUi();
        return;
      }
      if (msg.type === 'finance:update' && state) {
        const prevNotesLen = state.myFinance.notes.length;
        state.myFinance = msg.myFinance as RoomSnapshot['myFinance'];
        if (state.myFinance.notes.length > prevNotesLen) {
          tabletopAudio.playNotePlace();
          if (pendingConfirmCell && scene) {
            scene.flashCellConfirm(pendingConfirmCell);
            pendingConfirmCell = null;
          }
        }
        syncGameUi();
        return;
      }
      if (msg.type === 'credit:granted') {
        showToast(`+${formatRupees(Number(msg.amount))}`, 'ok', 2000);
        return;
      }
      if (msg.type === 'ready:update' && state) {
        state.readyPlayerIds = msg.readyPlayerIds as string[];
        state.players = msg.players as RoomSnapshot['players'];
        syncGameUi();
        return;
      }
      if (msg.type === 'room:rotated' && typeof msg.code === 'string') {
        intentionalClose = true;
        showToast(`New code: ${msg.code}`, 'info', 2200);
        navigate(`/play/${msg.code}${isSpectating ? '?watch=1' : ''}`, true);
        return;
      }
      if (msg.type === 'voice:roster' && Array.isArray(msg.voiceStates)) {
        voice.updateRoster(msg.voiceStates as VoicePeerState[]);
        return;
      }
      if (msg.type === 'look:update' && typeof msg.playerId === 'string' && scene) {
        scene.setPlayerLook(msg.playerId, Number(msg.yaw) || 0, Number(msg.pitch) || 0);
        return;
      }
      if (msg.type === 'rtc:signal' && typeof msg.fromPlayerId === 'string') {
        voice.handleSignal(
          msg.fromPlayerId,
          msg.signal as { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null }
        );
        return;
      }
      if (msg.type === 'roster:update' && state) {
        clockOffsetMs = Number(msg.serverNow) - Date.now();
        state.hostId = String(msg.hostId);
        state.hostCanBeClaimedAt = (msg.hostCanBeClaimedAt as number | null) ?? null;
        state.players = msg.players as RoomSnapshot['players'];
        state.readyPlayerIds = msg.readyPlayerIds as string[];
        if (typeof msg.spectatorCount === 'number') state.spectatorCount = msg.spectatorCount;
        if (state.phase === 'LOBBY') renderLobby();
        else syncGameUi();
        return;
      }
      if (msg.type === 'reaction:event' && scene) {
        const evData = msg.event as ReactionEvent;
        scene.triggerReaction(evData.playerId, evData.reaction);
        return;
      }
      if (msg.type === 'chat:message' && scene) {
        const cMsg = msg.message as ChatMessage;
        if (!cMsg.system && cMsg.playerId) scene.triggerChatBubble(cMsg.playerId, cMsg.text);
        return;
      }
      if (msg.type === 'error') {
        const code = String(msg.code || '');
        if (code === 'NAME_REQUIRED') {
          intentionalClose = true;
          showNameGate(pinNeeded);
        } else if (code === 'PIN_REQUIRED' || code === 'WRONG_PIN') {
          intentionalClose = true;
          enteredPin = '';
          showNameGate(true, code === 'WRONG_PIN' ? 'Incorrect PIN' : '');
        } else if (code === 'KICKED') {
          intentionalClose = true;
          showToast('Removed from table', 'error', 3500);
          navigate('/');
        } else if (code === 'ROOM_LOCKED') {
          intentionalClose = true;
          showToast('Table is locked', 'error', 3500);
          navigate('/');
        } else if (code === 'ROOM_FULL') {
          intentionalClose = true;
          showError('full');
        } else if (code === 'ROOM_ENDED') {
          intentionalClose = true;
          showError('expired');
        } else if (code === 'ROOM_NOT_FOUND') {
          intentionalClose = true;
          showError('not-found');
        } else {
          showToast(String(msg.message || 'Rejected'), 'error');
        }
      }
    };

    socket.onclose = ev => {
      if (pingTimer !== null) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (intentionalClose || disposed) return;
      if (ev.code === 4002) return showError('full');
      if (ev.code === 4003) return showError('expired');
      if (ev.code === 4004) return showError('not-found');
      if (ev.code === 4005 || ev.code === 4006) {
        navigate('/');
        return;
      }
      if (ev.code === 4001) {
        showToast('Opened in another tab', 'info', 3000);
        return;
      }

      const delay = Math.min(5000, 700 * Math.pow(1.6, reconnectAttempts));
      reconnectAttempts += 1;
      reconnectTimer = window.setTimeout(() => {
        if (!disposed && !intentionalClose) connect();
      }, delay);
    };
  };

  const leaveAndGo = (path: string) => {
    intentionalClose = true;
    closeLeaveModal();
    voice.leave(true);
    tabletopAudio.stopAmbience();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'room:leave' }));
    }
    navigate(path);
  };

  connect();

  return {
    element: root,
    cleanup: () => {
      disposed = true;
      intentionalClose = true;
      closeLeaveModal();
      document.getElementById('leave-confirm-modal')?.remove();
      window.removeEventListener('keydown', onKeyDown);
      voice.dispose();
      tabletopAudio.dispose();
      if (pingTimer !== null) clearInterval(pingTimer);
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      if (lookFlushTimer !== null) clearTimeout(lookFlushTimer);
      if (ws) {
        try {
          ws.close(1000, 'Navigated away');
        } catch {
          // ignore
        }
        ws = null;
      }
      destroyScene();
    },
  };
}
