// The Cockpit's "Discoveries" page (console-observability Decision 8, read-only): the pending
// discoveries, blocking first, each with its Bead (a link to the ticket page), change, age and the
// latest note as text, filterable by group and change, and the number that wait for the next
// planning session. The page has no control that acknowledges, closes or edits a discovery: its
// only controls are the two filters. Every string from an answer goes in as text (dom.js).
import { el } from '../dom.js';
import { chip, emptyState, errorState, field, loadingState, notice, panel, select, table, time } from '../components.js';
import {
  DEFAULT_FILTERS, NOTHING_MATCHES, NO_CHANGE, TRIAGE_TEXT, discoveryRows, filterOptions, pruneFilters,
  summaryText, unavailableText,
} from '../discoveries-model.js';
import { formatAge } from '../format.js';

function rowCells(row, nowMs) {
  return [
    chip({ kind: 'status', value: row.groupStatus, text: row.groupText }),
    el('span', { class: 'cockpit-what' },
      row.href ? el('a', { href: row.href }, row.id) : row.id,
      el('span', null, row.title),
      row.note ? el('span', { class: 'discovery-note' }, row.noteCut ? `…${row.note}` : row.note) : el('span', { class: 'cockpit-detail' }, 'No note recorded.')),
    row.change ?? '—',
    row.since ? time(row.since, { nowMs, text: row.ageText }) : row.ageText,
  ];
}

function filterNodes(data, filters, onChange) {
  const options = filterOptions(data);
  const choose = (name, label, choices) => {
    const node = select({ name, options: [{ value: '', label: 'Any' }, ...choices], value: filters[name], on: { change: () => onChange({ ...filters, [name]: node.value }) } });
    return field({ id: `discoveries-filter-${name}`, label, control: node, class: 'filter' });
  };
  return el('form', { class: 'discovery-filters', 'aria-label': 'Discovery filters', on: { submit: (event) => event.preventDefault() } },
    choose('group', 'Group', options.groups),
    choose('change', 'Change', [...options.changes.map((value) => ({ value, label: value })),
      ...(options.hasUnassigned ? [{ value: NO_CHANGE, label: 'No change' }] : [])]));
}

/**
 * The page for one answer of /api/v1/discoveries, or the state of not having one.
 * @param {object} state the feed's state
 * @param {number} nowMs
 * @param {{group?: string, change?: string}} [chosen] the filters in force
 * @param {(filters: object) => void} [onFilter] called with the new filters
 */
export function discoveriesNodes(state, nowMs, chosen = DEFAULT_FILTERS, onFilter = () => {}) {
  const reply = state.reply;
  if (!reply?.data) {
    if (!state.loaded) return [loadingState({ title: 'Reading the discoveries…', hint: 'nogg api discoveries' })];
    return [errorState({
      title: 'The discoveries are not available',
      text: `${state.failure ?? 'The Console could not read them'}. The Console tries again shortly.`,
      hint: 'nogg api discoveries',
    })];
  }
  const data = reply.data;
  const age = formatAge(reply.fetched_at, nowMs);
  const freshness = [age ? `Updated ${age === 'now' ? 'just now' : `${age} ago`}` : 'Not read yet'];
  if (reply.stale || state.failure) freshness.push('the last refresh failed; showing the last good list');
  const missing = unavailableText(data);
  const filters = pruneFilters(chosen, data);
  const rows = discoveryRows(data, nowMs, filters);
  const listed = Array.isArray(data.items) ? data.items.length : 0;
  const body = missing
    ? null
    : listed === 0
      ? emptyState({ title: 'Nothing waits', text: 'No discovery is waiting for planning review.' })
      : [
        filterNodes(data, filters, onFilter),
        rows.length === 0
          ? emptyState({ title: 'Nothing matches', text: NOTHING_MATCHES })
          : table({ caption: 'Discoveries waiting for the next planning session', head: ['Group', 'Discovery', 'Change', 'Waiting'], rows: rows.map((row) => rowCells(row, nowMs)) }),
      ];
  return [
    el('p', { class: reply.stale || state.failure ? 'freshness freshness-stale' : 'freshness', role: 'status' }, freshness.join(' · ')),
    missing ? notice({ kind: 'warning' }, missing) : null,
    panel({ title: 'Discoveries', id: 'cockpit-discoveries' },
      el('p', { class: 'cockpit-summary' }, missing ? 'The number that wait is not known.' : summaryText(data)),
      el('p', { class: 'cockpit-detail' }, TRIAGE_TEXT),
      body),
  ].filter(Boolean);
}
