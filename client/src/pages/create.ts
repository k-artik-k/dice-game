import {
  GAME_CONSTANTS,
  SHIRT_COLORS,
  TABLE_LAYOUTS,
  TABLE_LAYOUT_LABELS,
  TROUSER_COLORS,
  type TableLayout,
} from '../config.ts';
import { renderCharacterPreviewSvg, renderHeader, renderLayoutIconSvg } from '../components/brand.ts';
import {
  getAppearance,
  getPlayerName,
  getSessionToken,
  setAppearance,
  setPlayerName,
} from '../lib/session.ts';
import { showToast } from '../lib/toast.ts';

export function renderCreatePage(navigate: (path: string) => void): HTMLElement {
  const root = document.createElement('div');
  root.appendChild(renderHeader('/create', navigate));

  const appearance = getAppearance();
  const state = {
    playerName: getPlayerName(),
    roomName: '',
    isPublic: false,
    pin: '',
    maxPlayers: 10,
    durationMinutes: 10,
    bettingSeconds: 20,
    startingCoins: 2000,
    creditLimit: 2000,
    tableLayout: 'classic' as TableLayout,
    shirtColor: appearance.shirtColor,
    trouserColor: appearance.trouserColor,
  };

  const main = document.createElement('main');
  main.className = 'page-wrap';
  main.innerHTML = `
    <div class="page-head-row">
      <h1 class="page-title">Create room</h1>
      <a href="/rooms" class="nav-link" data-nav="/rooms">Back</a>
    </div>

    <hr class="rule-divider">

    <form id="create-room-form" novalidate>
      <section class="setup-section">
        <div class="setup-section-label">Room</div>
        <div class="setup-section-body">
          <div class="setup-row-2">
            <div>
              <label class="field-label" for="create-room-name">Table name</label>
              <input id="create-room-name" class="text-input" type="text" maxlength="32" placeholder="Optional">
            </div>
            <div>
              <label class="field-label" for="create-player-name">Your name</label>
              <input id="create-player-name" class="text-input" type="text" maxlength="20" placeholder="Enter your name" required autocomplete="nickname">
            </div>
          </div>
        </div>
      </section>

      <section class="setup-section">
        <div class="setup-section-label">Access</div>
        <div class="setup-section-body">
          <div class="setup-row-2">
            <div>
              <span class="field-label">Visibility</span>
              <div class="option-strip" data-toggle-group="isPublic">
                <button type="button" class="option-box selected" data-val="false">Private</button>
                <button type="button" class="option-box" data-val="true">Public</button>
              </div>
            </div>
            <div>
              <label class="field-label" for="create-room-pin">PIN (optional, 4–8)</label>
              <input id="create-room-pin" class="text-input" type="text" maxlength="8" placeholder="None" autocomplete="off">
            </div>
          </div>
        </div>
      </section>

      <section class="setup-section">
        <div class="setup-section-label">Table layout</div>
        <div class="setup-section-body">
          <div class="layout-picker" id="create-layout-picker">
            ${TABLE_LAYOUTS.map(
              l => `
              <button type="button" class="layout-card${l === state.tableLayout ? ' selected' : ''}" data-layout="${l}">
                ${renderLayoutIconSvg(l)}
                <span>${TABLE_LAYOUT_LABELS[l]}</span>
              </button>`
            ).join('')}
          </div>
        </div>
      </section>

      <section class="setup-section">
        <div class="setup-section-label">Players</div>
        <div class="setup-section-body">
          <div class="option-strip" data-num-group="maxPlayers">
            ${[2, 4, 6, 8, 10]
              .map(n => `<button type="button" class="option-box tabular${n === state.maxPlayers ? ' selected' : ''}" data-val="${n}">${n}</button>`)
              .join('')}
          </div>
        </div>
      </section>

      <section class="setup-section">
        <div class="setup-section-label">Match</div>
        <div class="setup-section-body">
          <div class="option-strip" id="create-presets">
            <button type="button" class="option-box" data-preset="quick">Quick 3m</button>
            <button type="button" class="option-box selected" data-preset="standard">Standard 10m</button>
            <button type="button" class="option-box" data-preset="long">Long 30m</button>
          </div>
          <div class="setup-row-2">
            <div>
              <span class="field-label">Duration</span>
              <div class="option-strip" data-num-group="durationMinutes">
                ${GAME_CONSTANTS.ALLOWED_DURATIONS_MIN.map(
                  m => `<button type="button" class="option-box tabular${m === state.durationMinutes ? ' selected' : ''}" data-val="${m}">${m}m</button>`
                ).join('')}
              </div>
            </div>
            <div>
              <span class="field-label">Bet window</span>
              <div class="option-strip" data-num-group="bettingSeconds">
                ${GAME_CONSTANTS.ALLOWED_BETTING_SEC.map(
                  s => `<button type="button" class="option-box tabular${s === state.bettingSeconds ? ' selected' : ''}" data-val="${s}">${s}s</button>`
                ).join('')}
              </div>
            </div>
          </div>

          <div class="setup-row-2">
            <div>
              <span class="field-label">Starting balance</span>
              <div class="option-strip" data-num-group="startingCoins">
                ${GAME_CONSTANTS.ALLOWED_STARTING_COINS.map(
                  c => `<button type="button" class="option-box tabular${c === state.startingCoins ? ' selected' : ''}" data-val="${c}">₹${c.toLocaleString('en-IN')}</button>`
                ).join('')}
              </div>
            </div>
            <div>
              <span class="field-label">Credit limit</span>
              <div class="option-strip" data-num-group="creditLimit">
                ${GAME_CONSTANTS.ALLOWED_CREDIT_LIMITS.map(
                  l => `<button type="button" class="option-box tabular${l === state.creditLimit ? ' selected' : ''}" data-val="${l}">${l === 0 ? 'Off' : `₹${l.toLocaleString('en-IN')}`}</button>`
                ).join('')}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="setup-section">
        <div class="setup-section-label">Character</div>
        <div class="setup-section-body">
          <div class="appearance-box">
            <div class="char-preview-frame" id="create-char-preview">
              ${renderCharacterPreviewSvg({ shirtColor: state.shirtColor, trouserColor: state.trouserColor })}
            </div>
            <div style="display:flex;flex-direction:column;gap:0.7rem">
              <div>
                <span class="field-label">Shirt</span>
                <div class="swatch-row" id="create-shirt-swatches">
                  ${SHIRT_COLORS.map(
                    c => `<button type="button" class="swatch-btn${c.hex === state.shirtColor ? ' selected' : ''}" data-hex="${c.hex}" aria-label="Shirt ${c.label}" style="background:${c.hex}"></button>`
                  ).join('')}
                </div>
              </div>
              <div>
                <span class="field-label">Trousers</span>
                <div class="swatch-row" id="create-trouser-swatches">
                  ${TROUSER_COLORS.map(
                    c => `<button type="button" class="swatch-btn${c.hex === state.trouserColor ? ' selected' : ''}" data-hex="${c.hex}" aria-label="Trousers ${c.label}" style="background:${c.hex}"></button>`
                  ).join('')}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div class="setup-footer">
        <a href="/rooms" class="btn" data-nav="/rooms">Cancel</a>
        <button type="submit" id="btn-submit-create" class="btn btn-primary">Create room</button>
      </div>
    </form>
  `;

  main.querySelectorAll('[data-nav]').forEach(el => {
    el.addEventListener('click', e => {
      e.preventDefault();
      navigate((el as HTMLElement).dataset.nav || '/');
    });
  });

  const playerNameEl = main.querySelector('#create-player-name') as HTMLInputElement;
  playerNameEl.value = state.playerName;
  playerNameEl.addEventListener('input', () => {
    state.playerName = playerNameEl.value.trim();
  });

  const roomNameEl = main.querySelector('#create-room-name') as HTMLInputElement;
  roomNameEl.addEventListener('input', () => {
    state.roomName = roomNameEl.value.trim();
  });

  const pinEl = main.querySelector('#create-room-pin') as HTMLInputElement;
  pinEl.addEventListener('input', () => {
    pinEl.value = pinEl.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 8);
    state.pin = pinEl.value;
  });

  main.querySelectorAll('#create-presets .option-box').forEach(btn => {
    btn.addEventListener('click', () => {
      const preset = (btn as HTMLElement).dataset.preset;
      const map: Record<string, { durationMinutes: number; bettingSeconds: number; startingCoins: number; creditLimit: number }> = {
        quick: { durationMinutes: 3, bettingSeconds: 15, startingCoins: 2000, creditLimit: 1000 },
        standard: { durationMinutes: 10, bettingSeconds: 20, startingCoins: 2000, creditLimit: 2000 },
        long: { durationMinutes: 30, bettingSeconds: 20, startingCoins: 5000, creditLimit: 5000 },
      };
      const p = preset ? map[preset] : null;
      if (!p) return;
      Object.assign(state, p);
      main.querySelectorAll('#create-presets .option-box').forEach(b => b.classList.toggle('selected', b === btn));
      for (const [k, val] of Object.entries(p)) {
        main.querySelectorAll(`[data-num-group="${k}"] .option-box`).forEach(b => {
          b.classList.toggle('selected', Number((b as HTMLElement).dataset.val) === val);
        });
      }
    });
  });

  main.querySelectorAll('[data-toggle-group]').forEach(group => {
    const key = (group as HTMLElement).dataset.toggleGroup as 'isPublic';
    group.querySelectorAll('.option-box').forEach(btn => {
      btn.addEventListener('click', () => {
        state[key] = (btn as HTMLElement).dataset.val === 'true';
        group.querySelectorAll('.option-box').forEach(b => b.classList.toggle('selected', b === btn));
      });
    });
  });

  main.querySelectorAll('#create-layout-picker .layout-card').forEach(btn => {
    btn.addEventListener('click', () => {
      state.tableLayout = (btn as HTMLElement).dataset.layout as TableLayout;
      main.querySelectorAll('#create-layout-picker .layout-card').forEach(b => b.classList.toggle('selected', b === btn));
    });
  });

  main.querySelectorAll('[data-num-group]').forEach(group => {
    const key = (group as HTMLElement).dataset.numGroup as
      | 'maxPlayers'
      | 'durationMinutes'
      | 'bettingSeconds'
      | 'startingCoins'
      | 'creditLimit';
    group.querySelectorAll('.option-box').forEach(btn => {
      btn.addEventListener('click', () => {
        state[key] = Number((btn as HTMLElement).dataset.val);
        group.querySelectorAll('.option-box').forEach(b => b.classList.toggle('selected', b === btn));
      });
    });
  });

  const previewFrame = main.querySelector('#create-char-preview') as HTMLElement;
  const updatePreview = () => {
    setAppearance({ shirtColor: state.shirtColor, trouserColor: state.trouserColor });
    previewFrame.innerHTML = renderCharacterPreviewSvg({
      shirtColor: state.shirtColor,
      trouserColor: state.trouserColor,
    });
  };

  main.querySelectorAll('#create-shirt-swatches .swatch-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.shirtColor = (btn as HTMLElement).dataset.hex || SHIRT_COLORS[0].hex;
      main.querySelectorAll('#create-shirt-swatches .swatch-btn').forEach(b => b.classList.toggle('selected', b === btn));
      updatePreview();
    });
  });
  main.querySelectorAll('#create-trouser-swatches .swatch-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.trouserColor = (btn as HTMLElement).dataset.hex || TROUSER_COLORS[0].hex;
      main.querySelectorAll('#create-trouser-swatches .swatch-btn').forEach(b => b.classList.toggle('selected', b === btn));
      updatePreview();
    });
  });

  const submitBtn = main.querySelector('#btn-submit-create') as HTMLButtonElement;
  const form = main.querySelector('#create-room-form') as HTMLFormElement;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const cleanedName = playerNameEl.value.trim();
    if (!cleanedName) {
      showToast('Enter your name', 'error');
      playerNameEl.focus();
      return;
    }
    setPlayerName(cleanedName);
    setAppearance({ shirtColor: state.shirtColor, trouserColor: state.trouserColor });

    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating…';
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostToken: getSessionToken(),
          config: {
            roomName: state.roomName,
            isPublic: state.isPublic,
            maxPlayers: state.maxPlayers,
            durationMinutes: state.durationMinutes,
            bettingSeconds: state.bettingSeconds,
            startingCoins: state.startingCoins,
            creditLimit: state.creditLimit,
            tableLayout: state.tableLayout,
            pin: state.pin || undefined,
          },
        }),
      });
      if (!navigator.onLine) {
        navigate('/error/offline');
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
      if (!res.ok || !data.code) throw new Error(data.error || 'Failed');
      navigate(`/play/${data.code}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed', 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create room';
    }
  });

  root.appendChild(main);
  return root;
}
