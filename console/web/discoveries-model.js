// The Discoveries page's pure model (console-observability Decision 8): the rows, the filters and
// the sentences around them. No DOM and no read: the view (views/cockpit-discoveries.js) builds
// nodes from what this returns, and every string from an answer stays text there. Nothing in
// this file acknowledges, closes or edits a discovery; that stays with the planning session.
import { formatAge } from './format.js';
import { message, relativeAgeText } from './messages.js';
import { BEAD_ID } from './bead-id.js';

export const GROUP_WORDS = Object.freeze({
  blocked: { text: message('discoveries.group.blocked'), status: 'blocked' },
  open: { text: message('discoveries.group.open'), status: 'in_progress' },
  closed: { text: message('discoveries.group.closed'), status: 'closed' },
});

export const GROUP_ORDER = Object.freeze(['blocked', 'open', 'closed']);

/** How often the page asks the Console, the pace of the shared read (Decision 2). */
export const DISCOVERIES_POLL_MS = 60_000;

/** The filters of a fresh page: every group and every change. */
export const DEFAULT_FILTERS = Object.freeze({ group: '', change: '' });

/** The value of the change filter that picks the discoveries without a change. */
export const NO_CHANGE = '-';

const asArray = (value) => (Array.isArray(value) ? value : []);
const count = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

/**
 * A link is followed only when it is the ticket page of the Bead: an answer is data.
 * @param {unknown} id
 * @returns {string | null}
 */
export function ticketHref(id) {
  return typeof id === 'string' && BEAD_ID.test(id) ? `#/ticket/${id}` : null;
}

/** The counts per group, whatever the answer holds. */
export function groupCounts(data) {
  const counts = data?.counts && typeof data.counts === 'object' ? data.counts : {};
  return { blocked: count(counts.blocked), open: count(counts.open), closed: count(counts.closed) };
}

/**
 * The rows of the list in the order the verb gave them (blocking first), narrowed by the filters.
 * @param {{items?: unknown[]} | null | undefined} data the `data` of `discoveries`
 * @param {number} nowMs
 * @param {{group?: string, change?: string}} [filters]
 */
export function discoveryRows(data, nowMs, filters = DEFAULT_FILTERS) {
  return asArray(data?.items).filter((item) => item && typeof item === 'object').map((item) => {
    const group = GROUP_ORDER.includes(item.group) ? item.group : 'open';
    const age = formatAge(item.since, nowMs);
    return {
      key: String(item.id),
      id: String(item.id ?? ''),
      title: String(item.title ?? item.id ?? ''),
      status: typeof item.status === 'string' ? item.status : 'unknown',
      group,
      groupText: GROUP_WORDS[group].text,
      groupStatus: GROUP_WORDS[group].status,
      change: typeof item.change === 'string' && item.change ? item.change : null,
      since: typeof item.since === 'string' ? item.since : null,
      ageText: age ? (age === 'now' ? message('discoveries.ageNow') : relativeAgeText(age)) : message('discoveries.ageUnknown'),
      note: typeof item.note === 'string' && item.note ? item.note : null,
      noteCut: item.note_cut === true,
      href: ticketHref(item.id),
    };
  }).filter((row) => (!filters.group || row.group === filters.group)
    && (!filters.change || (filters.change === NO_CHANGE ? row.change === null : row.change === filters.change)));
}

/** The choices of the two filters, from the listed discoveries. */
export function filterOptions(data) {
  const items = asArray(data?.items).filter((item) => item && typeof item === 'object');
  const changes = [...new Set(items.map((item) => item.change).filter((name) => typeof name === 'string' && name))].sort();
  return { groups: GROUP_ORDER.map((value) => ({ value, label: GROUP_WORDS[value].text })), changes, hasUnassigned: items.some((item) => !item.change) };
}

/** A filter that names something the answer no longer lists is dropped, so the page never filters to nothing silently. */
export function pruneFilters(filters, data) {
  const options = filterOptions(data);
  return {
    group: GROUP_ORDER.includes(filters.group) ? filters.group : '',
    change: filters.change === NO_CHANGE ? (options.hasUnassigned ? NO_CHANGE : '') : (options.changes.includes(filters.change) ? filters.change : ''),
  };
}

/**
 * The sentence above the list: how many wait for the next planning session, or that none do.
 * @param {{total?: number, counts?: object, items?: unknown[]} | null | undefined} data
 */
export function summaryText(data) {
  const counts = groupCounts(data);
  const total = Number.isInteger(data?.total) ? data.total : counts.blocked + counts.open + counts.closed;
  if (total === 0) return message('discoveries.none');
  const shown = asArray(data?.items).length;
  const cut = shown < total ? ` ${message('discoveries.showing', { count: shown })}` : '';
  return message(total === 1 ? 'discoveries.one' : 'discoveries.many', { total, blocked: counts.blocked, open: counts.open, closed: counts.closed, cut });
}

/** The sentence when the Beads could not be read, or "" when they could. */
export function unavailableText(data) {
  return data?.sections?.discoveries?.state === 'unavailable'
    ? message('discoveries.couldNotRead') : '';
}

/** What the page says when the filters hide every listed discovery. */
export const NOTHING_MATCHES = message('discoveries.noMatch');

/** Where triage happens: the page never does it. */
export const TRIAGE_TEXT = message('discoveries.triage');
