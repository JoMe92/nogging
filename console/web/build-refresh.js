// TASK-CERCHAT-002: a running page that a restarted Console has left behind. The page compares its
// own build (the stamped meta) with an uncached read of /api/v1/build and, when they differ, shows a
// compact notice with one reload button. A reload never drops unsent text or interrupts a send or a
// dictation: while any composer holds text or an action is in flight, the tap keeps the page and
// says why, and the notice stays until the reload is safe. An unreadable build is never read as
// "new" or "current"; nothing is stored, and the draft never leaves page memory.
import { el } from './dom.js';
import { message } from './messages.js';

const ID = /^[0-9a-f]{12}$/;
const guards = new Set();

/**
 * Hold reloads while `busy()` is true (a send or dictation in flight, or a draft). Returns release.
 * @param {() => boolean} busy
 */
export function holdReload(busy) {
  guards.add(busy);
  return () => { guards.delete(busy); };
}

/** True while a reload would lose a draft or cut an action short. A failing check counts as busy. */
export function reloadBlocked(doc = globalThis.document) {
  for (const busy of guards) {
    try { if (busy()) return true; } catch { return true; }
  }
  // Any other composer (a planner draft, a ticket comment) with text counts as a draft too.
  const fields = doc?.querySelectorAll?.('textarea') ?? [];
  return [...fields].some((field) => typeof field.value === 'string' && field.value.trim() !== '');
}

/** The service build an /api/v1/build answer names, or null when it names none. */
export function serviceBuildOf(body) {
  const value = body?.data?.service?.build_id;
  return typeof value === 'string' && ID.test(value) ? value : null;
}

/**
 * @param {{pageId: string | null, read: () => Promise<string | null>, blocked?: () => boolean,
 *   reload: () => void}} options `read` answers the service build, or null when it is unknown
 * @returns {{node: any, check: () => Promise<string>, tap: () => boolean, readonly state: string}}
 */
export function createBuildWatch({ pageId, read, blocked = reloadBlocked, reload }) {
  // 'current' (hidden), 'update' (offered) or 'held' (tapped while a draft or action is open).
  let state = 'current';
  let reading = null;
  const text = el('span', { class: 'build-refresh-text' });
  const action = el('button', { type: 'button', class: 'ds-btn ds-btn-primary build-refresh-action' }, message('refresh.reload'));
  const node = el('div', { class: 'build-refresh', role: 'status', 'aria-live': 'polite', hidden: '' }, text, action);
  const draw = () => {
    if (state === 'current') { node.setAttribute('hidden', ''); return; }
    node.removeAttribute('hidden');
    text.textContent = message(state === 'held' ? 'refresh.held' : 'refresh.available');
  };
  const tap = () => {
    if (state === 'current') return false;
    if (blocked()) { state = 'held'; draw(); return false; }
    reload();
    return true;
  };
  action.addEventListener('click', tap);

  /** One read at a time; a page without its own build id never claims anything. */
  const check = () => {
    if (!ID.test(pageId ?? '')) return Promise.resolve(state);
    reading ??= Promise.resolve()
      .then(read)
      .catch(() => null)
      .then((service) => {
        // Unknown keeps what was known: an unreachable Console neither confirms nor withdraws an update.
        if (service !== null && ID.test(service)) {
          if (service === pageId) state = 'current';
          else if (state === 'current') state = 'update';
        }
        draw();
        return state;
      })
      .finally(() => { reading = null; });
    return reading;
  };
  return { node, check, tap, get state() { return state; } };
}

/**
 * Wire the watch into the page: an uncached read now, every `everyMs`, on return to the page, back
 * online and when a new worker takes over. A known update reloads by itself only in a hidden, clean tab.
 * @param {{doc: any, win: any, nav: any, pageId: string | null, fetch: Function, everyMs?: number}} env
 */
export function startBuildWatch({ doc, win, nav, pageId, fetch, everyMs = 60_000 }) {
  const watch = createBuildWatch({
    pageId,
    read: async () => {
      const answer = await fetch('/api/v1/build', { credentials: 'same-origin', cache: 'no-store' });
      return answer.status === 200 ? serviceBuildOf(await answer.json()) : null;
    },
    blocked: () => reloadBlocked(doc),
    reload: () => win.location.reload(),
  });
  // TASK-CS2-017: a hidden tab with no draft, send or action open loads the new build by itself, once.
  let reloaded = false;
  const quiet = () => {
    if (reloaded || !doc.hidden || watch.state === 'current' || reloadBlocked(doc)) return;
    reloaded = true;
    win.location.reload();
  };
  doc.body.appendChild(watch.node);
  const check = () => watch.check().then(quiet);
  win.addEventListener('online', check);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) quiet(); else check(); });
  nav?.serviceWorker?.addEventListener?.('controllerchange', check);
  const timer = win.setInterval(check, everyMs);
  check();
  return { watch, stop: () => win.clearInterval(timer) };
}
