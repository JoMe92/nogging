// The Settings area (design Decision 2): four sub-pages under one submenu (Fähigkeiten since TASK-CFT-002). "Models per
// tier" shows the model and effort of each harness and tier with where each comes from, the one
// editing control of the area (the settings request form of Decision 3, which runs the named
// action `ticket.settings` after a confirmation and writes no file) and the pending requests; "Routing"
// the routing order and the file status (no session is listed here: the Agents page lists them); "Defaults" the default
// harness and backend, the Lead cap and the Lead access. It reads /api/v1/routing (and the board
// answer for the two Console settings), which the server answers from cached refreshers, so a
// browser causes no process. Every string from an answer goes in as text (dom.js); the pure model
// is settings-model.js.
import { registerView } from '../router.js';
import { message, statusMessage } from '../messages.js';
import { el, clear } from '../dom.js';
import {
  button, card, card as cardBox, chip, emptyState, errorState, field, input, loadingState, notice, pageHeading, select as selectNode, setBusy, setField,
  statusRow, submenu as submenuNav, tab, table as dsTable, toolbar,
} from '../components.js';
import { modelAvailability, refreshNote } from '../activity-model.js';
import { formatAge, harnessBadge, sessionHref } from '../format.js';
import { capabilityLines, gapText } from '../capabilities-model.js';
import { readJson } from '../ticket-read.js';
import { createViewPoller } from '../view-poller.js';
import { ticketHref } from '../ticket-format.js';
import { browserDeps, networkError, runAction } from '../actions.js';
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
export const CAPABILITIES_POLL_MS = 60_000;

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
  const nav = submenuNav(message('nav.settings'), SETTINGS_PAGES.map((entry) => tab({ label: entry.label, href: entry.href, current: entry.page === page })));
  nav.setAttribute('class', `${nav.getAttribute('class')} settings-tabs`);
  return nav;
}

/** The pending settings requests: each Bead with what it asks for and the Lead working on it. */
export function pendingSection(pending) {
  const rows = pendingRows(pending);
  let body;
  if (rows === null) {
    body = notice({ kind: 'warning' }, message('settings.pendingReadFailure'));
  } else if (rows.length === 0) {
    body = emptyState({ title: message('settings.noPending'),
      text: message('settings.pendingEmpty') });
  } else {
    body = table(message('settings.pending'), [message('settings.bead'), message('settings.harnessHeader'), message('settings.tierHeader'), message('settings.requested'), message('settings.status'), message('settings.leadHeader')],
      rows.map((row) => [el('a', { href: ticketHref(row.id) }, row.id), badge(row.harness), row.tier, row.requested,
        chip({ kind: 'status', value: row.status, text: statusMessage(row.status) }),
        row.lead ? el('a', { href: sessionHref(row.lead) }, row.lead) : message('settings.noLead')]), true);
  }
  return section('settings-pending', message('settings.pending'), body);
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
  const modelField = field({ id: 'settings-model', label: message('settings.model'), control: model, live: true,
    hint: message('settings.modelChoiceHint') });
  const otherField = field({ id: 'settings-model-other', label: message('settings.otherModel'), control: other, live: true,
    hint: message('settings.modelOtherHint') });
  otherField.hidden = true;
  const effortField = field({ id: 'settings-effort', label: message('settings.effort'), control: effort, live: true });
  const status = notice({ kind: 'info', 'aria-live': 'polite' }, message('settings.requestNote'));
  const preview = el('p', { class: 'ds-hint settings-preview', id: 'settings-preview', 'aria-live': 'polite' });
  const submit = button({ label: message('settings.requestChange'), type: 'submit', variant: 'primary' });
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
  const form = card({ tag: 'form', class: 'settings-request', 'aria-label': message('settings.requestAria') },
    el('h3', { class: 'ds-panel-title' }, message('settings.requestTracked')),
    el('p', { class: 'ds-hint' }, message('settings.providerNote')),
    field({ id: 'settings-harness', label: message('settings.harness'), control: harness, hint: message('settings.harnessHint') }),
    field({ id: 'settings-tier', label: message('settings.tier'), control: tier }),
    modelField, otherField, effortField,
    el('fieldset', { class: 'ds-field ds-choices' },
      el('legend', { class: 'ds-label' }, message('settings.leadForm')),
      el('label', { class: 'ds-choice' }, startLead, ' Start a Lead now (within the Lead cap)')),
    preview,
    toolbar(message('settings.requestAria'), submit),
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
    setBusy(submit, true, message('settings.requesting'));
    let ended = networkError();
    try {
      ended = await runAction({ name: 'ticket.settings', fields: request.fields, key: keys.keyFor(request.fields),
        title: confirmation.title, lines: confirmation.lines }, deps((action) => {
        if (!isClosed() && action.state === 'running') say('info', message('settings.requestingKey', { key: confirmation.key }));
      }));
    } catch {
      // ended stays the network error
    } finally {
      running = false;
      setBusy(submit, false);
    }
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
  return section('settings-models', message('settings.modelEffortTier'),
    el('p', { class: 'card-facts' }, overrideSummary(data.models)),
    el('p', { class: 'card-facts' }, message('settings.providerNote')),
    rows.length === 0
      ? emptyState({ title: message('settings.modelsUnavailable'), text: message('settings.modelTableMissing') })
      : table(message('settings.modelsEffort'), [message('settings.harnessHeader'), ...tiers],
        rows.map((row) => [
          badge(row.harness),
          ...row.cells.map((cell) => (cell === null
            ? el('span', { class: 'cell-none', title: modelAvailability(null).text }, message('settings.noModel'))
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
    body.push(notice({ kind: 'warning', class: 'routing-error' }, summary.error || message('settings.fileUnreadable')));
  }
  if (roles.length === 0) {
    body.push(emptyState({
      title: message('settings.noRouting'),
      text: summary.kind === 'absent'
        ? message('settings.noRoleRouting', { harness: data.default_harness ?? 'claude' })
        : message('settings.noRoleRouted'),
    }));
  }
  for (const { role, entries } of roles) {
    body.push(table(message('settings.roleTriedOrder', { role }), [message('settings.position'), message('settings.agent'), message('settings.backend'), message('settings.tiers'), message('settings.models'), message('settings.allowed'), message('settings.onUnknown'), message('settings.note')],
      entries.map((e) => [
        String(e.position), badge(e.agent), e.backend, e.tiers, e.models || '—', e.allow || '—', e.onUnknown || '—', e.note || '—',
      ])));
  }
  return [
    section('settings-routing', message('settings.routingOrder'),
      el('p', { class: summary.kind === 'invalid' ? 'freshness freshness-stale' : 'freshness' }, summary.text), body),
  ];
}

function defaultsPage(data, board) {
  const rows = defaultsRows(data, board);
  return section('settings-defaults', message('settings.defaults'),
    el('p', { class: 'card-facts' }, message('settings.readOnlyDefaults')),
    table(message('settings.defaultsWhere'), [message('settings.setting'), message('settings.inForce'), message('settings.setIn')],
      rows.map((row) => [row.label, row.value, row.where]), true));
}

// TASK-CFT-002: "What each agent may do" moved here unchanged from the Agents page, as the page
// Fähigkeiten (`#/settings/capabilities`); it reads /api/v1/capabilities.
function capabilityCard(line) {
  const harness = harnessBadge(line.agent);
  return cardBox({ class: 'session-card capability-card' },
    el('div', { class: 'card-head' },
      chip({ kind: 'agent', value: harness.key, text: line.label }),
      line.profile ? el('span', { class: 'card-facts' }, `${line.profile} profile`) : null),
    line.error ? el('p', { class: 'card-facts' }, message('agents.answerFailed', { error: line.error })) : null,
    line.isolation ? el('p', { class: 'capability-isolation' }, line.isolation) : null,
    line.gaps.length
      ? el('ul', { class: 'capability-gaps', 'aria-label': message('agents.capabilityGaps', { agent: line.label }) },
        line.gaps.map((gap) => el('li', { title: gap.reason }, gapText(gap))))
      : (line.error ? null : el('p', { class: 'card-facts' }, message('agents.everyOtherYes'))));
}

/**
 * "What each agent may do": one card per agent of /api/v1/capabilities. `capabilities` is the
 * answer's data, null while it could not be read, and undefined before the first read.
 */
export function capabilitiesSection(capabilities) {
  if (capabilities === undefined) return null;
  const lines = capabilities === null ? [] : capabilityLines(capabilities);
  return el('section', { class: 'group', 'aria-labelledby': 'group-capabilities' },
    el('h2', { id: 'group-capabilities', class: 'group-title' }, message('agents.capabilities')),
    el('p', { class: 'group-empty' }, message('agents.capabilityLead')),
    lines.length
      ? el('div', { class: 'cards' }, lines.map(capabilityCard))
      : el('p', { class: 'group-empty' }, message('agents.capabilityUnavailable')));
}

/** The nodes of one sub-page for one answer of /api/v1/routing (and, for Defaults, of the board). */
export function settingsNodes(page, answer, nowMs, board = null) {
  if (answer.error && !answer.data) {
    return [errorState({
      title: message('settings.unavailable'),
      text: `${answer.error.message}. ${message('settings.tryAgain')}`,
      hint: 'nogg api routing',
    })];
  }
  const age = formatAge(answer.fetched_at, nowMs);
  const body = page === 'routing' ? routingPage(answer.data) : page === 'defaults' ? defaultsPage(answer.data, board) : modelsPage(answer.data);
  return [statusRow([
    age ? message('settings.updated', { age: age === 'now' ? message('common.now') : age }) : message('settings.notRead'),
    answer.stale ? message('settings.stale') : null,
    message('settings.readsEvery', { seconds: POLL_MS / 1000 }),
  ], { stale: Boolean(answer.stale) }), ...[body].flat()];
}

let stopPolling = null;

registerView('settings', {
  title: message('nav.settings'),
  render(container, params) {
    const page = SETTINGS_PAGES.some((entry) => entry.page === params.page) ? params.page : 'models';
    const body = el('div', { class: 'settings' });
    const refresh = button({ label: message('settings.refresh'), variant: 'secondary', 'aria-describedby': 'settings-refresh-note' });
    // The diagnostics row has its own slot, repainted only when the verdict changes, so a refresh
    // never takes the focus from its button.
    const buildSlot = el('div', { class: 'settings-build-slot' });
    container.append(pageHeading(message('nav.settings')), submenu(page), buildSlot, toolbar(message('settings.reading'), refresh),
      el('p', { id: 'settings-refresh-note', class: 'ds-hint display-note' }, `${refreshNote} ${message('settings.refreshNote')}`), body);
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
      if (answer === null) body.appendChild(loadingState({ title: message('session.loading'), text: message('settings.loading') }));
      else body.append(...settingsNodes(page, answer, Date.now(), board));
      if (page === 'models' && answer?.data?.models && request === null) {
        request = requestForm({ models: () => answer?.data?.models ?? {}, board: () => board, isClosed: () => closed, onEnded: () => poller.load({ fresh: true }) });
        formSlot.appendChild(request.form);
      } else if (request !== null) {
        request.refresh(); // the table's models may have changed; a choice still offered is kept
      }
    };
    if (page === 'capabilities') {
      let capabilities; // undefined before the first read, null while it could not be read
      const shown = (capabilities) => { if (!closed) { clear(body); body.append(...[capabilitiesSection(capabilities)].filter(Boolean)); } };
      const capabilitiesPoller = createViewPoller({
        read: () => readJson('/api/v1/capabilities'),
        apply(result) { capabilities = result.body?.data ?? capabilities ?? null; shown(capabilities); }, // a failed read keeps the last good answer
        intervalMs: CAPABILITIES_POLL_MS,
      });
      refresh.addEventListener('click', async () => {
        setBusy(refresh, true, message('settings.refreshing'));
        await capabilitiesPoller.load({ fresh: true });
        setBusy(refresh, false);
      });
      body.appendChild(loadingState({ title: message('session.loading'), text: message('settings.loading') }));
      capabilitiesPoller.start();
      stopPolling = () => { closed = true; capabilitiesPoller.stop(); };
      return;
    }
    const read = () => Promise.all([
      readJson('/api/v1/routing'), page !== 'routing' ? readJson('/api/v1/tickets') : null, readJson('/api/v1/build'),
    ]);
    const show = ([routing, tickets, build]) => {
      if (closed) return;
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
      setBusy(refresh, true, message('settings.refreshing'));
      await poller.load({ fresh: true });
      setBusy(refresh, false);
    });
    paint();
    const poller = createViewPoller({ read, apply: show, intervalMs: POLL_MS });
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
