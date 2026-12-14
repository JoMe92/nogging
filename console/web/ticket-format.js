// The board, roadmap and ticket views' pure model: columns, filters, card and stage text,
// progress and text cleaning. No DOM here, so the node tests run it on the shared examples.
// Every string is shown by a view with a text node; nothing in this file builds markup.
import { DEFAULT_LOCALE, message, statusMessage } from './messages.js';

/** The status columns of design Decision 1, in display order. */
export const COLUMNS = Object.freeze([
  { status: 'open', get title() { return statusMessage('open'); } },
  { status: 'in_progress', get title() { return statusMessage('in_progress'); } },
  { status: 'blocked', get title() { return statusMessage('blocked'); } },
  { status: 'deferred', get title() { return message('work.deferred'); } },
  { status: 'closed', get title() { return statusMessage('closed'); } },
]);

/** The kind filter: the value is what `nogg api tickets` calls the kind (`all` shows both). */
export const KINDS = Object.freeze([
  { value: 'ticket', label: 'Human tickets' },
  { value: 'execution', label: 'Execution Beads' },
  { value: 'all', label: 'All' },
]);

/** The filters the board opens with: human tickets only, nothing else narrowed. */
export const DEFAULT_FILTERS = Object.freeze({ kind: 'ticket', change: '', label: '', priority: '', type: '', text: '', status: '' });

const STAGES = Object.freeze({
  none: 'stage.none', planning: 'stage.planning', 'planner-ended': 'stage.plannerEnded', 'plan-review': 'stage.planReview',
  'in-work': 'stage.inWork', review: 'stage.review', done: 'stage.done',
});

const asArray = (value) => (Array.isArray(value) ? value : []);

/** The label of a ticket stage; an unknown stage shows its own name (clipped) rather than nothing. */
export function stageLabel(stage) {
  if (typeof stage !== 'string' || stage === '') return '';
  return STAGES[stage] ? message(STAGES[stage]) : stage.slice(0, 24);
}

/** The label of a Bead status ("in_progress" -> "In progress"). */
export function statusLabel(status) {
  const known = COLUMNS.find((column) => column.status === status);
  if (known) return known.title;
  return typeof status === 'string' && status ? statusMessage(status, DEFAULT_LOCALE).replace(/_/g, ' ').slice(0, 24) : message('work.unknown');
}

/** "P2", or "" when the priority is missing. */
export function priorityLabel(priority) {
  return Number.isInteger(priority) ? `P${priority}` : '';
}

/** "2 blockers", "1 dependent": the counts a card shows, only when above zero. */
export function countLabels(ticket) {
  const blockers = Number(ticket?.blocker_count) || 0;
  const dependents = Number(ticket?.dependent_count) || 0;
  return [
    blockers > 0 ? `${blockers} ${blockers === 1 ? 'blocker' : 'blockers'}` : null,
    dependents > 0 ? `${dependents} ${dependents === 1 ? 'dependent' : 'dependents'}` : null,
  ].filter(Boolean);
}

/** The text of a card, as lines: what the view shows besides the id and the title. */
export function cardFacts(ticket) {
  const stage = ticket?.kind === 'ticket' ? stageLabel(ticket.stage) : '';
  return {
    priority: priorityLabel(ticket?.priority),
    type: typeof ticket?.type === 'string' ? plainText(ticket.type, 80) : '',
    labels: asArray(ticket?.labels).filter((label) => typeof label === 'string').map((label) => plainText(label, 80)),
    counts: countLabels(ticket),
    ready: ticket?.ready === true,
    change: typeof ticket?.change === 'string' ? plainText(ticket.change, 120) : '',
    stage,
    execution: ticket?.kind === 'execution',
    next: ticket?.kind === 'ticket' && ticket?.next === true,
  };
}

/** The distinct values a filter can pick from, sorted. */
export function filterOptions(tickets) {
  const all = asArray(tickets);
  const sorted = (values) => [...new Set(values)].sort((a, b) => String(a).localeCompare(String(b)));
  return {
    changes: sorted(all.map((t) => t.change).filter((v) => typeof v === 'string' && v)),
    labels: sorted(all.flatMap((t) => asArray(t.labels)).filter((v) => typeof v === 'string' && v)),
    priorities: sorted(all.map((t) => t.priority).filter(Number.isInteger)),
    types: sorted(all.map((t) => t.type).filter((v) => typeof v === 'string' && v)),
  };
}

/**
 * The filters with every pick that is no longer on offer cleared: after a refresh a change,
 * label, priority or type may have left the board, and a filter the operator can no longer see
 * in its menu must not go on hiding cards. The kind and the text are the operator's own and stay.
 */
export function pruneFilters(filters, tickets) {
  const options = filterOptions(tickets);
  const next = { ...DEFAULT_FILTERS, ...filters };
  if (next.change && !options.changes.includes(next.change)) next.change = '';
  if (next.label && !options.labels.includes(next.label)) next.label = '';
  if (next.type && !options.types.includes(next.type)) next.type = '';
  if (next.priority !== '' && !options.priorities.map(String).includes(String(next.priority))) next.priority = '';
  return next;
}

/** True when `ticket` passes every filter; an empty filter passes everything. */
export function matches(ticket, filters = DEFAULT_FILTERS) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  if (f.kind === 'ticket' && ticket.kind !== 'ticket') return false;
  if (f.kind === 'execution' && ticket.kind !== 'execution') return false;
  if (f.status && ticket.status !== f.status) return false;
  if (f.change && ticket.change !== f.change) return false;
  if (f.label && !asArray(ticket.labels).includes(f.label)) return false;
  if (f.priority !== '' && String(ticket.priority) !== String(f.priority)) return false;
  if (f.type && ticket.type !== f.type) return false;
  const needle = String(f.text).trim().toLowerCase();
  if (needle) {
    const haystack = [ticket.id, ticket.title, ticket.change, ticket.task_id, ...asArray(ticket.labels)]
      .filter((v) => typeof v === 'string').join('\n').toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

const byPriorityThenId = (a, b) =>
  (Number.isInteger(a.priority) ? a.priority : 99) - (Number.isInteger(b.priority) ? b.priority : 99)
  || String(a.id).localeCompare(String(b.id));

/** Ids compared by code point, as `nogg api tickets` orders them. */
const byId = (a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);

const rankOf = (ticket) => (ticket?.kind === 'ticket' && Number.isInteger(ticket.rank) ? ticket.rank : null);

/** The Board's order within a column (console-board-actions Decision 1), as `nogg api tickets`
 * gives it: ranked human tickets by rank, then the others by priority and id. */
export function byBoardOrder(a, b) {
  const ra = rankOf(a);
  const rb = rankOf(b);
  if (ra !== null && rb !== null) return ra - rb || byId(a, b);
  if (ra !== null) return -1;
  if (rb !== null) return 1;
  return (Number.isInteger(a.priority) ? a.priority : 99) - (Number.isInteger(b.priority) ? b.priority : 99) || byId(a, b);
}

/**
 * The board for the tickets of `nogg api tickets` and the filters: the five status columns in
 * order (each with its cards in board order: ranked human tickets by rank, then the rest most
 * urgent first; the closed column keeps the API's closed
 * window and its order), and a trailing column for any other status the API reports, so a
 * Bead is never hidden by a status the board does not know.
 * @returns {Array<{status: string, title: string, tickets: any[]}>}
 */
export function boardColumns(tickets, filters = DEFAULT_FILTERS) {
  const shown = asArray(tickets).filter((ticket) => ticket && typeof ticket === 'object' && matches(ticket, filters));
  const known = new Set(COLUMNS.map((column) => column.status));
  const columns = COLUMNS.map(({ status, title }) => {
    const own = shown.filter((ticket) => ticket.status === status);
    return { status, title, tickets: status === 'closed' ? own : own.sort(byBoardOrder) };
  });
  const other = shown.filter((ticket) => !known.has(ticket.status)).sort(byBoardOrder);
  if (other.length) columns.push({ status: 'other', title: 'Other', tickets: other });
  return columns;
}

/** The link of a ticket's detail view; the id is the Bead id pattern, encoded all the same. */
export function ticketHref(id) {
  return `#/ticket/${encodeURIComponent(String(id))}`;
}

/**
 * Characters that change how text reads without showing: the bidirectional overrides, embeddings
 * and isolates (U+202A-202E, U+2066-2069), the marks that set direction (U+061C, U+200E, U+200F),
 * the zero-width characters (U+200B-200D, U+2060-2064, U+FEFF) and the soft hyphen. A title,
 * an id or a label must not be able to reorder or hide what the operator reads.
 */
const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

/**
 * Text from a Bead, an OpenSpec file or an agent, ready for a text node: control characters
 * other than the line break and the tab are dropped (an escape sequence must not reach a
 * terminal-like view), so are invisible direction and zero-width characters, line endings are normalised, and nothing is interpreted. The view puts
 * the result in with `pre-wrap`, so line breaks stay.
 * @param {unknown} value
 * @param {number} [max] a hard cap on the characters kept
 */
export function plainText(value, max = 64 * 1024) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/g, '')
    .replace(INVISIBLE, '')
    .slice(0, max);
}

/** The fields of the detail view, in order; absent values are skipped. */
export function ticketFields(ticket) {
  const yesNo = (value) => (value === true ? message('common.yes') : value === false ? message('common.no') : null);
  return [
    [message('field.status'), statusLabel(ticket.status)],
    [message('field.priority'), priorityLabel(ticket.priority)],
    [message('field.type'), ticket.type],
    [message('field.kind'), ticket.kind === 'execution' ? message('work.executionBead') : ticket.kind === 'ticket' ? message('work.humanTicket') : ticket.kind],
    [message('field.stage'), ticket.kind === 'ticket' ? stageLabel(ticket.stage) : ''],
    [message('field.change'), ticket.change],
    [message('field.task'), ticket.task_id],
    [message('field.ready'), yesNo(ticket.ready)],
    [message('field.openBlockers'), Number(ticket.blocker_count) > 0 ? String(ticket.blocker_count) : null],
    [message('field.openDependents'), Number(ticket.dependent_count) > 0 ? String(ticket.dependent_count) : null],
    [message('field.created'), ticket.created_at],
    [message('field.updated'), ticket.updated_at],
    [message('field.closed'), ticket.closed_at],
  ].filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([label, value]) => ({ label, value: plainText(String(value), 200) }));
}

const count0 = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

/**
 * "2 of 5" for a change or a plan: the tasks whose exact Bead is closed, and the share as a whole
 * percent. `facts` names what does not count as closed (workspace-delivery-trust Decision 1): tasks
 * without exactly one Bead, reopened ticks and a tick the closed Bead has not mirrored yet. An older
 * answer without those counters has no facts.
 */
export function progressOf(change, locale = DEFAULT_LOCALE) {
  const total = Number(change?.tasks_total) || 0;
  const done = Math.min(Number(change?.tasks_done) || 0, total);
  const unresolved = count0(change?.tasks_unresolved);
  const reopened = count0(change?.tasks_reopened);
  const pending = count0(change?.tasks_mirror_pending);
  const facts = [
    unresolved ? message('roadmap.unresolved', { count: unresolved }, locale) : null,
    reopened ? message('roadmap.reopened', { count: reopened }, locale) : null,
    pending ? message('roadmap.tickPending', { count: pending }, locale) : null,
  ].filter(Boolean);
  return { done, total, text: message('roadmap.progress', { done, total }, locale), percent: total === 0 ? 0 : Math.round((done / total) * 100),
    unresolved, reopened, pending, facts: facts.join(' · ') };
}

/** What the progress count is not: read separately, never from the task state. */
export const PROGRESS_SCOPE = message('roadmap.progressScope');

/** The line of one task: its id and text, and what it costs when the plan says. */
export function taskLine(task, locale = DEFAULT_LOCALE) {
  const facts = [task?.tier, task?.security ? 'security' : null, Number.isInteger(task?.size) ? `~${task.size} loc` : null].filter(Boolean);
  const reason = typeof task?.unresolved === 'string' && task.unresolved
    ? plainText(typeof task.unresolved_text === 'string' && task.unresolved_text ? task.unresolved_text : message('roadmap.unresolvedDefault', {}, locale), 200)
    : '';
  const candidates = (Array.isArray(task?.candidates) ? task.candidates : []).filter((id) => typeof id === 'string' && id).slice(0, 5);
  return { id: task?.id ?? '', done: task?.done === true, text: plainText(task?.text ?? '', 400), facts: facts.join(' · '),
    beadId: typeof task?.bead_id === 'string' ? task.bead_id : '', beadStatus: task?.bead_status ?? null,
    unresolved: reason, candidates, mirror: typeof task?.mirror === 'string' ? task.mirror : '',
    note: reason || (task?.mirror === 'reopened' ? message('roadmap.mirrorReopened', {}, locale)
      : task?.mirror === 'pending' ? message('roadmap.mirrorPending', {}, locale) : '') };
}

const STAGE_PHRASES = Object.freeze({
  none: 'without a plan',
  planning: 'in planning',
  'planner-ended': 'with the planner ended',
  'plan-review': 'in plan review',
  'in-work': 'in work',
  review: 'in review',
});

const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);

/** "30 h" under two days, "3 d" after that. */
function ageText(hours, locale = DEFAULT_LOCALE) {
  const h = count(hours);
  return h < 48 ? message('roadmap.ageHours', { count: h }, locale) : message('roadmap.ageDays', { count: Math.floor(h / 24) }, locale);
}

/**
 * The flow line of the roadmap (design Decision 9): what the `flow` section says, as plain
 * parts. An answer without a `flow` (an older one) has no line.
 */
export function flowParts(flow, locale = DEFAULT_LOCALE) {
  if (!flow || typeof flow !== 'object') return null;
  const stages = Object.entries(flow.stages && typeof flow.stages === 'object' ? flow.stages : {})
    .filter(([, n]) => count(n) > 0)
    .map(([stage, n]) => message('roadmap.stageCount', { count: n,
      stage: `${message(n === 1 ? 'roadmap.ticket' : 'roadmap.ticketsPlural', {}, locale)} ${stage === 'in-work' ? message('roadmap.stage.inWork', {}, locale)
        : stage === 'review' ? message('roadmap.stage.review', {}, locale) : stage === 'planning' ? message('roadmap.stage.planning', {}, locale)
          : stage === 'plan-review' ? message('roadmap.stage.planReview', {}, locale) : STAGE_PHRASES[stage] ?? `at ${plainText(String(stage), 24)}`}` }, locale));
  const oldest = flow.oldest_in_progress && typeof flow.oldest_in_progress === 'object' ? flow.oldest_in_progress : null;
  return {
    closed: message('roadmap.closedWeek', { count: count(flow.closed_7d) }, locale),
    stages,
    oldest: oldest && typeof oldest.id === 'string'
      ? { id: oldest.id, text: ageText(oldest.age_hours, locale) } : null,
  };
}

/**
 * What a change has ready, what waits and what it waits for (design Decision 9), from the
 * answer's task rows. `null` when the answer has none of the fields (an older answer).
 */
export function frontierOf(change, locale = DEFAULT_LOCALE) {
  if (!change || typeof change !== 'object' || !('ready' in change)) return null;
  const tasks = (Array.isArray(change.tasks) ? change.tasks : [])
    .filter((task) => typeof task?.bead_id === 'string' && task.bead_id && task.done !== true);
  return {
    counts: [
      ['roadmap.countReady', count(change.ready)], ['roadmap.countInWork', count(change.in_work)], ['roadmap.countBlocked', count(change.blocked)],
      ['roadmap.countWaiting', count(change.waiting)], ['roadmap.countClosed', count(change.closed)],
    ].map(([key, n]) => message(key, { count: n }, locale)),
    ready: tasks.filter((task) => task.ready === true).map((task) => task.bead_id),
    waiting: tasks.filter((task) => task.ready !== true && blockersOf(task).length > 0)
      .map((task) => ({ id: task.bead_id, blockers: blockersOf(task) })),
  };
}

/** The ids a task's Bead waits for (design Decision 9); none for an older answer. */
export function blockersOf(task) {
  return (Array.isArray(task?.blockers) ? task.blockers : []).filter((id) => typeof id === 'string' && id);
}

/** The state of a change in words. */
export function changeState(change) {
  return message(change?.state === 'done' ? 'roadmap.changeDone' : 'roadmap.changeOpen');
}
