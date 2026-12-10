// TASK-CON-005, medium: the real server on 127.0.0.1 port 0 with the real watcher supervision
// and a stub `scripts/nogg` whose `api watch` prints scripted lines and ends on cue
// (test/helpers/stub-nogg.cjs, "follow" mode). Every wait is bounded by 5 seconds.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { createAuth, cookieName, createSessionCheck, signCookie } from '../server/auth.js';
import { loadAssets } from '../server/assets.js';
import { createLive } from '../server/live.js';
import { createNoggClient } from '../server/nogg-client.js';
import { createSessionsSource } from '../server/sessions-source.js';
import { readOrCreateSecret, rotateSecret } from '../server/secret.js';
import { CONSOLE_DIR, makeRoot, send, stubEnv } from './helpers/root.js';
import { openStream } from './helpers/sse.js';

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const entry = (name, fields = {}) => ({ name, group: 'execution', status: 'working', role: 'lead', ...fields });
const WATCH = {
  follow: true,
  start: [JSON.stringify({
    api_version: 1, type: 'snapshot', generated_at: '2026-12-08T12:00:00Z',
    data: { groups: { orchestrator: [], planning: [], execution: [entry('lead-a')], loop: [] }, unmanaged: [{ harness: 'claude', status: 'idle', terminal_title: 'run {run}' }], herdr_down: false },
  })],
};

const cleanups = [];
after(async () => {
  for (const fn of cleanups.reverse()) await fn();
});

/** A server with the real watcher against the stub; `feed(line)` makes the stub print a line. */
async function startWith({ sessionCheck = fixedSession, deps = {}, stub = { watch: WATCH } } = {}) {
  const made = makeRoot(stub);
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const sessionsSource = createSessionsSource({ nogg });
  const live = createLive({ nogg, sessionsSource });
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets, sessionCheck, deps: { nogg, sessionsSource, live, ...deps },
  });
  const bound = await server.listen();
  live.start();
  cleanups.push(async () => {
    live.stop();
    sessionsSource.stop();
    await server.close();
    made.remove();
  });
  return {
    port: bound.port, host: `127.0.0.1:${bound.port}`, made, live,
    feed: (line) => appendFileSync(join(made.root, 'watch.feed'), `${line}\n`),
    stream: (headers = {}) => openStream({ port: bound.port, headers: { host: `127.0.0.1:${bound.port}`, ...headers } }),
    get: (path) => send({ port: bound.port, path, headers: { host: `127.0.0.1:${bound.port}` } }),
    calls: (verb) => made.calls().filter((line) => line === `api ${verb}`),
  };
}

test('A change reaches the browser', async () => {
  const t = await startWith();
  const stream = await t.stream();
  assert.equal(stream.status, 200);
  assert.match(stream.headers['content-type'], /^text\/event-stream/);
  assert.equal(stream.headers['cache-control'], 'no-store');
  assert.match(stream.headers['content-security-policy'], /default-src 'none'/);
  const snapshot = await stream.waitFor((f) => f.event === 'snapshot');
  assert.deepEqual(snapshot.data.data.groups.execution.map((s) => s.name), ['lead-a']);
  assert.equal(snapshot.data.data.unmanaged[0].terminal_title, 'run 1');
  const started = Date.now();
  t.feed(JSON.stringify({ api_version: 1, type: 'session.changed', session: entry('lead-a', { status: 'blocked' }) }));
  const change = await stream.waitFor((f) => f.event === 'change');
  assert.ok(Date.now() - started < 5000);
  assert.equal(change.data.event.session.status, 'blocked');
  t.feed(JSON.stringify({ api_version: 1, type: 'heartbeat', generated_at: '2026-12-08T12:00:15Z' }));
  await stream.waitFor((f) => f.event === 'heartbeat');
  stream.close();
});

test('a browser that connects later starts from the current state', async () => {
  const t = await startWith();
  const first = await t.stream();
  await first.waitFor((f) => f.event === 'snapshot');
  t.feed(JSON.stringify({ api_version: 1, type: 'session.changed', session: entry('lead-b', { status: 'idle' }) }));
  await first.waitFor((f) => f.event === 'change');
  const second = await t.stream();
  const snapshot = await second.waitFor((f) => f.event === 'snapshot');
  assert.deepEqual(snapshot.data.data.groups.execution.map((s) => s.name).sort(), ['lead-a', 'lead-b']);
  first.close();
  second.close();
});

test('A dead watcher is restarted with a fresh snapshot', async () => {
  const t = await startWith();
  const stream = await t.stream();
  await stream.waitFor((f) => f.event === 'snapshot');
  t.feed('#exit 1');
  const fresh = await stream.waitFor((f) => f.event === 'snapshot' && f.data.data.unmanaged[0].terminal_title === 'run 2');
  assert.ok(fresh);
  assert.equal(t.calls('watch').length, 2, 'one watcher at a time');
  stream.close();
});

test('The stream needs a login', async () => {
  const t = await startWith({ sessionCheck: createSessionCheck() });
  const stream = await t.stream();
  assert.equal(stream.status, 401);
  assert.equal(JSON.parse(stream.body).error.code, 'login_required');
  stream.close();
});

test('the stream is refused without a live source, and POST is not allowed', async () => {
  const made = makeRoot({});
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: {} });
  const { port } = await server.listen();
  try {
    const stream = await openStream({ port, headers: { host: `127.0.0.1:${port}` } });
    assert.equal(stream.status, 503);
    const post = await send({ port, method: 'POST', path: '/api/v1/events', headers: { host: `127.0.0.1:${port}` }, body: '{}' });
    assert.ok([403, 405].includes(post.status), String(post.status));
  } finally {
    await server.close();
    made.remove();
  }
});

test('Rotation closes open streams within one heartbeat', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-console-live-state-'));
  cleanups.push(() => rmSync(stateDir, { recursive: true, force: true }));
  const auth = createAuth({ stateDir });
  const t = await startWith({ sessionCheck: auth, deps: { streamHeartbeatMs: 100 } });
  const cookie = `${cookieName(t.port)}=${signCookie({ secret: readOrCreateSecret(stateDir), name: cookieName(t.port), nowMs: Date.now() })}`;
  const stream = await t.stream({ cookie });
  assert.equal(stream.status, 200);
  await stream.waitFor((f) => f.event === 'snapshot');
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.ok(stream.comments >= 1, 'the stream repeats its check on a heartbeat comment');
  rotateSecret(stateDir);
  const started = Date.now();
  await Promise.race([stream.ended, new Promise((_, fail) => setTimeout(() => fail(new Error('the stream stayed open')), 5000))]);
  assert.ok(Date.now() - started < 2000);
  assert.equal((await t.stream({ cookie })).status, 401, 'the old cookie no longer opens a stream');
});

test('The stream cap is its own', async () => {
  const t = await startWith({ deps: { streamLimit: 2 } });
  const open = [await t.stream(), await t.stream()];
  for (const stream of open) await stream.waitFor((f) => f.event === 'snapshot');
  const third = await t.stream();
  assert.equal(third.status, 503);
  assert.equal(JSON.parse(third.body).error.code, 'too_many_streams');
  assert.equal(third.headers['retry-after'], '5');
  assert.equal((await t.get('/')).status, 200, 'other requests are still served');
  open[0].close();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const again = await t.stream();
  assert.equal(again.status, 200, 'a freed slot is usable');
  open[1].close();
  again.close();
});

test('Polling is paused while live data flows', async () => {
  const t = await startWith();
  const stream = await t.stream();
  await stream.waitFor((f) => f.event === 'snapshot');
  const first = JSON.parse((await t.get('/api/v1/sessions')).body);
  const second = JSON.parse((await t.get('/api/v1/sessions')).body);
  for (const body of [first, second]) {
    assert.equal(body.live, true);
    assert.equal(body.stale, false);
    assert.deepEqual(body.data.groups.execution.map((s) => s.name), ['lead-a']);
  }
  assert.deepEqual(t.calls('sessions'), [], 'no `nogg api sessions` while the watcher delivers');
  stream.close();
});

test('polling resumes when the watcher cannot run', async () => {
  const t = await startWith({ stub: { watch: { status: 1, stdout: '' } } });
  const body = JSON.parse((await t.get('/api/v1/sessions')).body);
  assert.equal(body.live, undefined, 'no live data, so the single refresher answers');
  assert.equal(t.calls('sessions').length, 1);
});
