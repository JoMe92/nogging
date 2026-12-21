// TASK-NCW-024: answering one current worker question. Small: the action's body rule (target,
// option and text limits), the read route, the panel's model (role restrictions, read-only targets,
// receipt states, the quoted confirmation) and the panel itself. Medium: the handler with a stub
// nogg (the grant carries the answer, the command line does not), a refusal, and a retry that reuses
// its idempotency key. nogg's own decisions are in scripts/console-decision.test.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { find, findAll, textOf } from './helpers/fake-dom.js';
import { ANSWER_LIMITS, ANSWER_SLOT, createActions, parseActionBody, stateAudit } from '../server/actions.js';
import { answerHandler, answerMessage } from '../server/actions/answer.js';
import { grantsDir } from '../server/grants.js';
import { TICKET_VERBS } from '../server/nogg-client.js';
import sessionRoute from '../server/routes/session.js';
import {
  ANSWER_ACTION, REASON_TEXT, actionFields, answerModel, checkDraft, confirmation, outcomeText,
} from '../web/worker-answer.js';
import { CARD_LIMIT, createDraftStore, createQuestionCard, createQuestionSlots } from '../web/question-card.js';

const KEY = '0f8fad5b-d9cb-469f-a165-70867728950e';
const NOW = Date.parse('2026-12-12T12:00:00Z');
const TARGET = { session: 'sf-lead-a', instance: '0123456789abcdef', bead: 'SPEC-ab12', observation: '0123456789abcdef01234567' };
const body = (doc) => Buffer.from(JSON.stringify({ idempotency_key: KEY, ...doc }));
const reading = (fields = {}) => ({
  ...TARGET, role: 'lead', agent: 'claude', task: 'TASK-NCW-024', answerable: true, reason: null, receipt: null,
  question: { observation: TARGET.observation, kind: 'blocked', notification: null, asked_at: '2026-12-12T11:55:00+00:00',
    text: 'Which store? 1. SQLite 2. JSON files', options: ['SQLite', 'JSON files'] },
  limits: { answer_bytes: 4096, options: 4 }, discussion: { href: '#/planner', label: 'Discuss this in a new private draft' },
  ...fields,
});

// ---- small ----

test('the answer action takes only a whole target and one bounded answer', () => {
  assert.ok(TICKET_VERBS.includes('answer'));
  const ok = parseActionBody(body({ ...TARGET, kind: 'option', option: 2 }), ANSWER_ACTION);
  assert.equal(ok.ok, true);
  assert.equal(ok.ticket, ANSWER_SLOT, 'one answer runs at a time');
  assert.deepEqual(ok.params, { ...TARGET, kind: 'option', option: 2 });
  const text = 'a'.repeat(ANSWER_LIMITS.textBytes);
  assert.equal(parseActionBody(body({ ...TARGET, kind: 'free', text }), ANSWER_ACTION).ok, true, 'exactly at the limit');
  for (const bad of [
    { ...TARGET, kind: 'free', text: `${text}a` }, { ...TARGET, kind: 'free', text: 'ä'.repeat(ANSWER_LIMITS.textBytes / 2 + 1) },
    { ...TARGET, kind: 'free', text: '   ' }, { ...TARGET, kind: 'free', text: 'a‮b' }, { ...TARGET, kind: 'free', text: 'a\x1bb' },
    { ...TARGET, kind: 'option', option: 0 }, { ...TARGET, kind: 'option', option: 5 }, { ...TARGET, kind: 'option', option: '1' },
    { ...TARGET, kind: 'option' }, { ...TARGET, kind: 'keys', option: 1 }, { ...TARGET, instance: 'x', kind: 'option', option: 1 },
    { ...TARGET, session: '-rf', kind: 'option', option: 1 }, { ...TARGET, observation: 'abc', kind: 'option', option: 1 },
    { session: TARGET.session, kind: 'option', option: 1 }, { ...TARGET, kind: 'option', option: 1, ticket: 'SPEC-ab12' },
    { ...TARGET, kind: 'option', option: 1, command: 'ls' },
  ]) {
    assert.equal(parseActionBody(body(bad), ANSWER_ACTION).ok, false, JSON.stringify(bad).slice(0, 120));
  }
});

test('the read route answers GET for one session\'s question and sends nothing', () => {
  assert.deepEqual(sessionRoute.match('/api/v1/sessions/sf-lead-a/question'), { name: 'sf-lead-a', output: false, question: true });
  assert.deepEqual(sessionRoute.match('/api/v1/sessions/sf-lead-a'), { name: 'sf-lead-a', output: false });
  assert.equal(sessionRoute.match('/api/v1/sessions/sf-lead-a/question/x'), null);
  assert.equal(sessionRoute.match('/api/v1/sessions/-x/question'), null);
  assert.deepEqual(sessionRoute.methods, ['GET', 'HEAD']);
});

test('the model keeps unsupported targets and roles read-only', () => {
  assert.equal(answerModel(reading()).answerable, true);
  for (const reason of ['ended', 'not_lead', 'no_bead', 'unsupported_agent', 'dialog_question', 'no_question']) {
    const model = answerModel(reading({ answerable: false, reason }));
    assert.equal(model.answerable, false, reason);
    assert.ok(model.reason, reason);
  }
  assert.notEqual(REASON_TEXT.dialog_question, REASON_TEXT.unsupported_agent);
  assert.equal(answerModel(reading({ answerable: false, reason: 'whatever' })).reason, REASON_TEXT.no_question);
  assert.equal(answerModel(null).answerable, false);
  assert.equal(answerModel(reading({ discussion: { href: 'https://evil.example' } })).discussion, null);
});

test('each receipt state has its own words, and an answered question shows no controls', () => {
  const labels = {};
  for (const state of ['queued', 'started', 'unknown', 'resolved']) {
    const model = answerModel(reading({ receipt: { state, observation: TARGET.observation, updated_at: '2026-12-12T11:58:00Z' } }));
    labels[state] = model.receipt.label;
    assert.equal(model.answerable, false, `${state}: one answer per question`);
  }
  assert.deepEqual(labels, { queued: 'In der Warteschlange', started: 'Empfangen', unknown: 'Zustellung unbekannt', resolved: 'Geklärt' });
  assert.equal(answerModel(reading({ receipt: { state: 'sent' } })).receipt, null, 'an unknown state is not shown as one');
  const older = answerModel(reading({ receipt: { state: 'resolved', observation: 'f'.repeat(24) } }));
  assert.equal(older.answerable, true, 'an earlier answered question does not block a new one');
  assert.match(answerModel(reading({ receipt: { state: 'unknown', observation: TARGET.observation } })).receipt.text, /nie erneut gesendet/);
});

test('a draft is checked, confirmed with the target and the quoted answer, and becomes the action fields', () => {
  const model = answerModel(reading());
  assert.deepEqual(checkDraft(model, { kind: 'option', option: 2 }), { ok: true, answer: 'Option 2: JSON files' });
  assert.equal(checkDraft(model, { kind: 'option', option: 3 }).ok, false);
  assert.equal(checkDraft(model, { kind: 'free', text: ' ' }).ok, false);
  assert.equal(checkDraft(model, { kind: 'free', text: 'x'.repeat(4097) }).ok, false);
  assert.equal(checkDraft(model, { kind: 'free', text: 'zero​width' }).ok, false);
  assert.equal(checkDraft(model, { kind: 'free', text: 'x'.repeat(4096) }).ok, true);
  const { title, lines } = confirmation(model, 'use SQLite');
  assert.match(title, /beantworten/);
  assert.deepEqual(lines.slice(0, 4), [
    'Worker: sf-lead-a (Start 0123456789abcdef)', 'Aufgabe: TASK-NCW-024 auf SPEC-ab12',
    'Frage (2026-12-12T11:55:00+00:00): Which store? 1. SQLite 2. JSON files', 'Deine Antwort: „use SQLite“']);
  assert.deepEqual(actionFields(model, { kind: 'free', text: ' use SQLite ' }), { ...TARGET, kind: 'free', text: 'use SQLite' });
  assert.deepEqual(actionFields(model, { kind: 'option', option: '1' }), { ...TARGET, kind: 'option', option: 1 });
  assert.equal(outcomeText({ state: 'refused', code: 'stale' }), 'Nichts wurde gesendet: die Frage oder der Worker hat sich geändert. Lies sie noch einmal, bevor du antwortest.');
  assert.equal(outcomeText({ state: 'cancelled' }), 'Nichts wurde gesendet.');
});

// ---- medium ----

const chips = (node) => findAll(node, (n) => n.tag === 'button' && /question-chip/.test(n.attrs.class ?? ''));
const byText = (node, label) => find(node, (n) => n.tag === 'button' && textOf(n) === label);
const card = (run, extra = {}) => createQuestionCard({ name: 'sf-lead-a', run, reload: () => {}, drafts: createDraftStore(),
  randomUUID: () => KEY.toUpperCase(), ...extra });
const typeInto = (node, text) => {
  const area = find(node, (n) => n.tag === 'textarea');
  area.value = text;
  area.listeners.input[0]();
  return area;
};

test('the answer request (fields, idempotency key reuse) equals the former form\'s, and nothing asks a native confirmation', async () => {
  const runs = [];
  const outcomes = [{ state: 'failed', code: 'timeout', message: 'late' }, { state: 'failed', code: 'timeout', message: 'late' }, { state: 'done', message: '' }];
  const one = card(async (request) => { runs.push(request); return outcomes.shift() ?? { state: 'done', message: '' }; });
  one.update(reading());
  // The former form's action, target as read, answer and lowercased key; TASK-SNC-008 drops the
  // native confirmation, so runAction is told not to ask.
  const former = (fields) => ({ name: 'ticket.answer', fields: { ...TARGET, ...fields }, key: KEY, confirm: false });
  await chips(one.node)[1].listeners.click[0]();
  await chips(one.node)[1].listeners.click[0]();
  assert.equal(JSON.stringify(runs[0]), JSON.stringify(former({ kind: 'option', option: 2 })));
  assert.equal(runs[1].key, runs[0].key, 'a retry of a failed call is the same action');
  typeInto(one.node, ' use SQLite ');
  await byText(one.node, 'Senden').listeners.click[0]();
  assert.equal(JSON.stringify(runs[2]), JSON.stringify(former({ kind: 'free', text: 'use SQLite' })));
});

test('TASK-SNC-008: a chip is labelled with its exact option text and one tap posts once without a confirm', async () => {
  const { runAction } = await import('../web/actions.js');
  const posts = [];
  const confirms = [];
  const deps = {
    confirm: (text) => { confirms.push(text); return true; },
    fetch: async (url, init = {}) => {
      if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posts.push({ url, body: JSON.parse(init.body) });
      return { status: 202, json: async () => ({ action: { id: 'a1', state: 'done', message: '' } }) };
    },
    wait: async () => {}, randomUUID: () => KEY,
  };
  const one = card((request) => runAction(request, deps));
  one.update(reading());
  assert.deepEqual(chips(one.node).map((chip) => [textOf(chip), chip.attrs['aria-label'] ?? null]), [['SQLite', null], ['JSON files', null]]);
  assert.ok(find(one.node, (n) => n.tag === 'textarea'), 'the free-text field is shown without a reveal step');
  await chips(one.node)[0].listeners.click[0]();
  assert.deepEqual(confirms, [], 'no native confirmation');
  const answers = posts.filter((post) => post.url === '/api/v1/actions/ticket.answer');
  assert.equal(answers.length, 1, 'one tap, one post');
  assert.equal(answers[0].body.kind, 'option');
  assert.equal(answers[0].body.option, 1);
  assert.equal(reading().question.options[answers[0].body.option - 1], 'SQLite', 'the option sent is the text on the tapped chip');
  assert.equal(answers[0].body.observation, TARGET.observation);
  assert.equal(answers[0].body.instance, TARGET.instance);
  assert.equal(answers[0].body.idempotency_key, KEY);
});

test('TASK-SNC-008: a double tap while sending is one key and one call, and a stale answer is refused and said', async () => {
  const runs = [];
  let release;
  const one = card((request) => { runs.push(request); return new Promise((resolve) => { release = resolve; }); });
  one.update(reading());
  const first = chips(one.node)[0].listeners.click[0]();
  await chips(one.node)[0].listeners.click[0]();
  release({ state: 'refused', code: 'stale' });
  await first;
  assert.equal(runs.length, 1, 'the second tap sends nothing while the first is in flight');
  assert.match(textOf(one.node), /Nichts wurde gesendet: die Frage oder der Worker hat sich geändert/);
});

test('no post without a chosen option or non-empty text, and none on a timer', async () => {
  const runs = [];
  const timers = [];
  const saved = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval };
  globalThis.setTimeout = (...args) => { timers.push('timeout'); return saved.setTimeout(...args); };
  globalThis.setInterval = (...args) => { timers.push('interval'); return saved.setInterval(...args); };
  try {
    const one = card(async (request) => { runs.push(request); return { state: 'done', message: '' }; });
    one.update(reading());
    typeInto(one.node, '   ');
    await byText(one.node, 'Senden').listeners.click[0]();
    assert.match(textOf(one.node), /Schreib eine Antwort oder wähle eine Option/);
    one.update(reading({ question: { ...reading().question, options: [] } }));
    assert.equal(chips(one.node).length, 0, 'no option to choose, no chip');
    assert.deepEqual(timers, [], 'the card schedules nothing');
  } finally {
    Object.assign(globalThis, saved);
  }
  assert.deepEqual(runs, []);
});

test('a pinned card and its Wartet card share one unsent draft', async () => {
  const drafts = createDraftStore();
  const make = () => createQuestionCard({ name: 'sf-lead-a', run: async () => ({ state: 'cancelled' }), reload: () => {}, drafts, randomUUID: () => KEY });
  const wartet = make();
  wartet.update(reading());
  typeInto(wartet.node, 'use SQLite with WAL');
  const pinned = make();
  pinned.update(reading());
  assert.equal(find(pinned.node, (n) => n.tag === 'textarea').value, 'use SQLite with WAL', 'the open field and its text are shared');
  typeInto(pinned.node, 'use JSON');
  assert.equal(find(wartet.node, (n) => n.tag === 'textarea').value, 'use JSON', 'typed in one, shown in the other');
  // A new question clears the shared draft: it needs its own review.
  pinned.update(reading({ question: { ...reading().question, observation: 'a'.repeat(24), text: 'Another?' } }));
  assert.equal(find(wartet.node, (n) => n.tag === 'textarea')?.value ?? '', '');
});

test('a receipt replaces the controls, and a read-only question keeps its reason and the discussion link', () => {
  const one = card(async () => ({ state: 'done' }));
  one.update(reading({ receipt: { state: 'queued', observation: TARGET.observation, updated_at: '2026-12-12T11:58:00Z' } }));
  assert.equal(chips(one.node).length + findAll(one.node, (n) => n.tag === 'textarea').length, 0);
  assert.match(textOf(one.node), /In der Warteschlange/);
  one.update(reading({ answerable: false, reason: 'dialog_question' }));
  assert.equal(find(one.node, (n) => n.tag === 'button' || n.tag === 'textarea'), null);
  assert.match(textOf(one.node), /tippt nie in einen Dialog/);
  assert.equal(find(one.node, (n) => n.tag === 'a').attrs.href, '#/planner');
});

test('the handler hands the answer to nogg only inside the grant', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-answer-'));
  try {
    const calls = [];
    const nogg = { ticket: async (verb, args) => {
      calls.push({ verb, args, grant: JSON.parse(readFileSync(join(grantsDir(stateDir), `${args[1]}.json`), 'utf8')) });
      return { result: 'queued', repeat: false, session: 'sf-lead-a' };
    } };
    const runner = createActions({ handlers: new Map([[ANSWER_ACTION, answerHandler({ nogg, stateDir, now: () => NOW })]]),
      audit: stateAudit(stateDir, { now: () => NOW }), now: () => NOW });
    const params = { ...TARGET, kind: 'free', text: 'private words' };
    const started = runner.submit({ name: ANSWER_ACTION, ticket: ANSWER_SLOT, key: KEY, params, sessionHash: 'h1' });
    await runner.settled(started.action.id);
    const ended = runner.get(started.action.id);
    assert.deepEqual([ended.state, ended.message], ['done', 'the worker has the answer queued; it runs it after its current turn']);
    assert.deepEqual([calls[0].verb, calls[0].args, calls[0].grant.action, calls[0].grant.ticket, calls[0].grant.params],
      ['answer', ['--grant', calls[0].args[1]], 'ticket.answer', null, params]);
    assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is removed after the call');
    assert.doesNotMatch(readFileSync(join(stateDir, 'audit.jsonl'), 'utf8'), /private words/, 'the audit holds no answer text');
    const refused = await answerHandler({ nogg: { ticket: async () => { throw Object.assign(new Error('stale'), { code: 'stale' }); } }, stateDir })(
      { params, actionId: 'a', sessionHash: 'h' });
    assert.deepEqual([refused.state, refused.code], ['refused', 'stale']);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
  assert.equal(answerMessage({ result: 'started', repeat: true }), 'this question was already answered: the worker took the answer and started a turn on it');
  assert.match(answerMessage({ result: 'unknown' }), /not sent again/);
  for (const data of [null, {}, { result: 'resolved' }, { result: '<b>' }]) assert.equal(answerMessage(data), '');
});

test('Wartet keeps one card per blocked Lead and reads its question only when it changes', async () => {
  const reads = [];
  const slots = createQuestionSlots({ read: async (name) => { reads.push(name); return { data: reading() }; }, drafts: createDraftStore(),
    run: async () => ({ state: 'cancelled' }), randomUUID: () => KEY });
  const row = { kind: 'session-blocked', key: 'session-blocked/sf-lead-a', since: '2026-12-12T11:55:00Z' };
  const node = slots.nodeFor(row);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(slots.nodeFor({ ...row }), node, 'a repaint gets the same node back');
  assert.deepEqual(reads, ['sf-lead-a']);
  assert.equal(chips(node).length, 2);
  slots.nodeFor({ ...row, since: '2026-12-12T11:59:00Z' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, ['sf-lead-a', 'sf-lead-a'], 'a new observation reads again');
  for (const other of [{ kind: 'ci-failing', key: 'ci-failing/pr-1' }, { kind: 'session-needs-input', key: 'session-needs-input/sf-lead-a' },
    { kind: 'session-blocked', key: 'session-blocked/-rf' }, null]) {
    assert.equal(slots.nodeFor(other), null);
  }
  for (let i = 0; i < 12; i += 1) slots.nodeFor({ kind: 'session-blocked', key: `session-blocked/sf-lead-${i}`, since: 'x' });
  assert.equal(slots.size(), CARD_LIMIT);
});

test('A sent answer shows completion', async () => {
  const one = card(async () => ({ state: 'done', message: 'The worker received the answer.' }));
  one.update(reading());
  typeInto(one.node, 'go ahead');
  await byText(one.node, 'Senden').listeners.click[0]();
  const done = () => find(one.node, (n) => n.getAttribute?.('class')?.includes('ds-notice-success'));
  assert.ok(done(), 'a completion notice in the session\'s card');
  assert.equal(done().getAttribute('role'), 'status');
  assert.match(textOf(done()), /Antwort an sf-lead-a gesendet.*The worker received the answer\./);
  one.update(reading({ question: null, answerable: false, reason: 'no_question' }));
  assert.match(textOf(done()), /Antwort an sf-lead-a gesendet/);
});

test('a failed call keeps its key, a refusal or another answer takes a fresh one, and only a done answer reloads', async () => {
  const runs = [];
  let reloads = 0;
  let uuid = 0;
  const outcomes = [{ state: 'failed', code: 'timeout', message: 'nogg did not answer in time' }, { state: 'done', message: 'received' }];
  const one = card(async (request) => { runs.push(request); return outcomes.shift(); },
    { reload: () => { reloads += 1; }, randomUUID: () => `00000000-0000-4000-8000-00000000000${uuid += 1}` });
  one.update(reading());
  typeInto(one.node, 'use SQLite with WAL');
  await byText(one.node, 'Senden').listeners.click[0]();
  assert.match(textOf(one.node), /Nichts wurde gesendet: nogg did not answer in time/);
  assert.equal(reloads, 0, 'a failed call does not reload');
  await byText(one.node, 'Senden').listeners.click[0]();
  assert.equal(runs[0].key, runs[1].key, 'a retry of a failed call is the same action');
  assert.equal(reloads, 1, 'a done answer reloads once');
  // Another answer (an option) is a new action with a fresh key.
  outcomes.push({ state: 'done', message: '' });
  await chips(one.node)[1].listeners.click[0]();
  assert.deepEqual(runs[2].fields, { ...TARGET, kind: 'option', option: 2 });
  assert.notEqual(runs[2].key, runs[0].key);
  // A refusal sent nothing: answering again is a new action, not the refused one replayed.
  outcomes.push({ state: 'refused', code: 'not_delivered', message: 'it never reached Pi' }, { state: 'done', message: '' });
  await chips(one.node)[0].listeners.click[0]();
  assert.match(textOf(one.node), /Nichts wurde gesendet: it never reached Pi/);
  await chips(one.node)[0].listeners.click[0]();
  assert.deepEqual(runs[3].fields, runs[4].fields);
  assert.notEqual(runs[3].key, runs[4].key);
  assert.equal(reloads, 3);
});
