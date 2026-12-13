// TASK-NCW-027: which releases are eligible for automatic work, in the Console. Medium: the
// `ticket.automation` action from its body rule to the grant.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseActionBody, createActions, stateAudit } from '../server/actions.js';
import { automationHandler, automationMessage } from '../server/actions/automation.js';
import { grantsDir } from '../server/grants.js';
import { TICKET_VERBS } from '../server/nogg-client.js';

const NOW = Date.parse('2026-12-14T10:00:00Z');
const KEY = '11111111-2222-4333-8444-555555555555';
const DIGEST = 'd'.repeat(64);
const POLICY = { enabled: true, timezone: 'Europe/Berlin', window: { start: '08:00', end: '18:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
  budget_tokens: 50000, agents: ['claude'], quota_percent: 80, capacity: 2 };
const OFF = { enabled: false, timezone: null, window: null, budget_tokens: null, agents: [], quota_percent: null, capacity: null };

test('ticket.automation takes only its fields, runs nogg ticket automation with them in the grant and reads the roadmap once', async () => {
  const body = (doc) => Buffer.from(JSON.stringify({ ...doc, idempotency_key: KEY }));
  assert.ok(TICKET_VERBS.includes('automation'));
  for (const good of [{ op: 'policy', version: 0, policy: POLICY }, { op: 'policy', version: 1, policy: OFF },
    { op: 'pause', version: 2, reason: 'freeze' }, { op: 'resume', version: 3 },
    { op: 'enrol', version: 3, target: 'SPEC-t1', digest: DIGEST }, { op: 'withdraw', version: 4, target: 'SPEC-t1' }]) {
    assert.ok(parseActionBody(body(good), 'ticket.automation').ok, JSON.stringify(good));
  }
  for (const bad of [{ op: 'merge', version: 1 }, { op: 'pause' }, { op: 'pause', version: -1 },
    { op: 'policy', version: 1, policy: { ...POLICY, launch: true } }, { op: 'policy', version: 1, policy: { ...POLICY, capacity: 9 } },
    { op: 'policy', version: 1, policy: { ...POLICY, window: { start: '08:00', end: '08:00' } } },
    { op: 'policy', version: 1, policy: { ...POLICY, agents: ['gpt'] } }, { op: 'policy', version: 1, policy: [] },
    { op: 'enrol', version: 1, target: 'SPEC-t1', digest: 'short' }, { op: 'enrol', version: 1, target: 'bad id!', digest: DIGEST },
    { op: 'pause', version: 1, reason: 'x'.repeat(201) }, { op: 'pause', version: 1, reason: `a${String.fromCharCode(0x202e)}b` },
    { op: 'pause', version: 1, ticket: 'SPEC-t1' }]) {
    assert.equal(parseActionBody(body(bad), 'ticket.automation').ok, false, JSON.stringify(bad));
  }
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-automation-'));
  try {
    const calls = [];
    let refreshed = 0;
    const nogg = { ticket: async (verb, args) => {
      calls.push({ verb, args, grant: JSON.parse(readFileSync(join(grantsDir(stateDir), `${args[1]}.json`), 'utf8')) });
      return { result: 'enrol', version: 5, detail: 'enrolled SPEC-t1 at plan aaaaaaaaaaaa' };
    } };
    const runner = createActions({ handlers: new Map([['ticket.automation', automationHandler({ nogg, stateDir, now: () => NOW,
      refreshRoadmap: async () => { refreshed += 1; } })]]), audit: stateAudit(stateDir, { now: () => NOW }), now: () => NOW });
    const params = { op: 'enrol', version: 4, target: 'SPEC-t1', digest: DIGEST };
    const started = runner.submit({ name: 'ticket.automation', ticket: 'roadmap', key: KEY, params, sessionHash: 'h1' });
    await runner.settled(started.action.id);
    const ended = runner.get(started.action.id);
    assert.deepEqual([ended.state, ended.message], ['done', 'enrolled SPEC-t1 for automatic starts (automation version 5)']);
    assert.deepEqual([calls[0].verb, calls[0].args.length, calls[0].args[0], calls[0].grant.action, calls[0].grant.ticket, calls[0].grant.params],
      ['automation', 2, '--grant', 'ticket.automation', null, params]);
    assert.equal(refreshed, 1);
    assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is removed after the call');
    const refused = await automationHandler({ nogg: { ticket: async () => { throw Object.assign(new Error('stale'), { code: 'automation_changed' }); } },
      stateDir })({ params, actionId: 'a', sessionHash: 'h' });
    assert.deepEqual([refused.state, refused.code], ['refused', 'automation_changed']);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
  assert.equal(automationMessage({ result: 'pause', version: 6 }), 'paused new automatic starts; running Leads continue (automation version 6)');
  for (const data of [null, {}, { result: 'launch' }, { result: 'enrol' }]) assert.equal(automationMessage(data), '');
  assert.equal(automationMessage({ result: 'withdraw', version: 2 }, '<b>'), '');
});
