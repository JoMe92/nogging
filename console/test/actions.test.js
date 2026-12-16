// TASK-TKT-003: named, CSRF-protected, idempotent and audited actions that reach `nogg` only
// through a single-use grant. Small (pure): the CSRF token, the request policy, idempotency, the
// limits, the audit lines and the grant files. Medium (the real server on 127.0.0.1 port 0, a
// fixed login, a stub `scripts/nogg` that records its argument vector and the grant it was
// given): at most five cases.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { createNoggClient } from '../server/nogg-client.js';
import { loadAssets } from '../server/assets.js';
import { readOrCreateSecret, rotateSecret } from '../server/secret.js';
import { csrfToken } from '../server/csrf.js';
import { grantsDir } from '../server/grants.js';
import {
  appendActionAudit, createActions, parseActionBody, sessionHash, stateAudit, ticketVerbHandler,
} from '../server/actions.js';
import { roadmapHandler, roadmapMessage } from '../server/actions/roadmap.js';
import { CONSOLE_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const KEY = '11111111-2222-4333-8444-555555555555';
const OTHER_KEY = '11111111-2222-4333-8444-666666666666';
const cleanups = [];
after(async () => {
  for (const fn of cleanups) await fn();
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'nogg-actions-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A runner whose handlers never end until released, with an in-memory audit. */
function heldRunner({ now = () => NOW, limits } = {}) {
  const calls = [];
  const lines = [];
  const releases = [];
  const handler = (input) => {
    calls.push(input);
    return new Promise((resolve) => releases.push(resolve));
  };
  const runner = createActions({
    handlers: new Map([['ticket.plan', handler], ['ticket.release', handler]]),
    audit: { start: (e) => lines.push({ act: 'start', ...e }), result: (e) => lines.push({ act: 'result', ...e }) },
    now,
    limits,
  });
  return { runner, calls, lines, release: (i, outcome) => releases[i](outcome) };
}

const request = (extra = {}) => ({ name: 'ticket.plan', ticket: 'SPEC-ab12', key: KEY, sessionHash: 'h1', ...extra });

// ---- small ----

test('an action body takes a ticket, a UUID key and an optional plan commit, nothing else', () => {
  const body = (doc) => Buffer.from(JSON.stringify(doc));
  assert.deepEqual(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY }), 'ticket.plan'),
    { ok: true, ticket: 'SPEC-ab12', key: KEY, planCommit: null, params: {} });
  assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, plan_commit: 'abc1234' }), 'ticket.release').planCommit, 'abc1234');
  assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, plan_commit: 'abc1234' }), 'ticket.plan').ok, false,
    'a plan grant holds no plan commit, so a plan action takes none');
  for (const doc of [{ ticket: '../x', idempotency_key: KEY }, { ticket: 'SPEC-ab12', idempotency_key: 'x' },
    { ticket: 'SPEC-ab12', idempotency_key: KEY, plan_commit: 'HEAD' }, { ticket: 'SPEC-ab12', idempotency_key: KEY, command: 'x' },
    [], null]) {
    assert.equal(parseActionBody(body(doc), 'ticket.release').ok, false, JSON.stringify(doc));
  }
  assert.equal(parseActionBody(Buffer.from('{'), 'ticket.plan').ok, false);
  for (const name of [undefined, '', 'Ticket.plan', 'run']) {
    assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, plan_commit: 'abc1234' }), name).ok, false,
      `no default name: ${name}`);
  }
});

test('a repeated key within ten minutes returns the same action and calls nothing', () => {
  let now = NOW;
  const { runner, calls } = heldRunner({ now: () => now });
  const first = runner.submit(request());
  const again = runner.submit(request());
  assert.equal(first.status, 202);
  assert.equal(again.action.id, first.action.id);
  assert.equal(calls.length, 0, 'the handler runs on the next tick');
  return Promise.resolve().then(() => {
    assert.equal(calls.length, 1);
    now += 9 * 60_000;
    assert.equal(runner.submit(request()).action.id, first.action.id);
    assert.equal(runner.submit(request({ ticket: 'SPEC-cd34' })).status, 409, 'the key belongs to another action');
  });
});

test('a key is forgotten after ten minutes and is scoped to its session', async () => {
  let now = NOW;
  const held = heldRunner({ now: () => now });
  const first = held.runner.submit(request());
  await Promise.resolve();
  held.release(0, { state: 'done', code: 'ok' });
  await held.runner.settled(first.action.id);
  assert.notEqual(held.runner.submit(request({ sessionHash: 'h2' })).action.id, first.action.id, 'another session');
  now += 10 * 60_000;
  const later = held.runner.submit(request({ ticket: 'SPEC-cd34' }));
  assert.equal(later.status, 202);
  assert.notEqual(later.action.id, first.action.id);
});

test('one action per ticket and two in total', () => {
  const { runner } = heldRunner();
  assert.equal(runner.submit(request()).status, 202);
  const busy = runner.submit(request({ key: OTHER_KEY }));
  assert.equal(busy.status, 429);
  assert.equal(busy.error.code, 'ticket_busy');
  assert.equal(runner.submit(request({ key: '21111111-2222-4333-8444-555555555555', ticket: 'SPEC-b' })).status, 202);
  const full = runner.submit(request({ key: '31111111-2222-4333-8444-555555555555', ticket: 'SPEC-c' }));
  assert.equal(full.status, 429);
  assert.equal(full.error.code, 'too_many_actions');
});

test('an action reports its end and the last 100 are kept', async () => {
  const held = heldRunner();
  const first = held.runner.submit(request());
  assert.equal(held.runner.get(first.action.id).state, 'running');
  await Promise.resolve();
  held.release(0, { state: 'refused', code: 'not_allowed', message: 'no\nway', launched: [] });
  await held.runner.settled(first.action.id);
  const ended = held.runner.get(first.action.id);
  assert.equal(ended.state, 'refused');
  assert.equal(ended.code, 'not_allowed');
  assert.equal(ended.message, 'no way');
  assert.ok(ended.ended_at);
  const quick = createActions({ handlers: new Map([['ticket.plan', async () => ({ state: 'done' })]]),
    audit: { start() {}, result() {} }, now: () => NOW });
  const ids = [];
  for (let i = 0; i < 101; i += 1) {
    const key = `${String(i).padStart(8, '0')}-2222-4333-8444-555555555555`;
    const started = quick.submit(request({ key, ticket: `SPEC-${i}` }));
    ids.push(started.action.id);
    await quick.settled(started.action.id);
  }
  quick.submit(request({ key: 'ffffffff-2222-4333-8444-555555555555', ticket: 'SPEC-last' }));
  assert.equal(quick.get(ids[0]), null, 'the oldest is dropped');
  assert.ok(quick.get(ids[100]));
});

test('an unknown action and a failed audit start nothing', () => {
  const calls = [];
  const runner = createActions({ handlers: new Map([['ticket.plan', () => calls.push(1)]]),
    audit: { start() { throw new Error('disk full'); }, result() {} } });
  assert.equal(runner.submit(request({ name: 'session.send' })).status, 404);
  const refused = runner.submit(request());
  assert.equal(refused.status, 503);
  assert.equal(refused.error.code, 'audit_unavailable');
  return Promise.resolve().then(() => assert.deepEqual(calls, []));
});

test('audit lines hold no token or grant id', async () => {
  const stateDir = tempDir();
  const secret = readOrCreateSecret(stateDir);
  const hash = sessionHash('session-a');
  const seen = [];
  const nogg = {
    ticket: async (verb, args) => {
      seen.push(args.at(-1));
      return { launched: [{ session: 'sf-lead-a' }, 'sf-lead-b'] };
    },
  };
  const runner = createActions({
    handlers: new Map([['ticket.release', ticketVerbHandler('release', { nogg, stateDir, now: () => NOW })]]),
    audit: stateAudit(stateDir, { now: () => NOW }),
  });
  const started = runner.submit(request({ name: 'ticket.release', planCommit: 'abc1234', sessionHash: hash }));
  await runner.settled(started.action.id);
  const text = readFileSync(join(stateDir, 'audit.jsonl'), 'utf8');
  const lines = text.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((l) => l.act), ['action-start', 'action-result']);
  assert.deepEqual(lines[1], { at: '2026-12-10T12:00:00.000Z', act: 'action-result', class: 'browser', action: 'ticket.release',
    ticket: 'SPEC-ab12', session_hash: hash, code: 'ok', launched: ['sf-lead-a', 'sf-lead-b'] });
  assert.equal(seen.length, 1);
  for (const forbidden of [seen[0], csrfToken(secret, 'session-a'), 'session-a', secret.toString('hex'), secret.toString('base64url')]) {
    assert.ok(!text.includes(forbidden), `the audit holds ${forbidden}`);
  }
  assert.equal(statSync(join(stateDir, 'audit.jsonl')).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is gone after the call');
});

test('the audit writer refuses a linked file', () => {
  const stateDir = tempDir();
  const elsewhere = join(tempDir(), 'target');
  writeFileSync(elsewhere, '');
  symlinkSync(elsewhere, join(stateDir, 'audit.jsonl'));
  assert.throws(() => appendActionAudit(stateDir, { act: 'action-start', action: 'ticket.plan', ticket: 'x', sessionHash: 'h' }));
  assert.equal(readFileSync(elsewhere, 'utf8'), '');
});

test('a nogg refusal ends the action as refused, a client failure as failed', async () => {
  const stateDir = tempDir();
  const failing = (code) => ({ ticket: async () => { throw Object.assign(new Error(code), { code }); } });
  for (const [code, state] of [['not_allowed', 'refused'], ['bad_grant', 'refused'], ['not_built', 'refused'], ['timeout', 'failed']]) {
    const outcome = await ticketVerbHandler('plan', { nogg: failing(code), stateDir })({ ticket: 'SPEC-ab12', actionId: 'a', sessionHash: 'h' });
    assert.equal(outcome.state, state, code);
    assert.equal(outcome.code, code);
  }
});

test('A roadmap move takes only its own keys', () => {
  const body = (doc) => Buffer.from(JSON.stringify(doc));
  const doc = { change: 'board-filters', placement: 'before', step: 2, version: 7, idempotency_key: KEY };
  assert.deepEqual(parseActionBody(body(doc), 'ticket.roadmap'),
    { ok: true, ticket: 'roadmap', key: KEY, planCommit: null, params: { change: 'board-filters', placement: 'before', step: 2, version: 7 } });
  // A key of another action, a ticket, free text or the grant itself is refused.
  for (const extra of [{ ticket: 'SPEC-ab12' }, { reason: 'x' }, { plan_commit: 'abc1234' }, { to: 'closed' }, { grant: '0'.repeat(32) },
    { steps: { a: 1 } }, { note: 'y' }]) {
    const refused = parseActionBody(body({ ...doc, ...extra }), 'ticket.roadmap');
    assert.deepEqual([refused.ok, refused.status], [false, 400], JSON.stringify(extra));
  }
  // Each field keeps to its allow-list: a kebab-case name, a placement word, whole numbers in range.
  for (const bad of [{ change: 'Board' }, { change: 'a b' }, { change: 'a;rm -rf /' }, { change: '$(id)' }, { change: '../x' },
    { change: '-x' }, { change: 'x'.repeat(121) }, { change: 7 }, { placement: 'inside' }, { placement: 'JOIN' },
    { step: 0 }, { step: 1.5 }, { step: '2' }, { step: 10_001 }, { step: true }, { version: -1 }, { version: '7' },
    { version: 2 ** 31 }, { change: null }, { placement: null }, { step: null }, { version: null }]) {
    assert.equal(parseActionBody(body({ ...doc, ...bad }), 'ticket.roadmap').ok, false, JSON.stringify(bad));
  }
  assert.equal(parseActionBody(body({ ...doc, idempotency_key: 'not-a-uuid' }), 'ticket.roadmap').ok, false);
  const polluted = Buffer.from(`{"__proto__": {"step": 1}, "change": "a", "placement": "join", "step": 1, "version": 0, "idempotency_key": "${KEY}"}`);
  assert.equal(parseActionBody(polluted, 'ticket.roadmap').ok, false, 'a __proto__ key is a key of no action');
  assert.ok(parseActionBody(body({ ...doc, change: 'x'.repeat(120), step: 10_000, version: 0 }), 'ticket.roadmap').ok);
});

test('a roadmap move runs nogg ticket roadmap with its fields only in the grant, reads the roadmap once and is audited', async () => {
  const stateDir = tempDir();
  const calls = [];
  let refreshed = 0;
  const nogg = { ticket: async (verb, args) => {
    const grant = JSON.parse(readFileSync(join(grantsDir(stateDir), `${args[args.indexOf('--grant') + 1]}.json`), 'utf8'));
    calls.push({ verb, args, grant });
    return { result: 'moved', change: 'board-filters', placement: 'join', step: 1, from_step: 2, version: 8,
      steps: [{ step: 1, changes: ['alpha', 'board-filters'] }] };
  } };
  const runner = createActions({ handlers: new Map([['ticket.roadmap', roadmapHandler({ nogg, stateDir, now: () => NOW,
    refreshRoadmap: async () => { refreshed += 1; } })]]), audit: stateAudit(stateDir, { now: () => NOW }), now: () => NOW });
  const params = { change: 'board-filters', placement: 'join', step: 1, version: 7 };
  const started = runner.submit({ name: 'ticket.roadmap', ticket: 'roadmap', key: KEY, params, sessionHash: 'h1' });
  // A double click with the same key returns the same action and runs nothing twice.
  assert.equal(runner.submit({ name: 'ticket.roadmap', ticket: 'roadmap', key: KEY, params, sessionHash: 'h1' }).action.id, started.action.id);
  // One move at a time: another key while it runs is busy.
  assert.equal(runner.submit({ name: 'ticket.roadmap', ticket: 'roadmap', key: OTHER_KEY, params, sessionHash: 'h1' }).status, 429);
  await runner.settled(started.action.id);
  const ended = runner.get(started.action.id);
  assert.deepEqual([ended.state, ended.message], ['done', 'moved board-filters to step 1, in parallel with alpha (plan version 8)']);
  assert.equal(calls.length, 1);
  const [{ verb, args, grant }] = calls;
  assert.deepEqual([verb, args.length, args[0], grant.action, grant.ticket, grant.params], ['roadmap', 2, '--grant', 'ticket.roadmap', null, params]);
  assert.equal(refreshed, 1, 'the roadmap is read once when the move ends');
  assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is removed after the call');
  const raw = readFileSync(join(stateDir, 'audit.jsonl'), 'utf8');
  const lines = raw.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((l) => [l.act, l.action, l.ticket, l.code]),
    [['action-start', 'ticket.roadmap', 'roadmap', null], ['action-result', 'ticket.roadmap', 'roadmap', 'ok']]);
  assert.ok(!raw.includes('board-filters'), 'the audit file holds no move field');
  assert.ok(!raw.includes(args[1]), 'the audit file holds no grant id');
});

test('a refused move ends as refused with the reason nogg gave, and the roadmap is read again', async () => {
  const stateDir = tempDir();
  let refreshed = 0;
  const reason = 'c must not run in parallel with a: c depends on a (SPEC-c1 (TASK-C-001) waits on SPEC-a1 (TASK-A-001))';
  for (const [code, message, state] of [['must_not_run_in_parallel', reason, 'refused'], ['plan_changed', 'the plan is at version 5, not 4', 'refused'],
    ['would_run_before_prerequisite', 'c would run before a', 'refused'], ['unchanged', 'c already is there', 'refused'], ['timeout', 'slow', 'failed']]) {
    const nogg = { ticket: async () => { throw Object.assign(new Error(message), { code }); } };
    const outcome = await roadmapHandler({ nogg, stateDir, refreshRoadmap: async () => { refreshed += 1; } })(
      { params: { change: 'c', placement: 'join', step: 1, version: 4 }, actionId: 'a', sessionHash: 'h' });
    assert.deepEqual([outcome.state, outcome.code, outcome.message], [state, code, message], code);
  }
  assert.equal(refreshed, 5, 'every ended move reads the roadmap once, so plan_changed shows the newer plan');
});

test('the move sentence names the change, its step and the version', () => {
  assert.equal(roadmapMessage({ change: 'd', placement: 'before', step: 1, version: 1, steps: [{ step: 1, changes: ['d'] }] }),
    'moved d to a new step 1 (plan version 1)');
  assert.equal(roadmapMessage({ change: 'c', placement: 'join', step: 2, version: 3, steps: [{ step: 2, changes: ['c'] }] }),
    'moved c to step 2 (plan version 3)');
  for (const data of [null, {}, { change: 'X<b>', step: 1 }, { change: 'c', step: 0 }]) assert.equal(roadmapMessage(data), '');
  assert.equal(roadmapMessage({ change: 'c', placement: 'join', step: 1, steps: [{ step: 1, changes: ['c', '<img>', 'a'] }] }),
    'moved c to step 1, in parallel with a');
});

// ---- medium ----

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };

async function startConsole(stub = {}) {
  const made = makeRoot(stub);
  const stateDir = join(made.root, 'state');
  readOrCreateSecret(stateDir);
  const nogg = createNoggClient({ root: made.root, env: { ...stubEnv(), CONSOLE_TEST_STATE_DIR: stateDir } });
  const deps = { nogg, stateDir };
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps });
  const bound = await server.listen();
  cleanups.push(async () => {
    await server.close();
    made.remove();
  });
  const host = `127.0.0.1:${bound.port}`;
  const call = (method, path, { body, headers = {} } = {}) => send({ port: bound.port, method, path, body,
    headers: { Host: host, ...(body !== undefined ? { Origin: `http://${host}`, 'Content-Type': 'application/json' } : {}), ...headers } });
  const token = async () => JSON.parse((await call('GET', '/api/v1/csrf')).body).token;
  const post = (name, doc, headers) => call('POST', `/api/v1/actions/${name}`, { body: JSON.stringify(doc), headers });
  const ticketCalls = () => made.calls().filter((line) => line.startsWith('ticket '));
  const grants = () => (existsSync(join(made.root, 'grants.log')) ? readFileSync(join(made.root, 'grants.log'), 'utf8').trim().split('\n') : []);
  const settle = async (id) => {
    for (let i = 0; i < 400; i += 1) {
      const answer = JSON.parse((await call('GET', `/api/v1/actions/${id}`)).body).action;
      if (answer.state !== 'running') return answer;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('the action did not end');
  };
  return { call, token, post, ticketCalls, grants, settle, stateDir };
}

test('An action without a CSRF token is refused', async () => {
  const { token, post, ticketCalls, call } = await startConsole();
  const valid = await token();
  for (const headers of [{}, { 'X-Nogg-Csrf': 'A'.repeat(43) }, { 'X-Nogg-Csrf': `${valid}x` }]) {
    const answer = await post('ticket.plan', { ticket: 'SPEC-ab12', idempotency_key: KEY }, headers);
    assert.equal(answer.status, 403, JSON.stringify(headers));
    assert.equal(JSON.parse(answer.body).error.code, 'csrf_required');
  }
  const crossSite = await call('POST', '/api/v1/actions/ticket.plan', { body: JSON.stringify({ ticket: 'SPEC-ab12', idempotency_key: KEY }),
    headers: { Origin: 'https://evil.example', 'X-Nogg-Csrf': valid } });
  assert.equal(crossSite.status, 403);
  // A create is refused the same way, without and with a wrong token, and across sites.
  for (const headers of [{}, { 'X-Nogg-Csrf': `${valid}x` }]) {
    const answer = await post('ticket.create', { title: 'Dark mode', idempotency_key: KEY }, headers);
    assert.equal(answer.status, 403, JSON.stringify(headers));
    assert.equal(JSON.parse(answer.body).error.code, 'csrf_required');
  }
  const crossSiteCreate = await call('POST', '/api/v1/actions/ticket.create', { body: JSON.stringify({ title: 'x', idempotency_key: KEY }),
    headers: { Origin: 'https://evil.example', 'X-Nogg-Csrf': valid } });
  assert.equal(crossSiteCreate.status, 403);
  // A move and an order are refused the same way (console-board-actions TASK-BRD-002).
  for (const [name, doc] of [['ticket.move', { ticket: 'SPEC-ab12', to: 'closed', reason: 'x' }],
    ['ticket.order', { ticket: 'SPEC-ab12', position: 'top' }]]) {
    for (const headers of [{}, { 'X-Nogg-Csrf': `${valid}x` }]) {
      const answer = await post(name, { ...doc, idempotency_key: KEY }, headers);
      assert.equal(answer.status, 403, `${name} ${JSON.stringify(headers)}`);
      assert.equal(JSON.parse(answer.body).error.code, 'csrf_required');
    }
    const crossSiteBoard = await call('POST', `/api/v1/actions/${name}`, { body: JSON.stringify({ ...doc, idempotency_key: KEY }),
      headers: { Origin: 'https://evil.example', 'X-Nogg-Csrf': valid } });
    assert.equal(crossSiteBoard.status, 403, name);
  }
  // A roadmap move is refused the same way (console-flow-and-graph TASK-CFG-003): without a token, with a
  // wrong one, across sites; and with a valid token a body key of another action is refused before any process.
  const move = { change: 'board-filters', placement: 'join', step: 1, version: 3, idempotency_key: KEY };
  for (const headers of [{}, { 'X-Nogg-Csrf': `${valid}x` }]) {
    const answer = await post('ticket.roadmap', move, headers);
    assert.equal(answer.status, 403, JSON.stringify(headers));
    assert.equal(JSON.parse(answer.body).error.code, 'csrf_required');
  }
  const crossSiteMove = await call('POST', '/api/v1/actions/ticket.roadmap', { body: JSON.stringify(move),
    headers: { Origin: 'https://evil.example', 'X-Nogg-Csrf': valid } });
  assert.equal(crossSiteMove.status, 403);
  const foreignKey = await post('ticket.roadmap', { ...move, ticket: 'SPEC-ab12' }, { 'X-Nogg-Csrf': valid });
  assert.equal(foreignKey.status, 400);
  assert.deepEqual(ticketCalls(), [], 'no process starts');
});

test('A double click starts nothing twice', async () => {
  const { token, post, ticketCalls, grants, settle } = await startConsole();
  const headers = { 'X-Nogg-Csrf': await token() };
  const doc = { ticket: 'SPEC-ab12', idempotency_key: KEY };
  const [first, second] = await Promise.all([post('ticket.plan', doc, headers), post('ticket.plan', doc, headers)]);
  assert.equal(first.status, 202);
  assert.equal(second.status, 202);
  const id = JSON.parse(first.body).action.id;
  assert.equal(JSON.parse(second.body).action.id, id);
  const ended = await settle(id);
  assert.equal(ended.state, 'refused');
  assert.equal(ended.code, 'not_built');
  const calls = ticketCalls();
  assert.equal(calls.length, 1, 'nogg ticket plan runs once');
  assert.match(calls[0], /^ticket plan SPEC-ab12 --grant [0-9a-f]{32}$/);
  const grant = JSON.parse(grants()[0]);
  assert.equal(grant.action, 'ticket.plan');
  assert.equal(grant.ticket, 'SPEC-ab12');
  assert.equal(grant.action_id, id);
  assert.equal(Date.parse(grant.expires_at) - Date.parse(grant.created_at), 120_000);
});

test('Rotation kills the CSRF token', async () => {
  const { token, post, ticketCalls, stateDir } = await startConsole();
  const old = await token();
  rotateSecret(stateDir);
  const answer = await post('ticket.plan', { ticket: 'SPEC-ab12', idempotency_key: KEY }, { 'X-Nogg-Csrf': old });
  assert.equal(answer.status, 403);
  assert.notEqual(await token(), old);
  assert.deepEqual(ticketCalls(), []);
});

test('An unknown action is refused', async () => {
  const { token, post, ticketCalls, call } = await startConsole();
  const answer = await post('session.send', { ticket: 'SPEC-ab12', idempotency_key: KEY }, { 'X-Nogg-Csrf': await token() });
  assert.equal(answer.status, 404);
  assert.equal(JSON.parse(answer.body).error.code, 'unknown_action');
  assert.equal((await call('GET', `/api/v1/actions/${'0'.repeat(32)}`)).status, 404);
  assert.deepEqual(ticketCalls(), []);
});

test('A POST elsewhere is refused', async () => {
  const { token, call, ticketCalls } = await startConsole();
  const headers = { 'X-Nogg-Csrf': await token() };
  for (const path of ['/api/v1/sessions', '/api/v1/csrf', '/api/v1/actions/run']) {
    const answer = await call('POST', path, { body: '{}', headers });
    assert.equal(answer.status, 405, path);
  }
  assert.deepEqual(ticketCalls(), [], 'no process starts');
});

const body = (doc) => Buffer.from(JSON.stringify(doc));

// TASK-AIC-002: a create title, description and move reason refuse every hidden character of the
// one Console rule before any nogg call; a description and a reason keep line feeds and tabs.
test('ticket.create and ticket.move refuse hidden characters, keeping line feed and tab where nogg does', () => {
  const create = (fields) => parseActionBody(body({ idempotency_key: KEY, title: 'T', ...fields }), 'ticket.create');
  const move = (reason) => parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, to: 'closed', reason }), 'ticket.move');
  for (const ch of ['\u0007', '\u0085', '\u007f', '\u2028', '\u200b', '\u202e']) {
    const name = ch.codePointAt(0).toString(16);
    assert.equal(create({ title: `a${ch}b` }).ok, false, name);
    assert.equal(create({ description: `a${ch}b` }).ok, false, name);
    assert.equal(move(`a${ch}b`).ok, false, name);
  }
  assert.equal(create({ description: 'line\nnext\tcol' }).ok, true);
  assert.equal(move('line\nnext\tcol').ok, true);
  assert.equal(create({ title: 'a\nb' }).ok, false);
  assert.equal(create({ title: 'a\tb' }).ok, false);
});
