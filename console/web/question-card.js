// The question card (console-chat-first-stage-2 TASK-CST-001, design Decision 2). It replaces the
// worker-answer form: a blocked Lead's question stands open on its Wartet row and is pinned above that
// Lead's composer in its conversation. The pure model, the confirmation, the action fields and the
// per-answer idempotency keys stay in worker-answer.js, so the `ticket.answer` request is the one the
// form sent. A chip answers with one option, "Antworten…" opens a text field with the byte counter;
// only a confirmed tap posts. A receipt replaces the controls, a new question clears an unsent draft,
// and nothing here runs on a timer. Every card of one session shares one draft (createDraftStore), so
// text typed on Wartet appears in the conversation and back. Every string goes in as text (dom.js).
import { el, clear } from './dom.js';
import { button, field, notice, setBusy, setField, textarea } from './components.js';
import {
  ANSWER_ACTION, ANSWER_BYTES, REASON_TEXT, actionFields, answerModel, checkDraft, confirmation, outcomeText,
} from './worker-answer.js';
import { message as t } from './messages.js';

const bytes = (text) => new TextEncoder().encode(text).length;
const emptyDraft = (observation = null) => ({ observation, text: '', open: false, keys: new Map() });

/** One unsent draft per session, shared by every card of that session. */
export function createDraftStore() {
  const drafts = new Map();
  const listeners = new Map();
  return {
    get(name) {
      if (!drafts.has(name)) drafts.set(name, emptyDraft());
      return drafts.get(name);
    },
    /** Change the draft of `name` and tell the other cards of that session. */
    set(name, patch, from = null) {
      Object.assign(this.get(name), patch);
      for (const listener of listeners.get(name) ?? []) if (listener !== from) listener();
    },
    subscribe(name, listener) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(listener);
      return () => listeners.get(name)?.delete(listener);
    },
  };
}

/** The drafts of this page: the Wartet card and the pinned card read and write the same one. */
export const questionDrafts = createDraftStore();

/**
 * One question card for one session. `update(data)` paints a reading of
 * `GET /api/v1/sessions/<name>/question`; a new question clears the session's unsent draft.
 * @param {{name: string, run: (request: object) => Promise<object>, reload: () => void,
 *   randomUUID: () => string, drafts?: ReturnType<typeof createDraftStore>, idPrefix?: string}} options
 */
export function createQuestionCard({ name, run, reload, randomUUID, drafts = questionDrafts, idPrefix = 'question' }) {
  const id = `${idPrefix}-${name.replace(/[^A-Za-z0-9_-]/g, '-')}`;
  const node = el('section', { class: 'question-card', 'aria-labelledby': `${id}-title`, 'data-session': name });
  const text = textarea({ rows: 3, 'aria-label': t('answer.ownAnswer') });
  const textField = field({ id: `${id}-text`, label: t('answer.ownWords'), control: text, live: true, counter: t('answer.counter', { bytes: 0, max: ANSWER_BYTES }) });
  const send = button({ label: t('question.send'), variant: 'primary' });
  const opener = button({ label: t('question.answer'), variant: 'secondary', class: 'question-open' });
  const result = el('p', { class: 'inbox-note', role: 'status' });
  const completion = el('div', { class: 'inbox-answer-done' });
  let completed = null;
  let model = answerModel(null);
  let busy = false;
  const draft = () => drafts.get(name);

  const showCompletion = () => {
    clear(completion);
    if (completed) completion.append(notice({ kind: 'success', title: t('answer.sentTo', { name }) }, completed));
  };
  const counter = () => {
    const checked = checkDraft(model, { kind: 'free', text: text.value });
    setField(textField, { counter: t('answer.counter', { bytes: bytes(text.value), max: ANSWER_BYTES }), problem: !checked.ok && text.value ? checked.problem : '' });
  };
  const own = () => {
    if (text.value !== draft().text) text.value = draft().text;
    counter();
    paint();
  };
  const stop = drafts.subscribe(name, own);
  text.addEventListener('input', () => {
    if (completed) { completed = null; showCompletion(); }
    drafts.set(name, { text: text.value }, own);
    counter();
  });

  /** Confirm and post one answer; a failed call keeps its key so its retry is the same action. */
  async function answer(input, control) {
    const checked = checkDraft(model, input);
    if (!checked.ok) { result.textContent = checked.problem; return; }
    if (busy) return;
    const fields = actionFields(model, input);
    const keyOf = JSON.stringify(fields);
    const { keys } = draft();
    if (!keys.has(keyOf)) keys.set(keyOf, randomUUID().toLowerCase());
    busy = true;
    setBusy(control, true, t('answer.sending'));
    try {
      const ended = await run({ name: ANSWER_ACTION, fields, key: keys.get(keyOf), ...confirmation(model, checked.answer) });
      result.textContent = outcomeText(ended);
      if (ended?.state !== 'failed') keys.delete(keyOf);
      if (ended?.state === 'done') {
        completed = outcomeText(ended);
        result.textContent = '';
        if (input.kind === 'free') drafts.set(name, { text: '', open: false });
        showCompletion();
        reload();
      }
    } finally {
      busy = false;
      setBusy(control, false);
    }
  }
  send.addEventListener('click', () => answer({ kind: 'free', text: text.value }, send));
  opener.addEventListener('click', () => drafts.set(name, { open: !draft().open }));

  function paint() {
    clear(node);
    node.append(el('h4', { id: `${id}-title`, class: 'inbox-answer-title' }, t('question.heading', { name })));
    if (model.question?.text) node.append(el('blockquote', { class: 'inbox-answer-question' }, model.question.text));
    if (model.receipt) node.append(notice({ kind: model.receipt.kind, title: model.receipt.label }, model.receipt.text));
    if (model.answerable) {
      if (model.options.length) {
        node.append(el('div', { class: 'question-chips', role: 'group', 'aria-label': t('answer.chooseLegend') },
          ...model.options.map((option, index) => {
            const chipButton = button({ label: option, variant: 'secondary', class: 'question-chip', 'aria-label': t('question.chipLabel', { index: index + 1, option }) });
            chipButton.addEventListener('click', () => answer({ kind: 'option', option: index + 1 }, chipButton));
            return chipButton;
          })));
      }
      opener.setAttribute('aria-expanded', String(draft().open));
      node.append(opener);
      if (draft().open) node.append(textField, send);
    } else if (model.reason && !(model.receipt && model.reason === REASON_TEXT.no_question)) {
      node.append(el('p', { class: 'inbox-note' }, model.reason));
    }
    node.append(completion, result);
    if (model.discussion) {
      node.append(el('p', { class: 'inbox-note' }, el('a', { href: model.discussion }, t('answer.discuss')), t('answer.discussNote')));
    }
  }

  function update(data) {
    model = answerModel(data);
    const current = model.question?.observation ?? null;
    // A card's first paint and an unreadable reading say nothing about the question: the draft stays.
    if (data && data.reason !== 'unreadable' && current !== draft().observation) {
      drafts.set(name, emptyDraft(current), own);
      result.textContent = '';
    }
    if (text.value !== draft().text) text.value = draft().text;
    counter();
    paint();
  }

  update(null);
  return { node, update, model: () => model, stop };
}

const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const ANSWER_KIND = 'session-blocked';
export const CARD_LIMIT = 10;

/** The session a blocked Lead's attention row is about, or null. */
export function blockedSession(row) {
  if (row?.kind !== ANSWER_KIND || typeof row.key !== 'string') return null;
  const name = row.key.slice(ANSWER_KIND.length + 1);
  return SESSION_NAME.test(name) ? name : null;
}

/**
 * The question cards of one place (Wartet, or a conversation): one per blocked Lead, kept across
 * repaints. A card reads its question once, again when the row's observation time changes, and
 * after an answer; at most CARD_LIMIT are kept.
 * @param {{read: (name: string) => Promise<{data?: object, failure?: string}>, run: (request: object) => Promise<object>,
 *   randomUUID: () => string, drafts?: ReturnType<typeof createDraftStore>, idPrefix?: string}} deps
 */
export function createQuestionSlots({ read, run, randomUUID, drafts = questionDrafts, idPrefix = 'question' }) {
  const slots = new Map();
  const load = async (name, slot) => {
    const answer = await read(name);
    if (slots.get(name) !== slot) return;
    slot.card.update(answer?.data ?? { session: name, answerable: false, reason: 'unreadable' });
    slot.onRead?.(slot.card.model());
  };
  const drop = (name) => { slots.get(name)?.card.stop(); slots.delete(name); };
  return {
    /** The card of a `session-blocked` row; `onRead(model)` follows each reading. */
    nodeFor(row, onRead = null) {
      const name = blockedSession(row);
      if (!name) return null;
      let slot = slots.get(name);
      if (!slot) {
        if (slots.size >= CARD_LIMIT) drop(slots.keys().next().value);
        slot = { since: null };
        slot.card = createQuestionCard({ name, run, randomUUID, drafts, idPrefix, reload: () => load(name, slot) });
        slots.set(name, slot);
      }
      if (onRead) slot.onRead = onRead;
      if (slot.since !== (row.since ?? '')) {
        slot.since = row.since ?? '';
        load(name, slot);
      }
      return slot.card.node;
    },
    modelOf: (name) => slots.get(name)?.card.model() ?? null,
    size: () => slots.size,
    stop() { for (const name of [...slots.keys()]) drop(name); },
  };
}
