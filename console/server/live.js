// Live updates (design Decisions 3 and 4): the Console runs exactly one `nogg api watch`
// through nogg-client.js's stream(), restarts it with capped backoff when it ends, keeps the
// state its events build in memory, and hands every event to the open Server-Sent Event
// streams (routes/events.js). While the watcher delivers data the 15-second refresher of
// sessions-source.js is paused; the moment the watcher fails it is resumed.
//
// The state is rebuilt from `snapshot` events and changed by the change events, with the same
// pure functions the browser uses (web/live-state.js). A watcher that goes quiet for longer
// than `silenceMs` (three heartbeats missed) is stopped and started again like a dead one.
import { applyChange, backoffDelay, fromSnapshot, liveAnswer } from '../web/live-state.js';

export const SILENCE_MS = 45_000;
/** A watcher that lived at least this long counts as healthy: the next restart is quick. */
export const STABLE_MS = 30_000;

const CHANGES = new Set(['session.changed', 'session.removed', 'agent.changed']);

/**
 * @typedef {{type: 'snapshot', at: number, state: ReturnType<typeof fromSnapshot>}
 *         | {type: 'change', at: number, event: any}
 *         | {type: 'heartbeat', at: number}} LiveMessage
 */

/**
 * @param {object} deps
 * @param {{stream: (verb: string, args: string[], handlers: object) => {stop(): void}}} deps.nogg
 * @param {{pause(): void, resume(): void}} deps.sessionsSource
 * @param {() => number} [deps.now]
 * @param {{setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout}} [deps.timers]
 * @param {number} [deps.silenceMs]
 */
export function createLive({ nogg, sessionsSource, now = Date.now, timers = { setTimeout, clearTimeout }, silenceMs = SILENCE_MS }) {
  const listeners = new Set();
  let state = null;          // the last state, kept while the watcher is down
  let confirmedAt = null;    // when the watcher last said anything
  let flowing = false;       // a snapshot arrived and the watcher has not ended
  let stopped = true;
  let attempt = 0;           // consecutive short-lived watchers
  let restartTimer = null;
  let watchdog = null;
  let current = null;        // {handle, startedAt} of the watcher in charge

  const broadcast = (message) => {
    for (const listener of [...listeners]) {
      try {
        listener(message);
      } catch {
        listeners.delete(listener); // a broken listener never stops the others
      }
    }
  };

  function armWatchdog(mine) {
    timers.clearTimeout(watchdog);
    watchdog = timers.setTimeout(() => {
      if (current === mine) mine.handle?.stop(); // its end then restarts it
    }, silenceMs);
    watchdog.unref?.();
  }

  function onEvent(mine, event) {
    if (current !== mine || stopped) return;
    armWatchdog(mine);
    const at = now();
    if (event.type === 'snapshot') {
      state = fromSnapshot(event.data);
      confirmedAt = at;
      if (!flowing) {
        flowing = true;
        sessionsSource.pause();
      }
      broadcast({ type: 'snapshot', at, state });
    } else if (event.type === 'heartbeat') {
      if (!flowing) return;
      confirmedAt = at;
      broadcast({ type: 'heartbeat', at });
    } else if (CHANGES.has(event.type)) {
      if (!flowing) return; // a change without a snapshot before it has nothing to change
      state = applyChange(state, event);
      confirmedAt = at;
      broadcast({ type: 'change', at, event });
    }
  }

  function onEnd(mine) {
    if (current !== mine) return;
    current = null;
    timers.clearTimeout(watchdog);
    watchdog = null;
    if (flowing) {
      flowing = false;
      sessionsSource.resume(); // the polling refresher takes over until a new snapshot arrives
    }
    if (stopped) return;
    attempt = now() - mine.startedAt >= STABLE_MS ? 0 : attempt + 1;
    const delay = backoffDelay(Math.max(0, attempt - 1));
    restartTimer = timers.setTimeout(() => {
      restartTimer = null;
      run();
    }, delay);
    restartTimer.unref?.();
  }

  function run() {
    if (stopped || current) return;
    const mine = { handle: null, startedAt: now() };
    current = mine;
    armWatchdog(mine);
    try {
      mine.handle = nogg.stream('watch', [], {
        onEvent: (event) => onEvent(mine, event),
        onEnd: () => onEnd(mine),
      });
    } catch {
      onEnd(mine); // the process could not even be started: retry with backoff
    }
  }

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      attempt = 0;
      run();
    },
    stop() {
      stopped = true;
      timers.clearTimeout(restartTimer);
      timers.clearTimeout(watchdog);
      restartTimer = null;
      watchdog = null;
      const mine = current;
      current = null;
      mine?.handle?.stop();
      flowing = false;
      for (const listener of [...listeners]) listener({ type: 'closed', at: now() });
      listeners.clear();
    },
    /** The live answer in the `sessions` route's shape, or null unless data is flowing. */
    answer() {
      return flowing && state ? liveAnswer(state, confirmedAt) : null;
    },
    /**
     * Receive every message; a snapshot of the current state comes first when there is one.
     * @param {(message: LiveMessage | {type: 'closed', at: number}) => void} listener
     * @returns {() => void} unsubscribe
     */
    subscribe(listener) {
      listeners.add(listener);
      if (flowing && state) listener({ type: 'snapshot', at: confirmedAt ?? now(), state });
      return () => listeners.delete(listener);
    },
    /** Whether a watcher is delivering data (for tests and the sessions route). */
    get flowing() {
      return flowing;
    },
    get streams() {
      return listeners.size;
    },
  };
}
