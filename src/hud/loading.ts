/**
 * The loading screen in index.html: shown before any script runs, updated while the world loads,
 * faded out once the start screen is ready. If loading fails it says why instead of staying black.
 * Import this module before anything that can fail, so its error handlers are in place.
 */
const root = document.getElementById('loading');
const bar = root?.querySelector<HTMLElement>('[data-bar]');
const label = root?.querySelector<HTMLElement>('[data-label]');

function fail(message: string): void {
  // Keep the first reason: a rethrown error is reported again, often with its details hidden.
  if (!root || root.dataset.state === 'done' || root.dataset.state === 'failed') return;
  root.dataset.state = 'failed';
  if (label) label.textContent = `Couldn't start: ${message}`;
}

const describe = (err: unknown, fallback = ''): string => {
  const m = err instanceof Error ? err.message : err ? String(err) : fallback;
  // Browsers hide the details of some script errors; point to the console instead.
  return !m || m === 'Script error.' ? 'something went wrong (details in the browser console)' : m;
};
const onError = (e: ErrorEvent) => fail(describe(e.error, e.message));
const onRejection = (e: PromiseRejectionEvent) => fail(describe(e.reason));
window.addEventListener('error', onError);
window.addEventListener('unhandledrejection', onRejection);

/**
 * Show progress. `fraction` 0..1, or null for "working on it" (an animated bar).
 * `text` replaces the line under the bar.
 */
export function loadingProgress(fraction: number | null, text?: string): void {
  if (!root || root.dataset.state === 'failed') return;
  root.dataset.state = fraction === null ? 'busy' : 'progress';
  if (bar && fraction !== null) bar.style.width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
  if (label && text) label.textContent = text;
}

/** Say why loading stopped (and keep the screen up). */
export function loadingFailed(err: unknown): void {
  fail(describe(err));
}

/** Fade the loading screen out and remove it. */
export function loadingDone(): void {
  window.removeEventListener('error', onError);
  window.removeEventListener('unhandledrejection', onRejection);
  if (!root) return;
  root.dataset.state = 'done';
  root.addEventListener('transitionend', () => root.remove(), { once: true });
  setTimeout(() => root.remove(), 1000); // in case transitions are off
}
