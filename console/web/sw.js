// The Console's service worker (console-agentic-ux Decision 9). It keeps only the static shell of
// the build that is running, so the app opens without a network and then says the Console cannot
// be reached. The server writes the build id and the shell list in at start
// (server/offline-shell.js); nothing under /api/, the login or any answer is ever cached, and a
// new build drops the caches of the earlier ones.
const BUILD = '__NOGGING_BUILD__';
const SHELL = ["__NOGGING_SHELL__"];
const PREFIX = 'nogging-shell-';
const CACHE = PREFIX + BUILD;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // The page is asked for first, so an online start always gets the shell that is served now.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/index.html', { cacheName: CACHE })));
    return;
  }
  // Only a file of the list is answered from the cache; everything else, the API included, goes
  // to the network and is never stored.
  if (!SHELL.includes(url.pathname)) return;
  event.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then((hit) => hit || fetch(request)));
});
