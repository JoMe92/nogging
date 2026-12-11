// The Board (design Decision 1): every Bead as a card in the column of its status, filtered by
// kind (human tickets by default), change, label, priority, type and text. It reads
// /api/v1/tickets, which the server answers from one refresher, every 30 seconds while the page
// is open; a browser causes no process. Its writes are the "New ticket" form
// (console-board-actions Decision 3), which runs the named action `ticket.create` and opens the
// new ticket's detail view, and the controls on a human ticket's card (Decisions 1 and 4):
// "Make next", up, down and priority (`ticket.order`), "Later", "Back to open", "Drop" with a
// reason and a confirmation, and "Reopen" (`ticket.move`), each disabled while an act on its
// ticket runs. The open ticket ranked first carries a "Next" mark. An execution Bead's card has
// no control. On a phone one column shows at a time. Every string from the answer goes in as
// text (dom.js).
import { registerView } from '../router.js';
import { el, clear, emptyState } from '../dom.js';
import {
  DEFAULT_FILTERS, KINDS, boardColumns, cardFacts, filterOptions, pruneFilters, ticketHref, plainText,
} from '../ticket-format.js';
import { readJson, freshnessText } from '../ticket-read.js';
import { browserDeps, runAction } from '../actions.js';
import { cardControls, controlProgress, offersPriority, priorityControl, runControl } from '../ticket-board.js';
import {
  DEFAULTS, PRIORITIES, TYPES, createFields, createKeys, createProgress, createdTicket, formFacts,
} from '../ticket-create.js';

export const POLL_MS = 30_000;

/** The filters, kept while the operator moves between the board and a ticket. */
let filters = { ...DEFAULT_FILTERS };
let activeColumn = 'open';

function chip(text, kind) {
  return text ? el('span', { class: `chip chip-${kind}` }, text) : null;
}

/** The tickets an act is running on: their controls stay disabled until it ends. */
const busy = new Set();

/**
 * The controls of a human ticket's card: one button per control of cardControls() and the
 * priority choice, all disabled while an act on the ticket runs.
 * @param {object} ticket
 * @param {object[]} column the tickets of its column as shown
 * @param {(ticket: object, control: object) => void} onAct
 */
export function cardControlsNode(ticket, column, onAct) {
  const controls = cardControls(ticket, column);
  const running = busy.has(ticket.id);
  const buttons = controls.map((control) => {
    const button = el('button', {
      type: 'button', class: control.drop ? 'card-control card-control-drop' : 'card-control',
      disabled: running, title: control.title ?? control.label,
      'aria-label': `${control.title ?? control.label}: ${ticket.id}`,
    }, control.label);
    button.addEventListener('click', () => onAct(ticket, control));
    return button;
  });
  if (offersPriority(ticket)) {
    const choice = el('select', { class: 'card-priority', 'aria-label': `Priority of ${ticket.id}`, disabled: running },
      [0, 1, 2, 3, 4].map((p) => el('option', { value: String(p), selected: p === ticket.priority }, `P${p}`)));
    choice.addEventListener('change', () => {
      const control = priorityControl(ticket, choice.value);
      if (control) onAct(ticket, control);
    });
    buttons.push(choice);
  }
  return buttons.length ? el('p', { class: 'ticket-controls', role: 'group', 'aria-label': `Board controls of ${ticket.id}` }, buttons) : null;
}

/** One card: the id links to the detail view; everything else is text. With `onAct`, a human
 * ticket's card carries its board controls. */
export function card(ticket, { column = [], onAct = null } = {}) {
  const facts = cardFacts(ticket);
  return el('article', { class: facts.execution ? 'ticket-card ticket-card-execution' : 'ticket-card' },
    el('p', { class: 'ticket-card-head' },
      el('a', { class: 'ticket-id', href: ticketHref(ticket.id) }, plainText(String(ticket.id), 80)),
      facts.next ? chip('Next', 'next') : null,
      chip(facts.priority, 'priority'),
      chip(facts.type, 'type'),
      facts.ready ? chip('Ready', 'ready') : null),
    el('p', { class: 'ticket-title' }, plainText(ticket.title ?? '(no title)', 300)),
    facts.stage || facts.change
      ? el('p', { class: 'ticket-meta' }, chip(facts.stage, 'stage'), facts.change ? chip(`change ${facts.change}`, 'change') : null)
      : null,
    facts.labels.length ? el('p', { class: 'ticket-labels' }, facts.labels.map((label) => chip(plainText(label, 80), 'label'))) : null,
    facts.counts.length ? el('p', { class: 'ticket-counts' }, facts.counts.join(' · ')) : null,
    onAct ? cardControlsNode(ticket, column, onAct) : null);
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
export function columnsNodes(tickets, onPick, onAct = null) {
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
      : el('div', { class: 'ticket-cards' }, column.tickets.map((ticket) => card(ticket, { column: column.tickets, onAct }))))));
  return [tabs, grid];
}

/**
 * The "New ticket" button and its form: title, description, type and priority as fixed
 * choices, a counter of what will be sent, "Create" disabled until the fields are within their
 * limits and while the action runs. On success the browser opens the new ticket.
 * @param {{isClosed: () => boolean, onCreated: (id: string) => void}} hooks
 */
export function newTicketForm({ isClosed, onCreated }) {
  const toggle = el('button', { type: 'button', class: 'detail-refresh new-ticket-toggle', 'aria-expanded': 'false', 'aria-controls': 'new-ticket' }, 'New ticket');
  const title = el('input', { id: 'new-ticket-title', name: 'title', type: 'text', autocomplete: 'off', required: true,
    maxlength: '400', 'aria-describedby': 'new-ticket-title-count' });
  const description = el('textarea', { id: 'new-ticket-description', name: 'description', rows: '6',
    'aria-describedby': 'new-ticket-description-count' });
  const type = el('select', { id: 'new-ticket-type', name: 'type' },
    TYPES.map((value) => el('option', { value, selected: value === DEFAULTS.type }, value)));
  const priority = el('select', { id: 'new-ticket-priority', name: 'priority' },
    PRIORITIES.map((p) => el('option', { value: String(p.value), selected: p.value === DEFAULTS.priority }, p.label)));
  const titleCount = el('span', { id: 'new-ticket-title-count', class: 'field-count' });
  const descriptionCount = el('span', { id: 'new-ticket-description-count', class: 'field-count' });
  const problem = el('p', { class: 'field-problem', role: 'alert' });
  const status = el('p', { class: 'plan-progress', role: 'status', 'aria-live': 'polite' });
  const create = el('button', { type: 'submit', class: 'detail-refresh new-ticket-create' }, 'Create');
  const cancel = el('button', { type: 'button', class: 'detail-refresh' }, 'Cancel');
  let running = false;
  const keys = createKeys(() => globalThis.crypto.randomUUID());
  const values = () => ({ title: title.value, description: description.value, type: type.value, priority: Number(priority.value) });
  const check = () => {
    const facts = formFacts(values());
    titleCount.textContent = facts.titleCount;
    descriptionCount.textContent = facts.descriptionCount;
    problem.textContent = title.value === '' && !description.value ? '' : Object.values(facts.problems).join(' ');
    create.disabled = running || !facts.ready;
    return facts;
  };
  const field = (label, control, count) => el('label', { class: 'field', for: control.id },
    el('span', { class: 'field-label' }, label), control, count);
  const form = el('form', { id: 'new-ticket', class: 'new-ticket', hidden: true, 'aria-label': 'New ticket' },
    field('Title', title, titleCount),
    field('Description', description, descriptionCount),
    el('div', { class: 'field-row' }, field('Type', type), field('Priority', priority)),
    problem,
    el('p', { class: 'new-ticket-actions' }, create, ' ', cancel),
    status);
  const show = (open) => {
    form.hidden = !open;
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) title.focus();
  };
  toggle.addEventListener('click', () => show(form.hidden));
  cancel.addEventListener('click', () => show(false));
  for (const control of [title, description, type, priority]) control.addEventListener('input', check);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (running || !check().ready) return;
    running = true;
    create.disabled = true;
    const fields = createFields(values());
    const ended = await runAction({ name: 'ticket.create', fields, key: keys.keyFor(fields), confirm: false },
      browserDeps((action) => {
        if (!isClosed()) status.textContent = createProgress(action);
      }));
    running = false;
    if (isClosed()) return;
    status.textContent = createProgress(ended);
    check();
    const id = createdTicket(ended);
    if (id) {
      keys.done();
      onCreated(id);
    }
  });
  check();
  return { toggle, form };
}

let stopPolling = null;

registerView('board', {
  title: 'Board',
  render(container) {
    const status = el('p', { class: 'freshness', role: 'status' }, 'Loading…');
    const bar = el('div', { class: 'board-filters' });
    const body = el('div', { class: 'board' });
    let answer = null;
    let closed = false;
    const creator = newTicketForm({
      isClosed: () => closed,
      onCreated: (id) => {
        globalThis.location.hash = ticketHref(id);
      },
    });
    const acted = el('p', { class: 'plan-progress board-acted', role: 'status', 'aria-live': 'polite' });
    container.append(el('div', { class: 'board-head' }, el('h1', { class: 'view-title' }, 'Board'), creator.toggle),
      creator.form, status, acted, bar, body);
    let timer = null;

    // One act on a card: its ticket's controls are disabled until it ends; then the board is read
    // again (the Console read it once when the act ended).
    const act = async (ticket, control) => {
      if (busy.has(ticket.id)) return;
      busy.add(ticket.id);
      paintColumns();
      const ended = await runControl(ticket, control, browserDeps((action) => {
        if (!closed) acted.textContent = `${ticket.id}: ${controlProgress(action)}`;
      }));
      busy.delete(ticket.id);
      if (closed) return;
      const text = controlProgress(ended);
      acted.textContent = text ? `${ticket.id}: ${text}` : '';
      paintColumns();
      if (ended.state !== 'cancelled') await load();
    };

    const paintColumns = () => {
      if (closed || !answer?.data) return;
      clear(body);
      body.append(...columnsNodes(answer.data.tickets, paintColumns, act));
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
