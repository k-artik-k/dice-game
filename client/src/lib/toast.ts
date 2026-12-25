export function showToast(message: string, kind: 'info' | 'error' | 'ok' = 'info', durationMs = 3000): void {
  const host = document.getElementById('toast-region');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  host.appendChild(el);
  window.setTimeout(() => {
    el.remove();
  }, durationMs);
}
