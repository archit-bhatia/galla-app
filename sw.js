// Works offline. Run `node tools/release.mjs` before every release: it writes VERSION and the fingerprints below.
const VERSION = 'galla4-8';
const FILES = {
  "./": "ddc36e5f4517dde6549265ff4ba92cdc",
  "style.css": "b554598e4ca585118fd7766569d92b24",
  "app.js": "c0f48207ed3a89564b7558d0da9c3453",
  "db.js": "f9ec6d8b9b4e149fd003b67bed997fa0",
  "print.js": "57ba96f09edcfde956d2e0790823d61b",
  "cloud.js": "10c04484c73489484e320f9bcea6807f",
  "dexie.min.js": "67246e0d7a764182cf4450728cdf2fcb",
  "manifest.json": "acae0c21148c511914e0cf88647dabf4",
  "icons/icon-192.png": "9b230f6d045e29036bddbcaee3c5fc9a",
  "icons/icon-512.png": "595182a736024b2d0be0e1205dc6c1f1"
};
const FIRST = /^galla-v/;                                  // the first Galla's caches: take over from it at once
// Just after a release the web host can briefly serve one old file among new ones. Such a mix is refused: this version is not
// installed, the phone keeps the one it has, and the next opening tries again.
const load = async c => {
  const got = await Promise.all(Object.entries(FILES).map(async ([f, want]) => {
    const r = await fetch(new Request(f, { cache: 'no-store' })); if (!r.ok) throw new Error(f + ' ' + r.status);
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await r.clone().arrayBuffer()));
    if ([...d.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('') !== want) throw new Error(f + ' is from another version');
    return [f, r];
  }));
  await Promise.all(got.map(([f, r]) => c.put(f, r)));
};
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(load).catch(async x => { await caches.delete(VERSION); throw x; })
  .then(() => caches.keys()).then(ks => ks.some(k => FIRST.test(k)) && self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && /^galla/.test(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(caches.open(VERSION).then(async c => (await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })) || fetch(e.request)));
});
