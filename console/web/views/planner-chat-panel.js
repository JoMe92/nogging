// The planning chat inside one draft (console-product-workspace TASK-NCW-008): the owner talks
// with a restricted, read-only Pi. The panel says which model and effort answer, what the Pi quota
// reads, which project reader runs now, and that the planner can change nothing. Send streams the
// answer; Stop cancels the turn and keeps its partial text; Retry sends the same message again as a
// new turn. Nothing the planner says becomes an action: answers are text nodes only.
//
// The builders are pure and the controller repaints only the transcript and the status line, so
// the composer keeps its unsent text and focus while an answer streams.
//
// Resume (TASK-NCW-009): the panel opens with the chat's recorded turns and reads what changed
// since its cursor when the page becomes visible or the network returns, and while another tab's
// answer runs. A request id is derived from the chat state and the message (planner-resume.js),
// so a resend from a second tab is the same turn. An interrupted answer is *unknown* until the
// owner resolves it; a finished answer can be forked into a new draft. The unsent text survives a
// reload of the tab.
//
// Clients (TASK-NCW-012/013): when the host offers Claude Code or Codex beside Pi, the panel lets the owner pick
// the client; an unavailable one shows why and Pi stays usable. A chat keeps the client and model it
// started with: choosing another one offers a fork, which first shows the model, the transcript it
// carries and the possible charges, and forks only when the owner confirms that preview.
import { el, clear } from '../dom.js';
import { message } from '../messages.js';
import { button, field, notice, panel, select, setField, textarea } from '../components.js';
import { MESSAGE_MAX_BYTES, announce, canRetry, interrupted, messageBytes, newTurn, quotaText, reduceTurn } from '../planner-chat.js';
import { applyConversation, canFork, clearsUnsent, composerKeeper, fromRecorded, newUuid, requestFor, seenTurns } from '../planner-resume.js';

/** How often the panel rereads a chat whose answer runs in another tab. */
export const FOLLOW_MS = 2000;

export const AUTHORITY_NOTE = message('plannerChat.authority');

export const CLIENT_LABELS = Object.freeze({ pi: 'Pi', claude: 'Claude Code', codex: 'Codex' });
const clientLabel = (runtime) => CLIENT_LABELS[runtime] ?? runtime ?? 'Pi';

/** The planning clients of a capabilities answer: its `clients`, or Pi alone from an older Console. */
export function clientsOf(caps) {
  if (!caps) return [];
  return Array.isArray(caps.clients) && caps.clients.length ? caps.clients : [{ ...caps, runtime: caps.runtime ?? 'pi' }];
}

/** The first model of `client` to choose: a ready one if there is one. */
export function firstChoice(client) {
  const first = client?.models?.find((m) => m.state === 'ready') ?? client?.models?.[0];
  return first ? { runtime: client.runtime ?? 'pi', provider: first.provider, model: first.model, thinking: first.effort } : null;
}

/** Whether `choice` is another client or model than the one the chat is pinned to. */
export function leavesPin(pinned, choice) {
  if (!pinned?.provider || !choice) return false;
  return (pinned.runtime ?? 'pi') !== (choice.runtime ?? 'pi') || pinned.provider !== choice.provider || pinned.model !== choice.model;
}

/** What a fork into another client carries and may cost, and the owner's two answers. */
export function consentNodes(preview, on) {
  const to = `${clientLabel(preview.to?.runtime)} ${preview.to?.model ?? ''}`.trim();
  return notice({ kind: 'warning', title: message('plannerChat.forkTitle', { client: to }) },
    el('p', null, message('plannerChat.modelInstead', { to, provider: preview.to?.provider ?? message('plannerChat.unknownProvider'), from: `${clientLabel(preview.from?.runtime)} ${preview.from?.model ?? ''}`.trim() })),
    el('p', null, message('plannerChat.context', { turns: preview.transfer?.turns ?? 0, bytes: preview.transfer?.bytes ?? 0 })),
    el('p', null, message('plannerChat.charges', { charges: preview.charges ?? message('common.unknown') })),
    ...(preview.notes ?? []).map((note) => el('p', { class: 'planner-chat-meta' }, note)),
    el('div', { class: 'ds-actions' },
      button({ label: message('plannerChat.forkContinue'), variant: 'primary', on: { click: () => on.confirmFork() } }),
      button({ label: message('plannerChat.keepChat'), variant: 'quiet', on: { click: () => on.cancelFork() } })));
}

/** A model's state in words (TASK-CS2-011): ready, not ready, invalid, unknown; an unknown state as written. */
export function modelStateLabel(state) {
  const key = `plannerChat.state.${state}`;
  const text = message(key);
  return text === key ? String(state).replace('_', ' ') : text;
}

/** An effort level in words: off, minimal, low, medium, high, xhigh, max; another one as written. */
export function effortLabel(level) {
  const key = `plannerChat.level.${level}`;
  const text = message(key);
  return text === key ? String(level) : text;
}

/** A turn's size: tokens, cost and the share of the context it used. */
export function usageLabel(usage) {
  if (usage?.tokens?.total == null) return null;
  const parts = [message('plannerChat.tokens', { count: usage.tokens.total })];
  if (usage.cost != null) parts.push(`$${usage.cost.toFixed(4)}`);
  if (usage.contextPercent != null) parts.push(message('plannerChat.contextShare', { percent: usage.contextPercent }));
  return parts.join(', ');
}

/** The client, model and effort choices, or the reason the chat or the chosen client cannot run here. */
export function controlsNodes({ caps, choice, quota, pinned = null, consent = null }, on) {
  if (!caps) return [el('p', { class: 'planner-chat-meta' }, message('plannerChat.reading'))];
  const clients = clientsOf(caps);
  // The top-level fields are Pi's: the chat is unavailable only when no client is.
  if (!clients.some((c) => c.available)) {
    return [notice({ kind: 'info', title: message('plannerChat.unavailable') }, el('p', null, caps.reason ?? message('plannerChat.offHost')))];
  }
  const client = clients.find((c) => c.runtime === (choice?.runtime ?? 'pi')) ?? clients[0];
  const row = [];
  if (clients.length > 1) {
    row.push(field({ id: 'planner-chat-client', label: message('plannerChat.client'), control: select({
      name: 'client', value: client.runtime,
      options: clients.map((c) => ({ value: c.runtime, label: c.available ? clientLabel(c.runtime) : message('plannerChat.unavailableOption', { client: clientLabel(c.runtime) }) })),
      on: { change: (event) => on.client?.(event.target.value) },
    }) }));
  }
  if (!client.available || !choice) {
    return [el('div', { class: 'planner-chat-controls' }, ...row),
      notice({ kind: 'info', title: message('plannerChat.unavailableHere', { client: clientLabel(client.runtime) }) }, el('p', null, client.reason ?? message('plannerChat.noModel')))];
  }
  row.push(field({ id: 'planner-chat-model', label: message('plannerChat.model'), control: select({
    name: 'model', value: `${choice.provider}/${choice.model}`,
    options: client.models.map((m) => ({ value: `${m.provider}/${m.model}`, label: `${m.model} (${m.provider}${m.state === 'ready' ? '' : `, ${modelStateLabel(m.state)}`})` })),
    on: { change: (event) => on.model(event.target.value) },
  }) }));
  row.push(field({ id: 'planner-chat-effort', label: message('plannerChat.effort'), control: select({
    name: 'effort', value: choice.thinking,
    options: client.efforts.map((level) => ({ value: level, label: effortLabel(level) })),
    on: { change: (event) => on.effort(event.target.value) },
  }) }));
  const nodes = [el('div', { class: 'planner-chat-controls' }, ...row)];
  const usageLine = client.runtime === 'pi'
    ? message('plannerChat.quota', { quota: quota ?? message('plannerChat.notReadYet'), tools: client.tools.join(', ') })
    : message('plannerChat.clientCharges', { charges: client.charges ?? message('common.unknown'), client: clientLabel(client.runtime) });
  nodes.push(el('p', { class: 'planner-chat-meta' }, usageLine));
  for (const mode of (client.modes ?? []).filter((m) => !m.available)) nodes.push(el('p', { class: 'planner-chat-meta' }, message('plannerChat.notOffered', { reason: mode.reason })));
  if (consent) nodes.push(consentNodes(consent, on));
  else if (leavesPin(pinned, choice)) {
    nodes.push(el('p', { class: 'planner-chat-meta' }, message('plannerChat.keepClient')),
      el('div', { class: 'ds-actions' }, button({ label: message('plannerChat.forkInto', { client: clientLabel(choice.runtime), model: choice.model }), variant: 'secondary', on: { click: () => on.forkInto?.() } })));
  }
  return nodes;
}

/** One turn in the transcript: the owner's message and the planner's answer as plain text. */
export function turnNodes(turn, on) {
  const model = turn.model ? ` · ${turn.model.name ?? turn.model.id}${turn.thinking ? `, ${effortLabel(turn.thinking)}` : ''}` : '';
  return el('li', { class: 'planner-turn', 'data-status': turn.status },
    el('p', { class: 'planner-turn-owner' }, el('span', { class: 'planner-turn-who' }, message('plannerChat.you')), el('span', { class: 'planner-text' }, turn.message)),
    el('div', { class: 'planner-turn-answer' },
      el('span', { class: 'planner-turn-who' }, `Planner${model}`),
      el('p', { class: 'planner-text' }, turn.text || (turn.status === 'sending' || turn.status === 'streaming' ? '…' : '')),
      turn.tool ? el('p', { class: 'planner-chat-meta' }, message('plannerChat.readingProject', { tool: turn.tool })) : null,
      turn.retry ? el('p', { class: 'planner-chat-meta' }, message('plannerChat.providerRetry', { attempt: turn.retry.attempt ?? '?', max: turn.retry.max ?? '?' })) : null,
      turn.status === 'completed' || !turn.error ? null : el('p', { class: 'ds-problem' }, turn.error),
      usageLabel(turn.usage) ? el('p', { class: 'planner-chat-meta' }, usageLabel(turn.usage)) : null,
      actionsOf(turn, on)));
}

function actionsOf(turn, on) {
  const actions = [
    turn.status === 'completed' && turn.text && on?.suggest ? button({ label: message('plannerChat.propose'), variant: 'quiet', on: { click: () => on.suggest(turn.text) } }) : null,
    (canRetry(turn) || turn.status === 'abandoned') && on?.retry ? button({ label: message('plannerChat.retry'), variant: 'quiet', on: { click: () => on.retry(turn) } }) : null,
    turn.status === 'unknown' && on?.resolve ? button({ label: message('plannerChat.resolve'), variant: 'secondary', on: { click: () => on.resolve(turn) } }) : null,
    canFork(turn) && on?.fork ? button({ label: message('plannerChat.forkHere'), variant: 'quiet', on: { click: () => on.fork(turn) } }) : null,
  ].filter(Boolean);
  return actions.length ? el('div', { class: 'ds-actions' }, ...actions) : null;
}

/** The panel's fixed parts; the controller fills `transcript`, `status` and `controls`. */
export function chatPanel(on) {
  const messageBox = textarea({ name: 'message', rows: 3, placeholder: message('plannerChat.idea') });
  const send = button({ label: message('plannerChat.send'), variant: 'primary', type: 'submit' });
  const stop = button({ label: message('plannerChat.stop'), variant: 'danger', disabled: true, on: { click: () => on.stop() } });
  messageBox.addEventListener('keydown', (event) => {
    // Enter sends; Shift+Enter is a new line; never while an input method composes.
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      on.send(messageBox.value);
    }
  });
  const messageField = field({ id: 'planner-message', label: message('plannerChat.message'), hint: message('plannerChat.enterHint'), control: messageBox,
    live: true, counter: `0 / ${MESSAGE_MAX_BYTES} bytes` });
  messageBox.addEventListener('input', () => {
    const used = messageBytes(messageBox.value);
    setField(messageField, { counter: `${used} / ${MESSAGE_MAX_BYTES} bytes`,
      problem: used > MESSAGE_MAX_BYTES ? message('plannerChat.tooLong', { bytes: MESSAGE_MAX_BYTES }) : '' });
  });
  const form = el('form', { class: 'planner-composer', on: { submit: (event) => { event.preventDefault(); on.send(messageBox.value); } } },
    messageField, el('div', { class: 'ds-actions' }, send, stop));
  const controls = el('div', { class: 'planner-chat-head' });
  const transcript = el('ol', { class: 'planner-transcript' });
  const status = el('p', { class: 'planner-chat-status', role: 'status', 'aria-live': 'polite' });
  // The interview's chips sit here, in the chat and above the composer (TASK-CFT-005).
  const chips = el('div', { class: 'planner-chat-chips' });
  const node = panel({ title: message('plannerChat.panel') }, el('p', { class: 'planner-note' }, AUTHORITY_NOTE), controls, transcript, status, chips, form);
  return { node, controls, transcript, status, chips, message: messageBox, send, stop };
}

/**
 * Mount the chat of draft `draftId` into `container`. `api` is planner-client's chat calls.
 * @returns {{leave: () => void}}
 */
export function mountChat(container, { api, draftId, readUsage = async () => null, storage = sessionStore(), onForked = openDraft, onTurnEnd = () => {}, onSuggestion = () => {} }) {
  const state = { caps: null, choice: null, quota: null, turns: [], active: null, abort: null, closed: false, copy: null, timer: null,
    pinApplied: false, consent: null };
  const view = chatPanel({ send: (text) => send(text), stop: () => stop() });
  container.append(view.node);
  const keeper = composerKeeper(storage, draftId);
  view.message.value = keeper.read();
  view.message.addEventListener('input', () => keeper.write(view.message.value));

  const paintControls = () => {
    clear(view.controls);
    view.controls.append(...controlsNodes({ ...state, pinned: state.copy?.chat ?? null }, {
      client: (runtime) => { state.choice = firstChoice(clientsOf(state.caps).find((c) => c.runtime === runtime)) ?? { runtime }; state.consent = null; paintControls(); },
      model: (value) => { const [provider, ...rest] = value.split('/'); state.choice = { ...state.choice, provider, model: rest.join('/') }; state.consent = null; paintControls(); },
      effort: (value) => { state.choice = { ...state.choice, thinking: value }; },
      forkInto: () => forkInto(), confirmFork: () => forkInto(state.consent), cancelFork: () => { state.consent = null; paintControls(); },
    }));
    const off = !chosenAvailable();
    view.message.disabled = off;
    view.send.disabled = off || Boolean(state.active);
  };
  const paintTurns = () => {
    if (state.closed) return;
    clear(view.transcript);
    view.transcript.append(...state.turns.map((turn) => turnNodes(turn, { retry: (t) => send(t.message), resolve, fork: forkFrom, suggest: onSuggestion })));
    const last = state.turns.at(-1);
    view.status.textContent = last ? announce(last) : '';
    view.stop.disabled = !state.active;
    view.send.disabled = !chosenAvailable() || Boolean(state.active);
  };
  /** Whether the chosen client can answer here. */
  const chosenAvailable = () => Boolean(state.choice?.provider
    && clientsOf(state.caps).find((c) => c.runtime === (state.choice.runtime ?? 'pi'))?.available);
  const update = (index, change) => {
    state.turns[index] = change(state.turns[index]);
    paintTurns();
  };

  const say = (text) => { if (!state.closed) view.status.textContent = text; };

  /** Read the chat: the snapshot first, then what changed since the cursor (a gap is a snapshot). */
  async function refresh() {
    if (state.closed || !api.conversation) return;
    clearTimeout(state.timer);
    const r = await api.conversation(draftId, state.copy ? { since: state.copy.chat.cursor } : {});
    if (state.closed || !r.ok) return;
    state.copy = applyConversation(state.copy, r.body);
    if (!state.active) {
      state.turns = fromRecorded(state.copy.recorded);
      const sent = state.turns.at(-1)?.message;
      if (sent && keeper.read() === sent && view.message.value === sent) { keeper.write(''); view.message.value = ''; }
      paintTurns();
    }
    pinModel();
    if (!state.active && state.copy.chat.active) state.timer = setTimeout(refresh, FOLLOW_MS);
  }

  /** A chat opens with the client and model it started with; choosing another one offers a fork. */
  function pinModel() {
    const { runtime, provider, model, thinking } = state.copy?.chat ?? {};
    if (state.pinApplied || !provider || !state.caps) return;
    state.pinApplied = true;
    const client = clientsOf(state.caps).find((c) => c.runtime === (runtime ?? 'pi'));
    if (client?.models?.some((m) => m.provider === provider && m.model === model)) {
      state.choice = { runtime: runtime ?? 'pi', provider, model, thinking: thinking ?? state.choice?.thinking };
      paintControls();
    }
  }

  /** Fork from the newest finished answer into the chosen client: first the preview, then with its consent. */
  async function forkInto(preview = null) {
    const turn = [...state.turns].reverse().find(canFork);
    if (!turn) { say(message('plannerChat.carryNothing')); return; }
    const { runtime = 'pi', provider, model } = state.choice ?? {};
    state.forkRequest = preview ? state.forkRequest : newUuid();
    const r = await api.fork(draftId, turn.seq, state.copy?.chat.revision, state.forkRequest,
      { client: { runtime, provider, model }, consent: preview?.consent });
    if (r.ok) { state.consent = null; onForked(r.body.draft.id); return; }
    state.consent = r.code === 'consent_required' && !preview ? r.body.preview : null;
    if (!state.consent) say(r.text);
    paintControls();
  }

  async function resolve(turn) {
    const r = await api.resolve(draftId, turn.request, state.copy?.chat.revision);
    if (r.ok) {
      state.copy = applyConversation(null, r.body);
      state.turns = fromRecorded(state.copy.recorded);
      paintTurns();
    } else {
      say(r.text);
      await refresh();
    }
  }

  async function forkFrom(turn) {
    const r = await api.fork(draftId, turn.seq, state.copy?.chat.revision, newUuid());
    if (r.ok) onForked(r.body.draft.id);
    else say(r.text);
  }

  async function send(text) {
    if (state.active || !chosenAvailable() || !text.trim() || messageBytes(text) > MESSAGE_MAX_BYTES) return;
    if (leavesPin(state.copy?.chat, state.choice) && state.copy?.chat?.turns > 0) {
      say(message('plannerChat.keepClient'));
      return;
    }
    const turn = newTurn(requestFor(draftId, seenTurns(state.copy, state.turns), text), text);
    keeper.write(text); // until the Console has it
    state.turns.push(turn);
    const index = state.turns.length - 1;
    state.active = turn.request;
    view.message.value = '';
    paintTurns();
    state.abort = new AbortController();
    const result = await api.turn(draftId, { request: turn.request, message: text, ...state.choice },
      (event) => update(index, (t) => reduceTurn(t, event)), { signal: state.abort.signal });
    if (result.ok && result.repeat) state.turns.splice(index, 1); // recorded already: the record shows it
    else if (!result.ok) update(index, (t) => (t.status === 'sending' ? { ...t, status: 'failed', code: result.code, error: result.text } : interrupted(t, result.text)));
    else update(index, (t) => interrupted(t));
    if (clearsUnsent(result)) keeper.write('');
    else if (!view.message.value) view.message.value = text; // refused: the text stays the owner's
    state.active = null;
    state.abort = null;
    paintTurns();
    await refresh();
    onTurnEnd(); // attached material went with this message (TASK-NCW-010)
  }

  async function stop() {
    if (!state.active) return;
    view.stop.disabled = true;
    await api.cancel(draftId, state.active);
  }

  const wake = () => { if (globalThis.document?.visibilityState !== 'hidden') refresh(); };
  globalThis.addEventListener?.('online', wake);
  globalThis.document?.addEventListener?.('visibilitychange', wake);

  (async () => {
    await refresh();
    const caps = await api.chat();
    state.caps = caps.ok ? caps.body : { available: false, reason: caps.text };
    state.choice = firstChoice(clientsOf(state.caps).find((c) => c.available) ?? clientsOf(state.caps)[0]);
    pinModel();
    state.quota = quotaText(await readUsage());
    if (!state.closed) paintControls();
  })();
  paintTurns();
  return {
    chips: view.chips,
    message: view.message,
    leave() {
      state.closed = true;
      clearTimeout(state.timer);
      globalThis.removeEventListener?.('online', wake);
      globalThis.document?.removeEventListener?.('visibilitychange', wake);
      state.abort?.abort(); // the server cancels a turn whose stream goes away
    },
  };
}

function sessionStore() {
  try { return globalThis.sessionStorage ?? null; } catch { return null; }
}

function openDraft(id) {
  globalThis.location.hash = `#/planner/${encodeURIComponent(id)}`;
}
