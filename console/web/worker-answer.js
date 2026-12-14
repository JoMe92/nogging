// Answering one current worker question from the Inbox (console-product-workspace TASK-NCW-024, design 7).
// A Lead that signalled blocked gets typed controls: one of the options its question lists, or the
// owner's own answer. Deferring stays the report's own control. Before anything is sent the owner
// confirms the target (session and launch), the task, the question and the quoted answer; nogg checks
// all of them again at send and refuses a stale one, so a replacement worker never receives it. The
// receipt shows queued, received (started), unknown and resolved as separate states; an unknown one
// is never sent again. Planners, specialists, dialogs and agents without a verified transport are
// read-only. "Discuss in a new private draft" opens a new Planner chat and copies nothing into it.
// The model is pure; the panel is one node that keeps its own text across repaints of the Inbox.
import { el, clear } from './dom.js';
import { button, field, notice, setBusy, setField, textarea } from './components.js';

export const ANSWER_BYTES = 4096;
export const ANSWER_ACTION = 'ticket.answer';
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/u;

export const REASON_TEXT = Object.freeze({
  ended: 'The session has ended. Nothing is sent from here, and a replacement worker receives nothing it did not ask.',
  not_lead: 'Only a Lead\'s question is answered here. A planner or a specialist is answered in its own session.',
  no_bead: 'This session holds no Bead, so an answer has no task to belong to.',
  unsupported_agent: 'This agent has no verified way to take an answer. Answer it at its terminal.',
  dialog_question: 'This is a dialog of the agent, such as a permission prompt. The Console never types into a dialog: answer it at the terminal.',
  no_question: 'There is no open question right now.',
  unreadable: 'The question could not be read just now, so nothing can be sent. The Inbox tries again with its next reading.',
});

export const RECEIPT_TEXT = Object.freeze({
  queued: { label: 'Queued', text: 'The worker has the answer and runs it after its current turn.', kind: 'info' },
  started: { label: 'Received', text: 'The worker took the answer and started a turn. The question is not resolved yet.', kind: 'info' },
  unknown: { label: 'Delivery unknown', text: 'The transport did not confirm the answer. It is never sent again: read the session\'s output to see whether it arrived.', kind: 'warning' },
  resolved: { label: 'Resolved', text: 'The worker moved on after the answer: its question is no longer open.', kind: 'success' },
});

const bytes = (text) => new TextEncoder().encode(text).length;

/** What the panel shows for one reading of `GET /api/v1/sessions/<name>/question`. */
export function answerModel(data) {
  const question = data?.question ?? null;
  const receipt = data?.receipt && Object.hasOwn(RECEIPT_TEXT, data.receipt.state) ? data.receipt : null;
  const answered = receipt !== null && question !== null && receipt.observation === question.observation;
  return {
    session: data?.session ?? '',
    instance: data?.instance ?? '',
    bead: data?.bead ?? null,
    task: data?.task ?? null,
    question,
    options: Array.isArray(question?.options) ? question.options.slice(0, 4) : [],
    // One answer per question: once this question has a receipt, the controls are gone.
    answerable: data?.answerable === true && !answered,
    reason: data?.answerable === true ? null : (REASON_TEXT[data?.reason] ?? REASON_TEXT.no_question),
    receipt: receipt ? { ...RECEIPT_TEXT[receipt.state], state: receipt.state, at: receipt.updated_at ?? receipt.attempted_at } : null,
    discussion: data?.discussion?.href === '#/planner' ? '#/planner' : null,
  };
}

/** The answer a draft makes, or the problem that stops it. */
export function checkDraft(model, draft) {
  if (draft.kind === 'option') {
    const index = Number(draft.option);
    if (!Number.isInteger(index) || index < 1 || index > model.options.length) return { ok: false, problem: 'Choose one of the options.' };
    return { ok: true, answer: `Option ${index}: ${model.options[index - 1]}` };
  }
  const text = String(draft.text ?? '');
  if (!text.trim()) return { ok: false, problem: 'Write an answer, or choose an option.' };
  if (bytes(text) > ANSWER_BYTES) return { ok: false, problem: `An answer holds at most ${ANSWER_BYTES} bytes; this one has ${bytes(text)}.` };
  if (HIDDEN.test(text)) return { ok: false, problem: 'The answer holds a control or invisible character. Retype it.' };
  return { ok: true, answer: text.trim() };
}

/** The lines the confirmation shows: target, launch, task, question and the quoted answer. */
export function confirmation(model, answer) {
  return {
    title: 'Answer this worker\'s question',
    lines: [
      `Worker: ${model.session} (launch ${model.instance})`,
      `Task: ${model.task ?? 'not known'} on ${model.bead}`,
      `Question (${model.question?.asked_at ?? 'time unknown'}): ${model.question?.text || '(no text)'}`,
      `Your answer: “${answer}”`,
      'It goes to this launch of this worker only, once. If its question has changed by then, nothing is sent.',
    ],
    ask: 'Send this answer now?',
  };
}

/** The action's fields: the target as read and the answer as chosen. */
export function actionFields(model, draft) {
  const target = { session: model.session, instance: model.instance, bead: model.bead, observation: model.question?.observation };
  return draft.kind === 'option' ? { ...target, kind: 'option', option: Number(draft.option) } : { ...target, kind: 'free', text: String(draft.text).trim() };
}

/** The sentence after an ended action. */
export function outcomeText(ended) {
  if (ended?.state === 'cancelled') return 'Nothing was sent.';
  if (ended?.state === 'done') return ended.message || 'The answer was handed to the worker.';
  if (ended?.code === 'stale') return 'Nothing was sent: the question or the worker changed. Read it again before answering.';
  if (ended?.code === 'already_answered') return 'Nothing was sent: this question already has another answer.';
  return `Nothing was sent: ${ended?.message || ended?.code || 'the Console did not answer'}.`;
}

/**
 * One answer panel for one session. `update(data)` paints a new reading and keeps an unsent draft
 * while the question stays the same; a new question clears it (it needs a new review).
 * A retry of the same answer to the same question reuses its idempotency key.
 * @param {{name: string, run: (request: object) => Promise<object>, reload: () => void,
 *   randomUUID: () => string, idPrefix?: string}} options
 */
export function createAnswerPanel({ name, run, reload, randomUUID, idPrefix = 'answer' }) {
  const id = `${idPrefix}-${name.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  const node = el('section', { class: 'inbox-answer', 'aria-labelledby': `${id}-title`, 'data-session': name });
  const text = textarea({ rows: 3, 'aria-label': 'Your own answer' });
  const textField = field({ id: `${id}-text`, label: 'Or answer in your own words', control: text, live: true, counter: `0 / ${ANSWER_BYTES} bytes` });
  const send = button({ label: 'Review and send answer', variant: 'primary' });
  const result = el('p', { class: 'inbox-note', role: 'status' });
  // The completion of a sent answer (TASK-CUX-007): it names this session and stays when the reading
  // that follows shows the question resolved, until the owner starts another answer here.
  const completion = el('div', { class: 'inbox-answer-done' });
  let completed = null;
  const showCompletion = () => {
    clear(completion);
    if (completed) completion.append(notice({ kind: 'success', title: `Answer sent to ${name}` }, completed));
  };
  let model = answerModel(null);
  let observation = null;
  let draft = { kind: 'free', option: null, text: '' };
  const keys = new Map();

  const sync = () => {
    draft.text = text.value;
    const checked = draft.kind === 'free' ? checkDraft(model, draft) : null;
    setField(textField, { counter: `${bytes(text.value)} / ${ANSWER_BYTES} bytes`, problem: checked && !checked.ok && text.value ? checked.problem : '' });
  };
  text.addEventListener('input', () => {
    if (text.value) draft.kind = 'free';
    if (completed) { completed = null; showCompletion(); }
    sync();
  });
  send.addEventListener('click', async () => {
    sync();
    const checked = checkDraft(model, draft);
    if (!checked.ok) {
      result.textContent = checked.problem;
      return;
    }
    const fields = actionFields(model, draft);
    const keyOf = JSON.stringify(fields);
    if (!keys.has(keyOf)) keys.set(keyOf, randomUUID().toLowerCase());
    setBusy(send, true, 'Sending…');
    try {
      const ended = await run({ name: ANSWER_ACTION, fields, key: keys.get(keyOf), ...confirmation(model, checked.answer) });
      result.textContent = outcomeText(ended);
      // A failed call may have reached nogg: its retry is the same action, which nogg reconciles.
      // Anything else sent nothing, so the next click is a new action.
      if (ended?.state !== 'failed') keys.delete(keyOf);
      if (ended?.state === 'done') {
        completed = outcomeText(ended);
        result.textContent = '';
        showCompletion();
        reload();
      }
    } finally {
      setBusy(send, false);
    }
  });

  const optionList = () => el('fieldset', { class: 'inbox-answer-options' },
    el('legend', null, 'Choose an option'),
    ...model.options.map((option, index) => {
      const radio = el('input', { type: 'radio', name: `${id}-option`, value: String(index + 1), id: `${id}-o${index + 1}`,
        checked: draft.kind === 'option' && Number(draft.option) === index + 1 });
      radio.addEventListener('change', () => {
        draft = { ...draft, kind: 'option', option: index + 1 };
        result.textContent = '';
        if (completed) { completed = null; showCompletion(); }
      });
      return el('div', { class: 'inbox-answer-option' }, radio, ' ', el('label', { for: `${id}-o${index + 1}` }, option));
    }));

  function update(data) {
    model = answerModel(data);
    const current = model.question?.observation ?? null;
    if (current !== observation) {
      draft = { kind: 'free', option: null, text: '' };
      text.value = '';
      result.textContent = '';
      observation = current;
    }
    clear(node);
    node.append(el('h4', { id: `${id}-title`, class: 'inbox-answer-title' }, 'Answer the worker'));
    if (model.question?.text) node.append(el('blockquote', { class: 'inbox-answer-question' }, model.question.text));
    if (model.receipt) {
      node.append(notice({ kind: model.receipt.kind, title: model.receipt.label }, model.receipt.text));
    }
    if (model.answerable) {
      if (model.options.length) node.append(optionList());
      node.append(textField, send);
      sync();
    } else if (model.reason && !(model.receipt && model.reason === REASON_TEXT.no_question)) {
      node.append(el('p', { class: 'inbox-note' }, model.reason));
    }
    node.append(completion, result);
    if (model.discussion) {
      node.append(el('p', { class: 'inbox-note' }, el('a', { href: model.discussion }, 'Discuss this in a new private draft'),
        ' — a new Planner chat. Nothing from this question is copied into it.'));
    }
  }

  update(null);
  return { node, update, model: () => model };
}

const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const ANSWER_KIND = 'session-blocked';
export const PANEL_LIMIT = 10;

/**
 * The answer panels of one Inbox page: one per blocked Lead report, kept across repaints so an
 * unsent draft survives a new reading of the list. A panel reads its question once, again when the
 * report's observation time changes, and after an answer; at most PANEL_LIMIT are kept.
 * @param {{read: (name: string) => Promise<{data?: object, failure?: string}>, run: (request: object) => Promise<object>,
 *   randomUUID: () => string}} deps
 */
export function createAnswerSlots({ read, run, randomUUID }) {
  const slots = new Map();
  const load = async (name, slot) => {
    const answer = await read(name);
    if (slots.get(name) !== slot) return;
    slot.panel.update(answer?.data ?? { session: name, answerable: false, reason: 'unreadable' });
  };
  return {
    nodeFor(row) {
      if (row?.kind !== ANSWER_KIND || typeof row.key !== 'string') return null;
      const name = row.key.slice(ANSWER_KIND.length + 1);
      if (!SESSION_NAME.test(name)) return null;
      let slot = slots.get(name);
      if (!slot) {
        if (slots.size >= PANEL_LIMIT) slots.delete(slots.keys().next().value);
        slot = { since: null };
        slot.panel = createAnswerPanel({ name, run, randomUUID, reload: () => load(name, slot) });
        slots.set(name, slot);
      }
      if (slot.since !== (row.since ?? '')) {
        slot.since = row.since ?? '';
        load(name, slot);
      }
      return slot.panel.node;
    },
    size: () => slots.size,
  };
}

/** One reading of a session's question: `{data}`, or `{failure}` with the reason; never throws. */
export async function readQuestion(name, fetchFn) {
  try {
    const response = await fetchFn(`/api/v1/sessions/${encodeURIComponent(name)}/question`,
      { headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' });
    const body = await response.json().catch(() => null);
    if (response.ok && body?.data) return { data: body.data };
    return { failure: body?.error?.code ?? `status_${response.status}` };
  } catch {
    return { failure: 'unreachable' };
  }
}
