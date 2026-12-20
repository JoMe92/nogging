// TASK-AJV-001: the Chat view's timing rules, with no DOM of their own — the automatic read retry
// (TASK-CERCHAT-001, the busy wait of TASK-AIG-001/AIP-005) and the read pace (TASK-AIL-002).
// This module imports nothing, so it cannot form a cycle with views/chat.js.

export const POLL_MS = 3000;
// TASK-AIL-002: a quiet conversation (nothing new for two minutes) is read at most every 15 s; a
// new message, a finished send or a return to the page reads at once and restores the 3 s pace.
export const QUIET_AFTER_MS = 120000;
export const QUIET_POLL_MS = 15000;
/** TASK-CERCHAT-001: automatic read retries wait 1 s, doubling, capped at 30 s. */
export const RETRY_BASE_MS = 1000;
export const RETRY_CAP_MS = 30000;
export function retryDelay(attempt) { return Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** Math.max(0, Math.min(attempt, 10))); }
/** The timer automatic retries use; tests replace it. */
export const chatRetryTimer = {
  set: (fn, ms) => { const handle = setTimeout(fn, ms); handle?.unref?.(); return handle; },
  clear: (handle) => clearTimeout(handle),
};

/**
 * One pending automatic retry at a time, with capped backoff; `settled` resets it, `cancel` drops
 * it. `timer.set`/`timer.clear` are looked up at call time, so replacing them on the shared object works.
 */
export function createRetryLoop({ isClosed, timer = chatRetryTimer }) {
  let handle = null;
  let attempt = 0;
  const cancel = () => { if (handle !== null) timer.clear(handle); handle = null; };
  const settled = () => { cancel(); attempt = 0; };
  const schedule = (run) => {
    if (isClosed() || handle !== null) return;
    handle = timer.set(() => { handle = null; if (!isClosed()) run(); }, retryDelay(attempt));
    attempt += 1;
  };
  /** One wait of `ms` that replaces any pending retry and does not grow the attempt (the busy wait). */
  const after = (ms, run) => {
    cancel();
    handle = timer.set(() => { handle = null; if (!isClosed()) run(); }, ms);
  };
  /** A manual Retry runs at once and replaces the pending automatic one. */
  const manual = (run) => () => { cancel(); run(); };
  return { schedule, after, cancel, settled, manual };
}

/** The read pace: fast while the conversation moves, at most every QUIET_POLL_MS once quiet. */
export function createReadPace({ now = () => Date.now() } = {}) {
  let movedAt = now();
  let readAt = 0;
  return {
    moved: () => { movedAt = now(); },
    read: () => { readAt = now(); },
    due: () => { const at = now(); return !(at - movedAt >= QUIET_AFTER_MS && at - readAt < QUIET_POLL_MS); },
  };
}
