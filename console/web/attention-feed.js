// One reader of /api/v1/attention for the whole page (console-observability Decision 2): the
// shell's count and the Cockpit's "Today" list both subscribe to it, so a browser asks the Console
// once per 30 seconds however many parts of the page show the answer, and the Console in turn
// asks `nogg` once for every browser. A failed read keeps the last good answer and marks it stale;
// a 401 stops the reads until the page resumes them (after a login). Nothing here writes.
import { readJson } from './ticket-read.js';
import { COUNT_POLL_MS, DELIVERY_POLL_MS } from './cockpit-model.js';
import { HEALTH_POLL_MS } from './health-model.js';
import { ROADMAP_POLL_MS } from './overview-model.js';

/**
 * @typedef {object} FeedState
 * @property {object | null} reply the last good body of the route, null before the first one
 * @property {string | null} failure why the latest read failed, in words
 * @property {boolean} loggedOut the Console refused the login
 * @property {boolean} loaded a read has finished, good or not
 */

/**
 * @param {object} [options]
 * @param {() => Promise<{body?: object, failure?: string, status?: number}>} [options.read]
 * @param {number} [options.intervalMs]
 * @param {() => boolean} [options.isVisible] a hidden tab reads nothing
 * @param {{setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout}} [options.timers]
 */
export function createAttentionFeed({
  read = () => readJson('/api/v1/attention'),
  intervalMs = COUNT_POLL_MS,
  isVisible = () => typeof document === 'undefined' || !document.hidden,
  timers = globalThis,
} = {}) {
  /** @type {FeedState} */
  let state = { reply: null, failure: null, loggedOut: false, loaded: false };
  const listeners = new Set();
  let timer = null;
  let inflight = null;
  let running = false;

  const publish = (next) => {
    state = next;
    for (const listener of [...listeners]) listener(state);
  };

  function schedule() {
    timers.clearTimeout(timer);
    timer = null;
    if (running && !state.loggedOut) timer = timers.setTimeout(refresh, intervalMs);
  }

  async function refresh() {
    if (inflight) return inflight;
    if (!isVisible()) {
      schedule();
      return undefined;
    }
    inflight = (async () => {
      const result = await read();
      if (result.failure) {
        publish({ ...state, failure: result.failure, loggedOut: result.status === 401, loaded: true });
      } else if (result.body?.data) {
        publish({ reply: result.body, failure: null, loggedOut: false, loaded: true });
      } else {
        // The Console answered without data: its refresher has no good read yet.
        const message = result.body?.error?.message ?? 'The Console has no answer for the list yet.';
        publish({ ...state, failure: message, loggedOut: false, loaded: true });
      }
    })().finally(() => {
      inflight = null;
      schedule();
    });
    return inflight;
  }

  return {
    state: () => state,
    refresh,
    /** Listen to every change; the listener is called once now with the current state. */
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    /** Start reading (now, then every interval); also the way back after a login. */
    start() {
      running = true;
      if (state.loggedOut) state = { ...state, loggedOut: false };
      if (!inflight && timer === null) refresh();
    },
    stop() {
      running = false;
      timers.clearTimeout(timer);
      timer = null;
    },
  };
}

/** One feed of any Cockpit read: the same keep-the-last-answer behaviour, another route and pace. */
export const createFeed = createAttentionFeed;

/** The feed the shell and the Cockpit share. */
export const attentionFeed = createAttentionFeed();

/** The Delivery page's feed: started when the page is shown, stopped when it is left. */
export const deliveryFeed = createFeed({ read: () => readJson('/api/v1/delivery'), intervalMs: DELIVERY_POLL_MS });

/** The health panel's feed on "Today" (Decision 4): started with the page, stopped when it is left. */
export const healthFeed = createFeed({ read: () => readJson('/api/v1/health'), intervalMs: HEALTH_POLL_MS });

/** The Overview's roadmap read (running and eligible work): the server answers from one refresher. */
export const roadmapFeed = createFeed({ read: () => readJson('/api/v1/roadmap'), intervalMs: ROADMAP_POLL_MS });

/** The ticket list read for the review-stage rows of "Wartet auf dich" (TASK-CAX-001), shared by the count and the list. */
export const ticketsFeed = createFeed({ read: () => readJson('/api/v1/tickets'), intervalMs: DELIVERY_POLL_MS });
