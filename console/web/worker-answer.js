// Answering one current worker question from the Inbox (console-product-workspace TASK-NCW-024, design 7).
// A Lead that signalled blocked gets typed controls: one of the options its question lists, or the
// owner's own answer. Deferring stays the report's own control. Before anything is sent the owner
// confirms the target (session and launch), the task, the question and the quoted answer; nogg checks
// all of them again at send and refuses a stale one, so a replacement worker never receives it. The
// receipt shows queued, received (started), unknown and resolved as separate states; an unknown one
// is never sent again. Planners, specialists, dialogs and agents without a verified transport are
// read-only. "Discuss in a new private draft" opens a new Planner chat and copies nothing into it.
// The model is pure; its card is question-card.js (console-chat-first-stage-2 TASK-CST-001).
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
