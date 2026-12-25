/* Bonus Point service worker — offline-first, cache-first with versioned precache.
 * `__BP_CACHE__` and `self.__BP_ASSETS` are injected at build time by the
 * sw-precache plugin in vite.config.mjs (every hashed asset is precached and
 * the cache name changes whenever the build output changes). */
const CACHE = '__BP_CACHE__';
const SHARE_INBOX = 'bonuspoint-share-inbox';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
];
const PRECACHE = SHELL.concat(self.__BP_ASSETS || []);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k !== CACHE && k !== SHARE_INBOX).map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // PWA Web Share Target: receive shared image or .pkpass file offline and hand off to app.
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      try {
        const fd = await e.request.formData();
        const file = fd.get('card') || [...fd.values()].find((v) => v && typeof v.arrayBuffer === 'function');
        if (file) {
          const box = await caches.open(SHARE_INBOX);
          const buf = await file.arrayBuffer();
          await box.put('./_shared_file', new Response(buf, {
            headers: {
              'Content-Type': file.type || 'application/octet-stream',
              'X-Filename': encodeURIComponent(file.name || 'shared'),
            },
          }));
        }
      } catch {}
      return Response.redirect('./?action=shared-file', 303);
    })());
    return;
  }

  if (url.pathname.startsWith('/api/') || url.pathname.includes('/api/')) {
    e.respondWith(
      fetch(e.request).catch(() => new Response(
        JSON.stringify({ offline: true, options: [], locations: [] }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      ))
    );
    return;
  }

  if (e.request.method !== 'GET') return;
  // Navigation requests: try network, fall back to cached shell (works fully offline).
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('./index.html')));
    return;
  }
  // Everything else (hashed assets, deps): cache-first, then cache the response.
  e.respondWith(
    caches.match(e.request).then(
      (hit) =>
        hit ||
        fetch(e.request).then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
          return res;
        })
    )
  );
});
