// Works offline. CHANGE VERSION ON EVERY RELEASE, or phones keep the old files.
const VERSION = 'galla3-1';
const FILES = ['./', 'style.css', 'app.js', 'db.js', 'print.js', 'cloud.js', 'dexie.min.js', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png'];
const FIRST = /^galla-v/;                                  // the first Galla's caches: take over from it at once
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
  .then(() => caches.keys()).then(ks => ks.some(k => FIRST.test(k)) && self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && /^galla/.test(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(caches.open(VERSION).then(async c => (await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })) || fetch(e.request)));
});
