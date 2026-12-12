// TASK-NCW-024: answering one current worker question. Small: the action's body rule (target,
// option and text limits) and the read route. Medium: the handler with a stub nogg (the grant
// carries the answer, the command line does not) and a refusal. nogg's own decisions are in
// scripts/console-decision.test.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ANSWER_LIMITS, ANSWER_SLOT, createActions, parseActionBody, stateAudit } from '../server/actions.js';
import { answerHandler, answerMessage } from '../server/actions/answer.js';
import { grantsDir } from '../server/grants.js';
import { TICKET_VERBS } from '../server/nogg-client.js';
import sessionRoute from '../server/routes/session.js';
const ANSWER_ACTION = 'ticket.answer';

const KEY = '0f8fad5b-d9cb-469f-a165-70867728950e';
const NOW = Date.parse('2026-12-12T12:00:00Z');
const TARGET = { session: 'sf-lead-a', instance: '0123456789abcdef', bead: 'SPEC-ab12', observation: '0123456789abcdef01234567' };
const body = (doc) => Buffer.from(JSON.stringify({ idempotency_key: KEY, ...doc }));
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

// ---- medium ----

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
