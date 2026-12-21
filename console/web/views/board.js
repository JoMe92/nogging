// Arbeit › Aufgaben (console-chat-first-stage-3 Decision 2): below 1024 px the work by stage
// (work-stage.js), the owner's waiting rows pinned under "Braucht dich", the private drafts as Idee
// on an enrolled device; from 1024 px the status columns below. The filters sit behind one Filter
// chip and a card's controls behind its ⋯ menu, the same in both layouts.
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
  COLUMNS, DEFAULT_FILTERS, boardColumns, cardFacts, filterOptions, matches, pruneFilters, ticketHref, plainText,
} from '../ticket-format.js';
import { TECHNICAL_FILTER, cardNext, isRoutine, ownerStage } from '../ticket-stage.js';
import { readJson, freshnessText } from '../ticket-read.js';
import { boardProgress } from '../board-progress.js';
import { createViewPoller } from '../view-poller.js';
import { takeForTicket } from '../new-idea.js';
import { browserDeps, networkError, runAction } from '../actions.js';
import { USUAL_MOVES, cardControls, controlProgress, offersPriority, priorityControl, reasonProblem, runControl } from '../ticket-board.js';
import {
  DEFAULTS, PRIORITIES, TYPES, createFields, createKeys, createProgress, createdTicket, formFacts,
} from '../ticket-create.js';
import { STAGES, groupWork, stateLabel, workerText } from '../work-stage.js';
import { attentionFeed, deliveryFeed } from '../attention-feed.js';
import { visibleRows, waitingRows } from '../waiting-model.js';
import { dismissals } from '../waiting-dismiss.js';
import { plannerClient } from '../planner-client.js';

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
export function cardControlsNode(ticket, column, onAct, running = busy.get(ticket.id), { usual = null } = {}) {
  const controls = cardControls(ticket, column).filter((c) => usual === null || USUAL_MOVES.includes(c.id) === usual);
  const buttons = controls.map((control) => (control.drop ? dropStep(ticket, control, onAct, running) : button({
    label: control.label, variant: control.drop ? 'danger' : 'secondary', class: 'card-control',
    disabled: running !== undefined, busy: running === control.id, busyLabel: `${control.label}…`,
    title: control.title ?? control.label, 'aria-label': `${control.title ?? control.label}: ${ticket.id}`,
    on: { click: () => onAct(ticket, control) },
  })));
  if (usual !== true && offersPriority(ticket)) {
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

/**
 * A drop as one inline step: a required reason field and one button, no prompt and no
 * confirmation. The button stays disabled until the reason may be sent; a press hands the
 * control on with the reason in its fields.
 */
function dropStep(ticket, control, onAct, running) {
  const reason = input({ class: 'drop-reason', 'aria-label': message('board.dropPrompt', { id: ticket.id }), disabled: running !== undefined });
  const send = button({
    label: control.label, variant: 'danger', class: 'card-control', disabled: true,
    busy: running === control.id, busyLabel: `${control.label}…`,
    title: control.title ?? control.label, 'aria-label': `${control.title ?? control.label}: ${ticket.id}`,
    on: {
      click: () => {
        const text = String(reason.value ?? '');
        if (running !== undefined || reasonProblem(text)) return;
        onAct(ticket, { ...control, fields: { ...control.fields, reason: text } });
      },
    },
  });
  reason.addEventListener('input', () => {
    if (running === undefined && !reasonProblem(String(reason.value ?? ''))) send.removeAttribute('disabled');
    else send.setAttribute('disabled', '');
  });
  return el('span', { class: 'drop-step' }, reason, send);
}

/**
 * A card's usual moves (Nach oben, Zurückstellen, Wieder öffnen) as buttons on the card itself;
 * null when it has none. One tap runs one act.
 */
export function usualMoves(ticket, column, onAct, running = busy.get(ticket.id)) {
  const node = cardControlsNode(ticket, column, onAct, running, { usual: true });
  if (node) node.setAttribute('class', 'ticket-controls card-moves');
  return node;
}

/**
 * A row's ⋯ menu: the card controls, unchanged, behind one toggle; null when the ticket has none.
 * The menu stays open across a repaint while an act on its ticket runs.
 */
export function rowMenu(ticket, column, onAct, running = busy.get(ticket.id)) {
  const controls = cardControlsNode(ticket, column, onAct, running, { usual: false });
  if (!controls) return null;
  return el('details', { class: 'row-menu', ...(running !== undefined ? { open: '' } : {}) },
    el('summary', { class: 'row-menu-toggle', 'aria-label': message('ws.menu', { id: ticket.id }), title: message('ws.menu', { id: ticket.id }) }, '⋯'),
    controls);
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
    el('p', { class: 'ticket-title' }, plainText(ticket.title ?? message('ticket.noTitle'), 300)),
    stage.label || facts.change
      ? el('p', { class: 'ticket-meta' }, chip(stage.label, 'stage'), isRoutine(ticket) ? chip(message('board.routine'), 'routine') : null,
        facts.change ? chip(message('board.changeChip', { change: facts.change }), 'change') : null)
      : null,
    next ? el('p', { class: 'ticket-next' }, next) : null,
    badges.length ? el('p', { class: 'ticket-progress', 'data-progress': '' }, badges) : null,
    facts.labels.length ? el('p', { class: 'ticket-labels' }, facts.labels.map((label) => chip(plainText(label, 80), 'label'))) : null,
    facts.counts.length ? el('p', { class: 'ticket-counts' }, facts.counts.join(' · ')) : null,
    onAct ? usualMoves(ticket, column, onAct) : null,
    onAct ? rowMenu(ticket, column, onAct) : null);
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
    select('status', message('board.status'), [any, ...COLUMNS.map((c) => ({ value: c.status, label: c.title }))], filters.status, set('status')),
    select('change', message('board.change'), [any, ...options.changes.map((v) => ({ value: v, label: v }))], filters.change, set('change')),
    select('label', message('board.label'), [any, ...options.labels.map((v) => ({ value: v, label: v }))], filters.label, set('label')),
    select('priority', message('board.priority'), [any, ...options.priorities.map((v) => ({ value: String(v), label: `P${v}` }))], filters.priority, set('priority')),
    select('type', message('board.type'), [any, ...options.types.map((v) => ({ value: v, label: v }))], filters.type, set('type')),
    field({ id: 'filter-text', label: message('board.text'), control: text, class: 'filter filter-text' }),
    reset);
}

/** How many filters differ from the defaults: the number the Filter chip shows. */
export function activeFilterCount(current = filters) {
  return Object.keys(DEFAULT_FILTERS).filter((key) => String(current[key] ?? '') !== String(DEFAULT_FILTERS[key])).length;
}

/** The current filters, as a copy. */
export const currentFilters = () => ({ ...filters });

/** The one Filter chip: it opens the filter form and shows the number of active filters. */
export function filterChip(form, open = false) {
  const count = activeFilterCount();
  return el('details', { class: 'board-filter', ...(open ? { open: '' } : {}) },
    el('summary', { class: 'board-filter-chip', 'data-count': String(count) }, count ? message('ws.filterCount', { count }) : message('ws.filter')),
    form);
}

const STAGE_LABELS = Object.freeze(Object.fromEntries(STAGES.map((stage) => [stage.id, stage.label])));

function stageRow(row, { pinned, sessions, nowMs, onAct, column }) {
  const { item, draft } = row;
  const href = draft ? `#/planner/${encodeURIComponent(String(item.id))}` : ticketHref(item.id);
  const worker = draft ? '' : workerText(item.id, sessions, nowMs);
  return cardBox({ tag: 'article', class: 'stage-row', 'data-id': String(item.id) },
    el('p', { class: 'stage-row-head' },
      el('a', { class: 'stage-row-title', href }, plainText(String(item.title || item.id || ''), 300)),
      onAct && !draft ? rowMenu(item, column, onAct) : null),
    el('p', { class: 'stage-row-meta' },
      chip(pinned ? stateLabel('needs') : STAGE_LABELS[row.stage], 'stage'),
      row.later ? chip(message('ws.later'), 'routine') : null,
      draft ? null : el('span', { class: 'stage-row-id' }, plainText(String(item.id), 80)),
      worker ? el('span', { class: 'stage-row-worker' }, worker) : null),
    onAct && !draft ? usualMoves(item, column, onAct) : null);
}

/**
 * The stage list: "Braucht dich (n)" first, then Idee, Geplant, Läuft, Prüfen and Fertig (7 Tage).
 * Every shown row is in exactly one group, and every group lists all its rows. Drafts come only on an enrolled device; any
 * other device sees a link to enrol instead. The current filters choose the tickets.
 * @param {object[]} tickets
 * @param {{drafts?: object[]|null, enrolled?: boolean|null, waitingBeads?: string[], sessions?: object|null, nowMs?: number, onAct?: Function|null}} options
 */
export function stageNodes(tickets, { drafts = null, enrolled = null, waitingBeads = [], sessions = null, nowMs = Date.now(), onAct = null } = {}) {
  const shown = (Array.isArray(tickets) ? tickets : []).filter((t) => t && typeof t === 'object' && matches(t, filters));
  const { pinned, groups } = groupWork({ tickets: shown, drafts: enrolled === true ? drafts ?? [] : [], waitingBeads, nowMs });
  const section = (id, title, rows, { pinnedGroup = false, extra = null } = {}) => {
    const column = rows.filter((r) => !r.draft).map((r) => r.item);
    const nodes = rows.map((row) => stageRow(row, { pinned: pinnedGroup, sessions, nowMs, onAct, column }));
    return el('section', { class: `stage-group stage-${id}`, 'aria-labelledby': `stage-${id}` },
      el('h2', { id: `stage-${id}`, class: 'group-title' }, title, ' ', badge(rows.length)),
      rows.length ? el('div', { class: 'stage-rows' }, nodes) : el('p', { class: 'group-empty' }, message('work.none')),
      extra);
  };
  const ideaLink = enrolled === true
    ? el('p', { class: 'stage-link' }, el('a', { href: '#/planner' }, message('ws.allIdeas')))
    : enrolled === false ? el('p', { class: 'stage-link' }, el('a', { href: '#/devices' }, message('ws.enrol'))) : null;
  return el('div', { class: 'board-stages', role: 'region', 'aria-label': message('ws.list') },
    section('pinned', message('ws.pinned'), pinned, { pinnedGroup: true }),
    ...groups.map((group) => section(group.id, group.id === 'done' ? message('ws.doneWindow') : group.label, group.rows,
      { extra: group.id === 'idea' ? ideaLink : null })));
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
  const type = selectNode({ name: 'type', value: DEFAULTS.type, options: TYPES.map((value) => ({ value, label: message(`ticketCreate.type.${value}`) })) });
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

/** The first node below `root` with class `name` (the fake DOM of the tests has no querySelector). */
function find(root, name) {
  for (const child of root?.children ?? []) {
    if (String(child.className ?? child.getAttribute?.('class') ?? '').split(/\s+/).includes(name)) return child;
    const deeper = find(child, name);
    if (deeper) return deeper;
  }
  return null;
}

registerView('board', {
  title: message('work.board'),
  render(container, params = {}) {
    // `#/board?status=` and `?kind=` set the filters behind the Filter chip, as before.
    const status = COLUMNS.some((column) => column.status === params.status) ? params.status : '';
    const kind = TECHNICAL_FILTER.some((entry) => entry.value === params.kind) ? params.kind : '';
    if (status || kind) {
      filters = { ...DEFAULT_FILTERS, kind: kind || DEFAULT_FILTERS.kind, status };
      if (status) activeColumn = status;
    }
    const freshness = el('p', { class: 'freshness', role: 'status' }, message('work.loading'));
    const bar = el('div', { class: 'board-filters' });
    const body = el('div', { class: 'board' });
    let answer = null;
    // The roadmap, sessions and delivery reads behind the progress badges; a failed one is null.
    let extras = { roadmap: null, sessions: null, delivery: null };
    // The owner's private drafts (only on an enrolled device) and the Bead ids Wartet lists.
    let owner = { enrolled: null, drafts: null };
    let waitingBeads = [];
    let filterOpen = false;
    let closed = false;
    const creator = newTicketForm({
      isClosed: () => closed,
      onCreated: (id) => {
        globalThis.location.hash = ticketHref(id);
      },
    });
    const acted = notice({ kind: 'info', class: 'plan-progress board-acted', 'aria-live': 'polite' });
    container.append(pageHeading(message('work.board'), { actions: creator.toggle }), creator.form, freshness, acted, boardNotes(), bar, body);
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
      const summary = find(bar, 'board-filter-chip');
      if (summary) {
        const count = activeFilterCount();
        summary.textContent = count ? message('ws.filterCount', { count }) : message('ws.filter');
        summary.setAttribute('data-count', String(count));
      }
      body.append(
        stageNodes(answer.data.tickets, { ...owner, waitingBeads, sessions: extras.sessions, nowMs: Date.now(), onAct: act }),
        el('div', { class: 'board-desktop' }, ...columnsNodes(answer.data.tickets, paintColumns, act, progress)));
    };
    // The rows waiting on the owner: the Beads of the Wartet list, from the attention feed the shell
    // keeps running for its count.
    const readWaiting = () => {
      const attention = attentionFeed.state().reply?.data;
      if (!attention || closed) return;
      const nowMs = Date.now();
      const rows = visibleRows(waitingRows(attention, deliveryFeed.state().reply?.data ?? null, nowMs, answer?.data ?? null), dismissals.current(), nowMs);
      const next = rows.map((row) => row.bead).filter((bead) => typeof bead === 'string' && bead);
      if (next.join('\n') === waitingBeads.join('\n')) return;
      waitingBeads = next;
      paintColumns();
    };
    const feedStops = [attentionFeed.subscribe(readWaiting), deliveryFeed.subscribe(readWaiting), dismissals.subscribe(readWaiting)];
    deliveryFeed.start();
    // Drafts are read only on an enrolled owner device; any other device sees an enrol link.
    (async () => {
      const api = plannerClient((url, init) => globalThis.fetch(url, init));
      let next = { enrolled: false, drafts: null };
      try {
        const me = await api.owner();
        const enrolled = me?.ok ? me.body?.enrolled === true : false;
        const list = enrolled ? await api.list() : null;
        next = { enrolled, drafts: list?.ok && Array.isArray(list.body?.drafts) ? list.body.drafts : [] };
      } catch {
        // next stays "not enrolled": no drafts are shown
      }
      if (closed) return;
      owner = next;
      paintColumns();
    })();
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
        const chipNode = filterChip(filterBar(answer.data.tickets, (reset) => (reset ? paint(true) : paintColumns())), filterOpen);
        chipNode.addEventListener('toggle', () => { filterOpen = chipNode.open === true; });
        bar.appendChild(chipNode);
      }
      paintColumns();
    };
    const show = (result) => {
      if (closed) return;
      if (result.failure) {
        answer = answer?.data ? { ...answer, stale: true } : { failure: result.failure, data: null };
        freshness.textContent = answer.data ? `${freshnessText(answer, Date.now(), 'board')} · ${result.failure}` : '';
        paint(false);
        return;
      }
      const reply = result.body;
      if (!reply.data) {
        // No data is "not available", never an empty board.
        const errorMessage = reply.error?.message ?? message('board.unavailable');
        answer = answer?.data ? { ...answer, stale: true } : { failure: `${errorMessage}.`, data: null };
        freshness.textContent = answer.data ? `${freshnessText(answer, Date.now(), 'board')} · ${errorMessage}` : '';
        paint(false);
        return;
      }
      const first = answer === null || !answer.data;
      answer = reply;
      // A pick that left the menu would go on hiding cards the operator cannot account for.
      const pruned = pruneFilters(filters, answer.data?.tickets);
      const changed = Object.keys(pruned).some((key) => pruned[key] !== filters[key]);
      filters = pruned;
      freshness.textContent = freshnessText(answer, Date.now(), 'board');
      freshness.className = answer.stale ? 'freshness freshness-stale' : 'freshness';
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
      feedStops.forEach((stop) => stop());
      deliveryFeed.stop();
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
