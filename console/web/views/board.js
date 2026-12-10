// The Board (design Decision 1, read-only): every Bead as a card in the column of its status,
// filtered by kind (human tickets by default), change, label, priority, type and text. It reads
// /api/v1/tickets, which the server answers from one refresher, every 30 seconds while the page
// is open; a browser causes no process. The page has no control that edits a Bead. On a phone
// one column shows at a time. Every string from the answer goes in as text (dom.js).
import { registerView } from '../router.js';
import { el, clear, emptyState } from '../dom.js';
import {
  DEFAULT_FILTERS, KINDS, boardColumns, cardFacts, filterOptions, pruneFilters, ticketHref, plainText,
} from '../ticket-format.js';
import { readJson, freshnessText } from '../ticket-read.js';

export const POLL_MS = 30_000;

/** The filters, kept while the operator moves between the board and a ticket. */
let filters = { ...DEFAULT_FILTERS };
let activeColumn = 'open';

function chip(text, kind) {
  return text ? el('span', { class: `chip chip-${kind}` }, text) : null;
}

/** One card: the id links to the detail view; everything else is text. */
export function card(ticket) {
  const facts = cardFacts(ticket);
  return el('article', { class: facts.execution ? 'ticket-card ticket-card-execution' : 'ticket-card' },
    el('p', { class: 'ticket-card-head' },
      el('a', { class: 'ticket-id', href: ticketHref(ticket.id) }, plainText(String(ticket.id), 80)),
      chip(facts.priority, 'priority'),
      chip(facts.type, 'type'),
      facts.ready ? chip('Ready', 'ready') : null),
    el('p', { class: 'ticket-title' }, plainText(ticket.title ?? '(no title)', 300)),
    facts.stage || facts.change
      ? el('p', { class: 'ticket-meta' }, chip(facts.stage, 'stage'), facts.change ? chip(`change ${facts.change}`, 'change') : null)
      : null,
    facts.labels.length ? el('p', { class: 'ticket-labels' }, facts.labels.map((label) => chip(plainText(label, 80), 'label'))) : null,
    facts.counts.length ? el('p', { class: 'ticket-counts' }, facts.counts.join(' · ')) : null);
}

function select(name, label, options, value, onChange) {
  const node = el('select', { id: `filter-${name}`, name }, options.map((option) =>
    el('option', { value: option.value, selected: option.value === String(value) }, option.label)));
  node.addEventListener('change', () => onChange(node.value));
  return el('label', { class: 'filter', for: `filter-${name}` }, el('span', { class: 'filter-label' }, label), node);
}

function filterBar(tickets, onChange) {
  const options = filterOptions(tickets);
  const any = { value: '', label: 'Any' };
  const set = (name) => (value) => {
    filters = { ...filters, [name]: value };
    onChange();
  };
  const text = el('input', { id: 'filter-text', name: 'text', type: 'search', value: filters.text, autocomplete: 'off', placeholder: 'Id, title, label' });
  text.addEventListener('input', () => set('text')(text.value));
  const reset = el('button', { type: 'button', class: 'filter-reset' }, 'Clear filters');
  reset.addEventListener('click', () => {
    filters = { ...DEFAULT_FILTERS };
    onChange(true);
  });
  return el('form', { class: 'filters', 'aria-label': 'Board filters', on: { submit: (event) => event.preventDefault() } },
    select('kind', 'Kind', KINDS, filters.kind, set('kind')),
    select('change', 'Change', [any, ...options.changes.map((v) => ({ value: v, label: v }))], filters.change, set('change')),
    select('label', 'Label', [any, ...options.labels.map((v) => ({ value: v, label: v }))], filters.label, set('label')),
    select('priority', 'Priority', [any, ...options.priorities.map((v) => ({ value: String(v), label: `P${v}` }))], filters.priority, set('priority')),
    select('type', 'Type', [any, ...options.types.map((v) => ({ value: v, label: v }))], filters.type, set('type')),
    el('label', { class: 'filter filter-text', for: 'filter-text' }, el('span', { class: 'filter-label' }, 'Text'), text),
    reset);
}

/** The columns and, on a phone, the strip that picks the one shown. */
export function columnsNodes(tickets, onPick) {
  const columns = boardColumns(tickets, filters);
  if (!columns.some((column) => column.status === activeColumn)) activeColumn = 'open';
  const tabs = el('div', { class: 'board-tabs', role: 'group', 'aria-label': 'Column' }, columns.map((column) => {
    const tab = el('button', {
      type: 'button', class: 'board-tab', 'aria-pressed': column.status === activeColumn ? 'true' : 'false',
    }, `${column.title} ${column.tickets.length}`);
    tab.addEventListener('click', () => {
      activeColumn = column.status;
      onPick();
    });
    return tab;
  }));
  const grid = el('div', { class: 'board-columns' }, columns.map((column) =>
    el('section', {
      class: column.status === activeColumn ? 'board-column is-active' : 'board-column',
      'aria-labelledby': `column-${column.status}`,
    },
    el('h2', { id: `column-${column.status}`, class: 'group-title' }, column.title,
      el('span', { class: 'group-count' }, String(column.tickets.length))),
    column.tickets.length === 0
      ? el('p', { class: 'group-empty' }, 'None.')
      : el('div', { class: 'ticket-cards' }, column.tickets.map(card)))));
  return [tabs, grid];
}

let stopPolling = null;

registerView('board', {
  title: 'Board',
  render(container) {
    const status = el('p', { class: 'freshness', role: 'status' }, 'Loading…');
    const bar = el('div', { class: 'board-filters' });
    const body = el('div', { class: 'board' });
    container.append(el('h1', { class: 'view-title' }, 'Board'), status, bar, body);
    let answer = null;
    let closed = false;
    let timer = null;

    const paintColumns = () => {
      if (closed || !answer?.data) return;
      clear(body);
      body.append(...columnsNodes(answer.data.tickets, paintColumns));
    };
    const paint = (rebuildBar = true) => {
      if (closed) return;
      if (answer?.failure && !answer.data) {
        clear(bar);
        clear(body);
        body.appendChild(emptyState({ title: 'The board is not available', text: `${answer.failure} The Console tries again shortly.`, hint: 'nogg api tickets' }));
        return;
      }
      if (!answer?.data) return;
      if (rebuildBar) {
        clear(bar);
        bar.appendChild(filterBar(answer.data.tickets, (reset) => (reset ? paint(true) : paintColumns())));
      }
      paintColumns();
    };
    const load = async () => {
      if (closed || document.hidden) return;
      const result = await readJson('/api/v1/tickets');
      if (closed) return;
      if (result.failure) {
        answer = answer?.data ? { ...answer, stale: true } : { failure: result.failure, data: null };
        status.textContent = answer.data ? `${freshnessText(answer, Date.now(), 'board')} · ${result.failure}` : result.failure;
        paint(false);
        return;
      }
      const reply = result.body;
      if (!reply.data) {
        // No data is "not available", never an empty board.
        const message = reply.error?.message ?? 'The Console has no board to show yet';
        answer = answer?.data ? { ...answer, stale: true } : { failure: `${message}.`, data: null };
        status.textContent = message;
        paint(false);
        return;
      }
      const first = answer === null || !answer.data;
      answer = reply;
      // A pick that left the menu would go on hiding cards the operator cannot account for.
      const pruned = pruneFilters(filters, answer.data?.tickets);
      const changed = Object.keys(pruned).some((key) => pruned[key] !== filters[key]);
      filters = pruned;
      status.textContent = freshnessText(answer, Date.now(), 'board');
      status.className = answer.stale ? 'freshness freshness-stale' : 'freshness';
      paint(first || changed || !bar.contains(document.activeElement));
    };
    load();
    timer = setInterval(load, POLL_MS);
    stopPolling = () => {
      closed = true;
      clearInterval(timer);
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
