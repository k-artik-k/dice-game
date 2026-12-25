import { APP_CONFIG } from '../config.ts';
import { renderHeader } from '../components/brand.ts';
import { showToast } from '../lib/toast.ts';

export function renderHomePage(navigate: (path: string) => void): HTMLElement {
  const root = document.createElement('div');
  root.appendChild(renderHeader('/', navigate));

  const main = document.createElement('main');
  main.className = 'home-minimal';
  main.innerHTML = `
    <div class="home-inner">
      <h1 class="home-title">${APP_CONFIG.name}</h1>

      <div class="home-cta-row">
        <a href="/create" class="btn btn-primary" data-nav="/create">Create room</a>
        <a href="/rooms" class="btn" data-nav="/rooms">Rooms</a>
      </div>

      <form class="home-code-form" id="home-join-form">
        <input id="home-room-code" class="text-input code-field" type="text" maxlength="6" placeholder="ROOM CODE" aria-label="Room code" autocomplete="off" spellcheck="false">
        <button type="submit" class="btn">Join</button>
      </form>
    </div>
  `;

  main.querySelectorAll('[data-nav]').forEach(el => {
    el.addEventListener('click', e => {
      e.preventDefault();
      navigate((el as HTMLElement).dataset.nav || '/');
    });
  });

  const form = main.querySelector('#home-join-form') as HTMLFormElement;
  const input = main.querySelector('#home-room-code') as HTMLInputElement;
  input.addEventListener('input', () => {
    input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const code = input.value.trim().toUpperCase();
    if (code.length !== 6) {
      showToast('Enter 6-character code.', 'error');
      input.focus();
      return;
    }
    navigate(`/play/${code}`);
  });

  root.appendChild(main);
  return root;
}
