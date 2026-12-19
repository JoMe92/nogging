// The shell: header with the brand, the responsive navigation (rail, drawer and
// bottom bar; shell.js) and the view container.
// Views and live updates register themselves from their own files (index.html loads every
// script); this file only builds the frame and starts the router, so it is loaded last.
import { el, clear } from './dom.js';
import { emptyState } from './components.js';
import { startRouter, registerView } from './router.js';
import { DESKTOP_MIN_WIDTH, buildShell } from './shell.js';
import { applyTheme, storedTheme } from './theme.js';
import { provideDeviceControls } from './views/more.js';
import { attentionFeed, deliveryFeed, ticketsFeed } from './attention-feed.js';
import { countLabel, countText } from './cockpit-model.js';
import { bindWaitingCount, dismissals } from './waiting-dismiss.js';
import { searchFeed } from './pi-search-approvals.js';
import { dashboardFeed } from './dashboard-feed.js';
import { message } from './messages.js';
import { browserQuickCapture, registerQuickCapture } from './quick-capture.js';
import { chatUnread } from './chat-unread.js';
import { bindConnection, registerWorker } from './offline.js';
import { pageBuildId } from './build-model.js';
import { startBuildWatch } from './build-refresh.js';
import { buildNotificationControl, notificationApi } from './notifications.js';
import { takePendingTarget } from './pending-target.js';

registerView('not-found', {
  title: message('error.notFoundTitle'),
  render(container, params) {
    const state = emptyState({ title: message('error.nothingHere'), text: message('error.noPage', { path: params.path || '/' }) });
    state.appendChild(el('p', null, el('a', { href: '#/' }, message('error.backChat'))));
    container.appendChild(state);
  },
});

function boot() {
  applyTheme(storedTheme());
  const brand = el('a', { href: '#/', class: 'brand' },
    el('img', { src: '/images/nogging-mark.svg', alt: '', width: 28, height: 28, class: 'brand-mark brand-light' }),
    el('img', { src: '/images/nogging-mark-dark.svg', alt: '', width: 28, height: 28, class: 'brand-mark brand-dark' }),
    el('span', { class: 'brand-name' }, 'Nogging Console'));
  const main = el('main', { id: 'view', class: 'app-main', tabindex: '-1' });
  const desktop = window.matchMedia(`(min-width: ${DESKTOP_MIN_WIDTH}px)`);
  // Mehr › Dieses Gerät: the notification opt-in of this device (TASK-CAX-008).
  const notifications = buildNotificationControl({
    api: notificationApi((url, init) => fetch(url, init)),
    env: {
      supported: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
      registration: () => navigator.serviceWorker.ready,
      permission: () => Notification.requestPermission(),
    },
  });
  // TASK-CST-003: one "+" sheet for the shell header and the chat header.
  const capture = browserQuickCapture();
  registerQuickCapture((from) => capture.open(from));
  const shell = buildShell({
    brand, main, onCapture: (from) => capture.open(from),
    env: {
      desktop: () => desktop.matches,
      focus: (node) => node.focus({ preventScroll: true }),
    },
  });
  provideDeviceControls([notifications.node]);
  desktop.addEventListener('change', () => shell.resized());
  const root = document.getElementById('app');
  clear(root);
  root.append(shell.shell, capture.node);
  // The phone count is the visible rows of "Wartet auf dich" (TASK-CMF-002, TASK-CAX-001): the
  // attention read, the review-stage tickets and the owner's dismissals, held on the host when enrolled,
  // plus the waiting Pi search requests (TASK-CST-001).
  bindWaitingCount({
    attention: attentionFeed, delivery: deliveryFeed, tickets: ticketsFeed, store: dismissals, searches: searchFeed,
    setCount: (count) => shell.setCount(count, { text: countText(count), label: countLabel(count) }),
  });
  // TASK-CX3-004: the Chat entries count the conversations with unread agent messages.
  chatUnread.subscribe(() => {
    const count = chatUnread.count();
    shell.setChatCount(count, { text: countText(count),
      label: count === 1 ? message('chat.unreadOne') : message('chat.unreadMany', { count }) });
  });
  // A notification tap that opened this window cold (console-chat-first-stage-2 Decision 6): the
  // allowed target the worker kept replaces the start address, once, before the first route.
  const pending = takePendingTarget({ caches: globalThis.caches ?? null, nowMs: Date.now(), hash: window.location.hash });
  pending.then((target) => {
    if (target) window.history.replaceState(window.history.state, '', target);
  }, () => {}).then(() => startRouter(main, (route) => {
    // The count is read by the shared feed once per 30 s; the login page has nothing to read yet.
    if (route.view !== 'login') {
      attentionFeed.start();
      ticketsFeed.start();
      searchFeed.start();
      chatUnread.start();
      if (!notifications.started) {
        notifications.started = true;
        notifications.render();
      }
      dismissals.sync();
    }
    // The insights feed runs while a tab with "Verlauf" is open (Lieferung, Verbrauch).
    if (route.view === 'delivery' && ['delivery', 'usage'].includes(route.params.page)) dashboardFeed.start();
    else dashboardFeed.stop();
    shell.setCurrent(route, window.location.hash);
  }));
}

boot();
bindConnection({
  root: document.getElementById('app'),
  env: {
    online: () => navigator.onLine !== false,
    on: (event, fn) => window.addEventListener(event, fn),
    reload: () => window.location.reload(),
  },
});
registerWorker(navigator, window.trustedTypes);
// TASK-CERCHAT-002: a page a restarted Console left behind offers one safe reload.
startBuildWatch({ doc: document, win: window, nav: navigator, pageId: pageBuildId(document), fetch: (url, init) => fetch(url, init) });
