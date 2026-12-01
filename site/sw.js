// Network-first for everything same-origin, falling back to the cache when offline.
// (Cache-first served stale CSS/icons after each deploy until the cache name was bumped by hand.)
const CACHE = 'sjf-v8';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'icon.svg', 'icon-192.png', 'manifest.webmanifest', 'jobs.json',
  'fonts/barlow-condensed-latin-800-normal.woff2', 'fonts/barlow-condensed-latin-700-normal.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // jobs.json is fetched with a cache-busting ?t=…, so store and look it up without the query
  const key = url.pathname.endsWith('jobs.json') ? new Request(new URL('jobs.json', self.registration.scope)) : e.request;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
    return r;
  }).catch(() => caches.match(key, { ignoreSearch: true })));
});
