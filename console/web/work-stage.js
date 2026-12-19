// The work-stage rule (console-chat-first-stage-3 Decision 1), as a pure model: which of the five
// stages Idee, Geplant, Läuft, Prüfen and Fertig a ticket, an execution task or a private draft is
// in, which of the four state words a session carries, and the grouping of Arbeit › Aufgaben with
// the owner's waiting work pinned under "Braucht dich". No DOM and no read here; it builds on the
// server's ticket stages and on format.js sessionState() and replaces neither.
import { message } from './messages.js';
import { formatAge, sessionState } from './format.js';

/** The five stages, in the order Aufgaben shows them. */
export const STAGES = Object.freeze([
  Object.freeze({ id: 'idea', label: message('ws.idea') }),
  Object.freeze({ id: 'planned', label: message('ws.planned') }),
  Object.freeze({ id: 'running', label: message('ws.running') }),
  Object.freeze({ id: 'review', label: message('ws.review') }),
  Object.freeze({ id: 'done', label: message('ws.done') }),
]);

/** The four state words of a session. */
export const STATE_WORDS = Object.freeze({
  needs: message('ws.state.needs'), error: message('ws.state.error'), done: message('ws.state.done'), working: message('ws.state.working'),
});

/** How long Fertig shows closed work. */
export const DONE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const HUMAN_STAGES = Object.freeze({
  none: 'idea', planning: 'idea', 'planner-ended': 'idea', 'plan-review': 'planned', 'in-work': 'running',
  review: 'review', rejected: 'review',
});
const EXECUTION_STATUSES = Object.freeze({ open: 'planned', deferred: 'planned', in_progress: 'running', blocked: 'running', closed: 'done' });

/**
 * The stage of one item: a draft (`{draft: true, archived}`), a human ticket (kind `ticket`) or
 * an execution task (kind `execution`). An archived draft has none (null). A human ticket of an
 * unknown stage is an Idee; an execution task of an unknown status is Geplant.
 */
export function workStage(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.draft === true) return item.archived === true ? null : 'idea';
  if (item.kind === 'execution') return EXECUTION_STATUSES[item.status] ?? 'planned';
  if (item.status === 'closed') return 'done';
  return HUMAN_STAGES[item.stage] ?? 'idea';
}

/** The state word id of a session: needs, error, done or working. */
export function stateWord(session) {
  const status = session?.status;
  if (status === 'needs_input' || status === 'blocked') return 'needs';
  if (status === 'failed' || status === 'limit') return 'error';
  if (sessionState(session) === 'ended') return status === 'done' || status === 'stopped' ? 'done' : 'error';
  return 'working';
}

/** The words of a state word id. */
export const stateLabel = (id) => STATE_WORDS[id] ?? STATE_WORDS.working;

const closedAt = (item) => {
  const at = Date.parse(item?.closed_at ?? item?.updated_at ?? '');
  return Number.isNaN(at) ? null : at;
};

/**
 * Aufgaben's groups: `pinned` holds the tickets whose id is in `waitingBeads` (and nowhere else),
 * `groups` the five stages in order. Fertig holds only work closed in the last seven days
 * (`closed_at`, else `updated_at`); older closed work is left out. A deferred human ticket keeps
 * its stage and is marked `later`.
 * @param {{tickets?: object[], drafts?: object[], waitingBeads?: Iterable<string>, nowMs?: number}} input
 * @returns {{pinned: Array<{item: object, stage: string, later: boolean, draft: boolean}>, groups: Array<{id: string, label: string, rows: object[]}>}}
 */
export function groupWork({ tickets = [], drafts = [], waitingBeads = [], nowMs = Date.now() } = {}) {
  const waiting = new Set(waitingBeads);
  const pinned = [];
  const byStage = new Map(STAGES.map((stage) => [stage.id, []]));
  const add = (item, draft) => {
    const stage = workStage(draft ? { ...item, draft: true } : item);
    if (!stage) return;
    const row = { item, stage, later: !draft && item.kind === 'ticket' && item.status === 'deferred', draft };
    if (!draft && waiting.has(item.id)) { pinned.push(row); return; }
    if (stage === 'done') {
      const at = closedAt(item);
      if (at === null || nowMs - at > DONE_WINDOW_MS) return;
    }
    byStage.get(stage).push(row);
  };
  for (const ticket of Array.isArray(tickets) ? tickets : []) if (ticket && typeof ticket === 'object') add(ticket, false);
  for (const draft of Array.isArray(drafts) ? drafts : []) if (draft && typeof draft === 'object') add(draft, true);
  return { pinned, groups: STAGES.map((stage) => ({ id: stage.id, label: stage.label, rows: byStage.get(stage.id) })) };
}

/**
 * Who works a ticket now: the newest running Lead or Planner session whose `bead_id` is the
 * ticket's id, as "Lead · 12 min", from the sessions read the Board already makes; '' for none.
 */
export function workerText(id, sessions, nowMs = Date.now()) {
  const groups = sessions?.groups;
  if (!groups || typeof groups !== 'object') return '';
  const own = Object.values(groups).flatMap((list) => (Array.isArray(list) ? list : []))
    .filter((s) => s?.bead_id === id && (s.role === 'lead' || s.role === 'planning') && sessionState(s) !== 'ended')
    .sort((a, b) => Date.parse(b.started_at ?? '') - Date.parse(a.started_at ?? '') || 0);
  if (!own.length) return '';
  const role = own[0].role === 'lead' ? message('ws.worker.lead') : message('ws.worker.planner');
  const age = formatAge(own[0].started_at, nowMs);
  return age ? `${role} · ${age}` : role;
}
