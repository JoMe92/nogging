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
    ['ticket.move', { ticket: 'SPEC-ab12', to: 'closed', reason: 'hidden\u202e', idempotency_key: KEY }],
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

// --- the browser's model of the card controls ---------------------------------------------

const { boardColumns, byBoardOrder } = await import('../web/ticket-format.js');
const { cardControls, controlProgress, priorityControl, reasonProblem, runControl } = await import('../web/ticket-board.js');

const human = (id, extra = {}) => ({ id, kind: 'ticket', status: 'open', stage: 'none', priority: 2, rank: null, next: false,
  change: null, title: `Title of ${id}`, labels: [], ...extra });
const ids = (controls) => controls.map((control) => control.id);

test('Execution Beads have no board controls', () => {
  const execution = { ...human('SPEC-e1'), kind: 'execution', stage: null };
  for (const status of ['open', 'deferred', 'closed', 'in_progress', 'blocked']) {
    assert.deepEqual(cardControls({ ...execution, status }, [execution]), [], status);
  }
});

test('the card controls follow kind, column and stage', () => {
  const column = [human('SPEC-a1', { rank: 1024, next: true }), human('SPEC-a2', { rank: 2048 }), human('SPEC-a3')];
  assert.deepEqual(ids(cardControls(column[0], column)), ['down', 'later', 'drop'], 'the next ticket is not made next again');
  assert.deepEqual(ids(cardControls(column[1], column)), ['next', 'up', 'down', 'later', 'drop']);
  assert.deepEqual(ids(cardControls({ ...column[2], stage: 'plan-review' }, column)), ['next', 'up', 'later']);
  assert.ok(ids(cardControls({ ...column[2], stage: 'review' }, column)).includes('later'), 'a review can be deferred through ticket.move');
  assert.deepEqual(ids(cardControls({ ...column[2], stage: 'planning' }, column)), ['next', 'up']);
  assert.deepEqual(ids(cardControls({ ...column[2], stage: 'in-work' }, column)), ['next', 'up']);
  const deferred = human('SPEC-d1', { status: 'deferred', stage: 'planner-ended' });
  assert.deepEqual(ids(cardControls(deferred, [deferred])), ['back', 'drop']);
  assert.deepEqual(ids(cardControls({ ...deferred, stage: 'review' }, [deferred])), ['back']);
  assert.deepEqual(ids(cardControls(human('SPEC-c1', { status: 'closed', stage: 'done' }), [])), ['reopen']);
  assert.deepEqual(cardControls(human('SPEC-c2', { status: 'closed', stage: 'done', change: 'x' }), []), [], 'a linked ticket is not reopened');
  for (const status of ['in_progress', 'blocked']) assert.deepEqual(cardControls(human('SPEC-p1', { status }), []), []);
  assert.deepEqual(priorityControl(column[0], '0').fields, { priority: 0 });
  assert.equal(priorityControl(column[0], '2'), null, 'the same priority sends nothing');
});

test('up and down name the neighbour the Product Owner sees', () => {
  const execution = { ...human('SPEC-e1'), kind: 'execution' };
  const column = [human('SPEC-a1', { rank: 1024 }), execution, human('SPEC-a2', { rank: 2048 }), human('SPEC-a3')];
  const controls = Object.fromEntries(cardControls(column[2], column).map((control) => [control.id, control]));
  assert.deepEqual(controls.up.fields, { position: 'before', other: 'SPEC-a1' }, 'an execution Bead is never the neighbour');
  assert.deepEqual(controls.down.fields, { position: 'after', other: 'SPEC-a3' });
  assert.deepEqual(controls.next.fields, { position: 'top' });
});

test('the board shows ranked tickets in rank order, then by priority', () => {
  const tickets = [human('SPEC-u1', { priority: 0 }), human('SPEC-r2', { rank: 2048 }), human('SPEC-r1', { rank: 1024 }),
    { ...human('SPEC-e1', { rank: 1 }), kind: 'execution' }];
  const [open] = boardColumns(tickets, { kind: 'all' });
  assert.deepEqual(open.tickets.map((t) => t.id), ['SPEC-r1', 'SPEC-r2', 'SPEC-u1', 'SPEC-e1']);
  assert.equal(byBoardOrder(tickets[2], tickets[1]) < 0, true);
  // Ties go by id in code-point order, as Python orders them: "B" (66) before "_" (95).
  const tied = [human('SPEC-a_b', { rank: 5 }), human('SPEC-aB', { rank: 5 })].sort(byBoardOrder);
  assert.deepEqual(tied.map((t) => t.id), ['SPEC-aB', 'SPEC-a_b']);
});

function browser({ prompt = () => null, confirm = () => true } = {}) {
  const posts = [];
  const confirmations = [];
  return {
    posts,
    prompt,
    confirmations,
    confirm: (text) => { confirmations.push(text); return confirm(); },
    randomUUID: () => KEY,
    wait: async () => {},
    fetch: async (url, init) => {
      if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posts.push({ url, body: JSON.parse(init.body) });
      return { status: 202, json: async () => ({ action: { id: 'a'.repeat(32), state: 'done', message: 'ok' } }) };
    },
  };
}

test('A drop is one step: its reason, then one ticket.move to closed, with no prompt or confirmation', async () => {
  const ticket = human('SPEC-ab12');
  const drop = cardControls(ticket, [ticket]).find((control) => control.id === 'drop');
  const never = { prompt: () => { throw new Error('no prompt'); }, confirm: () => { throw new Error('no confirm'); } };
  for (const reason of [undefined, '', '   ']) {
    const empty = browser(never);
    assert.equal((await runControl(ticket, { ...drop, fields: { ...drop.fields, reason } }, empty)).code, 'bad_field');
    assert.deepEqual(empty.posts, [], 'an empty reason posts nothing');
  }
  const sent = browser(never);
  await runControl(ticket, { ...drop, fields: { ...drop.fields, reason: 'Done elsewhere.' } }, sent);
  assert.deepEqual(sent.posts.map((p) => [p.url, p.body]), [['/api/v1/actions/ticket.move',
    { to: 'closed', reason: 'Done elsewhere.', ticket: 'SPEC-ab12', idempotency_key: KEY }]]);
});

test('other controls run on one press without a dialog', async () => {
  const ticket = human('SPEC-ab12');
  const deps = browser({ prompt: () => { throw new Error('no prompt'); }, confirm: () => { throw new Error('no confirm'); } });
  await runControl(ticket, cardControls(ticket, [ticket]).find((control) => control.id === 'later'), deps);
  assert.deepEqual(deps.posts[0].body, { to: 'deferred', ticket: 'SPEC-ab12', idempotency_key: KEY });
  assert.equal(reasonProblem('x'.repeat(1025)), 'Der Grund darf höchstens 1024 Byte lang sein.');
  assert.equal(controlProgress({ state: 'refused', code: 'unchanged', message: 'x' }), 'Nichts zu ändern: Das Ticket ist bereits dort.');
  assert.equal(controlProgress({ state: 'done', message: 'SPEC-ab12 dropped' }), 'Erledigt.');
  assert.equal(controlProgress({ state: 'refused', code: 'bad_to', message: 'cannot move there' }), 'Nichts geändert: Nogging hat es abgelehnt.');
  assert.equal(controlProgress({ state: 'failed', message: 'bd timed out' }), 'Nichts geändert: Die Aktion ist fehlgeschlagen.');
});
