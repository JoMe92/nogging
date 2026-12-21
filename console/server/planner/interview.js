// The guided interview of one planning draft (console-product-workspace TASK-NCW-011, design §2).
// The interview is optional and lives beside the free chat, never instead of it: the owner may
// ignore it, answer a question, choose Decide later, or revise an answer at any time, and the chat
// goes on whatever the interview holds.
//
// One record per draft under `planner/owners/<owner>/interviews/<draft>.json`. It keeps:
//   - the view the owner works in: Explore, Design or Prepare, three reversible views on the same
//     draft (switching never drops a question or a decision);
//   - the project language the questions and decisions are written in;
//   - the questions. A question has a topic, a text, suggested answers with their tradeoffs, and a
//     state: open, deferred (Decide later), answered, or superseded by a later answer on the topic.
//
// Consent is explicit and only the owner gives it. An answer names the suggestion the owner picked
// or carries the owner's own text; nothing is ever answered by default, a suggestion is advice and
// a request that says it comes from a skill, the planner or a suggestion is refused (`advice_only`).
// Only one material question is open at a time; a deferred one stays an open question until the
// owner answers it. An answer that contradicts an earlier decision on the same topic is refused
// (`contradiction`, with that decision) until the owner says it supersedes it. Every change names
// the version it was made against, so two devices never overwrite each other silently.
import { OPAQUE_ID, STATE_VERSION, newId, readDoc, writeDoc } from './store.js';
import { cleanHidden } from '../../web/hidden-chars.js';
import { DEFAULT_LOCALE } from '../../web/messages.js';

export const MODES = Object.freeze(['explore', 'design', 'prepare']);
/** A new interview starts in the Console's language (TASK-CS2-011). */
export const DEFAULT_LANGUAGE = DEFAULT_LOCALE;
export const MAX_QUESTIONS = 100;
export const MAX_SUGGESTIONS = 4;
export const TEXT_MAX = 2000;
export const SHORT_MAX = 200;
/** Asking and revising stop once the record would pass this; the rest of the 64 KiB file limit
 * (store.js MAX_FILE_BYTES) is headroom for mode, language, skip and reopen (design Decision 5). */
export const GROWTH_LIMIT_BYTES = 48 * 1024;
/** Each question keeps only its latest few earlier answers. */
export const MAX_HISTORY = 5;
/** A BCP 47 language tag as far as the interview needs it: a language and optional subtags. */
const LANGUAGE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;
const TOPIC = /^[a-z0-9][a-z0-9-]{0,47}$/;
const SUGGESTION_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const ADVISORS = new Set(['skill', 'planner', 'suggestion', 'default', 'agent']);

/** A refusal of one interview request. */
export class InterviewRefused extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** Text in any script: printable, trimmed, at most `max` characters, or null when empty. */
export function cleanText(value, max = TEXT_MAX) {
  if (typeof value !== 'string') return null;
  const text = cleanHidden(value, { keepNewline: true, keepTab: true, replace: ' ' }).trim();
  if (!text) return null;
  return [...text].slice(0, max).join('');
}

function need(value, message) {
  if (value === null || value === undefined) throw new InterviewRefused(400, 'bad_request', message);
  return value;
}

/** The suggestions of a new question, checked: ids unique, every one with its tradeoffs. */
function suggestionsOf(list) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > MAX_SUGGESTIONS) throw new InterviewRefused(400, 'bad_request', `at most ${MAX_SUGGESTIONS} suggestions`);
  const seen = new Set();
  return list.map((s) => {
    const id = typeof s?.id === 'string' && SUGGESTION_ID.test(s.id) ? s.id : null;
    if (!id || seen.has(id)) throw new InterviewRefused(400, 'bad_request', 'a suggestion has a unique short id');
    seen.add(id);
    return {
      id,
      label: need(cleanText(s.label, SHORT_MAX), 'a suggestion has a label'),
      tradeoffs: need(cleanText(s.tradeoffs), 'a suggestion names its tradeoffs'),
    };
  });
}

/** The public shape of an interview: the record plus the decisions and the open questions. */
export function interviewView(doc) {
  const questions = doc.questions.map((q) => ({ ...q, suggestions: q.suggestions.map((s) => ({ ...s })), history: q.history.map((h) => ({ ...h })) }));
  return {
    draft: doc.id, version: doc.version, mode: doc.mode, language: doc.language, questions,
    current: questions.find((q) => q.status === 'open')?.id ?? null,
    decisions: questions.filter((q) => q.status === 'answered')
      .map((q) => ({ question: q.id, topic: q.topic, text: q.text, answer: q.answer.text, reason: q.answer.reason })),
    open_questions: questions.filter((q) => q.status === 'open' || q.status === 'deferred')
      .map((q) => ({ question: q.id, topic: q.topic, text: q.text, status: q.status })),
  };
}

/**
 * The interviews of one opened planner state. `drafts` proves the draft is the owner's.
 * @param {ReturnType<typeof import('./store.js').openPlannerState>} state
 * @param {{get: (owner: string, id: string) => object}} drafts
 * @param {{now?: () => number, language?: string}} [options]
 */
export function createInterviews(state, drafts, { now = Date.now, language = DEFAULT_LANGUAGE } = {}) {
  const docPath = (owner, id) => state.path('owners', owner, 'interviews', `${id}.json`);
  const stamp = () => new Date(now()).toISOString();

  function load(owner, id) {
    drafts.get(owner, id); // unknown_draft for another owner's draft or none
    const doc = readDoc(docPath(owner, id));
    if (doc && doc.id === id && doc.owner === owner) return doc;
    return { id, owner, version: 0, mode: 'explore', language: LANGUAGE.test(language) ? language : DEFAULT_LANGUAGE, questions: [] };
  }

  const sizeOf = (doc) => Buffer.byteLength(JSON.stringify({ v: STATE_VERSION, ...doc }), 'utf8');

  function change(owner, id, body, apply, { grows = false } = {}) {
    const doc = load(owner, id);
    if (ADVISORS.has(body?.source)) {
      throw new InterviewRefused(403, 'advice_only', 'a suggestion, skill or planner output is advice; only the owner changes the interview');
    }
    if (!Number.isInteger(body?.version)) throw new InterviewRefused(400, 'bad_request', 'a change names the interview version it was made against');
    if (body.version !== doc.version) {
      throw new InterviewRefused(409, 'stale_version', 'the interview changed on another device; reload it first', { interview: interviewView(doc) });
    }
    apply(doc);
    doc.version += 1;
    if (grows && sizeOf(doc) > GROWTH_LIMIT_BYTES) {
      throw new InterviewRefused(409, 'interview_full', 'the interview record is full: switch the mode, leave a question for later or reopen one, but ask, answer or revise no more');
    }
    state.ensure('owners', owner, 'interviews');
    writeDoc(docPath(owner, id), doc);
    return interviewView(doc);
  }

  function questionOf(doc, qid) {
    const q = typeof qid === 'string' && OPAQUE_ID.test(qid) ? doc.questions.find((x) => x.id === qid) : null;
    if (!q) throw new InterviewRefused(404, 'unknown_question', 'there is no such question in this interview');
    return q;
  }

  /** The owner's explicit answer: a picked suggestion or the owner's own text, never a default. */
  function answerOf(q, body) {
    const reason = body.reason === undefined ? null : cleanText(body.reason);
    if (body.choice !== undefined && body.text !== undefined) throw new InterviewRefused(400, 'bad_request', 'an answer is a choice or text, not both');
    if (body.choice !== undefined) {
      const picked = q.suggestions.find((s) => s.id === body.choice);
      if (!picked) throw new InterviewRefused(400, 'bad_request', 'that suggestion is not offered for this question');
      return { kind: 'choice', choice: picked.id, text: picked.label, reason, at: stamp() };
    }
    const text = cleanText(body.text);
    if (!text) throw new InterviewRefused(400, 'no_answer', 'an answer is a suggestion the owner picks or the owner\'s own text; nothing is answered by default');
    return { kind: 'custom', choice: null, text, reason, at: stamp() };
  }

  /** Keep `earlier` in the question's history, dropping all but the latest MAX_HISTORY. */
  function keep(q, earlier) {
    q.history.push(earlier);
    if (q.history.length > MAX_HISTORY) q.history.splice(0, q.history.length - MAX_HISTORY);
  }

  /** Record `answer` on `q`, refusing a contradiction with another decision unless it supersedes it. */
  function decide(doc, q, answer, supersede) {
    const clash = doc.questions.filter((o) => o !== q && o.status === 'answered' && o.topic === q.topic
      && o.answer.text.toLowerCase() !== answer.text.toLowerCase());
    if (clash.length && supersede !== true) {
      throw new InterviewRefused(409, 'contradiction', 'this answer contradicts an earlier decision; say that it supersedes it or revise that one',
        { conflicts: clash.map((o) => ({ question: o.id, text: o.text, answer: o.answer.text })) });
    }
    for (const o of clash) o.status = 'superseded';
    if (q.answer) keep(q, q.answer);
    q.answer = answer;
    q.status = 'answered';
  }

  return {
    get: (owner, id) => interviewView(load(owner, id)),

    /** Switch between Explore, Design and Prepare; questions and decisions stay as they are. */
    setMode: (owner, id, body) => change(owner, id, body, (doc) => {
      if (!MODES.includes(body.mode)) throw new InterviewRefused(400, 'bad_request', `a mode is one of ${MODES.join(', ')}`);
      doc.mode = body.mode;
    }),

    /** The project language the interview is written in. */
    setLanguage: (owner, id, body) => change(owner, id, body, (doc) => {
      if (typeof body.language !== 'string' || !LANGUAGE.test(body.language)) throw new InterviewRefused(400, 'bad_language', 'a language is a tag such as en, de or pt-BR');
      doc.language = body.language;
    }),

    /** Offer one material question; refused while another one waits for an answer. */
    ask: (owner, id, body) => change(owner, id, body, (doc) => {
      if (doc.questions.some((q) => q.status === 'open')) throw new InterviewRefused(409, 'question_open', 'one question at a time: answer the open one or choose Decide later');
      if (doc.questions.length >= MAX_QUESTIONS) throw new InterviewRefused(409, 'question_limit', `an interview holds at most ${MAX_QUESTIONS} questions`);
      const topic = typeof body.topic === 'string' && TOPIC.test(body.topic) ? body.topic : null;
      doc.questions.push({
        id: newId(),
        topic: need(topic, 'a topic is a short lower-case slug'),
        text: need(cleanText(body.text), 'a question has text'),
        suggestions: suggestionsOf(body.suggestions),
        status: 'open', answer: null, history: [], asked_at: stamp(),
      });
    }, { grows: true }),

    /** The owner answers a question, open or deferred. */
    answer: (owner, id, body) => change(owner, id, body, (doc) => {
      const q = questionOf(doc, body.question);
      if (q.status !== 'open' && q.status !== 'deferred') throw new InterviewRefused(409, 'already_answered', 'this question has an answer; revise it instead');
      decide(doc, q, answerOf(q, body), body.supersede);
    }, { grows: true }),

    /** Decide later: the question stays open and nothing is recorded for it. */
    skip: (owner, id, body) => change(owner, id, body, (doc) => {
      const q = questionOf(doc, body.question);
      if (q.status !== 'open') throw new InterviewRefused(409, 'not_open', 'only the open question can be left for later');
      q.status = 'deferred';
    }),

    /** Change an answer (the earlier one is kept in its history), or reopen the question. */
    revise: (owner, id, body) => change(owner, id, body, (doc) => {
      const q = questionOf(doc, body.question);
      if (q.status !== 'answered' && q.status !== 'superseded') throw new InterviewRefused(409, 'not_answered', 'only an answered question is revised');
      if (body.reopen === true) {
        if (doc.questions.some((o) => o.status === 'open')) throw new InterviewRefused(409, 'question_open', 'one question at a time: answer the open one or choose Decide later');
        keep(q, q.answer);
        q.answer = null;
        q.status = 'open';
        return;
      }
      decide(doc, q, answerOf(q, body), body.supersede);
    }, { grows: body?.reopen !== true }),
  };
}
