// TASK-TKT-002, server side. Small: the refreshers (injected clock and timers) and the id check.
// Medium (real server on 127.0.0.1 port 0, a fixed login, a stub scripts/nogg that counts its
// calls): the board, the roadmap and the ticket detail as the API answers them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { createRefresher, createRoadmapSource, createTicketsSource, snapshotBody } from '../server/tickets-source.js';
import { beadOf } from '../server/routes/diff.js';
import { workRecordIdOf } from '../server/routes/work-record.js';
import { BEAD_ID, ticketIdOf } from '../server/routes/ticket.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

const example = (verb) => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', `${verb}.json`), 'utf8'));

const idRoutes = [
  ['ticket', ticketIdOf, (id) => `/api/v1/tickets/${id}`],
  ['diff', beadOf, (id) => `/api/v1/diffs/${id}`],
  ['work record', workRecordIdOf, (id) => `/api/v1/tickets/${id}/work-record`],
];

for (const [name, readId, pathOf] of idRoutes) {
  test(`${name} reads only its own path shape`, () => {
    for (const [, , makePath] of idRoutes) {
      const path = makePath('SPEC-abc');
      assert.equal(readId(path), makePath === pathOf ? 'SPEC-abc' : null, path);
    }
    assert.equal(readId(pathOf('')), null);
    assert.equal(readId(pathOf('a/b')), null);
    assert.equal(readId(`${pathOf('SPEC-abc')}/`), null);
  });

  for (const [label, segment, expected] of [
    ['encoded punctuation', 'bd%2D1%2E2%5Fx', 'bd-1.2_x'],
    ['encoded first character', '%53PEC-abc', 'SPEC-abc'],
    ['single character', '1', '1'],
    ['maximum decoded length', '%41'.repeat(64), 'A'.repeat(64)],
    ['overlong id', 'a'.repeat(65), null],
    ['leading punctuation', '%2Eabc', null],
    ['encoded separator', 'a%2Fb', null],
    ['double encoding', 'a%252Db', null],
    ['encoded space', 'a%20b', null],
    ['encoded NUL', 'a%00', null],
    ['incomplete escape', 'a%', null],
    ['invalid escape', 'a%GG', null],
    ['invalid UTF-8', 'a%C0%AF', null],
  ]) {
    test(`${name} path id: ${label}`, () => {
      assert.equal(readId(pathOf(segment)), expected);
    });
  }
}

// A manual clock: timers fire in order as `advance` moves time, microtasks settle between them.
function clock(start = Date.parse('2026-12-10T12:00:00Z')) {
  let time = start;
  let next = 1;
  const pending = new Map();
  return {
    now: () => time,
    timers: {
      setTimeout(fn, delay) {
        const id = { id: next++, unref() {} };
        pending.set(id.id, { at: time + delay, fn });
        return id;
      },
      clearTimeout(id) {
        if (id) pending.delete(id.id);
      },
    },
    pending: () => pending.size,
    async advance(ms) {
      const end = time + ms;
      for (;;) {
        await new Promise((resolve) => setImmediate(resolve));
        const due = [...pending.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        time = Math.max(time, due[1].at);
        due[1].fn();
      }
      time = end;
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

function fakeNogg(result) {
  const calls = [];
  return {
    calls,
    async call(verb) {
      calls.push(verb);
      const value = typeof result === 'function' ? result(calls.length) : result;
      if (value instanceof Error) throw value;
      return value;
    },
  };
}

test('the board refresher reads every 30 s while a browser looks, the roadmap every 60 s, and idles otherwise', async () => {
  const time = clock();
  const boardNogg = fakeNogg({ tickets: [] });
  const roadmapNogg = fakeNogg({ changes: [] });
  const board = createTicketsSource({ nogg: boardNogg, now: time.now, timers: time.timers });
  const roadmap = createRoadmapSource({ nogg: roadmapNogg, now: time.now, timers: time.timers });
  await time.advance(10 * 60_000);
  assert.deepEqual([boardNogg.calls.length, roadmapNogg.calls.length], [0, 0], 'no browser, no read');
  await board.current();
  await roadmap.current();
  await time.advance(120_000);
  assert.equal(boardNogg.calls.length, 1 + 4, 'one on arrival, then every 30 s');
  assert.equal(roadmapNogg.calls.length, 1 + 2, 'one on arrival, then every 60 s');
  await time.advance(5 * 60_000 + 61_000); // no browser looked for more than five minutes
  const settled = [boardNogg.calls.length, roadmapNogg.calls.length];
  await time.advance(10 * 60_000);
  assert.deepEqual([boardNogg.calls.length, roadmapNogg.calls.length], settled, 'the refreshers went idle');
  assert.equal(time.pending(), 0);
  board.stop();
  roadmap.stop();
});

test('a failing read keeps the last good answer and marks it stale', async () => {
  const time = clock();
  const nogg = fakeNogg((n) => (n === 1 ? { tickets: [{ id: 'SPEC-a' }] } : Object.assign(new Error('x'), { code: 'beads_unavailable' })));
  const source = createRefresher({ nogg, verb: 'tickets', intervalMs: 30_000, now: time.now, timers: time.timers });
  const first = await source.current();
  assert.equal(first.stale, false);
  await time.advance(31_000);
  const stale = snapshotBody(await source.current(), 'fallback');
  assert.equal(stale.stale, true);
  assert.equal(stale.error.message, 'the Beads database is not reachable');
  assert.deepEqual(stale.data, { tickets: [{ id: 'SPEC-a' }] }, 'the last good answer stays');
  assert.equal(snapshotBody({ at: null, data: null, stale: true, error: { code: 'weird <b>' } }, 'nogg could not read the board').error.message,
    'nogg could not read the board', 'a failure code with no text of its own gets the fallback, never the raw text');
  source.stop();
});

// TASK-AIV-005 (Decision 5): the ticket-family refreshers wait, up to 5 s, after an idle period.
test('after the idle window the board refresher answers with the read it starts', async () => {
  const time = clock();
  const nogg = fakeNogg((n) => ({ n }));
  const source = createTicketsSource({ nogg, now: time.now, timers: time.timers });
  await source.current();
  await time.advance(11 * 60_000); // the refresher went idle; its last good read is old
  const answer = await source.current();
  assert.equal(answer.data.n, nogg.calls.length, 'the refreshed data, not the old snapshot');
  assert.equal(answer.stale, false);
  source.stop();
});

test('after the idle window a hung board read gives the old snapshot marked stale after 5 s', async () => {
  const time = clock();
  const nogg = fakeNogg((n) => (n === 1 ? { n } : new Promise(() => {})));
  const source = createTicketsSource({ nogg, now: time.now, timers: time.timers });
  await source.current();
  await time.advance(6 * 60_000);
  let answer = null;
  source.current().then((value) => { answer = value; });
  await time.advance(4_900);
  assert.equal(answer, null);
  await time.advance(200);
  assert.deepEqual([answer.data.n, answer.stale], [1, true]);
  source.stop();
});

test('only a well-formed Bead id is an id', () => {
  assert.equal(ticketIdOf('/api/v1/tickets/SPEC-ab12'), 'SPEC-ab12');
  assert.equal(ticketIdOf('/api/v1/tickets/bd-1.2_x'), 'bd-1.2_x');
  for (const path of ['/api/v1/tickets/..%2Fx', '/api/v1/tickets/-rf', '/api/v1/tickets/a b', '/api/v1/tickets/%zz', '/api/v1/tickets/<img>',
    `/api/v1/tickets/${'a'.repeat(65)}`]) {
    assert.equal(ticketIdOf(path), null, path);
  }
  assert.ok(BEAD_ID.test('a'.repeat(64)));
});

// Medium (four cases and the HEAD check): the real server, a fixed login, a stub scripts/nogg that counts its calls.
const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => {
  for (const fn of cleanups) await fn();
});

async function startWith(stub) {
  const made = makeRoot(stub);
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => {
    await server.close();
    made.remove();
  });
  const get = (path, headers = {}, method = 'GET') => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}`, ...headers } });
  return { get, calls: (verb) => made.calls().filter((line) => line.startsWith(`api ${verb}`)) };
}

test('Beads appear in their status column', async () => {
  const doc = example('tickets');
  doc.data.tickets = ['open', 'in_progress', 'blocked'].map((status, index) => ({ ...doc.data.tickets[0], id: `SPEC-s${index}`, status, priority: index + 1 }));
  const { get } = await startWith({ tickets: { stdout: JSON.stringify(doc) } });
  const answer = await get('/api/v1/tickets');
  assert.equal(answer.status, 200);
  const body = JSON.parse(answer.body);
  assert.equal(body.error, null);
  assert.equal(body.stale, false);
  assert.deepEqual(body.data.tickets.map((t) => [t.id, t.status, t.priority]), [['SPEC-s0', 'open', 1], ['SPEC-s1', 'in_progress', 2], ['SPEC-s2', 'blocked', 3]]);
  assert.deepEqual(body.data.tickets[0].labels, ['nogg:change:board-filters']);
});

test('Many browsers cause one board read', async () => {
  const { get, calls } = await startWith({});
  const answers = await Promise.all(Array.from({ length: 10 }, () => get('/api/v1/tickets')));
  assert.ok(answers.every((a) => a.status === 200));
  assert.equal(calls('tickets').length, 1, 'ten browsers, one process');
  assert.deepEqual(JSON.parse(answers[9].body).data, example('tickets').data);
});

test('An invalid id starts no process', async () => {
  const { get, calls } = await startWith({});
  for (const path of ['/api/v1/tickets/..%2Fx', '/api/v1/tickets/-x', `/api/v1/tickets/${'a'.repeat(65)}`, '/api/v1/tickets/a%20b']) {
    const answer = await get(path);
    // `..` as a path segment is refused by the request policy; the rest reach the route.
    assert.equal(answer.status, path.includes('..') ? 400 : 404, `${path} answered ${answer.status}`);
    if (answer.status === 404) assert.equal(JSON.parse(answer.body).error.code, 'unknown_ticket', path);
  }
  assert.deepEqual(calls(''), [], 'no nogg process started');
  const good = await get('/api/v1/tickets/SPEC-ab12');
  assert.equal(good.status, 200);
  assert.equal(JSON.parse(good.body).data.id, 'SPEC-ab12');
  assert.deepEqual(calls(''), ['api ticket SPEC-ab12']);
  const missing = await startWith({ ticket: { status: 1, stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-10T12:00:00Z', error: { code: 'unknown_ticket', message: 'no such /home/x' } }) } });
  const answer = await missing.get('/api/v1/tickets/SPEC-zz99');
  assert.equal(answer.status, 404);
  assert.equal(JSON.parse(answer.body).error.code, 'unknown_ticket');
  assert.doesNotMatch(answer.body, /home/);
});

test('A HEAD request starts no process', async () => {
  const { get, calls } = await startWith({});
  const head = (path) => get(path, {}, 'HEAD');
  for (const path of ['/api/v1/tickets', '/api/v1/roadmap', '/api/v1/tickets/SPEC-ab12']) {
    const answer = await head(path);
    assert.equal(answer.status, 200, path);
    assert.equal(answer.body, '', 'HEAD has no body');
  }
  assert.deepEqual(calls(''), [], 'no nogg process started');
});

test('The roadmap shows task progress', async () => {
  const doc = example('roadmap');
  const change = doc.data.changes[0];
  change.tasks = [1, 2, 3, 4, 5].map((n) => ({ ...change.tasks[0], id: `TASK-BF-00${n}`, done: n <= 2, bead_status: n <= 2 ? 'closed' : 'open' }));
  change.tasks_done = 2;
  change.tasks_total = 5;
  const { get, calls } = await startWith({ roadmap: { stdout: JSON.stringify(doc) } });
  const body = JSON.parse((await get('/api/v1/roadmap')).body);
  assert.equal(body.error, null);
  const shown = body.data.changes[0];
  assert.deepEqual([shown.tasks_done, shown.tasks_total], [2, 5]);
  assert.deepEqual(shown.tasks.map((t) => t.bead_status), ['closed', 'closed', 'open', 'open', 'open']);
  assert.equal(body.data.archived.length, 3);
  assert.equal(calls('roadmap').length, 1);
});

test('The first ticket read after the idle window carries the new data', async () => {
  let now = Date.now();
  const made = makeRoot({ tickets: { stdout: JSON.stringify({ ...example('tickets'), data: { ...example('tickets').data, tickets: [] } }) } });
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const ticketsSource = createTicketsSource({ nogg, now: () => now });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg, ticketsSource } });
  const bound = await server.listen();
  cleanups.push(async () => {
    ticketsSource.stop();
    await server.close();
    made.remove();
  });
  const get = () => send({ port: bound.port, path: '/api/v1/tickets', headers: { Host: `127.0.0.1:${bound.port}` } });
  assert.deepEqual(JSON.parse((await get()).body).data.tickets, []);
  writeFileSync(join(made.root, 'stub.json'), '{}'); // the shared example: a board with tickets
  now += 6 * 60_000; // nobody looked for six minutes
  const body = JSON.parse((await get()).body);
  assert.deepEqual(body.data, example('tickets').data);
  assert.equal(body.stale, false);
});
