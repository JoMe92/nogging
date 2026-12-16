// The Board (design Decision 1): every Bead as a card in the column of its status, filtered by
// kind (human tickets by default), change, label, priority, type and text. It reads
// /api/v1/tickets, which the server answers from one refresher, every 30 seconds while the page
// is open; a browser causes no process. Its writes are the "New ticket" form
// (console-board-actions Decision 3), which runs the named action `ticket.create` and opens the
// new ticket's detail view, and the controls on a human ticket's card (Decisions 1 and 4):
// "Move to top", up, down and priority (`ticket.order`), "Later", "Back to open", "Drop" with a
// reason and a confirmation, and "Reopen" (`ticket.move`), each disabled while an act on its
// ticket runs. The open ticket ranked first carries a "Next" mark. An execution Bead's card has
// no control. On a phone one column shows at a time. Every string from the answer goes in as
// text (dom.js).
import { registerView } from '../router.js';
import { message } from '../messages.js';
import { el, clear } from '../dom.js';
import {
  badge, button, card as cardBox, chip as chipNode, errorState, field, input, notice, pageHeading, select as selectNode,
  setBusy, setField, tab, tabs, textarea,
} from '../components.js';
import {
  DEFAULT_FILTERS, boardColumns, cardFacts, filterOptions, pruneFilters, ticketHref, plainText,
} from '../ticket-format.js';
import { TECHNICAL_FILTER, cardNext, isRoutine, ownerStage } from '../ticket-stage.js';
import { readJson, freshnessText } from '../ticket-read.js';
import { boardProgress } from '../board-progress.js';
import { createViewPoller } from '../view-poller.js';
import { takeForTicket } from '../new-idea.js';
import { browserDeps, networkError, runAction } from '../actions.js';
import { cardControls, controlProgress, offersPriority, priorityControl, runControl } from '../ticket-board.js';
import {
  DEFAULTS, PRIORITIES, TYPES, createFields, createKeys, createProgress, createdTicket, formFacts,
} from '../ticket-create.js';

export const POLL_MS = 30_000;

/** The filters, kept while the operator moves between the board and a ticket. */
let filters = { ...DEFAULT_FILTERS };
let activeColumn = 'open';

// What a card's chip is: the shared chip of this kind and colour (a status colour for the marks
// that carried one, none for the plain facts).
const CHIPS = Object.freeze({
  next: ['status', 'ready'], ready: ['status', 'ready'], stage: ['status', 'open'], change: ['status', 'open'],
  routine: ['neutral'],
  priority: ['neutral'], type: ['neutral'], label: ['neutral'],
});

function chip(text, name) {
  if (!text) return null;
  const [kind, value] = CHIPS[name] ?? ['neutral'];
  return chipNode({ kind, value, text });
}

/** The tickets an act is running on, with the control that runs: the others stay disabled until it ends. */
const busy = new Map();

/**
 * The controls of a human ticket's card: one button per control of cardControls() and the
 * priority choice, all disabled while an act on the ticket runs.
 * @param {object} ticket
 * @param {object[]} column the tickets of its column as shown
 * @param {(ticket: object, control: object) => void} onAct
 * @param {string | undefined} running the id of the control an act on this ticket runs for, if any
 */
export function cardControlsNode(ticket, column, onAct, running = busy.get(ticket.id)) {
  const controls = cardControls(ticket, column);
  const buttons = controls.map((control) => button({
    label: control.label, variant: control.drop ? 'danger' : 'secondary', class: 'card-control',
    disabled: running !== undefined, busy: running === control.id, busyLabel: `${control.label}…`,
    title: control.title ?? control.label, 'aria-label': `${control.title ?? control.label}: ${ticket.id}`,
    on: { click: () => onAct(ticket, control) },
  }));
  if (offersPriority(ticket)) {
    const choice = selectNode({
      class: 'card-priority', 'aria-label': message('board.priorityOf', { id: ticket.id }), disabled: running !== undefined,
      options: [0, 1, 2, 3, 4].map((p) => ({ value: String(p), label: `P${p}` })), value: String(ticket.priority),
    });
    choice.addEventListener('change', () => {
      const control = priorityControl(ticket, choice.value);
      if (control) onAct(ticket, control);
    });
    buttons.push(choice);
  }
  return buttons.length ? el('p', { class: 'ticket-controls', role: 'group', 'aria-label': message('board.controls', { id: ticket.id }) }, buttons) : null;
}

/** One card: the id links to the detail view; everything else is text. With `onAct`, a human
 * ticket's card carries its board controls. */
export function card(ticket, { column = [], onAct = null, progress = null } = {}) {
  const facts = cardFacts(ticket);
  const badges = progressBadges(progress);
  const stage = ownerStage(ticket);
  const next = cardNext(ticket);
  return cardBox({ tag: 'article', nested: facts.execution, class: 'ticket-card' },
    el('p', { class: 'ticket-card-head' },
      el('a', { class: 'ticket-id', href: ticketHref(ticket.id) }, plainText(String(ticket.id), 80)),
      facts.next ? chip(message('board.next'), 'next') : null,
      chip(facts.priority, 'priority'),
      chip(facts.type, 'type'),
      facts.ready ? chip(message('board.ready'), 'ready') : null),
    el('p', { class: 'ticket-title' }, plainText(ticket.title ?? '(no title)', 300)),
    stage.label || facts.change
      ? el('p', { class: 'ticket-meta' }, chip(stage.label, 'stage'), isRoutine(ticket) ? chip(message('board.routine'), 'routine') : null,
        facts.change ? chip(`change ${facts.change}`, 'change') : null)
      : null,
    next ? el('p', { class: 'ticket-next' }, next) : null,
    badges.length ? el('p', { class: 'ticket-progress', 'data-progress': '' }, badges) : null,
    facts.labels.length ? el('p', { class: 'ticket-labels' }, facts.labels.map((label) => chip(plainText(label, 80), 'label'))) : null,
    facts.counts.length ? el('p', { class: 'ticket-counts' }, facts.counts.join(' · ')) : null,
    onAct ? cardControlsNode(ticket, column, onAct) : null);
}

/**
 * The progress badges of a human ticket's card (console-agentic-ux Decision 5): tasks done of
 * total, a running Lead and the CI state of open pull requests. A null fact leaves its badge out.
 */
export function progressBadges(progress) {
  if (!progress) return [];
  const out = [];
  if (progress.tasks) {
    out.push(chipNode({ kind: 'status', value: progress.tasks.done >= progress.tasks.total ? 'closed' : 'open',
      text: message('board.tasksDone', { done: progress.tasks.done, total: progress.tasks.total }) }));
  }
  if (progress.leadRunning) out.push(chipNode({ kind: 'live', value: 'live', text: message('board.leadRunning') }));
  if (progress.ci) out.push(chipNode({ kind: 'ci', value: progress.ci, text: message(`board.ci.${progress.ci}`) }));
  return out;
}

function select(name, label, options, value, onChange) {
  const node = selectNode({ name, options, value: String(value), on: { change: () => onChange(node.value) } });
  return field({ id: `filter-${name}`, label, control: node, class: 'filter' });
}

export function filterBar(tickets, onChange) {
  const options = filterOptions(tickets);
  const any = { value: '', label: message('board.any') };
  const set = (name) => (value) => {
    filters = { ...filters, [name]: value };
    onChange();
  };
  const text = input({ name: 'text', type: 'search', value: filters.text, autocomplete: 'off', placeholder: message('board.searchHint') });
  text.addEventListener('input', () => set('text')(text.value));
  const reset = button({ label: message('board.clear'), class: 'filter-reset' });
  reset.addEventListener('click', () => {
    filters = { ...DEFAULT_FILTERS };
    onChange(true);
  });
  return cardBox({ tag: 'form', class: 'filters', 'aria-label': message('board.filters'), on: { submit: (event) => event.preventDefault() } },
    select('kind', message('board.kind'), TECHNICAL_FILTER, filters.kind, set('kind')),
    select('change', message('board.change'), [any, ...options.changes.map((v) => ({ value: v, label: v }))], filters.change, set('change')),
    select('label', message('board.label'), [any, ...options.labels.map((v) => ({ value: v, label: v }))], filters.label, set('label')),
    select('priority', message('board.priority'), [any, ...options.priorities.map((v) => ({ value: String(v), label: `P${v}` }))], filters.priority, set('priority')),
    select('type', message('board.type'), [any, ...options.types.map((v) => ({ value: v, label: v }))], filters.type, set('type')),
    field({ id: 'filter-text', label: message('board.text'), control: text, class: 'filter filter-text' }),
    reset);
}

/**
 * What a card's place and controls do, said once above the Board: moving starts nothing, rank
 * is not execution priority, a routine ticket has no plan, technical tasks are filtered apart.
 */
export function boardNotes() {
  const note = (text) => el('li', null, text);
  return el('details', { class: 'board-notes' },
    el('summary', null, message('board.notes')),
    el('ul', { class: 'board-notes-list' },
      note(message('board.note.moving')), note(message('board.note.rank')), note(message('board.note.routine')), note(message('board.note.technical'))));
}

/** The columns and, on a phone, the strip that picks the one shown. */
export function columnsNodes(tickets, onPick, onAct = null, progress = null) {
  const columns = boardColumns(tickets, filters);
  if (!columns.some((column) => column.status === activeColumn)) activeColumn = 'open';
  const strip = el('div', { class: 'board-tabs' }, tabs(message('board.column'), columns.map((column) => tab({
    label: `${column.title} ${column.tickets.length}`, href: '#/board', current: column.status === activeColumn,
    on: {
      click: (event) => {
        event.preventDefault();
        activeColumn = column.status;
        onPick();
      },
    },
  })), { bar: true }));
  const grid = el('div', { class: 'board-columns' }, columns.map((column) =>
    el('section', {
      class: column.status === activeColumn ? 'board-column is-active' : 'board-column',
      'aria-labelledby': `column-${column.status}`,
    },
    el('h2', { id: `column-${column.status}`, class: 'group-title' }, column.title,
      badge(column.tickets.length)),
    column.tickets.length === 0
      ? el('p', { class: 'group-empty' }, message('work.none'), ...(column.status === 'open' ? [' ', el('a', { href: '#/planner/new' }, message('idea.title'))] : []))
      : el('div', { class: 'ticket-cards' }, column.tickets.map((ticket) => card(ticket, { column: column.tickets, onAct, progress: progress?.get(ticket.id) ?? null }))))));
  const scrollHint = el('p', { class: 'board-scroll-hint' }, message('board.scroll'));
  return [strip, scrollHint, grid];
}

/**
 * The "New ticket" button and its form: title, description, type and priority as fixed
 * choices, a counter of what will be sent, "Create" disabled until the fields are within their
 * limits and while the action runs. On success the browser opens the new ticket.
 * @param {{isClosed: () => boolean, onCreated: (id: string) => void}} hooks
 */
export function newTicketForm({ isClosed, onCreated }) {
  const toggle = button({ label: message('board.new'), variant: 'primary', class: 'new-ticket-toggle', 'aria-expanded': 'false', 'aria-controls': 'new-ticket' });
  const title = input({ name: 'title', autocomplete: 'off', required: true, maxlength: '200' });
  const description = textarea({ name: 'description', rows: '6' });
  const type = selectNode({ name: 'type', value: DEFAULTS.type, options: TYPES.map((value) => ({ value, label: value })) });
  const priority = selectNode({ name: 'priority', value: String(DEFAULTS.priority),
    options: PRIORITIES.map((p) => ({ value: String(p.value), label: p.label })) });
  const titleField = field({ id: 'new-ticket-title', label: message('board.title'), control: title, live: true });
  const descriptionField = field({ id: 'new-ticket-description', label: message('board.description'), control: description, live: true });
  const status = notice({ kind: 'info', class: 'plan-progress', 'aria-live': 'polite' });
  const create = button({ label: message('board.create'), type: 'submit', variant: 'primary', class: 'new-ticket-create' });
  const cancel = button({ label: message('board.cancel') });
  let running = false;
  const keys = createKeys(() => globalThis.crypto.randomUUID());
  const values = () => ({ title: title.value, description: description.value, type: type.value, priority: Number(priority.value) });
  const check = () => {
    const facts = formFacts(values());
    setField(titleField, { counter: facts.titleCount, problem: facts.problems.title ?? '' });
    setField(descriptionField, { counter: facts.descriptionCount, problem: facts.problems.description ?? '' });
    create.disabled = running || !facts.ready;
    return facts;
  };
  const form = cardBox({ tag: 'form', id: 'new-ticket', class: 'new-ticket', hidden: true, 'aria-label': message('board.new') },
    titleField,
    descriptionField,
    el('div', { class: 'field-row' },
      field({ id: 'new-ticket-type', label: message('board.type'), control: type }),
      field({ id: 'new-ticket-priority', label: message('board.priority'), control: priority })),
    el('p', { class: 'new-ticket-actions ds-actions' }, create, cancel),
    status);
  let isOpen = false;
  const show = (open) => {
    const wasOpen = isOpen;
    isOpen = open;
    form.hidden = !open;
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      check();
      title.focus();
    } else if (wasOpen) {
      toggle.focus();
    }
  };
  toggle.addEventListener('click', () => show(!isOpen));
  cancel.addEventListener('click', () => show(false));
  for (const control of [title, description, type, priority]) control.addEventListener('input', check);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (running || !check().ready) return;
    running = true;
    setBusy(create, true, message('board.creatingState'));
    const fields = createFields(values());
    let ended = networkError();
    try {
      ended = await runAction({ name: 'ticket.create', fields, key: keys.keyFor(fields), confirm: false },
        browserDeps((action) => {
          if (!isClosed()) status.textContent = createProgress(action);
        }));
    } catch {
      // ended stays the network error
    } finally {
      running = false;
      setBusy(create, false);
    }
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
  /** Open the form with an idea from Ideen (TASK-CAX-002): filled in, nothing sent. */
  const prefill = ({ title: t, description: d }) => {
    title.value = t;
    description.value = d;
    show(true);
  };
  return { toggle, form, prefill };
}

let stopPolling = null;

registerView('board', {
  title: message('work.board'),
  render(container, params = {}) {
    if (['open', 'in_progress', 'blocked', 'deferred', 'closed'].includes(params.status)) {
      filters = { ...DEFAULT_FILTERS, kind: params.kind === 'all' ? 'all' : DEFAULT_FILTERS.kind, status: params.status };
      activeColumn = params.status;
    }
    const status = el('p', { class: 'freshness', role: 'status' }, message('work.loading'));
    const bar = el('div', { class: 'board-filters' });
    const body = el('div', { class: 'board' });
    let answer = null;
    // The roadmap, sessions and delivery reads behind the progress badges; a failed one is null.
    let extras = { roadmap: null, sessions: null, delivery: null };
    let closed = false;
    const creator = newTicketForm({
      isClosed: () => closed,
      onCreated: (id) => {
        globalThis.location.hash = ticketHref(id);
      },
    });
    const acted = notice({ kind: 'info', class: 'plan-progress board-acted', 'aria-live': 'polite' });
    container.append(pageHeading(message('work.board'), { actions: creator.toggle }), creator.form, status, acted, boardNotes(), bar, body);
    // An idea handed over by "Direkt als Ticket anlegen" opens the form filled in, once.
    const handed = takeForTicket((() => { try { return globalThis.sessionStorage ?? null; } catch { return null; } })());
    if (handed) creator.prefill(handed);
    let timer = null;

    // One act on a card: its ticket's controls are disabled until it ends; then the board is read
    // again (the Console read it once when the act ended).
    const act = async (ticket, control) => {
      if (busy.has(ticket.id)) return;
      busy.set(ticket.id, control.id);
      paintColumns();
      let ended = networkError();
      try {
        ended = await runControl(ticket, control, browserDeps((action) => {
          if (!closed) acted.textContent = `${ticket.id}: ${controlProgress(action)}`;
        }));
      } catch {
        // ended stays the network error
      } finally {
        busy.delete(ticket.id);
      }
      if (closed) return;
      const text = controlProgress(ended);
      acted.textContent = text ? `${ticket.id}: ${text}` : '';
      paintColumns();
      if (ended.state !== 'cancelled') await poller.load({ fresh: true });
    };

    const paintColumns = () => {
      if (closed || !answer?.data) return;
      clear(body);
      const progress = boardProgress({ tickets: answer.data.tickets, ...extras });
      body.append(...columnsNodes(answer.data.tickets, paintColumns, act, progress));
    };
    const paint = (rebuildBar = true) => {
      if (closed) return;
      if (answer?.failure && !answer.data) {
        clear(bar);
        clear(body);
        body.appendChild(errorState({ title: message('work.unavailable', { what: message('work.board') }), text: `${answer.failure} ${message('work.retry')}`, hint: 'nogg api tickets' }));
        return;
      }
      if (!answer?.data) return;
      if (rebuildBar) {
        clear(bar);
        bar.appendChild(filterBar(answer.data.tickets, (reset) => (reset ? paint(true) : paintColumns())));
      }
      paintColumns();
    };
    const show = (result) => {
      if (closed) return;
      if (result.failure) {
        answer = answer?.data ? { ...answer, stale: true } : { failure: result.failure, data: null };
        status.textContent = answer.data ? `${freshnessText(answer, Date.now(), 'board')} · ${result.failure}` : '';
        paint(false);
        return;
      }
      const reply = result.body;
      if (!reply.data) {
        // No data is "not available", never an empty board.
        const errorMessage = reply.error?.message ?? message('board.unavailable');
        answer = answer?.data ? { ...answer, stale: true } : { failure: `${errorMessage}.`, data: null };
        status.textContent = answer.data ? `${freshnessText(answer, Date.now(), 'board')} · ${errorMessage}` : '';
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
    // The badge reads never hold the cards back: they repaint the columns when they arrive.
    // Each poll's extra reads carry a sequence number: an answer older than the last one applied
    // (a success or a failure) is dropped, so a slow older read never overwrites newer facts.
    let extrasAsked = 0;
    let extrasApplied = 0;
    function readExtras() {
      const seq = ++extrasAsked;
      const dataOf = (result) => (result && !result.failure ? result.body?.data ?? null : null);
      Promise.all(['/api/v1/roadmap', '/api/v1/sessions', '/api/v1/delivery'].map((path) => readJson(path).catch(() => null)))
        .then(([roadmap, sessions, delivery]) => {
          if (closed || seq <= extrasApplied) return;
          extrasApplied = seq;
          extras = { roadmap: dataOf(roadmap), sessions: dataOf(sessions), delivery: dataOf(delivery) };
          paintColumns();
        });
    }
    function readAll() {
      readExtras();
      return readJson('/api/v1/tickets');
    }
    const poller = createViewPoller({ read: readAll, apply: show, intervalMs: POLL_MS });
    poller.start();
    stopPolling = () => {
      closed = true;
      poller.stop();
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
