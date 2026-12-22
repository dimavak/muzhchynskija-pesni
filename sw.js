// Service worker: the site opens without internet (in a village with no signal, or as an app on the phone),
// and on a slow connection a repeat visit does not wait for the network.
// Strategy: network first (so changes arrive at once); if the network fails, or is slower than a few
// seconds and a saved copy exists, the saved copy is shown and the fresh one is saved for next time.
// Bump VERSION to drop old saved copies.
const VERSION = 'v2';
const CACHE = 'pesni-' + VERSION;
const CORE = ['./', 'index.html', 'config.js', 'data.js', 'data-all.js', 'melodies.js', 'melodies-all.js', 'places.js',
  'notators.js', 'folk-player.js', 'i18n.js', 'icon.svg', 'manifest.webmanifest', 'img/lachavicy-muzyki.jpg', 'img/lachavicy-muzyki-hero.jpg'];
const SLOW_MS = 3500;
// The song data is big (over 1 MB) and every site update makes the browser fetch it again, so a saved copy
// does not keep the visitor waiting: it is shown almost at once and the fresh one is there on the next visit.
const DATA = /\/(data|melodies|texts-lat|places|notators)[^/]*\.js$/, DATA_SLOW_MS = 600;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(CORE.map((u) => c.add(new Request(u, { cache: 'no-cache' })).catch(() => {})))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('pesni-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  // only this site's own files; the admin page, statistics and corrections always go to the network
  if (req.method !== 'GET' || url.origin !== self.location.origin || /admin\.html$/.test(url.pathname) || req.headers.has('range')) return;
  const nav = req.mode === 'navigate', data = DATA.test(url.pathname);
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = () => nav ? cache.match(req, { ignoreSearch: true }).then((r) => r || cache.match('index.html')) : cache.match(req);
    // always ask the server whether the file changed (a cheap 304 when it did not): otherwise the browser's own
    // cache could hand back a page up to 10 minutes old right after a site update
    const net = (nav ? fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(new Request(req, { cache: 'no-cache' }))).then(async (r) => {
      if (!r || !r.ok || r.type !== 'basic') return r;
      const put = cache.put(nav ? 'index.html' : req, r.clone()).catch(() => {});
      e.waitUntil(put);
      // fetch() answers as soon as the headers come; for the big files wait for the whole body, or the time limit below means nothing
      if (data) await put;
      return r;
    });
    // the fresh copy is still saved when the visitor has already been given the old one
    e.waitUntil(net.catch(() => {}));
    const slow = new Promise((ok) => setTimeout(ok, data ? DATA_SLOW_MS : SLOW_MS)).then(saved);
    try {
      const first = await Promise.race([net, slow.then((r) => r || net)]);
      return first || await net;
    } catch (err) {
      const r = await saved();
      if (r) return r;
      throw err;
    }
  })());
});
