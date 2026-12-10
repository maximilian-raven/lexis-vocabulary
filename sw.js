// Offline support: network first (always fresh when online), cache as fallback.
const CACHE = 'lexis-v3';
const CORE = [
  './',
  'index.html',
  'css/styles.css',
  'js/app.js',
  'js/fsrs.js',
  'js/grading.js',
  'js/session.js',
  'js/stats.js',
  'js/store.js',
  'js/charts.js',
  'js/phonetics.js',
  'js/pronounce.js',
  'js/literature.js',
  'data/index.js',
  'data/b2.js',
  'data/c1.js',
  'data/c2.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(CORE).then(() => Promise.allSettled(['data/pronunciation.json', 'data/passages.json'].map((u) => c.add(u)))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && (new URL(req.url).origin === location.origin || req.url.includes('fonts.g'))) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('index.html'))),
  );
});
