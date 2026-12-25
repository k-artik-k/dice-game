import { APP_CONFIG, type TableLayout } from '../config.ts';
import type { PlayerAppearance } from '../../../src/types.ts';

export function renderCharacterPreviewSvg(appearance: PlayerAppearance): string {
  const shirt = appearance.shirtColor;
  const trouser = appearance.trouserColor;
  return `
    <svg viewBox="0 0 96 104" width="82" height="90" aria-label="Character preview">
      <ellipse cx="48" cy="94" rx="22" ry="5" fill="rgba(34,30,26,0.14)"/>
      <rect x="33" y="64" width="13" height="27" rx="1" fill="${trouser}" stroke="#221E1A" stroke-width="2"/>
      <rect x="50" y="64" width="13" height="27" rx="1" fill="${trouser}" stroke="#221E1A" stroke-width="2"/>
      <rect x="29" y="34" width="38" height="32" rx="1" fill="${shirt}" stroke="#221E1A" stroke-width="2"/>
      <rect x="16" y="36" width="12" height="28" rx="1" fill="${shirt}" stroke="#221E1A" stroke-width="2"/>
      <rect x="68" y="36" width="12" height="28" rx="1" fill="${shirt}" stroke="#221E1A" stroke-width="2"/>
      <rect x="16" y="60" width="12" height="6" fill="#C89A70" stroke="#221E1A" stroke-width="1.5"/>
      <rect x="68" y="60" width="12" height="6" fill="#C89A70" stroke="#221E1A" stroke-width="1.5"/>
      <rect x="34" y="10" width="28" height="23" rx="2" fill="#C89A70" stroke="#221E1A" stroke-width="2"/>
      <rect x="34" y="10" width="28" height="8" rx="1" fill="#26201C"/>
    </svg>
  `;
}

export function renderLayoutIconSvg(layout: TableLayout): string {
  if (layout === 'split') {
    return `<svg viewBox="0 0 60 36" width="54" height="32" aria-hidden="true">
      <rect x="2" y="2" width="17" height="10" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <rect x="21.5" y="2" width="17" height="10" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <rect x="41" y="2" width="17" height="10" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <rect x="2" y="14" width="56" height="8" fill="currentColor" opacity="0.2" stroke="currentColor" stroke-width="1.2" stroke-dasharray="3 2"/>
      <rect x="2" y="24" width="17" height="10" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <rect x="21.5" y="24" width="17" height="10" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <rect x="41" y="24" width="17" height="10" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </svg>`;
  }
  if (layout === 'columns') {
    return `<svg viewBox="0 0 60 36" width="54" height="32" aria-hidden="true">
      <rect x="2" y="2" width="15" height="9.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <rect x="2" y="13.25" width="15" height="9.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <rect x="2" y="24.5" width="15" height="9.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <rect x="19.5" y="2" width="21" height="32" fill="currentColor" opacity="0.2" stroke="currentColor" stroke-width="1.2" stroke-dasharray="3 2"/>
      <rect x="43" y="2" width="15" height="9.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <rect x="43" y="13.25" width="15" height="9.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
      <rect x="43" y="24.5" width="15" height="9.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    </svg>`;
  }
  return `<svg viewBox="0 0 60 36" width="54" height="32" aria-hidden="true">
    <rect x="2" y="2" width="12.5" height="14.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    <rect x="16.5" y="2" width="12.5" height="14.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    <rect x="31" y="2" width="12.5" height="14.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    <rect x="45.5" y="2" width="12.5" height="14.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    <rect x="2" y="19.5" width="12.5" height="14.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
    <rect x="16.5" y="19.5" width="27" height="14.5" fill="currentColor" opacity="0.2" stroke="currentColor" stroke-width="1.2" stroke-dasharray="3 2"/>
    <rect x="45.5" y="19.5" width="12.5" height="14.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
  </svg>`;
}

export function renderHeader(activePath: string, nav?: (path: string) => void): HTMLElement {
  const header = document.createElement('header');
  header.className = 'site-header';
  header.innerHTML = `
    <a href="/" class="brand-link" data-nav="/">
      <svg class="brand-mark" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="1.5" y="1.5" width="21" height="21" rx="2" fill="#FCF9F3" stroke="#221E1A" stroke-width="2"/>
        <circle cx="8" cy="8" r="1.8" fill="#8C4A33"/>
        <circle cx="16" cy="8" r="1.8" fill="#8C4A33"/>
        <circle cx="8" cy="16" r="1.8" fill="#8C4A33"/>
        <circle cx="16" cy="16" r="1.8" fill="#8C4A33"/>
      </svg>
      <span>${APP_CONFIG.name}</span>
    </a>
    <nav class="header-nav" aria-label="Primary">
      <a href="/rooms" class="nav-link${activePath === '/rooms' ? ' active' : ''}" data-nav="/rooms">Rooms</a>
      <a href="/create" class="nav-link${activePath === '/create' ? ' active' : ''}" data-nav="/create">Create</a>
      <a href="/rules" class="nav-link${activePath === '/rules' ? ' active' : ''}" data-nav="/rules">Rules</a>
    </nav>
  `;
  if (nav) {
    header.querySelectorAll('[data-nav]').forEach(el => {
      el.addEventListener('click', e => {
        e.preventDefault();
        nav((el as HTMLElement).dataset.nav || '/');
      });
    });
  }
  return header;
}
