// The optional guided interview of one draft (console-product-workspace TASK-NCW-011, design §2).
// It sits in the planning chat, above the composer, and never replaces it: the owner can ignore it and keep
// talking. Explore, Design and Prepare are reversible views on the same draft. When no question
// is open the panel offers interview prompts; a question shows its suggested answers with their
// tradeoffs, a field for the owner's own answer and reason, and Decide later. Decisions can be
// revised or reopened; deferred questions stay listed as open questions. Nothing is preselected:
// an answer is always the owner's click or text, never a default or a suggestion.
import { el, clear } from '../dom.js';
import { message } from '../messages.js';
import { button, field, input, notice, select } from '../components.js';

export const MODES = Object.freeze([['explore', 'plannerInterview.explore'], ['design', 'plannerInterview.design'], ['prepare', 'plannerInterview.prepare']]);
export const LANGUAGES = Object.freeze([['en', 'plannerInterview.english'], ['de', 'plannerInterview.german']]);
/** Optional prompts, in the interview's language; the owner picks one or writes another. */
export const PROMPTS = Object.freeze({
  en: [['goal', 'What outcome should this feature achieve, and for whom?'],
    ['exclusions', 'What is explicitly out of scope?'],
    ['user-story', 'Which user story matters most?'],
    ['success', 'How will we know it works?']],
  de: [['goal', 'Welches Ergebnis soll das Feature erreichen, und für wen?'],
    ['exclusions', 'Was gehört ausdrücklich nicht dazu?'],
    ['user-story', 'Welche User Story ist am wichtigsten?'],
    ['success', 'Woran erkennen wir, dass es funktioniert?']],
});
export const ADVICE_NOTE = message('plannerInterview.advice');

/** The prompts for `language`, falling back to English for a language without its own. */
export function promptsFor(language) {
  return PROMPTS[String(language).split('-')[0]] ?? PROMPTS.en;
}

/** The current question: its suggestions with tradeoffs, your own answer, and Decide later. */
export function questionNodes(q, on) {
  const text = input({ name: 'answer', placeholder: message('plannerInterview.yourAnswer') });
  const reason = input({ name: 'reason', placeholder: message('plannerInterview.why') });
  const custom = el('form', { class: 'planner-interview-custom', on: { submit: (event) => { event.preventDefault(); on.answer(q, { text: text.value, reason: reason.value || undefined }); } } },
    field({ id: `answer-${q.id}`, label: message('plannerInterview.answerLabel'), control: text }),
    field({ id: `reason-${q.id}`, label: message('plannerInterview.reason'), control: reason }),
    el('div', { class: 'ds-actions' }, button({ label: message('plannerInterview.record'), type: 'submit' })));
  return el('section', { class: 'planner-interview-question', 'data-status': q.status },
    el('p', { class: 'planner-text' }, q.text),
    q.suggestions.length ? el('ul', { class: 'planner-interview-suggestions' }, ...q.suggestions.map((s) => el('li', null,
      button({ label: s.label, class: 'planner-chip', on: { click: () => on.answer(q, { choice: s.id, reason: reason.value || undefined }) } }),
      el('span', { class: 'planner-chat-meta' }, s.tradeoffs)))) : null,
    custom,
    q.status === 'open' ? el('div', { class: 'ds-actions' }, button({ label: message('plannerInterview.later'), variant: 'quiet', on: { click: () => on.skip(q) } })) : null);
}

/** The whole panel body for one interview view. */
export function interviewNodes({ interview, problem, conflict, answering }, on) {
  const iv = interview;
  const modes = el('div', { class: 'planner-interview-modes', role: 'group', 'aria-label': message('plannerInterview.view') },
    ...MODES.map(([mode, key]) => button({ label: message(key), variant: iv.mode === mode ? 'primary' : 'quiet', 'aria-pressed': String(iv.mode === mode), on: { click: () => on.mode(mode) } })));
  const language = field({ id: 'planner-interview-language', label: message('plannerInterview.language'),
    control: select({ name: 'language', value: iv.language, options: LANGUAGES.map(([value, key]) => ({ value, label: message(key) })), on: { change: (e) => on.language(e.target.value) } }) });
  const current = iv.questions.find((q) => q.id === (answering ?? iv.current));
  const nodes = [el('p', { class: 'planner-note' }, ADVICE_NOTE), el('div', { class: 'planner-chat-controls' }, modes, language)];
  if (problem) nodes.push(notice({ kind: 'warning', title: message('plannerInterview.notRecorded') }, el('p', null, problem)));
  if (conflict) {
    nodes.push(notice({ kind: 'warning', title: message('plannerInterview.contradiction') },
      el('ul', null, ...conflict.conflicts.map((c) => el('li', null, `${c.text} → ${c.answer}`))),
      el('div', { class: 'ds-actions' }, button({ label: message('plannerInterview.replace'), on: { click: () => on.supersede() } }))));
  }
  if (current) nodes.push(questionNodes(current, on));
  else if (!iv.current) {
    nodes.push(el('div', { class: 'planner-interview-prompts' }, el('p', null, message('plannerInterview.ask')),
      ...promptsFor(iv.language).map(([topic, text]) => button({ label: text, variant: 'quiet', class: 'planner-chip', on: { click: () => on.ask({ topic, text }) } }))));
  }
  const open = iv.questions.filter((q) => q.status === 'deferred' && q.id !== current?.id);
  if (open.length) {
    nodes.push(el('h3', null, message('plannerInterview.open')), el('ul', { class: 'planner-interview-list' }, ...open.map((q) => el('li', null,
      el('span', { class: 'planner-text' }, q.text), button({ label: message('plannerInterview.answerNow'), variant: 'quiet', on: { click: () => on.pick(q) } })))));
  }
  const decided = iv.questions.filter((q) => q.status === 'answered');
  if (decided.length) {
    nodes.push(el('h3', null, message('plannerInterview.decisions')), el('ul', { class: 'planner-interview-list' }, ...decided.map((q) => el('li', null,
      el('span', { class: 'planner-text' }, `${q.text} → ${q.answer.text}${q.answer.reason ? ` (${q.answer.reason})` : ''}`),
      button({ label: message('plannerInterview.revise'), variant: 'quiet', on: { click: () => on.reopen(q) } }),
      button({ label: message('plannerInterview.changeAnswer'), variant: 'quiet', on: { click: () => on.pick(q) } })))));
  }
  return nodes;
}

/**
 * Mount the interview of draft `draftId` into `container`. `api` is planner-client.
 * @returns {{leave: () => void, state: object}}
 */
export function mountInterview(container, { api, draftId }) {
  const state = { interview: null, problem: null, conflict: null, answering: null, closed: false, retry: null };
  const body = el('div', { class: 'planner-interview-body' });
  // In the chat, above the composer, its answers offered as chips (TASK-CFT-005).
  container.append(el('section', { class: 'planner-interview', 'aria-labelledby': 'planner-interview-title' },
    el('h3', { id: 'planner-interview-title', class: 'planner-interview-title' }, message('plannerInterview.panel')), body));

  const paint = () => {
    if (state.closed || !state.interview) return;
    clear(body);
    body.append(...interviewNodes(state, on));
  };
  async function act(action, fields) {
    const r = await api.interviewAction(draftId, action, { ...fields, version: state.interview.version });
    state.conflict = null;
    state.problem = null;
    if (r.ok) {
      state.interview = r.body.interview;
      state.answering = null;
    } else if (r.code === 'contradiction') {
      state.conflict = r.body;
      state.retry = () => act(action, { ...fields, supersede: true });
    } else {
      state.problem = r.text;
      if (r.body?.interview) state.interview = r.body.interview;
    }
    paint();
    return r;
  }
  const record = (q) => (q.status === 'answered' ? 'revise' : 'answer');
  const on = {
    mode: (mode) => act('mode', { mode }),
    language: (language) => act('language', { language }),
    ask: ({ topic, text }) => act('ask', { topic, text }),
    answer: (q, fields) => act(record(q), { question: q.id, ...fields }),
    skip: (q) => act('skip', { question: q.id }),
    reopen: (q) => act('revise', { question: q.id, reopen: true }),
    pick: (q) => { state.answering = q.id; paint(); },
    supersede: () => state.retry?.(),
  };

  (async () => {
    const r = await api.interview(draftId);
    if (state.closed) return;
    if (r.ok) state.interview = r.body.interview;
    else body.append(el('p', { class: 'planner-chat-meta' }, r.text));
    paint();
  })();
  return { leave() { state.closed = true; }, state };
}
