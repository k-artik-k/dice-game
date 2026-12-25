import { DEFAULT_APPEARANCE, SHIRT_COLORS, TROUSER_COLORS } from '../config.ts';
import type { PlayerAppearance } from '../../../src/types.ts';

const KEYS = {
  session: 'dg_session',
  name: 'dg_name',
  shirt: 'dg_shirt',
  trouser: 'dg_trouser',
};

export function getSessionToken(): string {
  let token = localStorage.getItem(KEYS.session);
  if (token && token.length >= 16) return token;
  token = crypto.randomUUID
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
  localStorage.setItem(KEYS.session, token);
  return token;
}

/** Returns empty string if user has never chosen a name — no auto-generated defaults. */
export function getPlayerName(): string {
  return localStorage.getItem(KEYS.name)?.trim() || '';
}

export function setPlayerName(name: string): void {
  const cleaned = name.trim().slice(0, 20);
  if (cleaned) localStorage.setItem(KEYS.name, cleaned);
  else localStorage.removeItem(KEYS.name);
}

export function getAppearance(): PlayerAppearance {
  const shirt = localStorage.getItem(KEYS.shirt) || DEFAULT_APPEARANCE.shirtColor;
  const trouser = localStorage.getItem(KEYS.trouser) || DEFAULT_APPEARANCE.trouserColor;
  const validShirt = SHIRT_COLORS.some(c => c.hex.toUpperCase() === shirt.toUpperCase())
    ? shirt.toUpperCase()
    : DEFAULT_APPEARANCE.shirtColor;
  const validTrouser = TROUSER_COLORS.some(c => c.hex.toUpperCase() === trouser.toUpperCase())
    ? trouser.toUpperCase()
    : DEFAULT_APPEARANCE.trouserColor;
  return { shirtColor: validShirt, trouserColor: validTrouser };
}

export function setAppearance(app: PlayerAppearance): void {
  localStorage.setItem(KEYS.shirt, app.shirtColor);
  localStorage.setItem(KEYS.trouser, app.trouserColor);
}

export function formatRupees(amount: number): string {
  const sign = amount < 0 ? '−' : '';
  return `${sign}₹${Math.abs(Math.round(amount)).toLocaleString('en-IN')}`;
}

export function escapeHtml(str: unknown): string {
  const div = document.createElement('div');
  div.textContent = str == null ? '' : String(str);
  return div.innerHTML;
}

export function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true, () => false);
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return Promise.resolve(ok);
  } catch {
    return Promise.resolve(false);
  }
}
