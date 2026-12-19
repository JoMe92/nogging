// The Console's service worker (console-agentic-ux Decision 9). It keeps only the static shell of
// the build that is running, so the app opens without a network and then says the Console cannot
// be reached; online, the server always answers first. The server writes the build id and the shell list in at start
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
  // Only a file of the list is ever answered from the cache; everything else, the API included,
  // goes to the network and is never stored. TASK-CERCHAT-002: a shell file is asked of the server
  // first as well (revalidated, past the HTTP cache), so after a restart an online page never gets
  // this worker's older copy; the cache of this one build answers only when the network fails.
  if (!SHELL.includes(url.pathname)) return;
  event.respondWith(fetch(request, { cache: 'no-cache' })
    .catch(() => caches.match(url.pathname, { cacheName: CACHE }).then((hit) => hit || Promise.reject(new TypeError('offline')))));
});

// Notifications (console-agentic-ux Decision 10). A push carries no payload: the worker asks the
// Console itself, with this device's cookies, for counts only and shows a fixed German text. When
// the Console cannot be reached it shows the generic text. No action buttons; a tap opens the
// waiting list and nothing else. A worker loads no module, so both texts are copies of the
// message table's 'notify.push.generic', 'notify.push.count' and 'notify.push.replies';
// notifications.test.js keeps them equal. console-chat-ux-3 Decision 5: a push that announced only
// new Orchestrator replies (the summary's `replies`) says how many and its tap opens the
// Orchestrator conversation; every other push still opens "Wartet auf dich".
const SUMMARY = '/api/v1/planner/owner/notifications/summary';
const GENERIC = 'Neuigkeiten in Nogging';
const WAITING = '/#/cockpit?card=newest';
const CHAT = '/#/chat';

const part = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

function notificationOf(summary) {
  const replies = part(summary?.replies);
  if (replies > 0) return { text: `Neue Antworten des Orchestrators: ${replies}`, open: CHAT };
  // The number the phone bar shows beside "Wartet auf dich": every row the owner still sees.
  const count = part(summary?.needs_you) + part(summary?.info);
  return { text: count > 0 ? `Wartet auf dich: ${count}` : GENERIC, open: WAITING };
}

self.addEventListener('push', (event) => {
  event.waitUntil(fetch(SUMMARY, { credentials: 'same-origin', cache: 'no-store' })
    .then((answer) => (answer.ok ? answer.json() : null))
    .catch(() => null)
    .then((summary) => {
      const { text, open } = notificationOf(summary);
      return self.registration.showNotification(text, { tag: 'nogging', renotify: true, data: { open } });
    }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.open === CHAT ? CHAT : WAITING;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    // navigate() refuses a window this worker does not control: focus it, or open the target instead.
    if (open) {
      return Promise.resolve().then(() => open.navigate(target))
        .then((client) => (client ?? open).focus(), () => open.focus().catch(() => remember(target).then(() => self.clients.openWindow(target))));
    }
    return remember(target).then(() => self.clients.openWindow(target));
  }));
});

// console-chat-first-stage-2 Decision 6: a cold start may lose the address it was opened with, so
// before a new window opens the worker keeps the target and the time under one fixed key of its own
// cache. pending-target.js takes it once at boot, checks it against the same two targets and two
// minutes, and deletes it. The cache is not a shell cache, so `activate` leaves it alone.
const PENDING = 'nogging-pending';
const PENDING_KEY = '/__nogging-pending';

function remember(target) {
  return caches.open(PENDING)
    .then((cache) => cache.put(PENDING_KEY, new Response(JSON.stringify({ target: target.slice(1), at: Date.now() }), { headers: { 'content-type': 'application/json' } })))
    .catch(() => {});
}
