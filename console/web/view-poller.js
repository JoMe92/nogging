// The one poller of the Console views outside the chat (design Decision 5), in the pattern of the
// shared feed: at most one read at a time, a read at once when the tab becomes visible, nothing
// while the tab is hidden, and an answer that started before the one shown is dropped. The
// view's interval stays its own. A read the operator asked for (a button, the end of an act)
// waits for a read in progress, which may have begun before the act, and reads once more.

/**
 * @param {object} deps
 * @param {() => Promise<unknown>} deps.read one read; it never rejects (readJson)
 * @param {(result: unknown) => void} deps.apply shows one answer
 * @param {number} deps.intervalMs
 * @param {() => boolean} [deps.skip] a timed read is not needed now (e.g. a live stream feeds the page)
 * @param {{hidden: boolean, addEventListener: Function, removeEventListener: Function}} [deps.doc]
 * @param {{setInterval: Function, clearInterval: Function}} [deps.timers]
 */
export function createViewPoller({ read, apply, intervalMs, skip = () => false, doc = globalThis.document, timers = globalThis }) {
  let inflight = null;
  let again = false;   // a fresh read is owed after the one in progress
  let started = 0;     // the number of the newest read begun
  let shown = 0;       // the number of the read whose answer is shown
  let stopped = false;
  let timer = null;

  function run() {
    const number = ++started;
    inflight = Promise.resolve()
      .then(read)
      .then((result) => {
        if (stopped || number < shown) return; // an older answer never replaces a newer one
        shown = number;
        apply(result);
      })
      .finally(() => {
        inflight = null;
        if (again && !stopped) {
          again = false;
          run();
        }
      });
    return inflight;
  }

  /** Read now; `fresh` is a read the operator asked for. Resolves when that read is shown. */
  async function load({ fresh = false } = {}) {
    if (stopped) return;
    if (!fresh && (doc?.hidden || skip())) return;
    if (inflight) {
      if (!fresh) return inflight;
      again = true;
      await inflight;
      if (inflight) await inflight; // the follow-up read
      return;
    }
    await run();
  }

  const onVisible = () => {
    if (!doc.hidden) load();
  };

  return {
    load,
    start() {
      doc?.addEventListener?.('visibilitychange', onVisible);
      timer = timers.setInterval(() => load(), intervalMs);
      return load();
    },
    stop() {
      stopped = true;
      timers.clearInterval(timer);
      doc?.removeEventListener?.('visibilitychange', onVisible);
    },
  };
}
