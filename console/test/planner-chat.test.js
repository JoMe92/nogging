// The planning chat (console-product-workspace TASK-NCW-008). Small: the event filter and the
// request checks. Medium: nogg-client's
// `plannerTurn` and the turn manager against a fake `scripts/nogg` that speaks the turn protocol:
// the message on stdin and never in argv, split lines, cancel, a closed stream, a child that dies,
// the hard stop, and the grant written for the message's digest and gone afterwards.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLANNER_VERBS, createNoggClient } from '../server/nogg-client.js';
import { ALLOWED_FIELDS, ChatRefused, browserEvent, createChatTurns, turnFields } from '../server/planner/chat.js';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const OFFERED = [{ provider: 'zai', model: 'glm-5.3' }];
const CHAT = '0123456789abcdef0123456789abcdef';

// --- small ---

test('only known events and fields reach the browser', () => {
  assert.equal(browserEvent({ event: 'raw_frame', data: 1 }), null);
  assert.deepEqual(browserEvent({ api_version: 1, event: 'tool', name: 'project_read', state: 'running', args: { path: '/etc' } }),
    { event: 'tool', name: 'project_read', state: 'running' });
  assert.deepEqual(browserEvent({ event: 'usage', tokens: {}, session_file: '/x' }), { event: 'usage', tokens: {} });
  assert.deepEqual(Object.keys(ALLOWED_FIELDS), ['started', 'delta', 'tool', 'retry', 'usage', 'done']);
});

test('a turn request is checked before anything runs', () => {
  const ok = { request: 'req-0001', message: 'hi', provider: 'zai', model: 'glm-5.3', thinking: 'high' };
  assert.deepEqual(turnFields(ok, OFFERED), ok);
  const cases = [[{ request: 'x' }, 'bad_request'], [{ message: '' }, 'bad_request'], [{ message: 'x'.repeat(16385) }, 'too_large'],
    [{ model: 'gpt-6' }, 'model_unavailable'], [{ model: '--tools=bash' }, 'bad_request'], [{ thinking: 'ultra' }, 'bad_request']];
  for (const [change, code] of cases) {
    assert.throws(() => turnFields({ ...ok, ...change }, OFFERED), (e) => e instanceof ChatRefused && e.code === code, JSON.stringify(change));
  }
  assert.deepEqual([...PLANNER_VERBS], ['capabilities', 'turn']);
});

// --- medium ---

// A fake `scripts/nogg`: `planner turn --grant <id>` reads the message line, logs argv and the
// message, then follows the behaviour in behaviour.json: stream deltas (split mid-line), wait for
// a cancel or the end of stdin, die, or hang.
const FAKE = String.raw`#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const root = path.dirname(path.dirname(__filename));
const mode = JSON.parse(fs.readFileSync(path.join(root, 'behaviour.json'), 'utf8')).mode;
const log = (o) => fs.appendFileSync(path.join(root, 'log.jsonl'), JSON.stringify(o) + '\n');
const out = (o) => process.stdout.write(JSON.stringify({ api_version: 1, ...o }) + '\n');
let input = '';
let first = null;
let finished = false;
let pending = false; // half of a split line is out: nothing else may be written before the rest
const done = (o) => {
  if (pending) { setTimeout(() => done(o), 5); return; }
  if (!finished) { finished = true; out({ event: 'done', ...o }); setTimeout(() => process.exit(0), 20); }
};
process.on('SIGTERM', () => { log({ sigterm: true }); done({ status: 'cancelled' }); });
log({ argv: process.argv.slice(2) });
process.stdin.on('data', (chunk) => {
  input += chunk;
  if (first === null && input.includes('\n')) {
    first = JSON.parse(input.slice(0, input.indexOf('\n')));
    log({ message: first.message });
    input = input.slice(input.indexOf('\n') + 1);
    out({ event: 'started', request: 'req-0001', model: { provider: 'zai', id: 'glm-5.3', name: 'GLM' }, thinking: 'high', extra: 'dropped' });
    const piece = JSON.stringify({ api_version: 1, event: 'delta', text: 'Hel' }) + '\n';
    pending = true;
    process.stdout.write(piece.slice(0, 10));
    setTimeout(() => {
      process.stdout.write(piece.slice(10));
      pending = false;
      if (mode === 'complete') { out({ event: 'delta', text: 'lo' }); done({ status: 'completed', text: 'Hello' }); }
      if (mode === 'die') process.exit(3);
    }, 30);
  }
  if (first !== null && input.includes('cancel')) { log({ cancel: true }); done({ status: 'cancelled', text: 'Hel' }); }
});
process.stdin.on('end', () => {
  log({ eof: true });
  if (mode !== 'hang' && mode !== 'deaf') done({ status: 'cancelled' });
});
if (mode === 'deaf') process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
`;

function fakeRoot(mode) {
  const root = mkdtempSync(join(tmpdir(), 'nogg-planner-chat-'));
  dirs.push(root);
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'scripts', 'nogg'), FAKE);
  chmodSync(join(root, 'scripts', 'nogg'), 0o755);
  writeFileSync(join(root, 'behaviour.json'), JSON.stringify({ mode }));
  const state = join(root, 'state');
  mkdirSync(state, { mode: 0o700 });
  return {
    root, state,
    log: () => (existsSync(join(root, 'log.jsonl')) ? readFileSync(join(root, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    nogg: createNoggClient({ root, env: process.env }),
  };
}

function runTurn(nogg, limits, act = () => {}) {
  return new Promise((resolve) => {
    const events = [];
    const handle = nogg.plannerTurn({ grant: 'a'.repeat(32), message: 'secret idea' }, {
      onEvent: (e) => { events.push(e); act(e, handle); },
      onEnd: (error) => resolve({ events, error }),
    }, limits);
  });
}

test('a turn sends its message on stdin, never in argv, and ends with done', async () => {
  const fake = fakeRoot('complete');
  const { events, error } = await runTurn(fake.nogg);
  assert.equal(error, null);
  assert.deepEqual(events.map((e) => e.event), ['started', 'delta', 'delta', 'done']);
  const [start, message] = fake.log();
  assert.deepEqual(start.argv, ['planner', 'turn', '--grant', 'a'.repeat(32)]);
  assert.equal(message.message, 'secret idea');
});

test('cancel reaches nogg as a line, and a closed stream as the end of stdin', async () => {
  const fake = fakeRoot('wait');
  const cancelled = await runTurn(fake.nogg, {}, (e, h) => { if (e.event === 'delta') h.cancel(); });
  assert.equal(cancelled.error, null);
  assert.deepEqual(cancelled.events.at(-1), { api_version: 1, event: 'done', status: 'cancelled', text: 'Hel' });
  assert.ok(fake.log().some((row) => row.cancel));
});

test('a nogg that dies before done is an error, and one that ignores cancel is stopped', async () => {
  const died = await runTurn(fakeRoot('die').nogg);
  assert.equal(died.error?.code, 'exited');
  const deaf = fakeRoot('deaf');
  const started = Date.now();
  const stopped = await runTurn(deaf.nogg, { hardStopMs: 300, cancelGraceMs: 200 });
  assert.equal(stopped.error?.code, 'timeout');
  assert.ok(Date.now() - started < 5000);
});

test('the turn manager writes one grant per turn, runs one turn per chat and lets only its owner cancel', async () => {
  const fake = fakeRoot('wait');
  const turns = createChatTurns({ nogg: fake.nogg, stateDir: fake.state });
  const fields = turnFields({ request: 'req-0001', message: 'secret idea', provider: 'zai', model: 'glm-5.3', thinking: 'high' }, OFFERED);
  const events = [];
  let detach;
  let sawDelta;
  const delta = new Promise((resolve) => { sawDelta = resolve; });
  const ended = new Promise((resolve) => {
    ({ detach } = turns.start({ owner: 'o1', chat: CHAT, fields, sessionHash: 'h' }, {
      onEvent: (e) => { events.push(e); if (e.event === 'delta') sawDelta(); },
      onEnd: resolve,
    }));
  });
  const grants = readdirSync(join(fake.state, 'grants'));
  assert.equal(grants.length, 1);
  const grant = JSON.parse(readFileSync(join(fake.state, 'grants', grants[0]), 'utf8'));
  assert.equal(grant.action, 'planner.turn');
  assert.deepEqual(grant.params, { chat: CHAT, request: 'req-0001', provider: 'zai', model: 'glm-5.3', thinking: 'high',
    message_sha256: createHash('sha256').update('secret idea').digest('hex') });
  assert.ok(!JSON.stringify(grant).includes('secret idea'), 'the grant holds the digest, not the message');
  assert.throws(() => turns.start({ owner: 'o1', chat: CHAT, fields, sessionHash: 'h' }, { onEvent() {}, onEnd() {} }), { code: 'turn_running' });
  assert.equal(turns.cancel({ owner: 'o2', chat: CHAT, request: 'req-0001' }), false, 'another owner cannot cancel');
  assert.equal(turns.cancel({ owner: 'o1', chat: CHAT, request: 'req-9999' }), false, 'another request is not cancelled');
  await delta;
  detach(); // the browser went away
  assert.equal(await ended, null);
  assert.equal(events.at(-1).event, 'done');
  assert.ok(events.every((e) => !('api_version' in e) && !('extra' in e)), 'only browser fields');
  assert.ok(fake.log().some((row) => row.cancel || row.eof));
  assert.deepEqual(readdirSync(join(fake.state, 'grants')), [], 'the grant is gone');
  assert.equal(turns.running, 0);
});

test('an owner runs at most two turns at once', () => {
  const nogg = { plannerTurn: () => ({ cancel() {}, stop() {} }) };
  const state = mkdtempSync(join(tmpdir(), 'nogg-planner-chat-'));
  dirs.push(state);
  const turns = createChatTurns({ nogg, stateDir: state });
  const fields = { request: 'req-0001', message: 'm', provider: 'zai', model: 'glm-5.3', thinking: 'low' };
  turns.start({ owner: 'o1', chat: 'a'.repeat(32), fields, sessionHash: 'h' }, { onEvent() {}, onEnd() {} });
  turns.start({ owner: 'o1', chat: 'b'.repeat(32), fields, sessionHash: 'h' }, { onEvent() {}, onEnd() {} });
  assert.throws(() => turns.start({ owner: 'o1', chat: 'c'.repeat(32), fields, sessionHash: 'h' }, { onEvent() {}, onEnd() {} }), { code: 'too_many_turns' });
  turns.start({ owner: 'o2', chat: 'c'.repeat(32), fields, sessionHash: 'h' }, { onEvent() {}, onEnd() {} });
  assert.throws(() => turns.start({ owner: '', chat: 'd'.repeat(32), fields, sessionHash: 'h' }, { onEvent() {}, onEnd() {} }), { code: 'owner_required' });
  assert.equal(turns.running, 3);
});
