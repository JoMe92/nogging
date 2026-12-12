// The planning chat inside one draft (console-product-workspace TASK-NCW-008): the owner talks
// with a restricted, read-only Pi. The panel says which model and effort answer, what the Pi quota
// reads, which project reader runs now, and that the planner can change nothing. Send streams the
// answer; Stop cancels the turn and keeps its partial text; Retry sends the same message again as a
// new turn. Nothing the planner says becomes an action: answers are text nodes only.
//
// The builders are pure and the controller repaints only the transcript and the status line, so
// the composer keeps its unsent text and focus while an answer streams.
import { el, clear } from '../dom.js';
import { button, field, notice, panel, select, setField, textarea } from '../components.js';
import { MESSAGE_MAX_BYTES, announce, canRetry, interrupted, messageBytes, newTurn, quotaText, reduceTurn, requestId } from '../planner-chat.js';

export const AUTHORITY_NOTE = 'The planner reads the project at its current commit and can change nothing: no command, file, ticket, Bead, planning lock or agent message.';

/** The model and effort choices, or the reason the chat cannot run here. */
export function controlsNodes({ caps, choice, quota }, on) {
  if (!caps) return [el('p', { class: 'planner-chat-meta' }, 'Reading what the planner offers…')];
  if (!caps.available) {
    return [notice({ kind: 'info', title: 'The planning chat is not available here' }, el('p', null, caps.reason ?? 'It is off on this host.'))];
  }
  const models = select({
    name: 'model', value: `${choice.provider}/${choice.model}`,
    options: caps.models.map((m) => ({ value: `${m.provider}/${m.model}`, label: `${m.model} (${m.provider}${m.state === 'ready' ? '' : `, ${m.state.replace('_', ' ')}`})` })),
    on: { change: (event) => on.model(event.target.value) },
  });
  const efforts = select({
    name: 'effort', value: choice.thinking,
    options: caps.efforts.map((level) => ({ value: level, label: level })),
    on: { change: (event) => on.effort(event.target.value) },
  });
  return [
    el('div', { class: 'planner-chat-controls' },
      field({ id: 'planner-chat-model', label: 'Model', control: models }),
      field({ id: 'planner-chat-effort', label: 'Effort', control: efforts })),
    el('p', { class: 'planner-chat-meta' }, `Pi quota: ${quota ?? 'not read yet'}. Tools: ${caps.tools.join(', ')} (read only).`),
  ];
}

/** One turn in the transcript: the owner's message and the planner's answer as plain text. */
export function turnNodes(turn, on) {
  const model = turn.model ? ` · ${turn.model.name ?? turn.model.id}${turn.thinking ? `, ${turn.thinking}` : ''}` : '';
  return el('li', { class: 'planner-turn', 'data-status': turn.status },
    el('p', { class: 'planner-turn-owner' }, el('span', { class: 'planner-turn-who' }, 'You'), el('span', { class: 'planner-text' }, turn.message)),
    el('div', { class: 'planner-turn-answer' },
      el('span', { class: 'planner-turn-who' }, `Planner${model}`),
      el('p', { class: 'planner-text' }, turn.text || (turn.status === 'sending' || turn.status === 'streaming' ? '…' : '')),
      turn.tool ? el('p', { class: 'planner-chat-meta' }, `Reading the project: ${turn.tool}`) : null,
      turn.retry ? el('p', { class: 'planner-chat-meta' }, `The provider asked to retry (attempt ${turn.retry.attempt ?? '?'} of ${turn.retry.max ?? '?'}).`) : null,
      turn.status === 'completed' || !turn.error ? null : el('p', { class: 'ds-problem' }, turn.error),
      turn.usage?.tokens?.total != null ? el('p', { class: 'planner-chat-meta' }, `${turn.usage.tokens.total} tokens${turn.usage.cost != null ? `, $${turn.usage.cost.toFixed(4)}` : ''}${turn.usage.contextPercent != null ? `, context ${turn.usage.contextPercent} %` : ''}`) : null,
      canRetry(turn) && on?.retry ? el('div', { class: 'ds-actions' }, button({ label: 'Retry', variant: 'quiet', on: { click: () => on.retry(turn) } })) : null));
}

/** The panel's fixed parts; the controller fills `transcript`, `status` and `controls`. */
export function chatPanel(on) {
  const message = textarea({ name: 'message', rows: 3, placeholder: 'Your idea or question…' });
  const send = button({ label: 'Send', variant: 'primary', type: 'submit' });
  const stop = button({ label: 'Stop', variant: 'danger', disabled: true, on: { click: () => on.stop() } });
  message.addEventListener('keydown', (event) => {
    // Enter sends; Shift+Enter is a new line; never while an input method composes.
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      on.send(message.value);
    }
  });
  const messageField = field({ id: 'planner-message', label: 'Message', hint: 'Enter sends, Shift+Enter adds a line.', control: message,
    live: true, counter: `0 / ${MESSAGE_MAX_BYTES} bytes` });
  message.addEventListener('input', () => {
    const used = messageBytes(message.value);
    setField(messageField, { counter: `${used} / ${MESSAGE_MAX_BYTES} bytes`,
      problem: used > MESSAGE_MAX_BYTES ? `A message is at most ${MESSAGE_MAX_BYTES} bytes; shorten it to send it.` : '' });
  });
  const form = el('form', { class: 'planner-composer', on: { submit: (event) => { event.preventDefault(); on.send(message.value); } } },
    messageField, el('div', { class: 'ds-actions' }, send, stop));
  const controls = el('div', { class: 'planner-chat-head' });
  const transcript = el('ol', { class: 'planner-transcript' });
  const status = el('p', { class: 'planner-chat-status', role: 'status', 'aria-live': 'polite' });
  const node = panel({ title: 'Planning chat' }, el('p', { class: 'planner-note' }, AUTHORITY_NOTE), controls, transcript, status, form);
  return { node, controls, transcript, status, message, send, stop };
}

/**
 * Mount the chat of draft `draftId` into `container`. `api` is planner-client's chat calls.
 * @returns {{leave: () => void}}
 */
export function mountChat(container, { api, draftId, readUsage = async () => null }) {
  const state = { caps: null, choice: null, quota: null, turns: [], active: null, abort: null, closed: false };
  const view = chatPanel({ send: (text) => send(text), stop: () => stop() });
  container.append(view.node);

  const paintControls = () => {
    clear(view.controls);
    view.controls.append(...controlsNodes(state, {
      model: (value) => { const [provider, ...rest] = value.split('/'); state.choice = { ...state.choice, provider, model: rest.join('/') }; },
      effort: (value) => { state.choice = { ...state.choice, thinking: value }; },
    }));
    const off = !state.caps?.available;
    view.message.disabled = off;
    view.send.disabled = off || Boolean(state.active);
  };
  const paintTurns = () => {
    if (state.closed) return;
    clear(view.transcript);
    view.transcript.append(...state.turns.map((turn) => turnNodes(turn, { retry: (t) => send(t.message) })));
    const last = state.turns.at(-1);
    view.status.textContent = last ? announce(last) : '';
    view.stop.disabled = !state.active;
    view.send.disabled = !state.caps?.available || Boolean(state.active);
  };
  const update = (index, change) => {
    state.turns[index] = change(state.turns[index]);
    paintTurns();
  };

  async function send(text) {
    if (state.active || !state.caps?.available || !text.trim() || messageBytes(text) > MESSAGE_MAX_BYTES) return;
    const turn = newTurn(requestId(), text);
    state.turns.push(turn);
    const index = state.turns.length - 1;
    state.active = turn.request;
    view.message.value = '';
    paintTurns();
    state.abort = new AbortController();
    const result = await api.turn(draftId, { request: turn.request, message: text, ...state.choice },
      (event) => update(index, (t) => reduceTurn(t, event)), { signal: state.abort.signal });
    if (!result.ok) update(index, (t) => (t.status === 'sending' ? { ...t, status: 'failed', code: result.code, error: result.text } : interrupted(t, result.text)));
    else update(index, (t) => interrupted(t));
    state.active = null;
    state.abort = null;
    paintTurns();
  }

  async function stop() {
    if (!state.active) return;
    view.stop.disabled = true;
    await api.cancel(draftId, state.active);
  }

  (async () => {
    const caps = await api.chat();
    state.caps = caps.ok ? caps.body : { available: false, reason: caps.text };
    const first = state.caps.models?.find((m) => m.state === 'ready') ?? state.caps.models?.[0];
    if (first) state.choice = { provider: first.provider, model: first.model, thinking: first.effort };
    state.quota = quotaText(await readUsage());
    if (!state.closed) paintControls();
  })();
  paintTurns();
  return {
    leave() {
      state.closed = true;
      state.abort?.abort(); // the server cancels a turn whose stream goes away
    },
  };
}
