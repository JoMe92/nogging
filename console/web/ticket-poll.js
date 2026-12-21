// The ticket page keeps itself current (console-simplify-stage-2, TASK-CS2-004): it reads its ticket
// on the Board's rhythm through the shared view poller and has no refresh button. While the owner
// types a note, ticks the release scope or has the focus in one of those fields, or an action runs,
// a timed read is skipped and an answer that arrives meanwhile is not shown, so nothing typed is
// repainted away. A read the page asks for itself (the end of an action, "Erneut versuchen") is
// always shown.
import { createViewPoller } from './view-poller.js';

/**
 * Whether the page must not repaint now.
 * @param {{acting?: boolean, scopeTouched?: boolean, fields?: Iterable<{value?: string}>, active?: unknown}} state
 *   `fields` are the note and scope controls on the page, `active` the focused element.
 */
export function holdsRepaint({ acting = false, scopeTouched = false, fields = [], active = null } = {}) {
  if (acting || scopeTouched) return true;
  for (const node of fields) {
    if (node === active) return true;
    if (node?.type !== 'checkbox' && String(node?.value ?? '').length > 0) return true;
  }
  return false;
}

/**
 * @param {object} deps
 * @param {() => Promise<{failure?: string, status?: number, body?: any}>} deps.read one ticket read (readJson)
 * @param {(result: object) => void} deps.show shows a good read
 * @param {(result: object) => void} deps.fail shows a failed read and its retry
 * @param {() => boolean} deps.held the page must not repaint now (holdsRepaint)
 * @param {number} deps.intervalMs
 * @param {object} [deps.doc]
 * @param {object} [deps.timers]
 */
export function createTicketPoll({ read, show, fail, held, intervalMs, doc, timers }) {
  let forced = 0; // reads the page asked for itself that are still running
  const poller = createViewPoller({
    read,
    intervalMs,
    doc,
    timers,
    skip: held,
    apply(result) {
      if (forced === 0 && held()) return;
      if (result?.failure || !result?.body?.data) fail(result);
      else show(result);
    },
  });
  return {
    start: () => poller.start(),
    stop: () => poller.stop(),
    /** Read now and show the answer even while typed input is held. */
    async reload() {
      forced += 1;
      try {
        await poller.load({ fresh: true });
      } finally {
        forced -= 1;
      }
    },
  };
}
