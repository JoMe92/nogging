// The shell: header with the brand and the theme switch, the responsive navigation (rail, drawer and
// bottom bar; shell.js) and the view container.
// Views and live updates register themselves from their own files (index.html loads every
// script); this file only builds the frame and starts the router, so it is loaded last.
import { el, clear } from './dom.js';
import { button, emptyState } from './components.js';
import { startRouter, registerView } from './router.js';
import { DESKTOP_MIN_WIDTH, buildShell } from './shell.js';
import { applyTheme, nextTheme, setTheme, storedTheme } from './theme.js';
import { attentionFeed, deliveryFeed, ticketsFeed } from './attention-feed.js';
import { countLabel, countText } from './cockpit-model.js';
import { bindWaitingCount, dismissals } from './waiting-dismiss.js';
import { dashboardFeed } from './dashboard-feed.js';
import { message } from './messages.js';
import { chatUnread } from './chat-unread.js';
import { bindConnection, registerWorker } from './offline.js';
import { pageBuildId } from './build-model.js';
import { startBuildWatch } from './build-refresh.js';
import { buildNotificationControl, notificationApi } from './notifications.js';

const THEME_LABELS = { system: message('nav.theme.system'), light: message('nav.theme.light'), dark: message('nav.theme.dark') };

registerView('not-found', {
  title: message('error.notFoundTitle'),
  render(container, params) {
    const state = emptyState({ title: message('error.nothingHere'), text: message('error.noPage', { path: params.path || '/' }) });
    state.appendChild(el('p', null, el('a', { href: '#/' }, message('error.backCockpit'))));
    container.appendChild(state);
  },
});

function boot() {
  applyTheme(storedTheme());
  const themeButton = button({ label: THEME_LABELS[storedTheme()] });
  const moreThemeButton = button({ label: THEME_LABELS[storedTheme()] });
  const chooseTheme = () => {
    const choice = setTheme(nextTheme(storedTheme()));
    themeButton.textContent = THEME_LABELS[choice];
    moreThemeButton.textContent = THEME_LABELS[choice];
  };
  themeButton.addEventListener('click', chooseTheme);
  moreThemeButton.addEventListener('click', chooseTheme);
  const brand = el('a', { href: '#/', class: 'brand' },
    el('img', { src: '/images/nogging-mark.svg', alt: '', width: 28, height: 28, class: 'brand-mark brand-light' }),
    el('img', { src: '/images/nogging-mark-dark.svg', alt: '', width: 28, height: 28, class: 'brand-mark brand-dark' }),
    el('span', { class: 'brand-name' }, 'Nogging Console'));
  const main = el('main', { id: 'view', class: 'app-main', tabindex: '-1' });
  const desktop = window.matchMedia(`(min-width: ${DESKTOP_MIN_WIDTH}px)`);
  // Mehr: the notification opt-in of this device (TASK-CAX-008).
  const notifications = buildNotificationControl({
    api: notificationApi((url, init) => fetch(url, init)),
    env: {
      supported: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
      registration: () => navigator.serviceWorker.ready,
      permission: () => Notification.requestPermission(),
    },
  });
  const shell = buildShell({
    brand, themeButton, moreThemeButton, main, moreExtras: [notifications.node],
    env: {
      desktop: () => desktop.matches,
      phone: () => window.matchMedia('(max-width: 767px)').matches,
      focus: (node) => node.focus({ preventScroll: true }),
    },
  });
  desktop.addEventListener('change', () => shell.resized());
  const root = document.getElementById('app');
  clear(root);
  root.append(shell.shell);
  // The phone count is the visible rows of "Wartet auf dich" (TASK-CMF-002, TASK-CAX-001): the
  // attention read, the review-stage tickets and the owner's dismissals, held on the host when enrolled.
  bindWaitingCount({
    attention: attentionFeed, delivery: deliveryFeed, tickets: ticketsFeed, store: dismissals,
    setCount: (count) => shell.setCount(count, { text: countText(count), label: countLabel(count) }),
  });
  // TASK-CX3-004: the Chat entries count the conversations with unread agent messages.
  chatUnread.subscribe(() => {
    const count = chatUnread.count();
    shell.setChatCount(count, { text: countText(count),
      label: count === 1 ? message('chat.unreadOne') : message('chat.unreadMany', { count }) });
  });
  startRouter(main, (route) => {
    // The count is read by the shared feed once per 30 s; the login page has nothing to read yet.
    if (route.view !== 'login') {
      attentionFeed.start();
      ticketsFeed.start();
      chatUnread.start();
      if (!notifications.started) {
        notifications.started = true;
        notifications.render();
      }
      dismissals.sync();
    }
    if (route.view === 'dashboard') dashboardFeed.start();
    else dashboardFeed.stop();
    shell.setCurrent(route, window.location.hash);
  });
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
