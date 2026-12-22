// VliegmasjienPRO service worker — makes the app installable and usable offline,
// deliberately conservative so it can never serve stale data or interfere with
// the live app:
//   • network-FIRST for everything (always tries the network; the cache is only a
//     fallback when offline), so you never get stale assets while online;
//   • /api/* (including the SSE stream at /api/stream) is never intercepted;
//   • cross-origin requests (map tiles, external APIs) pass straight through;
//   • only same-origin GET requests are cached.
const CACHE = 'vmp-shell-v1';
const SHELL = [
  './', 'index.html', 'css/style.css', 'css/spoor.css', 'js/modes.js', 'js/app.js', 'js/invaders.js',
  'js/spoor/spoor.js', 'js/spoor/pages.js', 'js/spoor/depot.js', 'js/spoor/labels.js', 'js/spoor/station.js', 'js/spoor/unitday.js', 'js/spoor/replay.js', 'js/spoor/settings.js', 'js/shared/maptools.js',
  'js/flight/hangar.js', 'js/flight/looklive.js', 'js/flight/balloons.js', 'js/flight/push.js',
  'vendor/leaflet/leaflet.css', 'vendor/leaflet/leaflet.js',
  'vendor/flag-icons/css/flag-icons.min.css',
  'vendor/leaflet-heat/leaflet-heat.js', 'vendor/satellite/satellite.min.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))) // best-effort precache
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Web push (server/webpush.js): show the message, also when no page is open.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* shown without details */ }
  e.waitUntil(self.registration.showNotification(d.title || 'VliegmasjienPRO', {
    body: d.body || '', icon: 'icons/icon-192.png', tag: `${d.kind || ''}:${d.hex || d.train || d.title || ''}`, renotify: true,
    data: { hex: d.hex || null, train: d.kind === 'train' ? d.train || true : null }
  }));
});
// A tap opens the app (or brings it to the front) at that aircraft or train.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const d = e.notification.data || {};
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0];
    if (open) {
      try { await open.focus(); } catch { /* not allowed: the message still arrives */ }
      open.postMessage({ type: 'vmp:push-open', ...d });
      return;
    }
    await self.clients.openWindow(d.hex ? `./?ac=${encodeURIComponent(d.hex)}` : d.train ? './?mode=spoor' : './');
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;                 // never touch POST/PUT/etc.
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin) return;  // tiles / external APIs: untouched
  if (url.pathname.startsWith('/api/')) return;      // dynamic data + SSE: untouched

  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then(
        (cached) => cached || (req.mode === 'navigate' ? caches.match('index.html') : undefined)
      ))
  );
});
