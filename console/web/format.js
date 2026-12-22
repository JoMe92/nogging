import { message, relativeAgeText, statusMessage } from './messages.js';

// The Agents page's pure model: grouping, nesting, ordering, badges, state, note and age text. No DOM
// here, so the node tests run it on the shared example. Every string is shown by the view
// with textContent; nothing in this file builds markup.

/** The groups of design Decision 9, in display order. */
export const GROUPS = Object.freeze([
  { key: 'orchestrator', title: 'Orchestrator' },
  { key: 'planning', title: 'Planning' },
  { key: 'execution', title: 'Execution' },
  { key: 'loop', title: 'Loops' },
]);

const ENDED_STATES = new Set(['stopped', 'failed', 'ended', 'exited', 'done', 'completed', 'killed']);

/** Harness name (as the records spell it) -> badge key (a CSS class) and label. */
const HARNESSES = Object.freeze({
  claude: { key: 'claude', label: 'Claude Code' },
  codex: { key: 'codex', label: 'Codex' },
  pi: { key: 'pi', label: 'Pi' },
  antigravity: { key: 'agy', label: 'Antigravity' },
  agy: { key: 'agy', label: 'Antigravity' },
});

export const STATUSES = Object.freeze(['working', 'idle', 'limit', 'blocked', 'needs_input', 'done', 'stopped', 'failed', 'unknown']);

const STATUS_LABELS = Object.freeze({
  working: 'Working', idle: 'Idle', limit: 'Usage limit', blocked: 'Blocked', needs_input: 'Needs input',
  done: 'Done', stopped: 'Stopped', failed: 'Failed', unknown: 'Unknown',
});

/**
 * The badge of a harness. An unknown or missing harness gets the neutral badge with its own
 * name (clipped), so a new harness is visible rather than hidden.
 * @param {unknown} harness
 * @returns {{key: string, label: string}}
 */
export function harnessBadge(harness) {
  if (typeof harness !== 'string' || harness.trim() === '') return { key: 'unknown', label: 'Unknown' };
  const known = HARNESSES[harness.trim().toLowerCase()];
  if (known) return known;
  return { key: 'unknown', label: harness.trim().slice(0, 24) };
}

/** A status the overview knows, else `unknown` (the value also becomes a CSS class). */
export function knownStatus(status) {
  return STATUSES.includes(status) ? status : 'unknown';
}

export function statusLabel(status, locale = 'en') {
  return statusMessage(knownStatus(status), locale);
}

const statusWord = (status, locale) => locale === 'en'
  ? statusMessage(status, locale).toLowerCase() : statusMessage(status, locale);

/** The one session state of `nogg api sessions` (design Decision 2): the word every page shows first. */
export const SESSION_STATES = Object.freeze(['running', 'idle', 'ended']);

/**
 * The state of a session entry: the server's `state`. An entry without one (an answer from an
 * older server) is read by the same rule from its own fields, so a page never counts lifecycle
 * states of its own: ended when it has an end time or a terminal lifecycle, running while working
 * or starting, idle otherwise.
 * @param {{state?: string, status?: string, ended_at?: unknown, lifecycle_state?: unknown}} session
 * @returns {'running' | 'idle' | 'ended'}
 */
export function sessionState(session) {
  if (SESSION_STATES.includes(session?.state)) return session.state;
  if (session?.ended_at || ENDED_STATES.has(String(session?.lifecycle_state ?? '').toLowerCase())) return 'ended';
  return session?.status === 'working' || session?.lifecycle_state === 'starting' ? 'running' : 'idle';
}

/** True while the session has not ended (its state is `running` or `idle`). */
export function isActive(session) {
  return sessionState(session) !== 'ended';
}

/**
 * The note after the state word, from `status` (and the reset time of a limit):
 * "signalled done", "needs input", "usage limit, resets 14:30", "working", "record not closed".
 * `signalAt`, when the caller holds the signal's time, adds its age ("signalled done 12 min ago").
 * @param {{status?: string, limit_reset_at?: string, lifecycle_state?: unknown, ended_at?: unknown}} session
 * @param {{nowMs?: number, signalAt?: string | null}} [options]
 */
export function noteText(session, { nowMs = Date.now(), signalAt = null, locale = 'en' } = {}) {
  const status = knownStatus(session.status);
  const state = sessionState(session);
  if (state === 'ended') {
    const open = !session.ended_at && ['starting', 'running', 'idle'].includes(String(session.lifecycle_state ?? '').toLowerCase());
    if (open) return message('status.recordOpen', {}, locale);
    if (status === 'blocked') return message('status.signalBlocked', {}, locale);
    return status === 'stopped' || status === 'failed' ? statusWord(status, locale) : message('status.finished', {}, locale);
  }
  switch (status) {
    case 'working': return statusWord('working', locale);
    case 'done':
    case 'blocked': {
      const age = signalAt ? formatAge(signalAt, nowMs) : '';
      return message('status.signalled', { status: statusWord(status, locale), age: age ? ` ${relativeAgeText(age, locale)}` : '' }, locale);
    }
    case 'needs_input': return message('status.needsInput', {}, locale);
    case 'limit': {
      const reset = formatReset(session.limit_reset_at);
      return reset ? message('status.limitReset', { time: reset }, locale) : statusWord('limit', locale);
    }
    case 'idle': return message('status.waiting', {}, locale);
    default: return status === 'unknown' ? message('status.statusUnknown', {}, locale) : statusWord(status, locale);
  }
}

/** The colour key of a state chip: the status colours that matter (limit, needs input, blocked) stay visible. */
export function stateColour(session) {
  const state = sessionState(session);
  if (state === 'ended') return 'closed';
  if (state === 'running') return 'working';
  return ['limit', 'needs_input', 'blocked'].includes(session.status) ? session.status : 'idle';
}

/** The state line of a card, headline and table: the word first, then the note ("idle · needs input"). */
export function stateText(session, options = {}) {
  const locale = options.locale ?? 'en';
  return `${statusWord(sessionState(session), locale)} · ${noteText(session, options)}`;
}

/**
 * "now", "42 s", "5 min", "3 h", "2 d" for the time since `iso`; "" when it cannot be read.
 * @param {string | null | undefined} iso
 * @param {number} nowMs
 */
export function formatAge(iso, nowMs) {
  if (!iso) return '';
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const seconds = Math.max(0, Math.floor((nowMs - then) / 1000));
  if (seconds < 5) return 'now';
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/** Last good read and refresh status. `what` names the source in source-specific messages. */
export function formatFreshness(reply, nowMs, { updated, notRead, stale, failure, what }) {
  const age = formatAge(reply?.fetched_at, nowMs);
  const read = age ? message(updated, { what, age: relativeAgeText(age) }) : message(notRead, { what });
  const failed = Boolean(reply?.stale || failure);
  const parts = failed ? [read, message(stale, { what })] : [read];
  return { text: parts.join(' · '), stale: failed, parts };
}

/** The reset time of a usage limit, as `HH:MM` of the browser's clock; "" when unknown. */
export function formatReset(iso) {
  const at = Date.parse(iso ?? '');
  if (Number.isNaN(at)) return '';
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** The state line plus where the status came from, for the fields list: "idle · needs input · event". */
export function statusText(session, options = {}) {
  const parts = [stateText(session, options)];
  if (session.status_source) parts.push(String(session.status_source));
  return parts.join(' · ');
}

/** The Bead or planning id of a card, "" when it has neither. */
export function workId(session) {
  return session.bead_id || session.planning_id || '';
}

/** Model and effort of a card: "gpt-5 · high", with the tier after it when known. */
export function modelText(session) {
  return [session.requested_model, session.reasoning_effort, session.tier ? `tier ${session.tier}` : null]
    .filter(Boolean).join(' · ');
}

/** The link of a card; the name is already restricted by the session-name pattern on the server. */
export function sessionHref(name) {
  return `#/session/${encodeURIComponent(String(name))}`;
}

const byNewest = (a, b) => Date.parse(b.started_at ?? '') - Date.parse(a.started_at ?? '') || 0;
const byEnded = (a, b) => Date.parse(b.ended_at ?? b.started_at ?? '') - Date.parse(a.ended_at ?? a.started_at ?? '') || 0;

/**
 * Group the `sessions` data for display: each group holds its active cards (newest first,
 * specialists nested under the Lead they name as `parent`, standing alone when that Lead is
 * not listed as active) and its ended cards (most recently ended first).
 * @param {{groups?: Record<string, any[]>} | null | undefined} data
 * `running`, `idle` and `ended` count every listed session of the group by its state (specialists
 * included), so the badge, the card and the Cockpit's line agree; `count` is every listed session.
 * @returns {Array<{key: string, title: string, active: Array<{session: any, children: any[]}>, ended: any[], count: number,
 *   running: number, idle: number, endedCount: number}>}
 */
export function groupSessions(data) {
  return GROUPS.map(({ key, title }) => {
    const all = Array.isArray(data?.groups?.[key]) ? data.groups[key] : [];
    const active = all.filter(isActive).sort(byNewest);
    const ended = all.filter((session) => !isActive(session)).sort(byEnded);
    const leads = new Map(active.filter((s) => !isSpecialist(s)).map((s) => [s.name, { session: s, children: [] }]));
    const cards = [];
    for (const session of active) {
      const parent = isSpecialist(session) && session.parent ? leads.get(session.parent) : null;
      if (parent) parent.children.push(session);
      else cards.push(leads.get(session.name) ?? { session, children: [] });
    }
    const tally = (state) => all.filter((session) => sessionState(session) === state).length;
    return { key, title, active: cards, ended, count: all.length,
      running: tally('running'), idle: tally('idle'), endedCount: ended.length };
  });
}

function isSpecialist(session) {
  return String(session.role ?? '').startsWith('specialist');
}

/** The count of a group as its badge says it: "3 running · 4 idle", "none running"; ended sessions are counted apart. */
export function countText({ running, idle }, locale = 'en') {
  if (running === 0 && idle === 0) return locale === 'en' ? 'none running' : message('agents.noneRunning', {}, locale);
  return [running > 0 ? locale === 'en' ? `${running} running` : message('agents.runningCount', { count: running }, locale) : null,
    idle > 0 ? locale === 'en' ? `${idle} idle` : message('agents.idleCount', { count: idle }, locale) : null].filter(Boolean).join(' · ');
}

/** "in 12 min", "in 3 h": the time until `iso`; "now" when it is due or past, "" when unreadable. */
function formatUntil(iso, nowMs, locale = 'en') {
  const at = Date.parse(iso ?? '');
  if (Number.isNaN(at)) return '';
  const age = formatAge(new Date(nowMs - Math.max(0, at - nowMs)).toISOString(), nowMs);
  return at <= nowMs ? message('common.now', {}, locale) : locale === 'en' ? `in ${age}` : message('agents.in', { age }, locale);
}

/**
 * The rows of the Loops group from `/api/v1/loops` data: loops are schedules, not sessions, so each
 * row has its state, its schedule, its last run with the outcome and its next run.
 * @param {{loops?: Array<Record<string, string | null>>} | null | undefined} data
 * @param {number} nowMs
 */
export function loopRows(data, nowMs, locale = 'en') {
  return (Array.isArray(data?.loops) ? data.loops : []).filter((loop) => loop && typeof loop.name === 'string').map((loop) => {
    const ago = loop.last_run_at ? formatAge(loop.last_run_at, nowMs) : '';
    const outcome = loop.last_outcome && loop.last_outcome !== '-' ? loop.last_outcome : '';
    return {
      name: loop.name, state: statusMessage(loop.state ?? 'unknown', locale), schedule: loop.schedule ?? '',
      last: ago ? `${outcome || (locale === 'en' ? 'ran' : message('agents.ran', {}, locale))} ${ago === 'now' ? message('common.now', {}, locale) : relativeAgeText(ago, locale)}` : locale === 'en' ? 'never run' : message('agents.neverRun', {}, locale),
      next: loop.next_at ? formatUntil(loop.next_at, nowMs, locale) || (locale === 'en' ? 'not scheduled' : message('agents.notScheduled', {}, locale)) : locale === 'en' ? 'not scheduled' : message('agents.notScheduled', {}, locale),
    };
  });
}

/** True when the data lists no agent at all, managed or not. */
export function isEmpty(data) {
  return groupSessions(data).every((group) => group.count === 0) && !(data?.unmanaged?.length > 0);
}

// ---- The session page (TASK-CSP-004): times, lifecycle lines and the output pane. Pure. ----

const clockParts = (ms, timeZone) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}` };
};

/**
 * A time as the reader should see it: the local clock `HH:MM:SS`, with the date in front when
 * it is not today, the age ("5 min ago", "just now") and the full value for `datetime` and
 * `title`. `null` when the value cannot be read, so the caller shows the raw text instead.
 * @param {string | null | undefined} iso
 * @param {number} nowMs
 * @param {string} [timeZone] an IANA zone; the browser's own when omitted
 * @returns {{text: string, age: string, full: string} | null}
 */
export function describeTime(iso, nowMs, timeZone) {
  const at = Date.parse(iso ?? '');
  if (Number.isNaN(at)) return null;
  const then = clockParts(at, timeZone);
  const today = clockParts(nowMs, timeZone).date;
  const age = formatAge(iso, nowMs);
  return {
    text: then.date === today ? then.time : `${then.date} ${then.time}`,
    age: age === '' ? '' : age === 'now' ? 'just now' : `${age} ago`,
    full: String(iso),
  };
}

export const LIFECYCLE_LINES = 20;

/**
 * The lifecycle as lines: consecutive equal states collapse into one line with a count and the
 * first and last time, oldest first. Unless `showAll`, only the last `max` lines stay and
 * `hidden` says how many older lines were cut.
 * @param {Array<{state: string, at: string}> | null | undefined} history
 * @param {{showAll?: boolean, max?: number}} [options]
 * @returns {{lines: Array<{state: string, count: number, first: string, last: string}>, hidden: number}}
 */
export function collapseLifecycle(history, { showAll = false, max = LIFECYCLE_LINES } = {}) {
  const lines = [];
  for (const step of Array.isArray(history) ? history : []) {
    if (!step || typeof step.state !== 'string') continue;
    const line = lines[lines.length - 1];
    if (line && line.state === step.state) {
      line.count += 1;
      line.last = step.at;
    } else {
      lines.push({ state: step.state, count: 1, first: step.at, last: step.at });
    }
  }
  if (showAll || lines.length <= max) return { lines, hidden: 0 };
  return { lines: lines.slice(-max), hidden: lines.length - max };
}

/** True when a scrolling pane shows its end, within `slack` pixels. */
export function atBottom({ scrollTop, clientHeight, scrollHeight }, slack = 4) {
  return scrollHeight - (scrollTop + clientHeight) <= slack;
}

/**
 * Where the output pane scrolls to after new text is in: to the end on the first read and
 * when the reader was at the end, otherwise where the reader was (clamped to the new height).
 * @param {{first: boolean, wasAtBottom: boolean, scrollTop: number, scrollHeight: number, clientHeight: number}} state
 * @returns {number}
 */
export function nextScrollTop({ first, wasAtBottom, scrollTop, scrollHeight, clientHeight }) {
  const end = Math.max(0, scrollHeight - clientHeight);
  return first || wasAtBottom ? end : Math.min(scrollTop, end);
}

/**
 * What the "Latest signal" block says. A signal older than the live evidence is marked
 * (`before`) and never heads the page: the headline is the live status alone.
 * @param {{latest_signal?: any, signal_is_current?: boolean} | null | undefined} data
 * @param {number} nowMs
 * @param {string} [timeZone]
 * @returns {{event: string, time: ReturnType<typeof describeTime>, raw: string, before: boolean, excerpt: string | null} | null}
 */
export function signalSummary(data, nowMs, timeZone) {
  const signal = data?.latest_signal;
  if (!signal || typeof signal.event !== 'string') return null;
  return {
    event: signal.event, time: describeTime(signal.timestamp, nowMs, timeZone), raw: String(signal.timestamp ?? ''),
    before: data.signal_is_current === false, excerpt: signal.excerpt || null,
  };
}

export const REFRESH_MS = 10000;

/**
 * The session page's refresh schedule. While the session is active and not paused, `read` runs
 * every `intervalMs`, but never while the page is hidden or a read is still running. It stops
 * once `isActive()` is false after a read; `refresh()` reads now whatever the state, and
 * re-arms the schedule when the session is active and not paused. No DOM and no real clock.
 * @param {{read: () => Promise<unknown>, isActive: () => boolean, isVisible?: () => boolean,
 *   intervalMs?: number, timers?: {setInterval: Function, clearInterval: Function}}} options
 */
export function createRefresher({ read, isActive, isVisible = () => true, intervalMs = REFRESH_MS, timers = globalThis }) {
  let timer = null;
  let inFlight = false;
  let paused = false;
  let closed = false;
  const running = () => !closed && !paused && isActive();
  const disarm = () => {
    if (timer !== null) timers.clearInterval(timer);
    timer = null;
  };
  const arm = () => {
    if (timer === null && running()) timer = timers.setInterval(tick, intervalMs);
  };
  async function run() {
    if (inFlight || closed) return false;
    inFlight = true;
    try {
      await read();
    } catch {
      // the caller's read reports its own failure
    } finally {
      inFlight = false;
    }
    if (!running()) disarm();
    return true;
  }
  function tick() {
    if (!running()) {
      disarm();
      return Promise.resolve(false);
    }
    return isVisible() ? run() : Promise.resolve(false);
  }
  return {
    start: arm,
    tick,
    async refresh() {
      const did = await run();
      arm();
      return did;
    },
    pause() {
      paused = true;
      disarm();
    },
    resume() {
      paused = false;
      arm();
    },
    isPaused: () => paused,
    stop() {
      closed = true;
      disarm();
    },
  };
}
