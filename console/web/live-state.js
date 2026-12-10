// The pure model of the live overview (TASK-CON-005), shared by the server (which keeps the
// state a `nogg api watch` builds) and the browser (which applies the same changes to what it
// shows). No DOM, no clock of its own: every time is passed in, so node tests run it as is.
//
// The state is the `data` of the `sessions` document: {groups: {<group>: [session…]},
// unmanaged: […]} plus `herdr_down`. A change event carries one session entry (in the
// `sessions` shape, with its `group`), the name of a removed session, or a new unmanaged agent.

export const GROUP_KEYS = Object.freeze(['orchestrator', 'planning', 'execution', 'loop']);

/** Silence after which the browser says the stream may be stale (design: 30 seconds). */
export const SILENCE_MS = 30_000;

/** The reconnect and restart backoff: 0.5 s doubling to a 30 s cap. */
export const BACKOFF_FIRST_MS = 500;
export const BACKOFF_CAP_MS = 30_000;

/**
 * The delay before attempt `attempt` (0 for the first retry).
 * @param {number} attempt
 */
export function backoffDelay(attempt) {
  const n = Number.isInteger(attempt) && attempt > 0 ? Math.min(attempt, 20) : 0;
  return Math.min(BACKOFF_CAP_MS, BACKOFF_FIRST_MS * 2 ** n);
}

function emptyGroups() {
  return Object.fromEntries(GROUP_KEYS.map((key) => [key, []]));
}

/**
 * The state of a `snapshot` event's `data`. Anything that is not the expected shape becomes
 * an empty state rather than an exception: a malformed event must not take the page down.
 * @param {any} data
 */
export function fromSnapshot(data) {
  const groups = emptyGroups();
  for (const key of Object.keys(data?.groups ?? {})) {
    if (Array.isArray(data.groups[key])) groups[key] = data.groups[key].filter((entry) => entry && typeof entry === 'object');
  }
  return {
    groups,
    unmanaged: Array.isArray(data?.unmanaged) ? data.unmanaged.filter((entry) => entry && typeof entry === 'object') : [],
    herdr_down: data?.herdr_down === true,
  };
}

/**
 * Apply one change event to a state and return the new state (the old one is not changed).
 * An event of another type, or without what it needs, leaves the state as it was.
 * @param {ReturnType<typeof fromSnapshot>} state
 * @param {any} event `session.changed`, `session.removed` or `agent.changed`
 */
export function applyChange(state, event) {
  if (event?.type === 'session.changed') {
    const entry = event.session;
    if (!entry || typeof entry.name !== 'string') return state;
    const key = typeof entry.group === 'string' && entry.group !== '' ? entry.group : 'execution';
    const groups = {};
    for (const [name, list] of Object.entries(state.groups)) groups[name] = list.filter((item) => item.name !== entry.name);
    groups[key] = [...(groups[key] ?? []), entry];
    return { ...state, groups };
  }
  if (event?.type === 'session.removed') {
    if (typeof event.name !== 'string') return state;
    const groups = {};
    for (const [name, list] of Object.entries(state.groups)) groups[name] = list.filter((item) => item.name !== event.name);
    return { ...state, groups };
  }
  if (event?.type === 'agent.changed') {
    if (!event.agent || typeof event.agent !== 'object') return state;
    return { ...state, unmanaged: [...state.unmanaged, event.agent] };
  }
  return state;
}

/**
 * True once the stream has been silent for longer than {@link SILENCE_MS}. `silentSince` is
 * the time of the last event, or of the connection attempt while none has arrived yet.
 */
export function bannerVisible(silentSince, nowMs) {
  return typeof silentSince === 'number' && nowMs - silentSince > SILENCE_MS;
}

/** The `sessions` route's answer shape for a live state, so the overview has one input. */
export function liveAnswer(state, confirmedAtMs) {
  return {
    fetched_at: confirmedAtMs == null ? null : new Date(confirmedAtMs).toISOString(),
    stale: false,
    error: null,
    live: true,
    data: { groups: state.groups, unmanaged: state.unmanaged, herdr_down: state.herdr_down },
  };
}
