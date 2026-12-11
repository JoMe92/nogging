// TASK-BRD-002: the `ticket.move` and `ticket.order` actions on the server, their body rules,
// grants and messages, and the board refresher's one read after an act. Small (pure): the nogg
// client is a fake that records its argument vector and reads the grant it is given.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { grantsDir } from '../server/grants.js';
import { parseActionBody } from '../server/actions.js';
import { moveHandler, moveMessage } from '../server/actions/move.js';
import { orderHandler, orderMessage } from '../server/actions/order.js';
import { createRefresher } from '../server/tickets-source.js';

const KEY = '11111111-2222-4333-8444-555555555555';
const cleanups = [];
after(() => {
  for (const fn of cleanups) fn();
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'nogg-board-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const body = (doc) => Buffer.from(JSON.stringify(doc));

function fakeNogg(stateDir, answer) {
  const calls = [];
  return {
    calls,
    ticket: async (verb, args) => {
      const grant = args[args.indexOf('--grant') + 1];
      calls.push({ verb, args, grant: JSON.parse(readFileSync(join(grantsDir(stateDir), `${grant}.json`), 'utf8')) });
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

test('the move and order body rules allow their own keys only', () => {
  const move = parseActionBody(body({ ticket: 'SPEC-ab12', to: 'closed', reason: 'Done elsewhere.', idempotency_key: KEY }), 'ticket.move');
  assert.deepEqual(move, { ok: true, ticket: 'SPEC-ab12', key: KEY, planCommit: null, params: { to: 'closed', reason: 'Done elsewhere.' } });
  const order = parseActionBody(body({ ticket: 'SPEC-ab12', position: 'before', other: 'SPEC-cd34', priority: 1, idempotency_key: KEY }),
    'ticket.order');
  assert.deepEqual(order.params, { position: 'before', other: 'SPEC-cd34', priority: 1 });
  for (const [name, doc] of [
    ['ticket.move', { ticket: 'SPEC-ab12', idempotency_key: KEY }],
    ['ticket.move', { ticket: 'SPEC-ab12', to: 'in_progress', idempotency_key: KEY }],
    ['ticket.move', { ticket: 'SPEC-ab12', to: 'closed', reason: 'x'.repeat(1025), idempotency_key: KEY }],
    ['ticket.move', { ticket: 'SPEC-ab12', to: 'closed', reason: 'hidden‮', idempotency_key: KEY }],
    ['ticket.move', { ticket: 'SPEC-ab12', to: 'open', position: 'top', idempotency_key: KEY }],
    ['ticket.move', { to: 'open', idempotency_key: KEY }],
    ['ticket.order', { ticket: 'SPEC-ab12', idempotency_key: KEY }],
    ['ticket.order', { ticket: 'SPEC-ab12', position: 'middle', idempotency_key: KEY }],
    ['ticket.order', { ticket: 'SPEC-ab12', position: 'before', other: '../x', idempotency_key: KEY }],
    ['ticket.order', { ticket: 'SPEC-ab12', priority: 5, idempotency_key: KEY }],
    ['ticket.order', { ticket: 'SPEC-ab12', position: 'top', to: 'closed', idempotency_key: KEY }],
    ['ticket.order', { ticket: 'SPEC-ab12', position: 'top', title: 'x', idempotency_key: KEY }],
  ]) {
    assert.equal(parseActionBody(body(doc), name).ok, false, `${name} ${JSON.stringify(doc)}`);
  }
});

test('a move sends its reason only in the grant and reads the board once', async () => {
  const stateDir = tempDir();
  const nogg = fakeNogg(stateDir, { outcome: 'moved', ticket: 'SPEC-ab12', from: 'open', to: 'closed', note: 'done' });
  let reads = 0;
  const outcome = await moveHandler({ nogg, stateDir, refreshBoard: async () => { reads += 1; } })(
    { ticket: 'SPEC-ab12', params: { to: 'closed', reason: '--help $(touch /tmp/x)' }, actionId: 'a1', sessionHash: 'h1' });
  const [{ verb, args, grant }] = nogg.calls;
  assert.equal(verb, 'move');
  assert.deepEqual(args.slice(0, 2), ['SPEC-ab12', '--grant']);
  assert.equal(args.length, 3, 'no text on the command line');
  assert.deepEqual([grant.action, grant.ticket, grant.params], ['ticket.move', 'SPEC-ab12', { to: 'closed', reason: '--help $(touch /tmp/x)' }]);
  assert.deepEqual([outcome.state, outcome.message, reads], ['done', 'SPEC-ab12 dropped', 1]);
  assert.deepEqual(readdirSync(grantsDir(stateDir)), []);
});

test('a refused order still reads the board once and keeps its code', async () => {
  const stateDir = tempDir();
  const refused = Object.assign(new Error('the ticket already is where it was asked to be'), { code: 'unchanged' });
  const nogg = fakeNogg(stateDir, refused);
  let reads = 0;
  const outcome = await orderHandler({ nogg, stateDir, refreshBoard: async () => { reads += 1; throw new Error('read failed'); } })(
    { ticket: 'SPEC-ab12', params: { position: 'top' }, actionId: 'a1', sessionHash: 'h1' });
  assert.deepEqual(nogg.calls[0].grant.params, { position: 'top' });
  assert.deepEqual([outcome.state, outcome.code, reads], ['refused', 'unchanged', 1]);
});

test('the sentences of a finished move and order', () => {
  assert.equal(moveMessage({ ticket: 'SPEC-ab12', from: 'open', to: 'deferred', note: 'done' }), 'SPEC-ab12 set aside for later');
  assert.equal(moveMessage({ ticket: 'SPEC-ab12', from: 'deferred', to: 'open', note: 'done' }), 'SPEC-ab12 moved back to open');
  assert.equal(moveMessage({ ticket: 'SPEC-ab12', from: 'closed', to: 'open', note: 'failed' }),
    'SPEC-ab12 reopened, but its note did not reach Beads');
  assert.equal(orderMessage({ ticket: 'SPEC-ab12', ranks: { 'SPEC-ab12': 512 }, priority: null }), 'placed SPEC-ab12');
  assert.equal(orderMessage({ ticket: 'SPEC-ab12', ranks: { 'SPEC-ab12': 1024, 'SPEC-cd34': 2048 }, priority: 1 }),
    'placed SPEC-ab12 (2 tickets renumbered); priority set to P1');
  assert.equal(orderMessage({ ticket: 'SPEC-ab12', ranks: {}, priority: 0 }), 'SPEC-ab12 priority set to P0');
});

test('refreshNow reads once after the read in progress, and the timed interval stays', async () => {
  let calls = 0;
  let release;
  const nogg = { call: () => { calls += 1; return calls === 1 ? new Promise((resolve) => { release = () => resolve({ n: 1 }); }) : Promise.resolve({ n: calls }); } };
  let clock = 0;
  const timers = { setTimeout: () => ({ unref() {} }), clearTimeout: () => {} };
  const source = createRefresher({ nogg, verb: 'tickets', intervalMs: 30_000, now: () => clock, timers });
  const first = source.current();
  const now = source.refreshNow();
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  release();
  await first;
  const snap = await now;
  assert.equal(calls, 2, 'the read that began before the act is followed by one more');
  assert.deepEqual(snap.data, { n: 2 });
  clock = 1000;
  await source.current();
  assert.equal(calls, 2, 'a browser read within the interval starts nothing');
});
