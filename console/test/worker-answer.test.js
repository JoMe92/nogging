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
  ANSWER_ACTION, PANEL_LIMIT, REASON_TEXT, actionFields, answerModel, checkDraft, confirmation, createAnswerPanel,
  createAnswerSlots, outcomeText,
} from '../web/worker-answer.js';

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

test('the panel sends one reviewed answer, keeps its draft across readings and reuses its key on a retry', async () => {
  const runs = [];
  let reloads = 0;
  let uuid = 0;
  const outcomes = [{ state: 'failed', code: 'timeout', message: 'nogg did not answer in time' }, { state: 'done', message: 'received' }];
  const panel = createAnswerPanel({ name: 'sf-lead-a', run: async (request) => { runs.push(request); return outcomes.shift(); },
    reload: () => { reloads += 1; }, randomUUID: () => `00000000-0000-4000-8000-00000000000${uuid += 1}` });
  panel.update(reading());
  const radios = findAll(panel.node, (n) => n.tag === 'input' && n.attrs.type === 'radio');
  assert.equal(radios.length, 2);
  const area = find(panel.node, (n) => n.tag === 'textarea');
  area.value = 'use SQLite with WAL';
  area.listeners.input[0]();
  panel.update(reading());   // a repaint of the Inbox keeps the unsent text
  assert.equal(find(panel.node, (n) => n.tag === 'textarea').value, 'use SQLite with WAL');
  const send = find(panel.node, (n) => n.tag === 'button');
  await send.listeners.click[0]();
  assert.match(textOf(panel.node), /Nichts wurde gesendet: nogg did not answer in time/);
  await send.listeners.click[0]();
  assert.equal(runs.length, 2);
  assert.equal(runs[0].name, 'ticket.answer');
  assert.deepEqual(runs[0].fields, { ...TARGET, kind: 'free', text: 'use SQLite with WAL' });
  assert.equal(runs[0].key, runs[1].key, 'a retry of a failed call is the same action');
  assert.equal(runs[0].ask, 'Diese Antwort jetzt senden?');
  assert.ok(runs[0].lines.includes('Deine Antwort: „use SQLite with WAL“'));
  assert.equal(reloads, 1);
  // A new question clears the draft: it needs its own review.
  panel.update(reading({ question: { ...reading().question, observation: 'a'.repeat(24), text: 'Another?', options: [] } }));
  assert.equal(find(panel.node, (n) => n.tag === 'textarea').value, '');
  assert.equal(findAll(panel.node, (n) => n.tag === 'input' && n.attrs.type === 'radio').length, 0);
  // Choosing an option sends that option.
  panel.update(reading());
  findAll(panel.node, (n) => n.tag === 'input' && n.attrs.type === 'radio')[1].listeners.change[0]();
  outcomes.push({ state: 'done', message: '' });
  await find(panel.node, (n) => n.tag === 'button').listeners.click[0]();
  assert.deepEqual(runs[2].fields, { ...TARGET, kind: 'option', option: 2 });
  assert.notEqual(runs[2].key, runs[0].key);
  // A refusal sent nothing: answering again is a new action, not the refused one replayed.
  outcomes.push({ state: 'refused', code: 'not_delivered', message: 'it never reached Pi' }, { state: 'done', message: '' });
  findAll(panel.node, (n) => n.tag === 'input' && n.attrs.type === 'radio')[0].listeners.change[0]();
  await find(panel.node, (n) => n.tag === 'button').listeners.click[0]();
  await find(panel.node, (n) => n.tag === 'button').listeners.click[0]();
  assert.notEqual(runs[3].key, runs[4].key);
  // Read-only: no controls, the reason, and the discussion link that copies nothing.
  panel.update(reading({ answerable: false, reason: 'dialog_question' }));
  assert.equal(find(panel.node, (n) => n.tag === 'button' || n.tag === 'textarea'), null);
  assert.match(textOf(panel.node), /tippt nie in einen Dialog/);
  assert.equal(find(panel.node, (n) => n.tag === 'a').attrs.href, '#/planner');
  assert.match(textOf(panel.node), /Nichts aus dieser Frage wird hineinkopiert/);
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

test('the Inbox keeps one panel per blocked Lead and reads its question only when it changes', async () => {
  const reads = [];
  const slots = createAnswerSlots({ read: async (name) => { reads.push(name); return { data: reading() }; },
    run: async () => ({ state: 'cancelled' }), randomUUID: () => KEY });
  const row = { kind: 'session-blocked', key: 'session-blocked/sf-lead-a', since: '2026-12-12T11:55:00Z' };
  const node = slots.nodeFor(row);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(slots.nodeFor({ ...row }), node, 'a repaint gets the same node back');
  assert.deepEqual(reads, ['sf-lead-a']);
  assert.ok(find(node, (n) => n.tag === 'textarea'));
  slots.nodeFor({ ...row, since: '2026-12-12T11:59:00Z' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, ['sf-lead-a', 'sf-lead-a'], 'a new observation reads again');
  for (const other of [{ kind: 'ci-failing', key: 'ci-failing/pr-1' }, { kind: 'session-needs-input', key: 'session-needs-input/sf-lead-a' },
    { kind: 'session-blocked', key: 'session-blocked/-rf' }, null]) {
    assert.equal(slots.nodeFor(other), null);
  }
  for (let i = 0; i < 12; i += 1) slots.nodeFor({ kind: 'session-blocked', key: `session-blocked/sf-lead-${i}`, since: 'x' });
  assert.equal(slots.size(), PANEL_LIMIT);
});

test('A sent answer shows completion', async () => {
  const panel = createAnswerPanel({ name: 'sf-lead-a', run: async () => ({ state: 'done', message: 'The worker received the answer.' }),
    reload: () => {}, randomUUID: () => '00000000-0000-4000-8000-000000000009' });
  panel.update(reading());
  const area = find(panel.node, (n) => n.tag === 'textarea');
  area.value = 'go ahead';
  area.listeners.input[0]();
  await find(panel.node, (n) => n.tag === 'button').listeners.click[0]();
  const done = () => find(panel.node, (n) => n.getAttribute?.('class')?.includes('ds-notice-success'));
  assert.ok(done(), 'a completion notice in the session\'s panel');
  assert.equal(done().getAttribute('role'), 'status');
  assert.match(textOf(done()), /Antwort an sf-lead-a gesendet.*The worker received the answer\./);
  // The reading after the answer shows the question resolved: the completion stays.
  panel.update(reading({ question: null, answerable: false, reason: 'no_question' }));
  assert.match(textOf(done()), /Antwort an sf-lead-a gesendet/);
});
