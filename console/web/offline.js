// The installed Console without a network (console-agentic-ux Decision 9). The service worker
// (sw.js) keeps only the shell, so an offline start opens the frame; this file then replaces
// whatever the page shows with "Keine Verbindung zur Console" and shows no earlier answer, and
// reloads once the connection is back — unless a draft or a send would be lost, then it only
// shows a compact line above the page. It also registers the worker, through a Trusted Types
// policy that accepts the one worker URL and nothing else.
import { el, clear } from './dom.js';
import { message } from './messages.js';
import { reloadBlocked } from './build-refresh.js';

export const WORKER_URL = '/sw.js';

/** The message that stands in for every view while the Console cannot be reached. */
export function unreachableView() {
  return el('section', { class: 'offline-state', role: 'alert' },
    el('h1', null, message('offline.unreachable').split('.')[0]),
    el('p', null, message('offline.unreachable')));
}

/** The compact line shown above a page that holds a draft or a running send while offline. */
export function offlineLine() {
  return el('div', { class: 'offline-line', role: 'status', 'aria-live': 'polite' }, message('offline.line'));
}

/**
 * Watch the connection. Offline with nothing to lose, the root holds only the message and back
 * online the page reloads so every view reads fresh. While a composer holds text or a send or
 * dictation runs (`blocked`, the build refresh's test), the page stays, a compact line sits above
 * it, and coming back online only removes that line (console-chat-hub-stage-3 Decision 7).
 * @param {{root: any, env: {online: () => boolean, on: (event: string, fn: () => void) => void,
 *   reload: () => void, blocked?: () => boolean}}} options
 * @returns {{offline: () => boolean}}
 */
export function bindConnection({ root, env }) {
  const blocked = env.blocked ?? (() => reloadBlocked());
  let offline = false;
  let replaced = false;
  let line = null;
  const goOffline = () => {
    offline = true;
    if (replaced || line) return;
    if (blocked()) {
      line = offlineLine();
      if (root.firstChild) root.insertBefore(line, root.firstChild);
      else root.appendChild(line);
      return;
    }
    replaced = true;
    clear(root);
    root.appendChild(unreachableView());
  };
  env.on('offline', goOffline);
  env.on('online', () => {
    if (!offline) return;
    offline = false;
    if (line && blocked()) {
      root.removeChild(line);
      line = null;
      return;
    }
    env.reload();
  });
  if (!env.online()) goOffline();
  return { offline: () => offline };
}

/**
 * Register the worker when the browser has one; a failure leaves the Console as a plain page.
 * @param {any} nav navigator
 * @param {any} [tt] window.trustedTypes
 */
export function registerWorker(nav, tt) {
  if (!nav?.serviceWorker) return null;
  const policy = tt?.createPolicy?.('nogging-worker', {
    createScriptURL: (url) => {
      if (url !== WORKER_URL) throw new TypeError('only the Console worker may be registered');
      return url;
    },
  });
  const url = policy ? policy.createScriptURL(WORKER_URL) : WORKER_URL;
  return Promise.resolve(nav.serviceWorker.register(url, { scope: '/' })).catch(() => null);
}
