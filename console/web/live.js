// Live updates in the browser (TASK-CON-005): an EventSource on /api/v1/events whose snapshot
// and change events are applied to the overview without a reload. The client keeps the state,
// remembers when the stream last said anything ("last confirmed"), reports a banner once it
// has been silent for 30 seconds, and reconnects by itself. Browsers reconnect a dropped
// stream on their own; one the server refused (a 401 after a rotation, a full stream cap)
// is closed for good by the browser, so this client opens a new one after a capped backoff.
// The pure parts live in live-state.js; the clock, the timers and EventSource are injected.
import { applyChange, backoffDelay, bannerVisible, fromSnapshot, liveAnswer } from './live-state.js';

const EVENTS_URL = '/api/v1/events';
const TICK_MS = 1_000;

/**
 * @typedef {object} LiveUpdate
 * @property {ReturnType<typeof liveAnswer> | null} answer the overview's input, null before the first snapshot
 * @property {boolean} banner no event for more than 30 seconds
 * @property {boolean} flowing a snapshot has arrived and the stream is not silent
 * @property {number | null} confirmedAt when the stream last said anything (the browser's clock)
 */

/**
 * @param {object} options
 * @param {(update: LiveUpdate) => void} options.onUpdate
 * @param {new (url: string) => any} [options.EventSourceImpl]
 * @param {() => number} [options.now]
 * @param {{setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout, setInterval: typeof setInterval, clearInterval: typeof clearInterval}} [options.timers]
 */
export function createLiveClient({ onUpdate, EventSourceImpl = globalThis.EventSource, now = Date.now, timers = globalThis }) {
  let source = null;
  let state = null;
  let confirmedAt = null;
  let silentSince = null;     // the last event, or the start of the attempt while none came
  let attempt = 0;
  let retry = null;
  let tick = null;
  let closed = false;

  const update = () => {
    const banner = bannerVisible(silentSince, now());
    onUpdate({
      answer: state ? liveAnswer(state, confirmedAt) : null,
      banner,
      flowing: state !== null && !banner,
      confirmedAt,
    });
  };

  function heard() {
    silentSince = now();
    confirmedAt = silentSince;
  }

  const parse = (event) => {
    try {
      return JSON.parse(event.data);
    } catch {
      return null;
    }
  };

  function connect() {
    if (closed || source) return;
    silentSince = now();
    let mine;
    try {
      mine = new EventSourceImpl(EVENTS_URL);
    } catch {
      scheduleRetry();
      return;
    }
    source = mine;
    mine.addEventListener('snapshot', (event) => {
      const body = parse(event);
      if (!body || source !== mine) return;
      state = fromSnapshot(body.data);
      attempt = 0;
      heard();
      update();
    });
    mine.addEventListener('change', (event) => {
      const body = parse(event);
      if (!body || source !== mine || !state) return;
      state = applyChange(state, body.event);
      heard();
      update();
    });
    mine.addEventListener('heartbeat', () => {
      if (source !== mine) return;
      heard();
      update();
    });
    mine.addEventListener('error', () => {
      if (source !== mine) return;
      // CONNECTING: the browser reconnects itself. CLOSED: it gave up (the server answered
      // with an error status), so a new stream is opened after a backoff.
      if (mine.readyState === 2) {
        mine.close();
        source = null;
        scheduleRetry();
      }
      update();
    });
  }

  function scheduleRetry() {
    if (closed || retry !== null) return;
    retry = timers.setTimeout(() => {
      retry = null;
      connect();
    }, backoffDelay(attempt++));
  }

  return {
    start() {
      if (closed || tick !== null) return;
      connect();
      tick = timers.setInterval(update, TICK_MS); // the banner and the age text move with time
      update();
    },
    stop() {
      closed = true;
      timers.clearTimeout(retry);
      timers.clearInterval(tick);
      retry = null;
      tick = null;
      source?.close();
      source = null;
    },
  };
}
