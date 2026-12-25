import '@fontsource/bitter/latin-600.css';
import '@fontsource/bitter/latin-700.css';
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-sans/latin-700.css';
import './styles/main.css';

import { APP_CONFIG } from './config.ts';
import { renderHomePage } from './pages/home.ts';
import { renderRoomsPage } from './pages/rooms.ts';
import { renderCreatePage } from './pages/create.ts';
import { renderRulesPage } from './pages/rules.ts';
import { renderErrorPage, type ErrorKind } from './pages/error-pages.ts';

document.title = APP_CONFIG.name;

const appRoot = document.getElementById('app')!;
let cleanupCurrent: (() => void) | null = null;
let routeSeq = 0;

function setTitle(sub?: string): void {
  document.title = sub ? `${sub} · ${APP_CONFIG.name}` : APP_CONFIG.name;
}

export async function navigate(rawPath: string, replace = false): Promise<void> {
  const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  if (replace) {
    window.history.replaceState(null, '', path);
  } else if (window.location.pathname + window.location.search !== path) {
    window.history.pushState(null, '', path);
  }
  await renderRoute(path);
}

async function renderRoute(fullPath: string): Promise<void> {
  const seq = ++routeSeq;
  if (cleanupCurrent) {
    cleanupCurrent();
    cleanupCurrent = null;
  }

  const url = new URL(fullPath, window.location.origin);
  const pathname = url.pathname;

  const roomQuery = url.searchParams.get('room');
  if (pathname === '/' && roomQuery) {
    const cleaned = roomQuery.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (cleaned.length === 6) {
      await navigate(`/play/${cleaned}`, true);
      return;
    }
  }

  appRoot.innerHTML = '';

  if (pathname === '/') {
    setTitle();
    appRoot.appendChild(renderHomePage(navigate));
    return;
  }
  if (pathname === '/rooms' || pathname === '/rooms/') {
    setTitle('Rooms');
    appRoot.appendChild(renderRoomsPage(navigate));
    return;
  }
  if (pathname === '/create' || pathname === '/create/') {
    setTitle('Create');
    appRoot.appendChild(renderCreatePage(navigate));
    return;
  }
  if (pathname === '/rules' || pathname === '/rules/') {
    setTitle('Rules');
    appRoot.appendChild(renderRulesPage(navigate));
    return;
  }

  const playMatch = pathname.match(/^\/play\/([^/]+)\/?$/);
  if (playMatch) {
    const code = playMatch[1].toUpperCase();
    setTitle(code);
    try {
      const mod = await import('./pages/play.ts');
      if (seq !== routeSeq) return;
      const view = mod.mountPlayPage(code, navigate);
      appRoot.appendChild(view.element);
      cleanupCurrent = view.cleanup;
    } catch {
      if (seq !== routeSeq) return;
      appRoot.appendChild(renderErrorPage(navigator.onLine ? '500' : 'offline', navigate));
    }
    return;
  }

  const errMatch = pathname.match(/^\/error\/(404|500|offline|not-found|full|expired)\/?$/);
  if (errMatch) {
    const kind = errMatch[1] as ErrorKind;
    setTitle(kind.toUpperCase());
    appRoot.appendChild(renderErrorPage(kind, navigate));
    return;
  }

  setTitle('404');
  appRoot.appendChild(renderErrorPage('404', navigate));
}

window.addEventListener('popstate', () => {
  renderRoute(window.location.pathname + window.location.search);
});

renderRoute(window.location.pathname + window.location.search);
