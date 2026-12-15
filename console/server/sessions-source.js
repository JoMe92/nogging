// The single refresher of the session list (design Decisions 3 and 9): one `nogg api sessions`
// call at most every `intervalMs` while a browser looked within the last `idleMs`, nothing
// otherwise. The last good snapshot is kept with the time it was taken; a failing call keeps it
// and marks it stale. A browser request only reads this state (and notes that it looked);
// it never starts a process of its own. pause() and resume() are for the live stream
// (TASK-CON-005), which feeds browsers while it works and needs no polling.

export const REFRESH_MS = 15_000;
export const IDLE_MS = 5 * 60_000;
/** How long `current()` waits for the read it starts after an idle period (Decision 5). */
export const WAKE_WAIT_MS = 5_000;

/**
 * @typedef {object} SessionsSnapshot
 * @property {number | null} at when the data was read (ms since the epoch), null if never
 * @property {unknown} data the `sessions` document's data, null if never read
 * @property {boolean} stale the last attempt failed
 * @property {{code: string} | null} error the last failure
 */

/**
 * @param {object} deps
 * @param {{call: (verb: string, args?: string[]) => Promise<unknown>}} deps.nogg
 * @param {() => number} [deps.now]
 * @param {number} [deps.intervalMs]
 * @param {number} [deps.idleMs]
 * @param {{setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout}} [deps.timers]
 */
export function createSessionsSource({
  nogg, now = Date.now, intervalMs = REFRESH_MS, idleMs = IDLE_MS, wakeWaitMs = WAKE_WAIT_MS, timers = { setTimeout, clearTimeout },
}) {
  let lastSeen = null;      // when a browser last asked
  let good = null;          // {at, data}: the last successful read
  let attempted = null;     // when the last read began, successful or not
  let failure = null;       // {code} of the last attempt, null when it succeeded
  let timer = null;
  let inflight = null;      // the promise of the call in progress
  let paused = false;
  let stopped = false;

  const looking = () => lastSeen !== null && now() - lastSeen <= idleMs;

  function schedule() {
    timers.clearTimeout(timer);
    timer = null;
    if (stopped || paused || !looking()) return; // idle until a browser looks again
    timer = timers.setTimeout(() => {
      timer = null;
      if (looking()) refresh();
    }, Math.max(0, attempted + intervalMs - now()));
    timer.unref?.();
  }

  function refresh() {
    if (inflight || stopped) return inflight;
    attempted = now();
    inflight = Promise.resolve()
      .then(() => nogg.call('sessions'))
      .then((data) => {
        good = { at: now(), data };
        failure = null;
      }, (error) => {
        failure = { code: typeof error?.code === 'string' ? error.code : 'failed' };
      })
      .finally(() => {
        inflight = null;
        schedule();
      });
    return inflight;
  }

  /** Whether a read is due: none yet, or the last attempt is older than the interval. */
  const due = () => attempted === null || now() - attempted >= intervalMs;

  /** Wait for the read in progress up to `wakeWaitMs`; past it, the old snapshot marked stale. */
  async function waitBounded(read) {
    let bound;
    const late = new Promise((resolve) => {
      bound = timers.setTimeout(() => resolve(true), wakeWaitMs);
      bound.unref?.();
    });
    const timedOut = await Promise.race([read.then(() => false), late]);
    timers.clearTimeout(bound);
    const shown = snapshot();
    return timedOut && shown ? { ...shown, stale: true } : shown;
  }

  function snapshot() {
    if (good === null && failure === null) return null;
    return { at: good?.at ?? null, data: good?.data ?? null, stale: failure !== null, error: failure };
  }

  return {
    snapshot,
    /**
     * A browser looks: note it, start a read when one is due, and answer with the best state
     * there is, waiting for the read in progress when nothing has been read yet.
     * @returns {Promise<SessionsSnapshot | null>}
     */
    async current() {
      lastSeen = now();
      const old = good !== null && now() - good.at > idleMs; // nobody looked for a while
      if (!stopped && !paused && due()) refresh();
      else if (!timer && !inflight) schedule();
      if (good === null && inflight) await inflight;
      else if (old && inflight) return waitBounded(inflight);
      return snapshot();
    },
    pause() {
      paused = true;
      timers.clearTimeout(timer);
      timer = null;
    },
    resume() {
      paused = false;
      if (looking() && due()) refresh();
      else schedule();
    },
    stop() {
      stopped = true;
      timers.clearTimeout(timer);
      timer = null;
    },
  };
}
