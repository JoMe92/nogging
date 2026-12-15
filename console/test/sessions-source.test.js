// TASK-CON-003: the single refresher (small, injected clock and timers) and the sessions route
// against a stub `scripts/nogg` that counts its calls.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { createSessionsSource } from '../server/sessions-source.js';
import { sessionsBody } from '../server/routes/sessions.js';
import { isEmpty } from '../web/format.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const EXAMPLE = {
  groups: {
    orchestrator: [{ name: 'orch', group: 'orchestrator' }],
    planning: [], loop: [],
    execution: [1, 2, 3, 4, 5].map((n) => ({ name: `lead-${n}`, group: 'execution' })),
  },
  unmanaged: [{ harness: 'claude', status: 'idle', working_directory: 'nogging', terminal_title: 'hand started' }],
};

// A manual clock: timers fire in order as `advance` moves time, microtasks settle between them.
function clock(start = NOW) {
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

function fakeNogg(results) {
  const calls = [];
  return {
    calls,
    async call(verb) {
      calls.push(verb);
      const result = typeof results === 'function' ? results(calls.length) : results;
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

test('the refresher idles without browsers', async () => {
  const time = clock();
  const nogg = fakeNogg({ groups: {}, unmanaged: [] });
  const source = createSessionsSource({ nogg, now: time.now, timers: time.timers });
  await time.advance(10 * 60_000);
  assert.equal(nogg.calls.length, 0);
  assert.equal(source.snapshot(), null);
  assert.equal(time.pending(), 0);
  source.stop();
});

test('one call serves many looks, then one every 15 seconds while someone looks', async () => {
  const time = clock();
  const nogg = fakeNogg((n) => ({ groups: {}, unmanaged: [], n }));
  const source = createSessionsSource({ nogg, now: time.now, timers: time.timers });
  const answers = await Promise.all(Array.from({ length: 10 }, () => source.current()));
  assert.equal(nogg.calls.length, 1);
  assert.ok(answers.every((a) => a.data.n === 1 && !a.stale));
  await time.advance(14_000);
  await source.current();
  assert.equal(nogg.calls.length, 1, 'inside the interval nothing is called');
  await time.advance(2_000);
  assert.equal(nogg.calls.length, 2, 'the refresher calls again after 15 s');
  source.stop();
});

test('after five minutes without a browser the refresher goes idle', async () => {
  const time = clock();
  const nogg = fakeNogg({ groups: {}, unmanaged: [] });
  const source = createSessionsSource({ nogg, now: time.now, timers: time.timers });
  await source.current();
  await time.advance(5 * 60_000);
  const callsWhileWatched = nogg.calls.length;
  assert.ok(callsWhileWatched >= 20 && callsWhileWatched <= 22, `${callsWhileWatched} calls in five minutes`);
  await time.advance(5 * 60_000);
  assert.ok(nogg.calls.length <= callsWhileWatched + 1, 'at most the call already due');
  assert.equal(time.pending(), 0);
  const idleCalls = nogg.calls.length;
  await source.current();
  assert.equal(nogg.calls.length, idleCalls + 1, 'a new look reads again');
  source.stop();
});

test('the refresher stops while paused and resumes after', async () => {
  const time = clock();
  const nogg = fakeNogg({ groups: {}, unmanaged: [] });
  const source = createSessionsSource({ nogg, now: time.now, timers: time.timers });
  await source.current();
  source.pause();
  await time.advance(60_000);
  assert.equal(nogg.calls.length, 1);
  await source.current();
  assert.equal(nogg.calls.length, 1, 'a look while paused starts nothing');
  source.resume();
  await time.advance(0);
  assert.equal(nogg.calls.length, 2, 'resuming reads again once the data is old');
  await time.advance(15_000);
  assert.equal(nogg.calls.length, 3);
  source.stop();
});

test('a failing call keeps the last snapshot and marks it stale', async () => {
  const time = clock();
  const nogg = fakeNogg((n) => (n === 1 ? { groups: { loop: [] }, unmanaged: [] } : Object.assign(new Error('boom'), { code: 'timeout' })));
  const source = createSessionsSource({ nogg, now: time.now, timers: time.timers });
  const first = await source.current();
  assert.equal(first.stale, false);
  await time.advance(15_000);
  const later = await source.current();
  assert.equal(later.stale, true);
  assert.equal(later.error.code, 'timeout');
  assert.equal(later.at, first.at, 'the time of the last good read is kept');
  assert.deepEqual(later.data, first.data);
  assert.equal(sessionsBody(later).error.message, 'nogg did not answer in time');
  assert.ok(!JSON.stringify(sessionsBody(later)).includes('boom'), 'the raw error text stays out of the answer');
  source.stop();
});

test('a failing first call is an error without data', async () => {
  const time = clock();
  const nogg = fakeNogg(Object.assign(new Error('x'), { code: 'spawn_failed' }));
  const source = createSessionsSource({ nogg, now: time.now, timers: time.timers });
  const first = await source.current();
  assert.equal(first.data, null);
  assert.equal(first.at, null);
  assert.deepEqual(sessionsBody(first).data, null);
  assert.equal(sessionsBody(first).fetched_at, null);
  source.stop();
});

// Medium: the real server, a fixed login, and a stub scripts/nogg that counts its calls.
const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => {
  for (const fn of cleanups) await fn();
});

async function startWith(stub) {
  const made = makeRoot(stub);
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const sessionsSource = createSessionsSource({ nogg });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg, sessionsSource } });
  const bound = await server.listen();
  cleanups.push(async () => {
    sessionsSource.stop();
    await server.close();
    made.remove();
  });
  const get = () => send({ port: bound.port, path: '/api/v1/sessions', headers: { Host: `127.0.0.1:${bound.port}` } });
  return { get, calls: () => made.calls().filter((line) => line.startsWith('api sessions')) };
}

test('Many browsers cause no extra calls', async () => {
  const { get, calls } = await startWith({});
  const answers = await Promise.all(Array.from({ length: 10 }, get));
  assert.ok(answers.every((a) => a.status === 200));
  assert.equal(calls().length, 1);
  const body = JSON.parse(answers[0].body);
  assert.deepEqual(Object.keys(body.data.groups), ['orchestrator', 'planning', 'execution', 'loop']);
});

test('Roles are grouped in the API answer', async () => {
  const doc = { api_version: 1, generated_at: '2026-12-08T12:00:00Z', data: EXAMPLE };
  const { get } = await startWith({ sessions: { stdout: JSON.stringify(doc) } });
  const body = JSON.parse((await get()).body);
  assert.equal(body.stale, false);
  assert.equal(body.error, null);
  assert.ok(Date.parse(body.fetched_at) > 0);
  assert.equal(body.data.groups.orchestrator[0].name, 'orch');
  assert.equal(body.data.groups.execution.length, 5);
  assert.equal(body.data.unmanaged[0].harness, 'claude');
});

test('An empty system says so in the API answer', async () => {
  const example = JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'sessions.json'), 'utf8'));
  const { get } = await startWith({});
  const body = JSON.parse((await get()).body);
  assert.deepEqual(body.data, example.data);
  assert.equal(isEmpty(body.data), true);
});

test('A failing nogg api sessions is an error answer, not a crash', async () => {
  const failure = { api_version: 1, generated_at: '2026-12-08T12:00:00Z', error: { code: 'source_failed', message: 'secret path /home/x' } };
  const { get } = await startWith({ sessions: { status: 1, stdout: JSON.stringify(failure) } });
  const answer = await get();
  assert.equal(answer.status, 200);
  const body = JSON.parse(answer.body);
  assert.equal(body.data, null);
  assert.equal(body.stale, true);
  assert.equal(body.error.code, 'source_failed');
  assert.ok(!answer.body.includes('/home/x'), 'nogg text does not reach the page');
});

// TASK-AIV-005 (Decision 5): after an idle period the first look waits, up to 5 s, for the read it starts.
test('after the idle window current() waits for the refresh it starts', async () => {
  const time = clock();
  const nogg = fakeNogg((n) => ({ groups: {}, unmanaged: [], n }));
  const source = createSessionsSource({ nogg, now: time.now, timers: time.timers });
  await source.current();
  await time.advance(11 * 60_000); // the refresher went idle; the last good read is old
  const answer = await source.current();
  assert.equal(answer.data.n, nogg.calls.length, 'the refreshed data, not the old snapshot');
  assert.equal(answer.stale, false);
  source.stop();
});

test('after the idle window a slow read gives the old snapshot marked stale after 5 s', async () => {
  const time = clock();
  let release;
  const nogg = {
    calls: 0,
    call() {
      this.calls += 1;
      return this.calls === 1 ? Promise.resolve({ groups: {}, unmanaged: [], n: 1 }) : new Promise((resolve) => { release = resolve; });
    },
  };
  const source = createSessionsSource({ nogg, now: time.now, timers: time.timers });
  await source.current();
  await time.advance(11 * 60_000);
  let answer = null;
  source.current().then((value) => { answer = value; });
  await time.advance(4_000);
  assert.equal(answer, null, 'still waiting inside the bound');
  await time.advance(1_500);
  assert.equal(answer.data.n, 1);
  assert.equal(answer.stale, true);
  release({ groups: {}, unmanaged: [], n: 2 });
  source.stop();
});
