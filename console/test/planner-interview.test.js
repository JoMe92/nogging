// TASK-NCW-011: the guided interview beside the free chat. Small: language, Decide later, revise,
// contradictory answers and advice-only input, against the store. Medium: resume an interview and
// switch between Explore and Design through the routes on a real server on 127.0.0.1 port 0.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPlannerState } from '../server/planner/store.js';
import { createDrafts } from '../server/planner/drafts.js';
import { GROWTH_LIMIT_BYTES, InterviewRefused, MAX_HISTORY, createInterviews } from '../server/planner/interview.js';
import { createConsoleServer } from '../server/server.js';
import { csrfToken } from '../server/csrf.js';
import plannerRoute from '../server/routes/planner.js';
import interviewRoute, { interviewRoute as routeOf } from '../server/routes/planner-interview.js';

const NOW = Date.parse('2026-12-12T12:00:00Z');
const OWNER = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const cleanups = [];
after(() => {
  for (const fn of cleanups.splice(0)) fn();
});

function project() {
  const root = mkdtempSync(join(tmpdir(), 'nogg-interview-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  return { root, stateDir };
}

function setup(where = project(), options = {}) {
  const state = openPlannerState(where);
  const drafts = createDrafts(state, { now: () => NOW });
  const interviews = createInterviews(state, drafts, { now: () => NOW, ...options });
  const draft = drafts.create(OWNER, { title: 'Search plans' });
  return { where, state, drafts, interviews, draft: draft.id };
}

const STORAGE = {
  topic: 'storage', text: 'Where should drafts live?',
  suggestions: [
    { id: 'host', label: 'On the host', tradeoffs: 'Private, but one machine only' },
    { id: 'git', label: 'In Git', tradeoffs: 'Shared, but private text would leave the host' },
  ],
};
const refused = (code) => (e) => e instanceof InterviewRefused && e.code === code;

test('a new interview starts in Explore with no question, decision or default answer', () => {
  const { interviews, draft } = setup();
  const view = interviews.get(OWNER, draft);
  assert.equal(view.mode, 'explore');
  assert.equal(view.version, 0);
  assert.deepEqual([view.questions, view.decisions, view.open_questions, view.current], [[], [], [], null]);
  assert.throws(() => interviews.get(OTHER, draft), (e) => e.code === 'unknown_draft');
});

test('language: the interview keeps the project language and the owner\'s words in any script', () => {
  const { interviews, draft } = setup(undefined, { language: 'de' });
  let v = interviews.get(OWNER, draft);
  assert.equal(v.language, 'de');
  v = interviews.setLanguage(OWNER, draft, { language: 'pt-BR', version: v.version });
  assert.equal(v.language, 'pt-BR');
  assert.throws(() => interviews.setLanguage(OWNER, draft, { language: 'Portuguese!', version: v.version }), refused('bad_language'));
  v = interviews.ask(OWNER, draft, { topic: 'scope', text: 'Qual é o objetivo?', version: v.version });
  v = interviews.answer(OWNER, draft, { question: v.current, text: '検索だけ — nur Suche', reason: 'Weniger Risiko', version: v.version });
  assert.deepEqual(v.decisions.map((d) => [d.answer, d.reason]), [['検索だけ — nur Suche', 'Weniger Risiko']]);
});

test('Decide later keeps the question open, records nothing as consent, and the next question may follow', () => {
  const { interviews, draft } = setup();
  let v = interviews.ask(OWNER, draft, { ...STORAGE, version: 0 });
  const q = v.current;
  // One material question at a time.
  assert.throws(() => interviews.ask(OWNER, draft, { topic: 'scope', text: 'Who uses it?', version: v.version }), refused('question_open'));
  // No default counts as an answer: an answer without a choice or text is refused.
  assert.throws(() => interviews.answer(OWNER, draft, { question: q, version: v.version }), refused('no_answer'));
  v = interviews.skip(OWNER, draft, { question: q, version: v.version });
  assert.equal(v.questions[0].status, 'deferred');
  assert.equal(v.questions[0].answer, null);
  assert.deepEqual(v.decisions, []);
  assert.deepEqual(v.open_questions.map((o) => [o.question, o.status]), [[q, 'deferred']]);
  v = interviews.ask(OWNER, draft, { topic: 'scope', text: 'Who uses it?', version: v.version });
  assert.equal(v.open_questions.length, 2);
  // A deferred question is still answered later, by an explicit choice.
  v = interviews.answer(OWNER, draft, { question: q, choice: 'host', version: v.version });
  assert.deepEqual(v.decisions.map((d) => d.answer), ['On the host']);
});

test('advice only: a suggestion, skill or planner never answers, and a picked choice must be offered', () => {
  const { interviews, draft } = setup();
  const v = interviews.ask(OWNER, draft, { ...STORAGE, version: 0 });
  for (const source of ['skill', 'planner', 'suggestion', 'default']) {
    assert.throws(() => interviews.answer(OWNER, draft, { question: v.current, choice: 'host', source, version: v.version }), refused('advice_only'));
  }
  assert.throws(() => interviews.answer(OWNER, draft, { question: v.current, choice: 'cloud', version: v.version }), refused('bad_request'));
  assert.throws(() => interviews.answer(OWNER, draft, { question: v.current, choice: 'host', text: 'x', version: v.version }), refused('bad_request'));
  assert.throws(() => interviews.skip(OWNER, draft, { question: v.current, version: v.version + 5 }), refused('stale_version'));
  const after = interviews.get(OWNER, draft);
  assert.deepEqual([after.decisions, after.questions[0].status], [[], 'open']);
});

test('a suggestion names its tradeoffs; questions need a topic and text', () => {
  const { interviews, draft } = setup();
  assert.throws(() => interviews.ask(OWNER, draft, { ...STORAGE, suggestions: [{ id: 'a', label: 'A' }], version: 0 }), refused('bad_request'));
  assert.throws(() => interviews.ask(OWNER, draft, { ...STORAGE, suggestions: [STORAGE.suggestions[0], STORAGE.suggestions[0]], version: 0 }), refused('bad_request'));
  assert.throws(() => interviews.ask(OWNER, draft, { text: 'x', version: 0 }), refused('bad_request'));
});

test('revise: a new answer keeps the old one in history; reopen returns the question to open', () => {
  const { interviews, draft } = setup();
  let v = interviews.ask(OWNER, draft, { ...STORAGE, version: 0 });
  const q = v.current;
  v = interviews.answer(OWNER, draft, { question: q, choice: 'host', reason: 'privacy', version: v.version });
  assert.throws(() => interviews.answer(OWNER, draft, { question: q, choice: 'git', version: v.version }), refused('already_answered'));
  v = interviews.revise(OWNER, draft, { question: q, text: 'On the host, exported weekly', version: v.version });
  assert.deepEqual(v.questions[0].history.map((h) => h.text), ['On the host']);
  assert.equal(v.decisions[0].answer, 'On the host, exported weekly');
  v = interviews.revise(OWNER, draft, { question: q, reopen: true, version: v.version });
  assert.deepEqual([v.current, v.decisions.length, v.questions[0].history.length], [q, 0, 2]);
});

test('contradictory answers: refused with the earlier decision until the owner supersedes it', () => {
  const { interviews, draft } = setup();
  let v = interviews.ask(OWNER, draft, { ...STORAGE, version: 0 });
  const first = v.current;
  v = interviews.answer(OWNER, draft, { question: first, choice: 'host', version: v.version });
  v = interviews.ask(OWNER, draft, { ...STORAGE, text: 'Should drafts sync between devices through Git?', version: v.version });
  const second = v.current;
  let conflict;
  assert.throws(() => interviews.answer(OWNER, draft, { question: second, choice: 'git', version: v.version }), (e) => {
    conflict = e;
    return refused('contradiction')(e);
  });
  assert.deepEqual(conflict.extra.conflicts.map((c) => [c.question, c.answer]), [[first, 'On the host']]);
  // The same answer is no contradiction.
  const same = interviews.answer(OWNER, draft, { question: second, choice: 'host', version: v.version });
  assert.equal(same.decisions.length, 2);
  v = interviews.revise(OWNER, draft, { question: second, choice: 'git', supersede: true, version: same.version });
  assert.deepEqual(v.questions.map((q) => q.status), ['superseded', 'answered']);
  assert.deepEqual(v.decisions.map((d) => d.answer), ['In Git']);
});

test('TASK-SRF-005: a question keeps only its latest few revisions', () => {
  const { interviews, draft } = setup();
  let v = interviews.ask(OWNER, draft, { ...STORAGE, version: 0 });
  const q = v.current;
  v = interviews.answer(OWNER, draft, { question: q, text: 'answer 0', version: v.version });
  for (let i = 1; i <= 30; i += 1) {
    v = interviews.revise(OWNER, draft, { question: q, text: `answer ${i}`, version: v.version });
  }
  const history = v.questions[0].history;
  assert.equal(history.length, MAX_HISTORY);
  assert.deepEqual(history.map((h) => h.text), [25, 26, 27, 28, 29].map((i) => `answer ${i}`));
});

const LONG = 'x'.repeat(2000);

/** Ask long questions, each left for later, until the record refuses; the first one is answered. */
function fill(ask, answerFirst) {
  return (async () => {
    let r = await ask(0);
    const first = r.interview.questions[0].id;
    r = await answerFirst(first, r.interview.version);
    for (let i = 1; i < 100; i += 1) {
      const next = await ask(r.interview.version, i);
      if (next.error) return { full: next, view: r.interview, first };
      r = next;
    }
    throw new Error('the record never filled');
  })();
}

test('TASK-SRF-005: a full record refuses ask and revise with a code and stays byte-identical', async () => {
  const { where, interviews, draft } = setup();
  const attempt = (fn) => { try { return { interview: fn() }; } catch (e) { if (e instanceof InterviewRefused) return { error: e }; throw e; } };
  const ask = async (version, i = 0) => {
    const r = attempt(() => interviews.ask(OWNER, draft, { topic: `t${i}`, text: LONG, version }));
    if (r.error) return r;
    return { interview: interviews.skip(OWNER, draft, { question: r.interview.current, version: r.interview.version }) };
  };
  const { full, view, first } = await fill(ask, async (q, version) => ({ interview: interviews.answer(OWNER, draft, { question: q, text: 'short', version }) }));
  assert.equal(full.error.code, 'interview_full');
  assert.equal(full.error.status, 409);
  const file = join(where.stateDir, 'planner', 'owners', OWNER, 'interviews', `${draft}.json`);
  const before = readFileSync(file);
  assert.ok(before.length <= GROWTH_LIMIT_BYTES);
  assert.throws(() => interviews.revise(OWNER, draft, { question: first, text: LONG, reason: LONG, version: view.version }), refused('interview_full'));
  assert.deepEqual(readFileSync(file), before);
  // Answering a deferred question grows the record too: refused, nothing written.
  const deferred = view.questions[1].id;
  assert.throws(() => interviews.answer(OWNER, draft, { question: deferred, text: LONG, reason: LONG, version: view.version }), refused('interview_full'));
  assert.deepEqual(readFileSync(file), before);
  // Moving on still works.
  let v = interviews.setMode(OWNER, draft, { mode: 'prepare', version: view.version });
  v = interviews.revise(OWNER, draft, { question: first, reopen: true, version: v.version });
  v = interviews.skip(OWNER, draft, { question: first, version: v.version });
  assert.equal(v.mode, 'prepare');
});

// --- medium: the routes on a real server ---

const SECRET = Buffer.alloc(32, 7);

async function startServer(where) {
  const sessionCheck = {
    check: (req) => (req.headers['x-test-session']
      ? { ok: true, session: { id: String(req.headers['x-test-session']) } }
      : { ok: false, status: 401, code: 'login_required', message: 'log in' }),
  };
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck, routes: [plannerRoute, interviewRoute],
    deps: { stateDir: where.stateDir, root: where.root, secrets: { current: () => SECRET }, now: () => NOW },
  });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  return port;
}

function device(port, session) {
  let cookie = null;
  const origin = `http://127.0.0.1:${port}`;
  const call = async (method, path, body) => {
    const headers = { 'x-test-session': session };
    if (cookie) headers.cookie = cookie;
    if (method === 'POST') Object.assign(headers, { origin, 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, session) });
    const answer = await fetch(`${origin}${path}`, { method, headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined });
    const set = answer.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: answer.status, body: await answer.json() };
  };
  return {
    get: (path) => call('GET', path),
    post: (path, body) => call('POST', path, body),
    get cookie() { return cookie; },
    set cookie(value) { cookie = value; },
  };
}

test('route shape: only the interview paths of a draft', () => {
  assert.deepEqual(routeOf(`/api/v1/planner/drafts/${'c'.repeat(32)}/interview`), { id: 'c'.repeat(32), action: null });
  assert.deepEqual(routeOf(`/api/v1/planner/drafts/${'c'.repeat(32)}/interview/skip`), { id: 'c'.repeat(32), action: 'skip' });
  assert.equal(routeOf(`/api/v1/planner/drafts/${'c'.repeat(32)}/interview/approve`), null);
  assert.equal(routeOf('/api/v1/planner/drafts/../interview'), null);
});

test('routes: resume an interview after a restart and switch between Explore and Design', async () => {
  const where = project();
  let port = await startServer(where);
  const laptop = device(port, 'session-laptop');
  assert.equal((await laptop.post('/api/v1/planner/owner/enrol', {})).status, 201);
  const id = (await laptop.post('/api/v1/planner/drafts', { title: 'Plan search' })).body.draft.id;
  const base = `/api/v1/planner/drafts/${id}/interview`;

  let r = await laptop.post(`${base}/ask`, { ...STORAGE, version: 0 });
  assert.equal(r.status, 200);
  const q = r.body.interview.current;
  r = await laptop.post(`${base}/skip`, { question: q, version: r.body.interview.version });
  r = await laptop.post(`${base}/mode`, { mode: 'design', version: r.body.interview.version });
  assert.equal(r.body.interview.mode, 'design');
  // No CSRF token, no change; a login without an owner cookie sees nothing.
  const bare = await fetch(`http://127.0.0.1:${port}${base}/answer`, { method: 'POST', headers: { 'x-test-session': 'session-laptop', origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(bare.status, 403);
  assert.equal((await device(port, 'session-stranger').get(base)).body.error.code, 'owner_required');
  assert.equal((await laptop.get(`${base}/skip`)).status, 405);

  // The record is private on disk.
  assert.equal(statSync(join(where.stateDir, 'planner', 'owners')).mode & 0o077, 0);

  // A new server on the same state resumes the same interview: the deferred question is still open.
  port = await startServer(where);
  const again = device(port, 'session-laptop');
  again.cookie = laptop.cookie; // the browser keeps its owner key; a key of another port is accepted
  r = await again.get(base);
  const view = r.body.interview;
  assert.equal(view.mode, 'design');
  assert.deepEqual(view.open_questions.map((o) => [o.question, o.status]), [[q, 'deferred']]);
  assert.deepEqual(view.decisions, []);

  // Back to Explore: nothing is lost, and the deferred question is answered explicitly.
  r = await again.post(`${base}/mode`, { mode: 'explore', version: view.version });
  r = await again.post(`${base}/answer`, { question: q, choice: 'host', reason: 'Privacy first', version: r.body.interview.version });
  assert.deepEqual([r.body.interview.mode, r.body.interview.decisions[0].reason], ['explore', 'Privacy first']);
  r = await again.post(`${base}/answer`, { question: q, choice: 'host', source: 'skill', version: r.body.interview.version });
  assert.equal(r.body.error.code, 'advice_only');
});

test('TASK-SRF-005 routes: fill a record to the cap, then switch mode, skip and reopen', async () => {
  const where = project();
  const port = await startServer(where);
  const laptop = device(port, 'session-laptop');
  assert.equal((await laptop.post('/api/v1/planner/owner/enrol', {})).status, 201);
  const id = (await laptop.post('/api/v1/planner/drafts', { title: 'Plan search' })).body.draft.id;
  const base = `/api/v1/planner/drafts/${id}/interview`;
  const ask = async (version, i = 0) => {
    const r = await laptop.post(`${base}/ask`, { topic: `t${i}`, text: LONG, version });
    if (r.status !== 200) return { error: r };
    return (await laptop.post(`${base}/skip`, { question: r.body.interview.current, version: r.body.interview.version })).body;
  };
  const answer = async (q, version) => (await laptop.post(`${base}/answer`, { question: q, text: 'short', version })).body;
  const { full, view, first } = await fill(ask, answer);
  assert.deepEqual([full.error.status, full.error.body.error.code], [409, 'interview_full']);
  const r = await laptop.post(`${base}/revise`, { question: first, text: LONG, reason: LONG, version: view.version });
  assert.deepEqual([r.status, r.body.error.code], [409, 'interview_full']);
  const a = await laptop.post(`${base}/answer`, { question: view.questions[1].id, text: LONG, reason: LONG, version: view.version });
  assert.deepEqual([a.status, a.body.error.code], [409, 'interview_full']);
  let v = (await laptop.post(`${base}/mode`, { mode: 'design', version: view.version })).body.interview;
  assert.equal(v.mode, 'design');
  v = (await laptop.post(`${base}/revise`, { question: first, reopen: true, version: v.version })).body.interview;
  assert.equal(v.current, first);
  const s = await laptop.post(`${base}/skip`, { question: first, version: v.version });
  assert.equal(s.status, 200);
});

test('the interview contract: its example and a live view conform', () => {
  const schema = JSON.parse(readFileSync(new URL('../../schemas/console-api/v1/planner-interview.schema.json', import.meta.url), 'utf8'));
  const { interviews, draft } = setup();
  let v = interviews.ask(OWNER, draft, { ...STORAGE, version: 0 });
  v = interviews.answer(OWNER, draft, { question: v.current, choice: 'host', version: v.version });
  for (const value of [...schema.$defs.interview.examples, v]) {
    const keys = Object.keys(schema.$defs.interview.properties).sort();
    assert.deepEqual(Object.keys(value).sort(), keys);
    for (const q of value.questions) assert.deepEqual(Object.keys(q).sort(), [...schema.$defs.question.required].sort());
  }
});

// --- the panel on the fake document, against the real store ---

test('the panel: nothing is preselected, Decide later keeps the question open and the view switch keeps it', async () => {
  const { find, findAll, textOf } = await import('./helpers/fake-dom.js');
  const { mountInterview } = await import('../web/views/planner-interview-panel.js');
  const { interviews, draft } = setup(undefined, { language: 'en' });
  const calls = [];
  const wrap = (fn) => { try { return { ok: true, body: { interview: fn() } }; } catch (e) { return { ok: false, code: e.code, text: e.message, body: { error: { code: e.code }, ...e.extra } }; } };
  const methods = { mode: 'setMode', language: 'setLanguage', ask: 'ask', answer: 'answer', skip: 'skip', revise: 'revise' };
  const api = {
    interview: async (id) => wrap(() => interviews.get(OWNER, id)),
    interviewAction: async (id, action, fields) => { calls.push([action, fields]); return wrap(() => interviews[methods[action]](OWNER, id, fields)); },
  };
  const host = document.createElement('div');
  const mounted = mountInterview(host, { api, draftId: draft });
  await new Promise((r) => setTimeout(r, 5));
  const click = (label) => find(host, (n) => n.tag === 'button' && textOf(n) === label).listeners.click.forEach((fn) => fn());
  const settle = () => new Promise((r) => setTimeout(r, 5));

  click('What is explicitly out of scope?');
  await settle();
  assert.equal(calls.length, 1, 'picking a prompt asks a question and answers nothing');
  assert.deepEqual(mounted.state.interview.decisions, []);
  click('Später entscheiden');
  await settle();
  assert.deepEqual(mounted.state.interview.open_questions.map((o) => o.status), ['deferred']);
  assert.match(textOf(host), /Offene Fragen/);
  // The chat goes on: the panel never touches a turn, and the next prompt is offered again.
  assert.ok(findAll(host, (n) => n.tag === 'button' && textOf(n) === 'What outcome should this feature achieve, and for whom?').length);
  click('Entwerfen');
  await settle();
  assert.equal(mounted.state.interview.mode, 'design');
  assert.equal(mounted.state.interview.open_questions.length, 1, 'switching the view keeps the open question');
  mounted.leave();
});

// TASK-CS2-011: a new interview starts in the Console's language, not in English.
test('a new interview starts in the Console language', async () => {
  const { DEFAULT_LOCALE } = await import('../web/messages.js');
  const { interviews, draft } = setup();
  assert.equal(DEFAULT_LOCALE, 'de');
  assert.equal(interviews.get(OWNER, draft).language, DEFAULT_LOCALE);
});
