// The "+" sheet, "Neuer Chat" (console-simple-new-chat Decision 2; first console-chat-first-stage-2
// TASK-CST-003). A "+" in the shell header and in the chat header opens this one sheet: the text field,
// the existing dictation where it is offered, one chip naming the default target ("Claude · Standard",
// Decision 1) that expands in place to agent and tier chips, and one Senden.
//
// Security: the sheet posts exactly one action, `session.start`, and only on a tap on Senden, which is
// the confirmation (no browser confirmation follows). The request carries `confirmed: true`, the form
// token (runAction) and one idempotency key per unchanged agent, tier and text, so a double tap or a
// retry starts one session; the server repeats its readiness, routing, cap and grant checks. Nothing
// here wakes, loops or dispatches. Senden needs an enrolled owner device; on any other device it is
// disabled with a link to Geräte. Every string goes in as text (dom.js).
import { el, clear } from './dom.js';
import { button, field, setBusy, textarea } from './components.js';
import { createChatStarts, setTabChatStarts } from './chat-starts.js';
import { leaveForTicket } from './new-idea.js';
import { browserMedia, createDictateControl } from './chat-voice.js';
import { plannerClient } from './planner-client.js';
import { browserDeps, runAction } from './actions.js';
import { message as t } from './messages.js';


/** The only action the sheet ever posts. */
export const SHEET_ACTIONS = Object.freeze(['session.start']);
/** The runtimes a Console-started Planner may run on, and the tiers it may take. */
export const START_AGENTS = Object.freeze(['claude', 'codex', 'pi']);
export const START_TIERS = Object.freeze(['routine', 'standard', 'complex']);
export const START_PATH = '/api/v1/planner/actions/session.start';
/** The refusal codes of `session.start` that have their own sentence (stage-3 Decision 3); any other is generic. */
export const START_CODES = Object.freeze(['agent_not_listed', 'agent_not_ready', 'cap_reached', 'usage_denied', 'launch_uncertain',
  'planning_lock_held', 'idempotency_conflict', 'too_long', 'command_prefix', 'text_required', 'too_many_starts']);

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
 * Build the "Neuer Chat" sheet (console-simple-new-chat Decision 2): the text field, dictation where
 * offered, one chip naming the default target that expands in place to agent and tier chips, and one
 * Senden. The tap on Senden is the confirmation: one `session.start` with `confirmed: true`, no
 * browser confirmation, one idempotency key per unchanged agent, tier and text. Nothing else posts.
 * @param {{api: {owner: () => Promise<any>}, run: (request: object) => Promise<object>, randomUUID: () => string,
 *   storage?: () => Storage | null, go?: (hash: string) => void,
 *   dictation?: (field: {get: () => string, set: (v: string) => void}) => Node | null, focus?: (node: any) => void}} deps
 */
export function createQuickCapture({ api, run, randomUUID, storage = () => null,
  go = (hash) => { globalThis.location.hash = hash; }, dictation = () => null, focus = (node) => node.focus?.(),
  onRoute = (listener) => globalThis.addEventListener?.('hashchange', listener), capabilities = () => readCapabilities(), routing = () => readPlanningRouting(),
  starts = createChatStarts({ storage, run, randomUUID }) }) {
  const text = textarea({ rows: 4, name: 'capture-text' });
  const textField = field({ id: 'capture-text', label: t('capture.textLabel'), control: text });
  const status = el('p', { class: 'capture-status', role: 'status', 'aria-live': 'polite' });
  const targetRow = el('div', { class: 'capture-start' });
  const enrolRow = el('p', { class: 'capture-enrol ds-hint' });
  const gapHint = el('p', { class: 'capture-pick ds-hint', hidden: true });
  let starting = null;
  const send = button({ label: t('capture.send'), variant: 'primary', class: 'capture-next capture-send' });
  const close = button({ label: t('capture.close'), variant: 'quiet', class: 'capture-close' });
  // TASK-SNC-003: one quiet link hands the text to the Board's New ticket form (the existing hand-over);
  // the sheet itself posts nothing for it.
  const asTicket = el('a', { class: 'capture-as-ticket ds-hint', href: '#/board' }, t('capture.asTicket'));
  const voiceSlot = el('div', { class: 'capture-voice' });
  const node = el('div', { class: 'capture-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'capture-title', hidden: true },
    el('div', { class: 'capture-panel' },
      el('div', { class: 'capture-head' }, el('h2', { id: 'capture-title' }, t('capture.title')), close),
      textField, voiceSlot, targetRow, enrolRow,
      gapHint, el('div', { class: 'capture-actions' }, send), asTicket, status));

  const value = () => String(text.value ?? '');
  const state = { enrolled: null, busy: false, returnTo: null, agents: [], planning: null, agent: null, tier: 'standard', expanded: false };
  /** The ready runtimes the planning routing lists at the chosen tier. */
  const offered = () => state.agents.filter((agent) => routedFor(state.planning, agent, state.tier));
  const pickAgent = () => { const list = offered(); if (!list.includes(state.agent)) state.agent = list[0] ?? null; };
  const hasTarget = () => Boolean(state.agent) && offered().includes(state.agent);

  const choice = (label, pressed, cls, onClick, extra = {}) => {
    const b = el('button', { type: 'button', class: `ds-btn ds-btn-secondary ${cls}`, role: 'radio', 'aria-checked': String(pressed), ...extra }, label);
    b.addEventListener('click', onClick);
    return b;
  };
  const paintTarget = () => {
    clear(targetRow);
    if (state.enrolled === true) {
      if (hasTarget()) {
        const chip = el('button', { type: 'button', class: 'ds-btn ds-btn-secondary capture-target', 'aria-expanded': String(state.expanded) },
          t('capture.target', { agent: t(`capture.agent.${state.agent}`), tier: t(`capture.tierName.${state.tier}`) }));
        chip.addEventListener('click', () => { state.expanded = !state.expanded; paint(); });
        targetRow.append(chip);
      } else {
        const routed = Array.isArray(state.planning) && state.planning.length > 0;
        targetRow.append(el('p', { class: 'capture-no-agent ds-hint' }, t(routed ? 'capture.noReadyAgent' : 'capture.noRoutedAgent')));
      }
      if (state.expanded) {
        const chips = offered();
        if (chips.length) {
          targetRow.append(el('div', { class: 'capture-chips', role: 'radiogroup', 'aria-label': t('capture.startAgent') },
            ...chips.map((agent) => choice(t(`capture.agent.${agent}`), state.agent === agent, 'capture-agent',
              () => { state.agent = agent; paint(); }, { 'data-agent': agent }))));
        }
        targetRow.append(el('div', { class: 'capture-chips', role: 'radiogroup', 'aria-label': t('capture.startTier') },
          ...START_TIERS.map((tier) => choice(t(`capture.tier.${tier}`), state.tier === tier, 'capture-tier',
            () => { state.tier = tier; pickAgent(); paint(); }, { 'data-tier': tier }))));
      }
    }
    clear(enrolRow);
    if (state.enrolled === false) {
      enrolRow.append(t('capture.enrolFirst'), ' ', el('a', { class: 'capture-devices', href: '#/devices' }, t('nav.devices')));
    }
  };
  const ready = () => state.enrolled === true && !state.busy && Boolean(value().trim()) && hasTarget();
  const paint = () => {
    paintTarget();
    if (ready()) send.removeAttribute('disabled'); else send.setAttribute('disabled', '');
    send.disabled = !ready();
    // A disabled Senden names its gap only when it is the text; the enrol line and the target line say the rest.
    const gap = state.enrolled === true && hasTarget() && !state.busy && !value().trim() ? t('capture.missing.text') : '';
    gapHint.textContent = gap;
    if (gap) gapHint.removeAttribute('hidden'); else gapHint.setAttribute('hidden', '');
  };
  text.addEventListener('input', () => paint());
  asTicket.addEventListener('click', (event) => {
    event?.preventDefault?.();
    const idea = value().trim();
    if (idea) leaveForTicket(storage(), idea);
    hide();
    go('#/board');
  });

  const say = (line, href = '', linkText = '') => {
    clear(status);
    status.append(line);
    if (href) status.append(' ', el('a', { class: 'capture-link', href }, linkText));
  };

  async function start(value) {
    say(t('capture.starting'));
    const run_ = starting = {};
    // The tap on Senden is the confirmation (Decision 2): no browser confirmation follows. TASK-SNC-004:
    // the start is a pending object of this tab; it outlives the sheet and resumes with the same key.
    // TASK-SNC-005: Senden closes the sheet at once; the pending start is the first entry of the chat list.
    const routes = routeChanges;
    const pending = starts.submit({ agent: state.agent, tier: state.tier, text: value });
    hide();
    const ended = await pending;
    // The owner reopened the sheet or went elsewhere while the start ran: the page stays, the list shows it.
    const open = starting === run_ && routes === routeChanges && node.hasAttribute('hidden');
    const session = ended?.state === 'done' && typeof ended.result?.session === 'string' ? ended.result.session : '';
    if (!open) return undefined;
    // Until the starting view exists (TASK-SNC-006), a refusal or an undelivered first message brings the sheet back.
    const reopen = () => node.removeAttribute('hidden');
    const href = session ? `#/chat/${encodeURIComponent(session)}` : '';
    if (session && ended.result.first_message === 'failed') return reopen(), say(t('capture.firstFailed'), href, t('capture.openChat'));
    if (session) return go(href);
    reopen();
    if (ended?.state === 'done') return say(t('capture.startDone'));
    return say(startRefusal(ended?.code));
  }
  send.addEventListener('click', async () => {
    if (!ready()) return;
    state.busy = true;
    setBusy(send, true);
    try {
      await start(value());
    } catch {
      say(t('capture.failed'));
    } finally {
      state.busy = false;
      setBusy(send, false);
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
  // around the panel closes it, and so does any route change, so an open sheet is never carried over
  // the next page's composer. The text stays.
  node.addEventListener('click', (event) => { if (event?.target === node) hide(); });
  let routeChanges = 0;
  onRoute(() => { routeChanges += 1; if (!node.hasAttribute('hidden')) hide(); });

  async function readOwner() {
    try {
      const r = await api.owner();
      state.enrolled = r?.ok ? r.body?.enrolled === true : false;
    } catch {
      state.enrolled = false;
    }
    paint();
    if (!state.enrolled) return;
    // The runtimes ready for planning, read once each time the sheet opens.
    const [caps, routes] = await Promise.allSettled([capabilities(), routing()]);
    let agents;
    try { agents = caps.status === 'fulfilled' ? readyAgents(caps.value) : []; } catch { agents = []; }
    state.agents = agents;
    state.planning = routes.status === 'fulfilled' && Array.isArray(routes.value) ? routes.value : null;
    const target = defaultTarget(state.planning, agents.map((agent) => ({ agent, error: null })));
    if (target) { state.agent = target.agent; state.tier = target.tier; } else { state.agent = null; pickAgent(); }
    paint();
  }

  paint();
  return {
    node,
    /** Open the sheet; `from` gets the focus back on close. */
    open(from = null) {
      state.returnTo = from;
      state.expanded = false;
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
    /** TASK-SNC-004: this tab's pending starts. */
    starts,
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
  const sheet = createQuickCapture({
    api: plannerClient((url, init) => globalThis.fetch(url, init)),
    run: (request) => runAction(request, browserDeps()),
    randomUUID: () => globalThis.crypto.randomUUID(),
    storage: () => { try { return globalThis.sessionStorage ?? null; } catch { return null; } },
    dictation: browserDictation,
    focus: (node) => node.focus?.({ preventScroll: true }),
  });
  setTabChatStarts(sheet.starts);
  sheet.starts.resume().catch(() => {});
  return sheet;
}
