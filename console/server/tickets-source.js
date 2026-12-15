// The refreshers of the board and the roadmap (design Decisions 3 and 12), in the pattern of the
// session list's refresher: one `nogg api tickets` call at most every 30 s and one
// `nogg api roadmap` call at most every 60 s, each only while a browser looked within the last
// five minutes, nothing otherwise. The last good answer is kept with the time it was taken; a
// failing call keeps it and marks it stale. A browser request only reads this state (and notes
// that it looked); it never starts a process of its own, and any number of browsers share one
// call.

export const TICKETS_MS = 30_000;
export const ROADMAP_MS = 60_000;
export const ATTENTION_MS = 30_000;
export const DELIVERY_MS = 60_000;
export const INSIGHTS_MS = 5 * 60_000;
export const INSIGHTS_IDLE_MS = 8 * 60_000;
export const DISCOVERIES_MS = 60_000;
export const LOOPS_MS = 60_000;
export const USAGE_MS = 60_000;
export const HEALTH_MS = 15_000;
export const GRAPH_MS = 60_000;
export const RELEASE_MS = 120_000;
export const CAPABILITIES_MS = 60_000;
export const IDLE_MS = 5 * 60_000;
/** How long `current()` waits for the read it starts after an idle period (Decision 5). */
export const WAKE_WAIT_MS = 5_000;

/**
 * @typedef {object} Snapshot
 * @property {number | null} at when the data was read (ms since the epoch), null if never
 * @property {unknown} data the document's data, null if never read
 * @property {boolean} stale the last attempt failed
 * @property {{code: string} | null} error the last failure
 */

/**
 * One refresher of one `nogg api <verb>` document.
 * @param {object} deps
 * @param {{call: (verb: string, args?: string[]) => Promise<unknown>}} deps.nogg
 * @param {string} deps.verb
 * @param {number} deps.intervalMs
 * @param {() => number} [deps.now]
 * @param {number} [deps.idleMs]
 * @param {{setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout}} [deps.timers]
 */
export function createRefresher({
  nogg, verb, intervalMs, now = Date.now, idleMs = IDLE_MS, wakeWaitMs = WAKE_WAIT_MS, timers = { setTimeout, clearTimeout },
}) {
  let lastSeen = null;   // when a browser last asked
  let good = null;       // {at, data}: the last successful read
  let attempted = null;  // when the last read began, successful or not
  let failure = null;    // {code} of the last attempt, null when it succeeded
  let timer = null;
  let inflight = null;   // the promise of the call in progress
  let stopped = false;

  const looking = () => lastSeen !== null && now() - lastSeen <= idleMs;
  const due = () => attempted === null || now() - attempted >= intervalMs;

  function schedule() {
    timers.clearTimeout(timer);
    timer = null;
    if (stopped || !looking()) return; // idle until a browser looks again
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
      .then(() => nogg.call(verb))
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
     * @returns {Promise<Snapshot | null>}
     */
    async current() {
      lastSeen = now();
      const old = good !== null && now() - good.at > idleMs; // nobody looked for a while
      if (!stopped && due()) refresh();
      else if (!timer && !inflight) schedule();
      if (good === null && inflight) await inflight;
      else if (old && inflight) return waitBounded(inflight);
      return snapshot();
    },
    /**
     * Read once now, after an act changed the board (console-board-actions Decision 4): a read
     * already in progress may have begun before the act, so it is waited for and one more
     * follows. Timed reads keep their interval, so many browsers still cause one read.
     */
    async refreshNow() {
      if (inflight) await inflight;
      if (stopped) return snapshot();
      attempted = null;
      await refresh();
      return snapshot();
    },
    stop() {
      stopped = true;
      timers.clearTimeout(timer);
      timer = null;
    },
  };
}

export const createTicketsSource = (options) => createRefresher({ ...options, verb: 'tickets', intervalMs: options.intervalMs ?? TICKETS_MS });
export const createRoadmapSource = (options) => createRefresher({ ...options, verb: 'roadmap', intervalMs: options.intervalMs ?? ROADMAP_MS });
/** The "Needs you" list of the Cockpit (console-observability Decision 2): one read every 30 s. */
export const createAttentionSource = (options) => createRefresher({ ...options, verb: 'attention', intervalMs: options.intervalMs ?? ATTENTION_MS });
/** The Delivery page (Decision 7): one read every 60 s, which is also the cache's lifetime. */
export const createDeliverySource = (options) => createRefresher({ ...options, verb: 'delivery', intervalMs: options.intervalMs ?? DELIVERY_MS });
/** Work history is one read shared by every browser, and only while a Dashboard page is open. */
export const createInsightsSource = (options) => createRefresher({ ...options, verb: 'insights', intervalMs: options.intervalMs ?? INSIGHTS_MS,
  idleMs: options.idleMs ?? INSIGHTS_IDLE_MS });
/** The Usage page's quota and tokens (console-observability Decision 2): one read every 60 s. */
export const createUsageSource = (options) => createRefresher({ ...options, verb: 'usage', intervalMs: options.intervalMs ?? USAGE_MS });
/** The Graph page (console-flow-and-graph Decision 8): one read of the whole Beads graph every 60 s. */
export const createGraphSource = (options) => createRefresher({ ...options, verb: 'graph', intervalMs: options.intervalMs ?? GRAPH_MS });
/** The pending discoveries of the Cockpit (console-observability Decision 2): one read every 60 s. */
export const createDiscoveriesSource = (options) => createRefresher({ ...options, verb: 'discoveries', intervalMs: options.intervalMs ?? DISCOVERIES_MS });
/** The health panel of "Today" (console-observability Decisions 2 and 4): one read every 15 s. */
export const createHealthSource = (options) => createRefresher({ ...options, verb: 'health', intervalMs: options.intervalMs ?? HEALTH_MS });
/** The Release checklist (Decision 10): one read every 120 s; it shares the delivery cache for CI and sync. */
export const createReleaseSource = (options) => createRefresher({ ...options, verb: 'release', intervalMs: options.intervalMs ?? RELEASE_MS });

/** The loop definitions of the Agents page's Loops group: one read every 60 s. */
export const createLoopsSource = (options) => createRefresher({ ...options, verb: 'loops', intervalMs: options.intervalMs ?? LOOPS_MS });
/** The capability answer of every agent for the Agents page (pi-primary-runtime Decision 2): one read every 60 s. */
export const createCapabilitiesSource = (options) => createRefresher({ ...options, verb: 'capabilities', intervalMs: options.intervalMs ?? CAPABILITIES_MS });
/**
 * The client the "Needs you" refresher reads through. `ci-failing` is read from the delivery
 * verb's cache and never calls `gh` itself (Decision 7), so before each attention read the shared
 * delivery refresher is asked once: it fills that cache at most once a minute for every reader,
 * and a failing delivery read never stops the attention read.
 * @param {{call: (verb: string, args?: string[]) => Promise<unknown>}} nogg
 * @param {{current: () => Promise<unknown>}} delivery
 */
export const attentionClient = (nogg, delivery) => ({
  async call(verb, args) {
    await Promise.resolve(delivery.current()).catch(() => null);
    return nogg.call(verb, args);
  },
});

const created = new WeakMap();

/**
 * The refreshers of a route's `deps`: the ones the server was started with, or else one set
 * per nogg client, made on first use. Their timers are unreferenced, so they never hold the
 * process open.
 * @returns {{tickets: ReturnType<typeof createRefresher> | null, roadmap: ReturnType<typeof createRefresher> | null,
 *            attention: ReturnType<typeof createRefresher> | null, discoveries: ReturnType<typeof createRefresher> | null,
 *            delivery: ReturnType<typeof createRefresher> | null, usage: ReturnType<typeof createRefresher> | null,
 *            loops: ReturnType<typeof createRefresher> | null, release: ReturnType<typeof createRefresher> | null,
 *            graph: ReturnType<typeof createRefresher> | null, health: ReturnType<typeof createRefresher> | null,
 *            capabilities: ReturnType<typeof createRefresher> | null, insights: ReturnType<typeof createRefresher> | null}}
 */
export function sourcesOf(deps) {
  if (deps.ticketsSource || deps.roadmapSource || deps.attentionSource || deps.deliverySource || deps.discoveriesSource || deps.usageSource
    || deps.loopsSource || deps.releaseSource || deps.graphSource || deps.healthSource || deps.capabilitiesSource || deps.insightsSource) {
    return {
      tickets: deps.ticketsSource ?? null, roadmap: deps.roadmapSource ?? null,
      attention: deps.attentionSource ?? null, delivery: deps.deliverySource ?? null,
      discoveries: deps.discoveriesSource ?? null, usage: deps.usageSource ?? null, loops: deps.loopsSource ?? null,
      release: deps.releaseSource ?? null, graph: deps.graphSource ?? null, health: deps.healthSource ?? null,
      capabilities: deps.capabilitiesSource ?? null, insights: deps.insightsSource ?? null,
    };
  }
  if (!deps.nogg) return { tickets: null, roadmap: null, attention: null, delivery: null, discoveries: null, usage: null, loops: null, release: null, graph: null, health: null, capabilities: null, insights: null };
  let set = created.get(deps.nogg);
  if (!set) {
    const delivery = createDeliverySource({ nogg: deps.nogg });
    set = {
      tickets: createTicketsSource({ nogg: deps.nogg }),
      roadmap: createRoadmapSource({ nogg: deps.nogg }),
      attention: createAttentionSource({ nogg: attentionClient(deps.nogg, delivery) }),
      delivery,
      discoveries: createDiscoveriesSource({ nogg: deps.nogg }),
      usage: createUsageSource({ nogg: deps.nogg }),
      health: createHealthSource({ nogg: deps.nogg }),
      graph: createGraphSource({ nogg: deps.nogg }),
      loops: createLoopsSource({ nogg: deps.nogg }),
      release: createReleaseSource({ nogg: deps.nogg }),
      capabilities: createCapabilitiesSource({ nogg: deps.nogg }),
      insights: createInsightsSource({ nogg: deps.nogg }),
    };
    created.set(deps.nogg, set);
  }
  return set;
}

/** What the operator is told for a failed read; the raw error text stays out of the page. */
export const ERROR_TEXT = Object.freeze({
  timeout: 'nogg did not answer in time',
  spawn_failed: 'nogg could not be started',
  output_too_large: 'nogg printed more than the Console reads',
  bad_output: 'nogg did not print a valid answer',
  api_version_mismatch: 'nogg speaks another interface version than this Console',
  beads_unavailable: 'the Beads database is not reachable',
  unknown_ticket: 'no ticket has that id',
  source_error: 'nogg could not read one of its sources',
});

/**
 * The route body for one snapshot: the time, the stale mark, the failure in words and the data.
 * @param {Snapshot | null} snapshot
 * @param {string} fallback what to say for a failure code with no text of its own
 */
export function snapshotBody(snapshot, fallback) {
  const error = snapshot?.error
    ? { code: snapshot.error.code, message: ERROR_TEXT[snapshot.error.code] ?? fallback }
    : null;
  return {
    fetched_at: snapshot?.at == null ? null : new Date(snapshot.at).toISOString(),
    stale: snapshot ? snapshot.stale : false,
    error,
    data: snapshot?.data ?? null,
  };
}
