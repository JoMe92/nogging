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
import { hasHidden } from './hidden-chars.js';
import { message as t } from './messages.js';

export const ANSWER_BYTES = 4096;
export const ANSWER_ACTION = 'ticket.answer';

export const REASON_TEXT = Object.freeze({
  ended: t('answer.reason.ended'),
  not_lead: t('answer.reason.not_lead'),
  no_bead: t('answer.reason.no_bead'),
  unsupported_agent: t('answer.reason.unsupported_agent'),
  dialog_question: t('answer.reason.dialog_question'),
  no_question: t('answer.reason.no_question'),
  unreadable: t('answer.reason.unreadable'),
});

export const RECEIPT_TEXT = Object.freeze({
  queued: { label: t('answer.receipt.queued'), text: t('answer.receipt.queuedText'), kind: 'info' },
  started: { label: t('answer.receipt.started'), text: t('answer.receipt.startedText'), kind: 'info' },
  unknown: { label: t('answer.receipt.unknown'), text: t('answer.receipt.unknownText'), kind: 'warning' },
  resolved: { label: t('answer.receipt.resolved'), text: t('answer.receipt.resolvedText'), kind: 'success' },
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
    if (!Number.isInteger(index) || index < 1 || index > model.options.length) return { ok: false, problem: t('answer.chooseOption') };
    return { ok: true, answer: `Option ${index}: ${model.options[index - 1]}` };
  }
  const text = String(draft.text ?? '');
  if (!text.trim()) return { ok: false, problem: t('answer.writeOrChoose') };
  if (bytes(text) > ANSWER_BYTES) return { ok: false, problem: t('answer.tooLong', { max: ANSWER_BYTES, bytes: bytes(text) }) };
  if (hasHidden(text, { keepNewline: true, keepTab: true })) return { ok: false, problem: t('answer.hidden') };
  return { ok: true, answer: text.trim() };
}

/** The lines the confirmation shows: target, launch, task, question and the quoted answer. */
export function confirmation(model, answer) {
  return {
    title: t('answer.confirmTitle'),
    lines: [
      t('answer.confirmWorker', { session: model.session, instance: model.instance }),
      t('answer.confirmTask', { task: model.task ?? t('answer.notKnown'), bead: model.bead }),
      t('answer.confirmQuestion', { at: model.question?.asked_at ?? t('answer.timeUnknown'), text: model.question?.text || t('answer.noText') }),
      t('answer.confirmAnswer', { answer }),
      t('answer.confirmOnce'),
    ],
    ask: t('answer.confirmAsk'),
  };
}

/** The action's fields: the target as read and the answer as chosen. */
export function actionFields(model, draft) {
  const target = { session: model.session, instance: model.instance, bead: model.bead, observation: model.question?.observation };
  return draft.kind === 'option' ? { ...target, kind: 'option', option: Number(draft.option) } : { ...target, kind: 'free', text: String(draft.text).trim() };
}

/** The sentence after an ended action. */
export function outcomeText(ended) {
  if (ended?.state === 'cancelled') return t('answer.cancelled');
  if (ended?.state === 'done') return ended.message || t('answer.done');
  if (ended?.code === 'stale') return t('answer.stale');
  if (ended?.code === 'already_answered') return t('answer.alreadyAnswered');
  return t('answer.failed', { reason: ended?.message || ended?.code || t('answer.noReply') });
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
  const text = textarea({ rows: 3, 'aria-label': t('answer.ownAnswer') });
  const textField = field({ id: `${id}-text`, label: t('answer.ownWords'), control: text, live: true, counter: t('answer.counter', { bytes: 0, max: ANSWER_BYTES }) });
  const send = button({ label: t('answer.review'), variant: 'primary' });
  const result = el('p', { class: 'inbox-note', role: 'status' });
  // The completion of a sent answer (TASK-CUX-007): it names this session and stays when the reading
  // that follows shows the question resolved, until the owner starts another answer here.
  const completion = el('div', { class: 'inbox-answer-done' });
  let completed = null;
  const showCompletion = () => {
    clear(completion);
    if (completed) completion.append(notice({ kind: 'success', title: t('answer.sentTo', { name }) }, completed));
  };
  let model = answerModel(null);
  let observation = null;
  let draft = { kind: 'free', option: null, text: '' };
  const keys = new Map();

  const sync = () => {
    draft.text = text.value;
    const checked = draft.kind === 'free' ? checkDraft(model, draft) : null;
    setField(textField, { counter: t('answer.counter', { bytes: bytes(text.value), max: ANSWER_BYTES }), problem: checked && !checked.ok && text.value ? checked.problem : '' });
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
    setBusy(send, true, t('answer.sending'));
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
    el('legend', null, t('answer.chooseLegend')),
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
    node.append(el('h4', { id: `${id}-title`, class: 'inbox-answer-title' }, t('answer.heading')));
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
      node.append(el('p', { class: 'inbox-note' }, el('a', { href: model.discussion }, t('answer.discuss')),
        t('answer.discussNote')));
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
