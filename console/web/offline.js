// The installed Console without a network (console-agentic-ux Decision 9). The service worker
// (sw.js) keeps only the shell, so an offline start opens the frame; this file then replaces
// whatever the page shows with "Keine Verbindung zur Console" and shows no earlier answer, and
// reloads once the connection is back. It also registers the worker, through a Trusted Types
// policy that accepts the one worker URL and nothing else.
import { el, clear } from './dom.js';
import { message } from './messages.js';

export const WORKER_URL = '/sw.js';

/** The message that stands in for every view while the Console cannot be reached. */
export function unreachableView() {
  return el('section', { class: 'offline-state', role: 'alert' },
    el('h1', null, message('offline.unreachable').split('.')[0]),
    el('p', null, message('offline.unreachable')));
}

/**
 * Watch the connection. Offline, at start or later, the root holds only the message; back
 * online, the page reloads so every view reads fresh.
 * @param {{root: any, env: {online: () => boolean, on: (event: string, fn: () => void) => void, reload: () => void}}} options
 * @returns {{offline: () => boolean}}
 */
export function bindConnection({ root, env }) {
  let offline = false;
  const goOffline = () => {
    offline = true;
    clear(root);
    root.appendChild(unreachableView());
  };
  env.on('offline', goOffline);
  env.on('online', () => {
    if (offline) env.reload();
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
