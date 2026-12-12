// TASK-CKP-001: the Cockpit's server side. Small with an injected clock: the shared read of
// `nogg api attention`. Medium (real server, fixed login, stub scripts/nogg): the read route answers
// GET and HEAD only and starts one process for many requests.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { createAttentionSource } from '../server/tickets-source.js';
import { manualClock } from './helpers/clock.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const example = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'attention.json'), 'utf8'));

// ---- the shared server read -------------------------------------------------------------------

function fakeNogg(result) {
  const calls = [];
  return { calls, async call(verb) { calls.push(verb); return result; } };
}

test('Browsers share one read', async () => {
  const time = manualClock(NOW);
  const nogg = fakeNogg({ items: [], total: 0, act: 0, watch: 0, sections: {} });
  const source = createAttentionSource({ nogg, now: time.now, timers: time.timers });
  // Three browsers show "Today" for one minute, each asking every 10 seconds.
  for (let second = 0; second < 60; second += 10) {
    await Promise.all([source.current(), source.current(), source.current()]);
    await time.advance(second === 50 ? 9_000 : 10_000);
  }
  assert.ok(nogg.calls.length <= 2, `${nogg.calls.length} reads`);
  assert.deepEqual([...new Set(nogg.calls)], ['attention']);
  await time.advance(5 * 60_000 + 60_000);
  const settled = nogg.calls.length;
  await time.advance(10 * 60_000);
  assert.equal(nogg.calls.length, settled, 'with no browser the refresher idles');
  source.stop();
});

test('A failed read keeps the last answer on the server too', async () => {
  const time = manualClock(NOW);
  let n = 0;
  const nogg = { async call() { if (++n > 1) throw Object.assign(new Error('x'), { code: 'timeout' }); return { items: [], total: 0, act: 1, watch: 0, sections: {} }; } };
  const source = createAttentionSource({ nogg, now: time.now, timers: time.timers });
  await source.current();
  await time.advance(31_000);
  const snapshot = await source.current();
  assert.equal(snapshot.stale, true);
  assert.equal(snapshot.data.act, 1);
  source.stop();
});

// ---- the route: reads only ----------------------------------------------------------------------

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => { for (const fn of cleanups) await fn(); });

async function start() {
  const made = makeRoot({});
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => { await server.close(); made.remove(); });
  const get = (path, method = 'GET', headers = {}) => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}`, ...headers } });
  return { get, calls: () => made.calls() };
}

test('The attention route answers the verb through the shared read, and only reads are routed', async () => {
  const { get, calls } = await start();
  const first = await get('/api/v1/attention');
  assert.equal(first.status, 200);
  const body = JSON.parse(first.body);
  assert.equal(body.error, null);
  assert.equal(body.data.act, example().data.act);
  await get('/api/v1/attention');
  await get('/api/v1/attention');
  // The first attention read asks the shared delivery refresher once first: `ci-failing` is read from
  // the delivery cache and "Needs you" never calls `gh` itself, so something has to have filled it.
  assert.deepEqual(calls(), ['api delivery', 'api attention'], 'three requests, one process per verb');
  const head = await get('/api/v1/attention', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const refused = await get('/api/v1/attention', method, { 'Content-Length': '0' });
    assert.ok([403, 404, 405].includes(refused.status), `${method} → ${refused.status}`);
  }
  assert.deepEqual(calls(), ['api delivery', 'api attention'], 'a write method starts no process');
});

test('The capabilities route reads `nogg api capabilities` once for many requests, and only reads are routed', async () => {
  const { get, calls } = await start();
  const first = await get('/api/v1/capabilities');
  assert.equal(first.status, 200);
  const body = JSON.parse(first.body);
  assert.equal(body.error, null);
  assert.deepEqual(body.data.agents.map((entry) => entry.agent), ['claude', 'codex', 'pi', 'antigravity']);
  await get('/api/v1/capabilities');
  assert.equal((await get('/api/v1/capabilities', 'HEAD')).status, 200);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const refused = await get('/api/v1/capabilities', method, { 'Content-Length': '0' });
    assert.ok([403, 404, 405].includes(refused.status), `${method} → ${refused.status}`);
  }
  assert.deepEqual(calls().filter((call) => call === 'api capabilities'), ['api capabilities'], 'one process for every request');
});
