// The "+" sheet (console-chat-first-stage-2 TASK-CST-003, design Decision 4). A "+" in the shell
// header and in the chat header opens this one sheet: a text field, the existing dictation where it
// is offered, and six outcomes. Only Weiter acts:
//
//   Idee merken                 a private draft titled with the first line; the full text waits
//                               unsent in the draft's composer store (this browser)
//   Ticket anlegen              `ticket.create` inline, type and priority chips, the Board form's
//                               limits (formFacts) and one idempotency key while the fields are unchanged
//   Mit Planer ausarbeiten      the existing new-idea path: a draft, then `#/planner/<id>`
//   Nur fragen › Orchestrator   a prefill for the orchestrator's composer (chat-prefill.js), then `#/chat`
//   Nur fragen › Planer         a private Pi draft (the default client) with the same line unsent
//   Neue Sitzung starten        `session.start` on the owner's planner path (console-chat-images-and-
//                               model-switch Decision 3, TASK-CIM-005): agent chips (only the runtimes the
//                               capabilities read shows ready), tier chips (default standard), one
//                               confirmation naming both; the text is the new Planner's first message.
//                               On success the sheet opens that session's conversation.
//
// Security: exactly one outcome starts an agent — Neue Sitzung starten, after its one confirmation, with
// one idempotency key per unchanged agent, tier and text; nothing here wakes, loops or dispatches, and
// no other outcome sends a chat turn. A prefill only sets a field's value. The planner outcomes need an enrolled owner device; on
// any other device they are disabled with a link to Geräte. A draft's request id and a ticket's
// idempotency key stay the same while the text is unchanged, so a double tap or a retry makes one.
// Every string goes in as text (dom.js).
import { el, clear } from './dom.js';
import { button, field, setBusy, textarea } from './components.js';
import { cleanPrefill, ideaRequests, ideaTitle, ticketPrefill } from './new-idea.js';
import { DEFAULTS, PRIORITIES, TYPES, createFields, createKeys, createProgress, createdTicket, formFacts } from './ticket-create.js';
import { leavePrefill } from './chat-prefill.js';
import { composerKeeper } from './planner-resume.js';
import { rememberStartedHere } from './chat-read-state.js';
import { browserMedia, createDictateControl } from './chat-voice.js';
import { plannerClient } from './planner-client.js';
import { browserDeps, runAction } from './actions.js';
import { message as t } from './messages.js';


/** The outcomes, in the order the sheet shows them; `planner` marks those needing an enrolled device. */
export const OUTCOMES = Object.freeze([
  { id: 'idea', planner: true },
  { id: 'ticket', planner: false },
  { id: 'plan', planner: true },
  { id: 'askOrchestrator', planner: false },
  { id: 'askPlanner', planner: true },
  { id: 'startSession', planner: true },
]);
/** The only actions the sheet ever posts. */
export const SHEET_ACTIONS = Object.freeze(['ticket.create', 'session.start']);
/** The runtimes a Console-started Planner may run on, and the tiers it may take. */
export const START_AGENTS = Object.freeze(['claude', 'codex', 'pi']);
export const START_TIERS = Object.freeze(['routine', 'standard', 'complex']);
export const START_PATH = '/api/v1/planner/actions/session.start';
/** The refusal codes of `session.start` that have their own sentence (stage-3 Decision 3); any other is generic. */
export const START_CODES = Object.freeze(['agent_not_listed', 'agent_not_ready', 'cap_reached', 'usage_denied', 'launch_uncertain',
  'planning_lock_held', 'idempotency_conflict', 'too_long', 'command_prefix', 'text_required']);

/** The German sentence for a refused start: by its code only, never the server's text. */
export function startRefusal(code) {
  return t(START_CODES.includes(code) ? `capture.refused.${code}` : 'capture.refused.generic');
}

/** The runtimes ready for planning, in START_AGENTS order: the capabilities' agents with no error. */
export function readyAgents(agents) {
  const list = Array.isArray(agents) ? agents : [];
  const ready = new Set(list.filter((entry) => entry && typeof entry === 'object' && !entry.error && START_AGENTS.includes(entry.agent))
    .map((entry) => entry.agent));
  return START_AGENTS.filter((agent) => ready.has(agent));
}

/** The agents of GET /api/v1/capabilities, or none when it cannot be read. */
export async function readCapabilities(fetcher = (url, init) => globalThis.fetch(url, init)) {
  try {
    const answer = await fetcher('/api/v1/capabilities', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
    if (answer.status !== 200) return [];
    const body = await answer.json();
    return Array.isArray(body?.data?.agents) ? body.data.agents : [];
  } catch {
    return [];
  }
}

/**
 * The planning entries of GET /api/v1/routing (Decision 1): an array, or null when the file is absent or
 * invalid or the read fails. Only `agent` and a `tiers` list are kept.
 */
export async function readPlanningRouting(fetcher = (url, init) => globalThis.fetch(url, init)) {
  try {
    const answer = await fetcher('/api/v1/routing', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
    if (answer.status !== 200) return null;
    const data = (await answer.json())?.data;
    if (data?.routing_file?.status !== 'present') return null;
    const list = data?.roles?.planning;
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

/** Whether the planning routing lists `agent` at `tier`: an entry with no tiers list allows every tier. */
export function routedFor(planning, agent, tier) {
  if (!Array.isArray(planning)) return false;
  return planning.some((entry) => entry && typeof entry === 'object' && entry.agent === agent
    && (!Array.isArray(entry.tiers) || entry.tiers.length === 0 || entry.tiers.includes(tier)));
}

/**
 * The default target of a new chat (console-simple-new-chat Decision 1): the first entry of the host's planning
 * routing, in the routing file's order, whose runtime is ready; at tier standard when the entry allows it (an
 * entry without tiers allows every tier), else the entry's first listed tier. Null when no routed entry is ready.
 */
export function defaultTarget(planning, agents) {
  if (!Array.isArray(planning)) return null;
  const ready = readyAgents(agents);
  for (const entry of planning) {
    if (!entry || typeof entry !== 'object' || !ready.includes(entry.agent)) continue;
    const tiers = Array.isArray(entry.tiers) ? entry.tiers.filter((tier) => START_TIERS.includes(tier)) : [];
    const tier = tiers.length === 0 || tiers.includes('standard') ? 'standard' : tiers[0];
    return { agent: entry.agent, tier };
  }
  return null;
}

/** The research line of "Nur fragen": cleaned as a prefill is. */
export function researchLine(text) {
  return cleanPrefill(`${t('capture.researchPrefix')} ${String(text ?? '').trim()}`);
}

/** Whether the text holds more than the first line that titles a draft, so the rest waits in it. */
export function restWaits(text) {
  const whole = String(text ?? '').trim();
  return whole.length > 0 && whole !== ideaTitle(whole);
}

/** Whether an outcome can act on this device. */
export function outcomeAllowed(id, enrolled) {
  const outcome = OUTCOMES.find((item) => item.id === id);
  return Boolean(outcome) && (!outcome.planner || enrolled === true);
}

let opener = null;
/** Register the sheet's opener (app.js does, once). */
export function registerQuickCapture(open) { opener = open; }
/** Open the one sheet, from any header; false when no sheet exists yet. */
export function openQuickCapture(from = null) {
  if (!opener) return false;
  opener(from);
  return true;
}

/** The "+" button of a header; `variant` is its CSS hook. */
export function captureButton(className) {
  return el('button', { type: 'button', class: `capture-open ${className}`, 'aria-label': t('capture.open'), title: t('capture.open'),
    'aria-haspopup': 'dialog' }, '+');
}

/**
 * Build the sheet.
 * @param {{api: {owner: () => Promise<any>, create: (title: string, requestId: string) => Promise<any>},
 *   run: (request: object) => Promise<object>, randomUUID: () => string, storage?: () => Storage | null,
 *   leave?: (text: string) => string, go?: (hash: string) => void, dictation?: (field: {get: () => string, set: (v: string) => void}) => Node | null,
 *   focus?: (node: any) => void}} deps
 */
export function createQuickCapture({ api, run, randomUUID, storage = () => null, leave = (text) => leavePrefill(text),
  go = (hash) => { globalThis.location.hash = hash; }, dictation = () => null, focus = (node) => node.focus?.(),
  onRoute = (listener) => globalThis.addEventListener?.('hashchange', listener), capabilities = () => readCapabilities(), routing = () => readPlanningRouting() }) {
  const text = textarea({ rows: 4, name: 'capture-text' });
  const textField = field({ id: 'capture-text', label: t('capture.textLabel'), control: text });
  const status = el('p', { class: 'capture-status', role: 'status', 'aria-live': 'polite' });
  const outcomeRow = el('div', { class: 'capture-outcomes', role: 'radiogroup', 'aria-label': t('capture.outcomes') });
  const ticketRow = el('div', { class: 'capture-ticket' });
  const startRow = el('div', { class: 'capture-start' });
  const enrolRow = el('p', { class: 'capture-enrol ds-hint' });
  const pickHint = el('p', { class: 'capture-pick ds-hint' }, t('capture.pick'));
  let starting = null;
  const weiter = button({ label: t('capture.next'), variant: 'primary', class: 'capture-next' });
  const close = button({ label: t('capture.close'), variant: 'quiet', class: 'capture-close' });
  const voiceSlot = el('div', { class: 'capture-voice' });
  const node = el('div', { class: 'capture-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'capture-title', hidden: true },
    el('div', { class: 'capture-panel' },
      el('div', { class: 'capture-head' }, el('h2', { id: 'capture-title' }, t('capture.title')), close),
      textField, voiceSlot, outcomeRow, ticketRow, startRow, enrolRow,
      pickHint, el('div', { class: 'capture-actions' }, weiter), status));

  const value = () => String(text.value ?? '');
  const ideas = ideaRequests(randomUUID);
  const asks = ideaRequests(randomUUID);
  const keys = createKeys(randomUUID);
  const startKeys = createKeys(randomUUID);
  // SPEC-bsfp2: no outcome is preselected; Weiter waits until one is chosen.
  const state = { outcome: null, type: DEFAULTS.type, priority: DEFAULTS.priority, enrolled: null, busy: false, returnTo: null,
    agents: [], planning: null, agent: null, tier: 'standard' };
  /** The ready runtimes the planning routing lists at the chosen tier. */
  const offered = () => state.agents.filter((agent) => routedFor(state.planning, agent, state.tier));
  const pickAgent = () => { const list = offered(); if (!list.includes(state.agent)) state.agent = list[0] ?? null; };

  const choice = (label, pressed, cls, onClick, disabled = false, extra = {}) => {
    const b = el('button', { type: 'button', class: `ds-btn ds-btn-secondary ${cls}`, role: 'radio', 'aria-checked': String(pressed), ...extra }, label);
    if (disabled) b.setAttribute('disabled', '');
    b.addEventListener('click', onClick);
    return b;
  };
  const paintOutcomes = () => {
    clear(outcomeRow);
    for (const outcome of OUTCOMES) {
      const allowed = outcomeAllowed(outcome.id, state.enrolled);
      outcomeRow.append(choice(t(`capture.outcome.${outcome.id}`), state.outcome === outcome.id, 'capture-outcome',
        () => { if (allowed) { state.outcome = outcome.id; paint(); } }, !allowed, { 'data-outcome': outcome.id }));
    }
    clear(ticketRow);
    if (state.outcome === 'ticket') {
      ticketRow.append(el('div', { class: 'capture-chips', role: 'radiogroup', 'aria-label': t('capture.type') },
        ...TYPES.map((type) => choice(type, state.type === type, 'capture-type', () => { state.type = type; paint(); }))));
      ticketRow.append(el('div', { class: 'capture-chips', role: 'radiogroup', 'aria-label': t('capture.priority') },
        ...PRIORITIES.map((p) => choice(p.label, state.priority === p.value, 'capture-priority', () => { state.priority = p.value; paint(); }))));
    }
    clear(startRow);
    if (state.outcome === 'startSession') {
      const chips = offered();
      if (chips.length) {
        startRow.append(el('div', { class: 'capture-chips', role: 'radiogroup', 'aria-label': t('capture.startAgent') },
          ...chips.map((agent) => choice(t(`capture.agent.${agent}`), state.agent === agent, 'capture-agent',
            () => { state.agent = agent; paint(); }, false, { 'data-agent': agent }))));
      } else {
        const routed = Array.isArray(state.planning) && state.planning.length > 0;
        startRow.append(el('p', { class: 'capture-no-agent ds-hint' }, t(routed ? 'capture.noReadyAgent' : 'capture.noRoutedAgent')));
      }
      startRow.append(el('div', { class: 'capture-chips', role: 'radiogroup', 'aria-label': t('capture.startTier') },
        ...START_TIERS.map((tier) => choice(t(`capture.tier.${tier}`), state.tier === tier, 'capture-tier',
          () => { state.tier = tier; pickAgent(); paint(); }, false, { 'data-tier': tier }))));
    }
    clear(enrolRow);
    if (state.enrolled === false) {
      enrolRow.append(t('capture.enrolFirst'), ' ', el('a', { class: 'capture-devices', href: '#/devices' }, t('nav.devices')));
    }
  };
  const ticketValues = () => ({ ...ticketPrefill(value()), type: state.type, priority: state.priority });
  const ready = () => {
    if (!state.outcome || !value().trim() || state.busy || !outcomeAllowed(state.outcome, state.enrolled)) return false;
    if (state.outcome === 'startSession') return Boolean(state.agent) && offered().includes(state.agent);
    return state.outcome === 'ticket' ? formFacts(ticketValues()).ready : Boolean(ideaTitle(value()));
  };
  const paint = () => {
    paintOutcomes();
    if (ready()) weiter.removeAttribute('disabled'); else weiter.setAttribute('disabled', '');
    weiter.disabled = !ready();
    // Decision 3: a disabled Weiter names what is missing (outcome, text or runtime).
    const gap = state.busy || ready() ? '' : missing();
    pickHint.textContent = gap;
    if (gap) pickHint.removeAttribute('hidden'); else pickHint.setAttribute('hidden', '');
  };
  const missing = () => {
    if (!state.outcome) return t('capture.pick');
    if (!value().trim()) return t('capture.missing.text');
    if (state.outcome === 'startSession' && !(state.agent && offered().includes(state.agent))) return t('capture.missing.agent');
    return '';
  };
  text.addEventListener('input', () => {
    if (state.outcome === 'ticket') {
      const problems = formFacts(ticketValues()).problems;
      status.textContent = value().trim() ? (problems.title ?? problems.description ?? '') : '';
    }
    paint();
  });

  const say = (line, href = '', linkText = '', done = false) => {
    clear(status);
    status.setAttribute('class', done ? 'capture-status capture-status-done' : 'capture-status');
    status.append(line);
    if (href) status.append(' ', el('a', { class: 'capture-link', href }, linkText));
  };
  const keep = (id, value) => composerKeeper(storage(), id).write(value);
  const kept = new Map();
  const draftHref = (id) => `#/planner/${encodeURIComponent(id)}`;

  const act = {
    async idea(value) {
      const r = await api.create(ideaTitle(value), ideas.idFor(value));
      if (!r.ok) return say(r.text ?? t('capture.failed'));
      const id = r.body.draft.id;
      // SPEC-bsfp2: a repeat press with the same text says so instead of looking like nothing happened.
      const again = kept.get(value.trim()) === id;
      kept.set(value.trim(), id);
      keep(id, value.trim());
      const line = again ? t('capture.ideaAgain') : (restWaits(value) ? t('capture.ideaKeptRest') : t('capture.ideaKept'));
      say(line, draftHref(id), t('capture.openDraft'), true);
    },
    async ticket() {
      const values = ticketValues();
      if (!formFacts(values).ready) return;
      const fields = createFields(values);
      const ended = await run({ name: 'ticket.create', fields, key: keys.keyFor(fields), confirm: false });
      const id = createdTicket(ended);
      if (id) say(createProgress(ended), `#/ticket/${encodeURIComponent(id)}`, t('capture.openTicket'));
      else say(createProgress(ended));
    },
    async plan(value) {
      const r = await api.create(ideaTitle(value), ideas.idFor(value));
      if (!r.ok) return say(r.text ?? t('capture.failed'));
      keep(r.body.draft.id, value.trim());
      hide();
      go(draftHref(r.body.draft.id));
    },
    async askOrchestrator(value) {
      if (!leave(researchLine(value))) return say(t('capture.noStorage'));
      hide();
      go('#/chat');
    },
    async askPlanner(value) {
      const line = researchLine(value);
      const r = await api.create(ideaTitle(value), asks.idFor(line));
      if (!r.ok) return say(r.text ?? t('capture.failed'));
      keep(r.body.draft.id, line);
      hide();
      go(draftHref(r.body.draft.id));
    },
    async startSession(value) {
      const fields = { agent: state.agent, tier: state.tier, text: value, confirmed: true };
      const agent = t(`capture.agent.${state.agent}`);
      const tier = t(`capture.tier.${state.tier}`);
      say(t('capture.starting'));
      const run_ = starting = {};
      const ended = await run({ name: 'session.start', path: START_PATH, fields, key: startKeys.keyFor(fields), confirm: true,
        title: t('capture.startTitle'), lines: [t('capture.startConfirm', { agent, tier })], ask: t('capture.startAsk') });
      // The sheet was closed (or reopened) while the start ran: the page stays, the switcher lists it.
      const open = starting === run_ && !node.hasAttribute('hidden');
      if (ended?.state === 'cancelled') return open ? clear(status) : undefined;
      const session = ended?.state === 'done' && typeof ended.result?.session === 'string' ? ended.result.session : '';
      if (session) {
        startKeys.done();
        rememberStartedHere(storage(), session);
      }
      if (!open) return undefined;
      const href = session ? `#/chat/${encodeURIComponent(session)}` : '';
      if (session && ended.result.first_message === 'failed') return say(t('capture.firstFailed'), href, t('capture.openChat'));
      if (session) {
        hide();
        return go(href);
      }
      if (ended?.state === 'done') return say(t('capture.startDone'));
      return say(startRefusal(ended?.code));
    },
  };
  weiter.addEventListener('click', async () => {
    if (!ready()) return;
    state.busy = true;
    setBusy(weiter, true);
    try {
      await act[state.outcome](value());
    } catch {
      say(t('capture.failed'));
    } finally {
      state.busy = false;
      setBusy(weiter, false);
      paint();
    }
  });

  function hide() {
    if (node.hasAttribute('hidden')) return;
    node.setAttribute('hidden', '');
    if (state.returnTo) focus(state.returnTo);
  }
  close.addEventListener('click', hide);
  node.addEventListener('keydown', (event) => { if (event.key === 'Escape') hide(); });
  // SPEC-f5dam: the sheet covers the whole screen, the chat's composer included. A tap on the scrim
  // around the panel closes it, and so does any route change (a link in the sheet, Back, a header
  // link), so an open sheet is never carried over the next page's composer. The text stays.
  node.addEventListener('click', (event) => { if (event?.target === node) hide(); });
  onRoute(() => { if (!node.hasAttribute('hidden')) hide(); });

  async function readOwner() {
    try {
      const r = await api.owner();
      state.enrolled = r?.ok ? r.body?.enrolled === true : false;
    } catch {
      state.enrolled = false;
    }
    if (state.outcome && !outcomeAllowed(state.outcome, state.enrolled)) state.outcome = null;
    paint();
    if (!state.enrolled) return;
    // The runtimes ready for planning, read once each time the sheet opens.
    let agents = [];
    let planning = null;
    const [caps, routes] = await Promise.allSettled([capabilities(), routing()]);
    try { agents = caps.status === 'fulfilled' ? readyAgents(caps.value) : []; } catch { agents = []; }
    planning = routes.status === 'fulfilled' && Array.isArray(routes.value) ? routes.value : null;
    state.agents = agents;
    state.planning = planning;
    const target = defaultTarget(planning, agents.map((agent) => ({ agent, error: null })));
    if (target) { state.agent = target.agent; state.tier = target.tier; } else pickAgent();
    paint();
  }

  paint();
  return {
    node,
    /** Open the sheet; `from` gets the focus back on close. */
    open(from = null) {
      state.returnTo = from;
      starting = null;
      clear(status);
      node.removeAttribute('hidden');
      if (!voiceSlot.firstChild) {
        const control = dictation({ get: value, set: (value) => { text.value = value; paint(); } });
        if (control) voiceSlot.append(control);
      }
      focus(text);
      return readOwner();
    },
    close: hide,
    get state() { return { ...state }; },
  };
}

/** One POST with the form token, as the composer's dictation posts. */
async function tokenPost(fetcher, path, body) {
  const tokenAnswer = await fetcher('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
  if (tokenAnswer.status !== 200) return { status: tokenAnswer.status, body: null };
  const { token } = await tokenAnswer.json();
  const answer = await fetcher(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Nogg-Csrf': token }, body: JSON.stringify(body) });
  let parsed = null;
  try { parsed = await answer.json(); } catch { parsed = null; }
  return { status: answer.status, body: parsed };
}

/**
 * The existing dictation control, where this Console offers it: a slot that stays empty unless the
 * voice status names a recognizer and the browser has a microphone. Dictation never sends.
 */
export function browserDictation(field) {
  const slot = el('div', { class: 'capture-dictation' });
  const fetcher = (url, init) => globalThis.fetch(url, init);
  const media = browserMedia({ mediaDevices: globalThis.navigator?.mediaDevices,
    AudioContext: globalThis.AudioContext ?? globalThis.webkitAudioContext });
  if (!media) return slot;
  fetcher('/api/v1/planner/chat-voice/status', { credentials: 'same-origin', cache: 'no-store' })
    .then((answer) => (answer.status === 200 ? answer.json() : null))
    .then((status) => {
      if (!status || !(status.local?.available || status.cloud?.available)) return;
      const control = createDictateControl({ getDraft: field.get, setDraft: field.set, status,
        post: (path, body) => tokenPost(fetcher, path, body), deps: { media, confirm: (text) => globalThis.confirm(text) } });
      slot.append(control.node);
    })
    .catch(() => {});
  return slot;
}

/** The sheet with this browser's facilities (app.js builds it once). */
export function browserQuickCapture() {
  return createQuickCapture({
    api: plannerClient((url, init) => globalThis.fetch(url, init)),
    run: (request) => runAction(request, browserDeps()),
    randomUUID: () => globalThis.crypto.randomUUID(),
    storage: () => { try { return globalThis.sessionStorage ?? null; } catch { return null; } },
    dictation: browserDictation,
    focus: (node) => node.focus?.({ preventScroll: true }),
  });
}
