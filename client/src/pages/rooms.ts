import { TABLE_LAYOUT_LABELS } from '../config.ts';
import { renderHeader } from '../components/brand.ts';
import { escapeHtml, formatRupees } from '../lib/session.ts';
import type { PublicRoomListing } from '../../../src/types.ts';

export function renderRoomsPage(navigate: (path: string) => void): HTMLElement {
  const root = document.createElement('div');
  root.appendChild(renderHeader('/rooms', navigate));

  const main = document.createElement('main');
  main.className = 'page-wrap wide';
  main.innerHTML = `
    <div class="page-head-row">
      <h1 class="page-title">Rooms</h1>
      <div style="display:flex;gap:0.5rem">
        <button id="btn-refresh-rooms" class="btn btn-sm" type="button">Refresh</button>
        <a href="/create" class="btn btn-primary btn-sm" data-nav="/create">Create</a>
      </div>
    </div>

    <div id="rooms-container" class="room-empty">Loading…</div>
  `;

  main.querySelector('[data-nav]')?.addEventListener('click', e => {
    e.preventDefault();
    navigate('/create');
  });

  const container = main.querySelector('#rooms-container') as HTMLElement;
  const refreshBtn = main.querySelector('#btn-refresh-rooms') as HTMLButtonElement;

  async function loadRooms(): Promise<void> {
    refreshBtn.disabled = true;
    try {
      const res = await fetch('/api/rooms');
      if (!res.ok) throw new Error('Failed');
      const data = (await res.json()) as { rooms?: PublicRoomListing[] };
      const rooms = data.rooms ?? [];

      if (rooms.length === 0) {
        container.className = 'room-empty';
        container.innerHTML = `<p>No open rooms</p>`;
        return;
      }

      container.className = 'room-list';
      container.innerHTML = rooms
        .map(r => {
          const layoutName = TABLE_LAYOUT_LABELS[r.tableLayout] ?? 'Classic';
          const status = r.phase === 'LOBBY' ? 'Lobby' : 'Live';
          const full = r.playerCount >= r.maxPlayers;
          return `
            <div class="room-row">
              <div>
                <div class="room-row-title">${escapeHtml(r.roomName || r.code)}</div>
                <div class="room-row-meta tabular">${escapeHtml(r.code)} · ${layoutName} · ${status}</div>
              </div>
              <div class="room-row-meta tabular">${r.durationMinutes}m · ${formatRupees(r.startingCoins)}</div>
              <div class="room-row-meta tabular">${r.playerCount}/${r.maxPlayers}</div>
              <button class="btn btn-sm${full ? '' : ' btn-primary'}" data-join-code="${escapeHtml(r.code)}" ${full ? 'disabled' : ''}>
                ${full ? 'Full' : 'Join'}
              </button>
            </div>
          `;
        })
        .join('');

      container.querySelectorAll('[data-join-code]').forEach(btn => {
        btn.addEventListener('click', () => {
          const code = (btn as HTMLElement).dataset.joinCode;
          if (code) navigate(`/play/${code}`);
        });
      });
    } catch {
      container.className = 'room-empty';
      container.innerHTML = '<p>Unavailable</p>';
    } finally {
      refreshBtn.disabled = false;
    }
  }

  refreshBtn.addEventListener('click', loadRooms);
  loadRooms();

  root.appendChild(main);
  return root;
}
