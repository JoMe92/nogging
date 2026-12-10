// The overview's pure model: grouping, nesting, ordering, badges, status and age text. No DOM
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

export function statusLabel(status) {
  return STATUS_LABELS[knownStatus(status)];
}

/** True while the session has not ended: no end time and not in a terminal lifecycle state. */
export function isActive(session) {
  if (session.ended_at) return false;
  return !ENDED_STATES.has(String(session.lifecycle_state ?? '').toLowerCase());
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

/** The reset time of a usage limit, as `HH:MM` of the browser's clock; "" when unknown. */
export function formatReset(iso) {
  const at = Date.parse(iso ?? '');
  if (Number.isNaN(at)) return '';
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** The status line of a card: "Working · event", "Usage limit · resets 14:30 · rollout". */
export function statusText(session) {
  const parts = [statusLabel(session.status)];
  if (session.status === 'limit') {
    const reset = formatReset(session.limit_reset_at);
    if (reset) parts.push(`resets ${reset}`);
  }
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
 * @returns {Array<{key: string, title: string, active: Array<{session: any, children: any[]}>, ended: any[], count: number}>}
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
    return { key, title, active: cards, ended, count: all.length };
  });
}

function isSpecialist(session) {
  return String(session.role ?? '').startsWith('specialist');
}

/** True when the data lists no agent at all, managed or not. */
export function isEmpty(data) {
  return groupSessions(data).every((group) => group.count === 0) && !(data?.unmanaged?.length > 0);
}
