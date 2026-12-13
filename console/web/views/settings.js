// The Settings area (design Decision 2): three sub-pages under one submenu. "Models per
// tier" shows the model and effort of each harness and tier with where each comes from, the one
// editing control of the area (the settings request form of Decision 3, which runs the named
// action `ticket.settings` after a confirmation and writes no file) and the pending requests; "Routing"
// the routing order and the file status (no session is listed here: the Agents page lists them); "Defaults" the default
// harness and backend, the Lead cap and the Lead access. It reads /api/v1/routing (and the board
// answer for the two Console settings), which the server answers from cached refreshers, so a
// browser causes no process. Every string from an answer goes in as text (dom.js); the pure model
// is settings-model.js.
import { registerView } from '../router.js';
import { el, clear } from '../dom.js';
import {
  button, card, chip, emptyState, errorState, field, input, loadingState, notice, pageHeading, select as selectNode, setBusy, setField,
  statusRow, submenu as submenuNav, tab, table as dsTable, toolbar,
} from '../components.js';
import { PROVIDER_NOTE, REFRESH_LABEL, REQUEST_NOTE, modelAvailability, refreshNote } from '../activity-model.js';
import { formatAge, harnessBadge, sessionHref } from '../format.js';
import { readJson } from '../ticket-read.js';
import { ticketHref } from '../ticket-format.js';
import { browserDeps, runAction } from '../actions.js';
import { createKeys } from '../ticket-create.js';
import { diagnose, pageBuildId, readOf } from '../build-model.js';
import { buildNodes } from './settings-build.js';
import {
  KEEP, OTHER, REQUEST_HARNESSES, REQUEST_TIERS, effortChoices, modelChoices, pendingRows, requestConfirmation, requestFields,
  requestOutcome, requestPreview,
} from '../settings-request.js';
import {
  SETTINGS_PAGES, defaultsRows, fileSummary, modelTable, overrideSummary, roleRows,
} from '../settings-model.js';

export const POLL_MS = 30_000;

function badge(harness) {
  const b = harnessBadge(harness);
  return chip({ kind: 'agent', value: b.key, text: b.label });
}

/** The shared table; `rows` are arrays of cells (a cell is text or a node), the first one a row heading when `rowHeader`. */
const table = (caption, head, rows, rowHeader = false) => dsTable({ caption, head, rows, rowHeader });

/** Where a value comes from ("table", "project, table: …"): a chip; a project override stands out. */
function sourceChip(cell) {
  const node = cell.source === 'project' ? chip({ kind: 'status', value: 'in_progress', text: cell.sourceText }) : chip({ kind: 'neutral', text: cell.sourceText });
  node.setAttribute('title', cell.sourceText);
  return node;
}

function section(id, title, ...children) {
  return el('section', { class: 'group', 'aria-labelledby': id }, el('h2', { id, class: 'group-title' }, title), children);
}

/**
 * The submenu: a row of tabs at every width (settings.css keeps it a row on a phone, scrolling
 * sideways when it is too wide), so each sub-page stays one tap away; the open page is current.
 */
export function submenu(page) {
  const nav = submenuNav('Settings', SETTINGS_PAGES.map((entry) => tab({ label: entry.label, href: entry.href, current: entry.page === page })));
  nav.setAttribute('class', `${nav.getAttribute('class')} settings-tabs`);
  return nav;
}

/** The pending settings requests: each Bead with what it asks for and the Lead working on it. */
export function pendingSection(pending) {
  const rows = pendingRows(pending);
  let body;
  if (rows === null) {
    body = notice({ kind: 'warning' }, 'The pending settings requests could not be read: Beads did not answer. The Console tries again shortly.');
  } else if (rows.length === 0) {
    body = emptyState({ title: 'No pending request',
      text: 'No settings request is open. A request is listed here, and shown as a ticket on the Board, while its Bead is open; its Lead closes the Bead once the pull request is open, and the change applies when that pull request is merged.' });
  } else {
    body = table('Pending settings requests', ['Bead', 'Harness', 'Tier', 'Requested', 'Status', 'Lead'],
      rows.map((row) => [el('a', { href: ticketHref(row.id) }, row.id), badge(row.harness), row.tier, row.requested,
        chip({ kind: 'status', value: row.status, text: row.status }),
        row.lead ? el('a', { href: sessionHref(row.lead) }, row.lead) : 'no Lead']), true);
  }
  return section('settings-pending', 'Pending settings requests', body);
}

const choice = (values) => values.map((value) => ({ value, label: value }));

/** Replace the options of a select, keeping the chosen value when it is still offered. */
function setOptions(node, options) {
  const chosen = node.value;
  clear(node);
  for (const option of options) node.appendChild(el('option', { value: option.value }, option.label));
  node.value = options.some((option) => option.value === chosen) ? chosen : options[0].value;
}

/**
 * "Request change": harness, tier, model (the table's models for the harness, the table default or
 * another name), effort (the harness's set or the table default) and "Start a Lead now". It asks
 * first, with the exact key and value, then runs `ticket.settings`; the button is busy while it
 * runs. `models()` and `board()` give the latest answers; the form itself is built once.
 * @param {{models: () => object, board: () => object | null, isClosed?: () => boolean, onEnded?: (action: object) => void,
 *   deps?: (onProgress: Function) => object}} hooks
 */
export function requestForm({ models, board, isClosed = () => false, onEnded = () => {}, deps = browserDeps }) {
  const harness = selectNode({ name: 'harness', value: 'claude', options: REQUEST_HARNESSES });
  const tier = selectNode({ name: 'tier', value: 'routine', options: choice(REQUEST_TIERS) });
  const model = selectNode({ name: 'model', value: KEEP, options: modelChoices(models(), 'claude') });
  const other = input({ name: 'model-other', autocomplete: 'off', spellcheck: 'false', maxlength: '120' });
  const effort = selectNode({ name: 'effort', value: KEEP, options: effortChoices('claude') });
  const startLead = el('input', { type: 'checkbox', name: 'start-lead' });
  const modelField = field({ id: 'settings-model', label: 'Model', control: model, live: true,
    hint: 'The models the table names for this harness, the table default, or another name.' });
  const otherField = field({ id: 'settings-model-other', label: 'Other model name', control: other, live: true,
    hint: 'As the harness names it: no spaces, at most 120 characters.' });
  otherField.hidden = true;
  const effortField = field({ id: 'settings-effort', label: 'Effort', control: effort, live: true });
  const status = notice({ kind: 'info', 'aria-live': 'polite' }, REQUEST_NOTE);
  const preview = el('p', { class: 'ds-hint settings-preview', id: 'settings-preview', 'aria-live': 'polite' });
  const submit = button({ label: 'Request change', type: 'submit', variant: 'primary' });
  let running = false;
  const keys = createKeys(() => globalThis.crypto.randomUUID());
  const values = () => ({ harness: harness.value, tier: tier.value, model: model.value, other: other.value, effort: effort.value,
    startLead: startLead.checked === true });
  const say = (kind, text) => {
    status.setAttribute('class', `ds-notice ds-notice-${kind}`);
    status.setAttribute('role', kind === 'danger' || kind === 'warning' ? 'alert' : 'status');
    status.textContent = text;
  };
  const paintPreview = () => { preview.textContent = requestPreview(values(), models()).text; };
  const refresh = () => {
    setOptions(model, modelChoices(models(), harness.value));
    setOptions(effort, effortChoices(harness.value));
    otherField.hidden = model.value !== OTHER;
    paintPreview();
  };
  harness.addEventListener('change', refresh);
  model.addEventListener('change', () => { otherField.hidden = model.value !== OTHER; paintPreview(); });
  for (const node of [tier, effort, other, startLead]) node.addEventListener(node === other ? 'input' : 'change', paintPreview);
  const form = card({ tag: 'form', class: 'settings-request', 'aria-label': 'Request a settings change' },
    el('h3', { class: 'ds-panel-title' }, 'Request a change (tracked work)'),
    el('p', { class: 'ds-hint' }, PROVIDER_NOTE),
    field({ id: 'settings-harness', label: 'Harness', control: harness, hint: 'Antigravity and Pi are not overridden here.' }),
    field({ id: 'settings-tier', label: 'Tier', control: tier }),
    modelField, otherField, effortField,
    el('fieldset', { class: 'ds-field ds-choices' },
      el('legend', { class: 'ds-label' }, 'Lead'),
      el('label', { class: 'ds-choice' }, startLead, ' Start a Lead now (within the Lead cap)')),
    preview,
    toolbar('Request a settings change', submit),
    status);
  paintPreview();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (running) return;
    const request = requestFields(values());
    for (const [name, node] of [['model', modelField], ['effort', effortField]]) {
      setField(node, { problem: request.field === name && !(name === 'model' && model.value === OTHER) ? request.problem : '' });
    }
    setField(otherField, { problem: request.field === 'model' && model.value === OTHER ? request.problem : '' });
    if (!request.ok) return;
    const confirmation = requestConfirmation(request.fields, models(), board());
    running = true;
    setBusy(submit, true, 'Requesting…');
    const ended = await runAction({ name: 'ticket.settings', fields: request.fields, key: keys.keyFor(request.fields),
      title: confirmation.title, lines: confirmation.lines }, deps((action) => {
      if (!isClosed() && action.state === 'running') say('info', `Requesting a change of ${confirmation.key}…`);
    }));
    running = false;
    setBusy(submit, false);
    if (ended.state === 'done' || ended.state === 'refused') keys.done();
    if (isClosed()) return;
    const outcome = requestOutcome(ended);
    if (outcome) say(outcome.kind, outcome.text);
    onEnded(ended);
  });
  return { form, submit, status, controls: { harness, tier, model, other, effort, startLead }, refresh };
}

function modelsPage(data) {
  const { tiers, rows } = modelTable(data.models);
  return section('settings-models', 'Model and effort per tier',
    el('p', { class: 'card-facts' }, overrideSummary(data.models)),
    el('p', { class: 'card-facts' }, PROVIDER_NOTE),
    rows.length === 0
      ? emptyState({ title: 'No model table', text: 'The model table is not available here. It is read from nogg models; the Console shows nothing it cannot read.' })
      : table('Model and effort by harness and tier', ['Harness', ...tiers],
        rows.map((row) => [
          badge(row.harness),
          ...row.cells.map((cell) => (cell === null
            ? el('span', { class: 'cell-none', title: modelAvailability(null).text }, 'Not listed')
            : [
              el('span', { class: 'cell-model' }, cell.model ?? '—'),
              cell.effort ? el('span', { class: 'cell-effort' }, ` · ${cell.effort}`) : null,
              el('div', null, sourceChip(cell)),
            ])),
        ]), true),
    pendingSection(data.pending_settings));
}

function routingPage(data) {
  const roles = roleRows(data.roles);
  const summary = fileSummary(data);
  const body = [];
  if (summary.kind === 'invalid') {
    body.push(notice({ kind: 'warning', class: 'routing-error' }, summary.error || 'The file could not be read.'));
  }
  if (roles.length === 0) {
    body.push(emptyState({
      title: 'No routing order',
      text: summary.kind === 'absent'
        ? `No role has a routing order, so every launch uses ${data.default_harness ?? 'claude'}. An order is set in the agent routing file (agent_routing_file).`
        : 'No role is routed. The order is set in the routing file.',
    }));
  }
  for (const { role, entries } of roles) {
    body.push(table(`Role ${role}: tried in this order`, ['#', 'Agent', 'Backend', 'Tiers', 'Models', 'Allowed', 'On unknown', 'Note'],
      entries.map((e) => [
        String(e.position), badge(e.agent), e.backend, e.tiers, e.models || '—', e.allow || '—', e.onUnknown || '—', e.note || '—',
      ])));
  }
  return [
    section('settings-routing', 'Routing order',
      el('p', { class: summary.kind === 'invalid' ? 'freshness freshness-stale' : 'freshness' }, summary.text), body),
  ];
}

function defaultsPage(data, board) {
  const rows = defaultsRows(data, board);
  return section('settings-defaults', 'Defaults',
    el('p', { class: 'card-facts' }, 'Read-only: what is in force and where it is set. A launch that is not routed uses the default harness and backend.'),
    table('Defaults and where each is set', ['Setting', 'In force', 'Set in'],
      rows.map((row) => [row.label, row.value, row.where]), true));
}

/** The nodes of one sub-page for one answer of /api/v1/routing (and, for Defaults, of the board). */
export function settingsNodes(page, answer, nowMs, board = null) {
  if (answer.error && !answer.data) {
    return [errorState({
      title: 'The settings are not available',
      text: `${answer.error.message}. The Console tries again shortly.`,
      hint: 'nogg api routing',
    })];
  }
  const age = formatAge(answer.fetched_at, nowMs);
  const body = page === 'routing' ? routingPage(answer.data) : page === 'defaults' ? defaultsPage(answer.data, board) : modelsPage(answer.data);
  return [statusRow([
    age ? `Updated ${age === 'now' ? 'just now' : `${age} ago`}` : 'Not read yet',
    answer.stale ? 'the last refresh failed; showing the last good view' : null,
    `Reads again every ${POLL_MS / 1000} s`,
  ], { stale: Boolean(answer.stale) }), ...[body].flat()];
}

let stopPolling = null;

registerView('settings', {
  title: 'Settings',
  render(container, params) {
    const page = SETTINGS_PAGES.some((entry) => entry.page === params.page) ? params.page : 'models';
    const body = el('div', { class: 'settings' });
    const refresh = button({ label: REFRESH_LABEL, variant: 'secondary', 'aria-describedby': 'settings-refresh-note' });
    // The diagnostics row has its own slot, repainted only when the verdict changes, so a refresh
    // never takes the focus from its button.
    const buildSlot = el('div', { class: 'settings-build-slot' });
    container.append(pageHeading('Settings'), submenu(page), buildSlot, toolbar('Settings readings', refresh),
      el('p', { id: 'settings-refresh-note', class: 'ds-hint display-note' }, `${refreshNote} Changing a setting is a request, made on Models per tier.`), body);
    const loadedBuild = pageBuildId(document);
    let buildRead = null;
    let buildKey = null;
    const paintBuild = () => {
      if (closed || buildRead === null) return;
      const verdict = diagnose({ pageId: loadedBuild, read: buildRead });
      const key = JSON.stringify(verdict);
      if (key === buildKey) return;
      buildKey = key;
      clear(buildSlot);
      buildSlot.appendChild(buildNodes(verdict));
    };
    let answer = null;
    let board = null;
    let closed = false;
    // The request form is built once, beside the repainted body, so a refresh never drops a choice.
    let request = null;
    const formSlot = el('div', { class: 'settings-request-slot' });
    if (page === 'models') container.appendChild(formSlot);

    const paint = () => {
      if (closed) return;
      clear(body);
      if (answer === null) body.appendChild(loadingState({ title: 'Loading…', text: 'Reading the settings.' }));
      else body.append(...settingsNodes(page, answer, Date.now(), board));
      if (page === 'models' && answer?.data?.models && request === null) {
        request = requestForm({ models: () => answer?.data?.models ?? {}, board: () => board, isClosed: () => closed, onEnded: () => load() });
        formSlot.appendChild(request.form);
      } else if (request !== null) {
        request.refresh(); // the table's models may have changed; a choice still offered is kept
      }
    };
    const load = async () => {
      if (closed || document.hidden) return;
      const [routing, tickets, build] = await Promise.all([
        readJson('/api/v1/routing'), page !== 'routing' ? readJson('/api/v1/tickets') : null, readJson('/api/v1/build'),
      ]);
      buildRead = readOf(build, buildRead);
      paintBuild();
      if (routing.failure) {
        answer = answer
          ? { ...answer, stale: true }
          : { fetched_at: null, stale: false, data: null, error: { code: routing.status === 401 ? 'login' : 'network', message: routing.failure } };
      } else {
        answer = routing.body;
      }
      if (tickets && !tickets.failure) board = tickets.body.data ?? null;
      paint();
    };
    refresh.addEventListener('click', async () => {
      setBusy(refresh, true, 'Refreshing…');
      await load();
      setBusy(refresh, false);
    });
    paint();
    load();
    const timer = setInterval(load, POLL_MS);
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
