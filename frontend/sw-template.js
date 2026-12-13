/* RepLog service worker (S04). Generated at build time from frontend/sw-template.js by vite.config.ts.
 * - Caches ONLY the versioned static app shell (HTML shell, hashed JS/CSS, icons, manifest).
 * - Never touches /api/*: private data, sessions and credentials are never cached here.
 * - A new version installs in the background and waits; the page asks the user (outside a workout)
 *   before switching, so an update never reloads a page by itself. */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = 'replog-shell-' + VERSION;
const SHELL = '/';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith('replog-') && k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
  if (event.data === 'VERSION' && event.source) event.source.postMessage({ type: 'VERSION', version: VERSION });
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // network only, never cached

  if (req.mode === 'navigate') {
    // App shell: the cached HTML of this version (works offline); network only if it is missing.
    event.respondWith(
      caches.open(CACHE).then(async (c) => (await c.match(SHELL)) || fetch(req)),
    );
    return;
  }
  const isStatic = url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || PRECACHE.includes(url.pathname);
  if (!isStatic) return;
  event.respondWith(
    caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      // Hashed build files never change: keep lazily loaded chunks (e.g. charts) for offline use too.
      if (res.ok && url.pathname.startsWith('/assets/')) await c.put(req, res.clone());
      return res;
    }),
  );
});
