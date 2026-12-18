// Small tests of the reader lifecycle (architecture-improvements-36): in process, with a fake
// reader child and an injected clock; no process is started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createReaderManager, READER_SKIPS } from '../server/nogg-reader.js';
import { API_VERSION } from '../server/nogg-envelope.js';

const SETTINGS = { restartMs: 5_000, maxFailures: 3, maxHeaderBytes: 4096, maxLineBytes: 60 * 1024,
  slackMs: 5_000, killGraceMs: 10, drainMs: 10 };
const OPTS = { anyVersion: false, inheritStdin: false, timeoutMs: 1_000, maxBytes: 1024 };

function fakeChild() {
  const child = new EventEmitter();
  child.lines = [];
  child.signals = [];
  child.stdin = new EventEmitter();
  child.stdin.write = (text) => { child.lines.push(JSON.parse(text)); return true; };
  child.stdin.end = () => { child.stdin.ended = true; };
  child.stdout = new EventEmitter();
  child.kill = (signal) => { child.signals.push(signal); };
  child.unref = () => {};
  return child;
}

function harness({ argv = ['reader'], settings = SETTINGS, spawnFails = false } = {}) {
  const clock = { t: 1_000 };
  const children = [];
  const manager = createReaderManager({ argv, settings, now: () => clock.t,
    spawnReader: () => {
      if (spawnFails) throw new Error('no');
      const child = fakeChild();
      children.push(child);
      return child;
    } });
  const fallbacks = [];
  const fallback = (verb) => () => { fallbacks.push(verb); return Promise.resolve(`fallback:${verb}`); };
  const read = (verb, args = [], opts = OPTS) => manager.read(verb, args, opts, fallback(verb));
  return { manager, clock, children, fallbacks, read };
}
const envelope = (data) => JSON.stringify({ api_version: API_VERSION, ok: true, data });
const reply = (child, id, body, extra = {}) => child.stdout.emit('data',
  Buffer.from(JSON.stringify({ id, status: 0, error: null, length: Buffer.byteLength(body), ...extra }) + '\n' + body));

test('concurrent reads are correlated by id, answered out of order', async () => {
  const h = harness();
  const a = h.read('sessions');
  const b = h.read('tickets', ['--x']);
  assert.equal(h.children.length, 1, 'one reader serves both');
  const [first, second] = h.children[0].lines;
  assert.deepEqual(first.argv, ['api', 'sessions']);
  assert.deepEqual(second.argv, ['api', 'tickets', '--x']);
  assert.equal(second.id, first.id + 1);
  assert.equal(first.deadline_ms, 1_000);
  assert.equal(first.max_bytes, 1024);
  reply(h.children[0], second.id, envelope('B'));
  reply(h.children[0], first.id, envelope('A'));
  assert.deepEqual(await Promise.all([a, b]), ['A', 'B']);
  assert.deepEqual(h.fallbacks, []);
});

test('skipped verbs, inherited stdin, no argv and an oversized line go to the fallback', async () => {
  for (const verb of READER_SKIPS) assert.equal(await harness().read(verb), `fallback:${verb}`);
  assert.equal(await harness().read('sessions', [], { ...OPTS, inheritStdin: true }), 'fallback:sessions');
  const none = harness({ argv: null });
  assert.equal(await none.read('sessions'), 'fallback:sessions');
  assert.equal(none.children.length, 0);
  const big = harness();
  assert.equal(await big.read('sessions', ['x'.repeat(SETTINGS.maxLineBytes)]), 'fallback:sessions');
  assert.deepEqual(big.children[0].lines, []);
});

test('a refused read falls back and keeps the reader; reader errors reject', async () => {
  const h = harness();
  const refused = h.read('chat');
  reply(h.children[0], 1, '', { error: 'refused', status: null });
  assert.equal(await refused, 'fallback:chat');
  const slow = h.read('chat');
  reply(h.children[0], 2, '', { error: 'timeout', status: null });
  await assert.rejects(slow, { code: 'timeout' });
  const big = h.read('chat');
  reply(h.children[0], 3, '', { error: 'output_too_large', status: null });
  await assert.rejects(big, { code: 'output_too_large' });
  assert.equal(h.children.length, 1);
});

test('an unknown error header ends the reader and falls back', async () => {
  const h = harness();
  const p = h.read('chat');
  reply(h.children[0], 1, '', { error: 'weird', status: null });
  assert.equal(await p, 'fallback:chat');
  assert.deepEqual(h.children[0].signals, ['SIGTERM']);
  assert.equal(h.children[0].stdin.ended, true);
});

test('a malformed frame or a process exit falls back every pending read', async () => {
  const h = harness();
  const a = h.read('sessions');
  const b = h.read('tickets');
  h.children[0].stdout.emit('data', Buffer.from('not json\n'));
  assert.deepEqual(await Promise.all([a, b]), ['fallback:sessions', 'fallback:tickets']);
  h.clock.t += SETTINGS.restartMs;
  const c = h.read('sessions');
  h.children[1].emit('exit', 1);
  assert.equal(await c, 'fallback:sessions');
});

test('backoff: no restart before restartMs; after maxFailures reads stay on processes', async () => {
  const h = harness();
  for (let i = 0; i < SETTINGS.maxFailures; i += 1) {
    const p = h.read('sessions');
    h.children.at(-1).emit('exit', 1);
    await p;
    assert.equal(await h.read('sessions'), 'fallback:sessions', 'paused');
    h.clock.t += SETTINGS.restartMs;
  }
  assert.equal(h.children.length, SETTINGS.maxFailures);
  assert.equal(await h.read('sessions'), 'fallback:sessions');
  assert.equal(h.children.length, SETTINGS.maxFailures, 'given up');
});

test('a successful answer resets the failure count; a spawn throw counts as a failure', async () => {
  const h = harness();
  const p = h.read('sessions');
  h.children[0].emit('exit', 1);
  await p;
  h.clock.t += SETTINGS.restartMs;
  const q = h.read('sessions');
  reply(h.children[1], 2, envelope('ok'));
  assert.equal(await q, 'ok');
  const bad = harness({ spawnFails: true });
  assert.equal(await bad.read('sessions'), 'fallback:sessions');
  bad.clock.t += SETTINGS.restartMs - 1;
  assert.equal(await bad.read('sessions'), 'fallback:sessions');
});

test('a read past its deadline ends the reader and falls back', async () => {
  const h = harness({ settings: { ...SETTINGS, slackMs: 0, killGraceMs: 0, drainMs: 0 } });
  const p = h.read('sessions', [], { ...OPTS, timeoutMs: 5 });
  assert.equal(await p, 'fallback:sessions');
  assert.deepEqual(h.children[0].signals.slice(0, 1), ['SIGTERM']);
});

test('close ends the reader, falls back pending reads, and the next read starts a new one', async () => {
  const h = harness();
  h.manager.close();
  const p = h.read('sessions');
  h.manager.close();
  assert.equal(await p, 'fallback:sessions');
  assert.equal(h.children[0].stdin.ended, true);
  assert.deepEqual(h.children[0].signals, [], 'close only ends its input');
  h.children[0].emit('exit', 0);
  const q = h.read('sessions');
  assert.equal(h.children.length, 2, 'close is no failure: no pause');
  reply(h.children[1], 2, envelope('again'));
  assert.equal(await q, 'again');
});
