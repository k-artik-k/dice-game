// Distinctive, witty, zero-emoji error pages with bespoke SVG compositions

import { renderHeader } from '../components/brand.ts';

export type ErrorKind = '404' | '500' | 'offline' | 'not-found' | 'full' | 'expired';

interface ErrorCopy {
  code: string;
  headline: string;
  text: string;
  primaryLabel: string;
  primaryHref: string;
  secondaryLabel: string;
  secondaryHref: string;
  svg: string;
}

const ERRORS: Record<ErrorKind, ErrorCopy> = {
  '404': {
    code: 'Error 404 · Page Missing',
    headline: "The table is here. This page isn't.",
    text: "We checked under the table. Nothing. You've wandered somewhere the game never intended.",
    primaryLabel: 'Back home',
    primaryHref: '/',
    secondaryLabel: 'Return to rooms',
    secondaryHref: '/rooms',
    svg: `<svg viewBox="0 0 220 180" width="220" height="180" aria-hidden="true">
      <rect x="20" y="34" width="180" height="96" fill="#F7F3EA" stroke="#221E1A" stroke-width="2.5"/>
      <line x1="20" y1="82" x2="200" y2="82" stroke="#221E1A" stroke-width="1.5" stroke-dasharray="6 6"/>
      <line x1="65" y1="34" x2="65" y2="130" stroke="#C9BCA5" stroke-width="1.5"/>
      <line x1="155" y1="34" x2="155" y2="130" stroke="#C9BCA5" stroke-width="1.5"/>
      <rect x="85" y="138" width="50" height="22" fill="none" stroke="#8C4A33" stroke-width="2" stroke-dasharray="4 3"/>
      <text x="110" y="153" text-anchor="middle" font-family="Bitter, serif" font-size="11" font-weight="700" fill="#8C4A33">MISSING</text>
    </svg>`,
  },
  '500': {
    code: 'Error 500 · Server Hiccup',
    headline: 'The dice rolled under the server.',
    text: 'Something broke behind the scenes. The table is fine. The machinery is having a moment.',
    primaryLabel: 'Try again',
    primaryHref: '#reload',
    secondaryLabel: 'Back home',
    secondaryHref: '/',
    svg: `<svg viewBox="0 0 220 180" width="220" height="180" aria-hidden="true">
      <rect x="18" y="42" width="184" height="12" fill="#221E1A"/>
      <rect x="34" y="54" width="10" height="84" fill="#534A40"/>
      <rect x="176" y="54" width="10" height="84" fill="#534A40"/>
      <line x1="16" y1="138" x2="204" y2="138" stroke="#9F9078" stroke-width="2"/>
      <g transform="translate(88 118) rotate(22)">
        <rect x="0" y="0" width="28" height="28" rx="3" fill="#FCF9F3" stroke="#8C4A33" stroke-width="2.2"/>
        <circle cx="8" cy="8" r="2.2" fill="#8C4A33"/><circle cx="20" cy="20" r="2.2" fill="#8C4A33"/>
        <circle cx="14" cy="14" r="2.2" fill="#8C4A33"/>
      </g>
    </svg>`,
  },
  offline: {
    code: 'Offline · No Signal',
    headline: 'The village connection has wandered off.',
    text: "The server isn't reachable right now. Your connection needs attention.",
    primaryLabel: 'Retry',
    primaryHref: '#reload',
    secondaryLabel: 'Return when online',
    secondaryHref: '/',
    svg: `<svg viewBox="0 0 220 180" width="220" height="180" aria-hidden="true">
      <circle cx="62" cy="96" r="14" fill="#F7F3EA" stroke="#221E1A" stroke-width="2.5"/>
      <circle cx="158" cy="96" r="14" fill="#F7F3EA" stroke="#221E1A" stroke-width="2.5"/>
      <path d="M76 96 H98" stroke="#221E1A" stroke-width="2.5"/>
      <path d="M122 96 H144" stroke="#221E1A" stroke-width="2.5"/>
      <path d="M104 82 L116 110" stroke="#8C4A33" stroke-width="2.5"/>
      <path d="M116 82 L104 110" stroke="#8C4A33" stroke-width="2.5"/>
      <text x="110" y="138" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="11" font-weight="600" fill="#786D60" letter-spacing="1.5">DISCONNECTED</text>
    </svg>`,
  },
  'not-found': {
    code: 'Table Not Found',
    headline: "This table doesn't exist.",
    text: 'We checked the room list. We checked the code. Nothing is sitting here.',
    primaryLabel: 'Enter another code',
    primaryHref: '/',
    secondaryLabel: 'Browse rooms',
    secondaryHref: '/rooms',
    svg: `<svg viewBox="0 0 220 180" width="220" height="180" aria-hidden="true">
      <rect x="26" y="42" width="168" height="92" fill="none" stroke="#8C4A33" stroke-width="2.2" stroke-dasharray="8 6"/>
      <text x="110" y="84" text-anchor="middle" font-family="Bitter, serif" font-size="22" font-weight="700" fill="#221E1A">? ? ?</text>
      <text x="110" y="108" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="11" font-weight="600" fill="#786D60" letter-spacing="1.2">EMPTY SAND</text>
    </svg>`,
  },
  full: {
    code: 'Capacity Reached',
    headline: 'Absolutely no room left at this table.',
    text: 'Every spot is occupied. Someone got here first.',
    primaryLabel: 'Browse rooms',
    primaryHref: '/rooms',
    secondaryLabel: 'Return',
    secondaryHref: '/',
    svg: `<svg viewBox="0 0 220 180" width="220" height="180" aria-hidden="true">
      <rect x="64" y="54" width="92" height="72" fill="#F7F3EA" stroke="#221E1A" stroke-width="2.5"/>
      <circle cx="44" cy="72" r="11" fill="#355370" stroke="#221E1A" stroke-width="2"/>
      <circle cx="44" cy="108" r="11" fill="#A94B38" stroke="#221E1A" stroke-width="2"/>
      <circle cx="176" cy="72" r="11" fill="#496A52" stroke="#221E1A" stroke-width="2"/>
      <circle cx="176" cy="108" r="11" fill="#B88735" stroke="#221E1A" stroke-width="2"/>
      <circle cx="88" cy="36" r="11" fill="#684B63" stroke="#221E1A" stroke-width="2"/>
      <circle cx="132" cy="36" r="11" fill="#4E6573" stroke="#221E1A" stroke-width="2"/>
      <circle cx="88" cy="144" r="11" fill="#7A543E" stroke="#221E1A" stroke-width="2"/>
      <circle cx="132" cy="144" r="11" fill="#DDD6C8" stroke="#221E1A" stroke-width="2"/>
      <text x="110" y="95" text-anchor="middle" font-family="Bitter, serif" font-size="13" font-weight="700" fill="#8C4A33">FULL</text>
    </svg>`,
  },
  expired: {
    code: 'Expired Room',
    headline: 'This gathering is over.',
    text: 'The players have left. The table has been cleared.',
    primaryLabel: 'Create another room',
    primaryHref: '/create',
    secondaryLabel: 'Browse rooms',
    secondaryHref: '/rooms',
    svg: `<svg viewBox="0 0 220 180" width="220" height="180" aria-hidden="true">
      <rect x="30" y="42" width="160" height="90" fill="#EFE9DC" stroke="#9F9078" stroke-width="2"/>
      <rect x="64" y="64" width="92" height="46" fill="none" stroke="#9F9078" stroke-width="1.5" stroke-dasharray="5 5"/>
      <text x="110" y="91" text-anchor="middle" font-family="IBM Plex Sans, sans-serif" font-size="11" font-weight="600" fill="#786D60" letter-spacing="1.4">CLEARED</text>
    </svg>`,
  },
};

export function renderErrorPage(
  kind: ErrorKind,
  navigate: (path: string) => void,
  roomCode?: string
): HTMLElement {
  const base = ERRORS[kind] || ERRORS['404'];
  const data =
    kind === 'full' && roomCode
      ? {
          ...base,
          primaryLabel: 'Watch table',
          primaryHref: `/play/${roomCode}?watch=1`,
          secondaryLabel: 'Browse rooms',
          secondaryHref: '/rooms',
        }
      : base;
  const root = document.createElement('div');
  root.appendChild(renderHeader('', navigate));

  const main = document.createElement('main');
  main.className = 'error-page';
  main.innerHTML = `
    <div class="error-composition">
      <div>
        <div class="error-code">${data.code}</div>
        <h1 class="error-headline">${data.headline}</h1>
        <p class="error-copy">${data.text}</p>
        <div class="error-actions">
          <a href="${data.primaryHref}" class="btn btn-primary" data-err-action="primary">${data.primaryLabel}</a>
          <a href="${data.secondaryHref}" class="btn" data-err-action="secondary">${data.secondaryLabel}</a>
        </div>
      </div>
      <div class="error-art">${data.svg}</div>
    </div>
  `;

  main.querySelectorAll('[data-err-action]').forEach(el => {
    el.addEventListener('click', e => {
      const href = el.getAttribute('href') || '/';
      if (href === '#reload') {
        e.preventDefault();
        window.location.reload();
        return;
      }
      e.preventDefault();
      navigate(href);
    });
  });

  root.appendChild(main);
  return root;
}
