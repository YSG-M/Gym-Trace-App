// S04: service worker registration and the "new version" prompt.
// The new worker waits until the user chooses to update (never during a workout); then this tab reloads once.

type Listener = (ready: boolean) => void;
let waiting: ServiceWorker | null = null;
const listeners = new Set<Listener>();
let reloading = false;

const notify = () => listeners.forEach((l) => l(waiting !== null));

function track(reg: ServiceWorkerRegistration) {
  const setWaiting = () => {
    // Only an update: the very first install has no previous controller to replace.
    if (reg.waiting && navigator.serviceWorker.controller) {
      waiting = reg.waiting;
      notify();
    }
  };
  setWaiting();
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w?.addEventListener('statechange', () => {
      if (w.state === 'installed') setWaiting();
    });
  });
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const start = () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        track(reg);
        // Look for a new version when the app comes back to the foreground, and hourly.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') void reg.update().catch(() => undefined);
        });
        window.setInterval(() => void reg.update().catch(() => undefined), 60 * 60 * 1000);
      })
      .catch(() => undefined);
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Reload only when this tab asked for the update (a first install also changes the controller).
    if (reloading) window.location.reload();
  });
}

export function onUpdateReady(l: Listener): () => void {
  listeners.add(l);
  l(waiting !== null);
  return () => listeners.delete(l);
}

/** Switch to the waiting version. Local drafts are in IndexedDB already, so a reload loses nothing. */
export function applyUpdate() {
  if (!waiting) return;
  reloading = true;
  waiting.postMessage('SKIP_WAITING');
}

/** "Clear this device": cached app files (the next visit downloads them again). */
export async function clearAppCaches(): Promise<void> {
  if (!('caches' in window)) return;
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k.startsWith('replog-')).map((k) => caches.delete(k)));
}

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
