// The planning chat (console-product-workspace TASK-NCW-008). Small: the browser's line splitter,
// turn reducer and byte budget, the event filter and the request checks. Medium: nogg-client's
// `plannerTurn` and the turn manager against a fake `scripts/nogg` that speaks the turn protocol:
// the message on stdin and never in argv, split lines, cancel, a closed stream, a child that dies,
// the hard stop, and the grant written for the message's digest and gone afterwards; the routes on
// a real server (owner only, NDJSON stream, cancel, disconnect, limits); and the panel on the fake
// document (Enter, Shift+Enter and IME, answers as text, Stop and Retry).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLANNER_VERBS, createNoggClient } from '../server/nogg-client.js';
import { ALLOWED_FIELDS, ChatRefused, MAX_TURNS_TOTAL, MESSAGE_MAX_BYTES, browserEvent, createChatTurns, turnFields } from '../server/planner/chat.js';
import {
  MESSAGE_MAX_BYTES as BROWSER_MAX_BYTES, announce, canRetry, createLineSplitter, interrupted, messageBytes, newTurn, quotaText,
  reduceTurn, requestId,
} from '../web/planner-chat.js';
import { createConsoleServer } from '../server/server.js';
import { csrfToken } from '../server/csrf.js';
import plannerRoute from '../server/routes/planner.js';
import { openPlannerState } from '../server/planner/store.js';
import { createOwners } from '../server/planner/owner.js';
import { createDrafts } from '../server/planner/drafts.js';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const OFFERED = [{ provider: 'zai', model: 'glm-5.3' }];
const CHAT = '0123456789abcdef0123456789abcdef';

// --- small ---

test('the line splitter keeps U+2028 and split multi-byte characters inside a line', () => {
  const splitter = createLineSplitter();
  const bytes = new TextEncoder().encode(`${JSON.stringify({ event: 'delta', text: 'a b ü' })}\n`);
  const cut = bytes.indexOf(0xc3) + 1; // inside "ü"
  assert.deepEqual(splitter.feed(bytes.slice(0, cut)), []);
  assert.deepEqual(splitter.feed(bytes.slice(cut)), [{ event: 'delta', text: 'a b ü' }]);
  assert.throws(() => createLineSplitter().feed('not json\n'));
});

test('a turn streams, shows the running tool and ends once', () => {
  let turn = newTurn('t1', 'hi');
  assert.equal(turn.status, 'sending');
  turn = reduceTurn(turn, { event: 'started', model: { provider: 'zai', id: 'glm-5.3', name: 'GLM' }, thinking: 'high' });
  turn = reduceTurn(turn, { event: 'delta', text: 'Hel' });
  turn = reduceTurn(turn, { event: 'tool', name: 'project_read', state: 'running' });
  assert.equal(turn.tool, 'project_read');
  assert.match(announce(turn), /project_read/);
  turn = reduceTurn(turn, { event: 'tool', name: 'project_read', state: 'done' });
  assert.equal(turn.tool, null);
  turn = reduceTurn(turn, { event: 'delta', text: 'lo' });
  assert.equal(turn.text, 'Hello');
  turn = reduceTurn(turn, { event: 'usage', tokens: { total: 9 }, cost: null, context_percent: 2 });
  turn = reduceTurn(turn, { event: 'done', status: 'completed', text: 'Hello.' });
  assert.deepEqual([turn.status, turn.text, turn.usage.contextPercent, turn.error], ['completed', 'Hello.', 2, null]);
  assert.equal(reduceTurn(turn, { event: 'delta', text: 'late' }), turn, 'nothing follows done');
  assert.equal(canRetry(turn), false);
});

test('a stopped, failed or broken turn keeps its text and can be retried', () => {
  let turn = reduceTurn(reduceTurn(newTurn('t1', 'hi'), { event: 'delta', text: 'part' }), { event: 'done', status: 'cancelled' });
  assert.deepEqual([turn.status, turn.text], ['cancelled', 'part']);
  assert.ok(canRetry(turn));
  turn = interrupted(reduceTurn(newTurn('t2', 'hi'), { event: 'delta', text: 'x' }));
  assert.deepEqual([turn.status, turn.code, turn.text], ['failed', 'interrupted', 'x']);
  assert.ok(canRetry(turn));
  const refused = reduceTurn(newTurn('t3', 'hi'), { event: 'done', status: 'refused', code: 'not_allowed', message: 'no' });
  assert.equal(canRetry(refused), false);
  assert.equal(reduceTurn(newTurn('t4', 'hi'), { event: 'done', status: 'weird' }).status, 'failed');
  assert.match(requestId(), /^t[0-9a-f]{24}$/);
});

test('the byte budget and the Pi quota line', () => {
  assert.equal(BROWSER_MAX_BYTES, MESSAGE_MAX_BYTES);
  assert.equal(messageBytes('ü'), 2);
  const usage = { quota: { harnesses: [{ harness: 'claude', windows: [] },
    { harness: 'pi', state: 'ok', windows: [{ label: '5 h', state: 'known', used_percent: 41.6 }, { label: 'week', state: 'unknown' }] }] } };
  assert.equal(quotaText(usage), '5 h 42 % genutzt');
  assert.equal(quotaText({ quota: { harnesses: [{ harness: 'pi', state: 'not_sampled', windows: [] }] } }), 'noch nicht erfasst');
  assert.equal(quotaText(null), null);
});

test('only known events and fields reach the browser', () => {
  assert.equal(browserEvent({ event: 'raw_frame', data: 1 }), null);
  assert.deepEqual(browserEvent({ api_version: 1, event: 'tool', name: 'project_read', state: 'running', args: { path: '/etc' } }),
    { event: 'tool', name: 'project_read', state: 'running' });
  assert.deepEqual(browserEvent({ event: 'usage', tokens: {}, session_file: '/x' }), { event: 'usage', tokens: {} });
  assert.deepEqual(Object.keys(ALLOWED_FIELDS), ['started', 'delta', 'tool', 'retry', 'usage', 'done']);
});

test('a turn request is checked before anything runs', () => {
  const ok = { request: 'req-0001', message: 'hi', provider: 'zai', model: 'glm-5.3', thinking: 'high' };
  assert.deepEqual(turnFields(ok, OFFERED), { ...ok, runtime: 'pi' }); // no client named is Pi
  assert.ok(turnFields({ ...ok, message: 'x'.repeat(MESSAGE_MAX_BYTES) }, OFFERED), 'at the byte limit');
  const cases = [[{ request: 'x' }, 'bad_request'], [{ message: '' }, 'bad_request'], [{ message: 'x'.repeat(MESSAGE_MAX_BYTES + 1) }, 'too_large'],
    [{ message: 'ü'.repeat(MESSAGE_MAX_BYTES / 2 + 1) }, 'too_large'],
    [{ model: 'gpt-6' }, 'model_unavailable'], [{ model: '--tools=bash' }, 'bad_request'], [{ thinking: 'ultra' }, 'bad_request'], [{ runtime: 'shell' }, 'bad_request']];
  for (const [change, code] of cases) {
    assert.throws(() => turnFields({ ...ok, ...change }, OFFERED), (e) => e instanceof ChatRefused && e.code === code, JSON.stringify(change));
  }
  assert.deepEqual([...PLANNER_VERBS], ['capabilities', 'turn', 'source', 'web-search']);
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

test('an owner runs at most two turns at once', async () => {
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

test('the server-wide cap counts turns across owners and a refusal starts nothing', () => {
  const started = [];
  const nogg = { plannerTurn: () => { started.push(1); return { cancel() {}, stop() {} }; } };
  const state = mkdtempSync(join(tmpdir(), 'nogg-planner-chat-'));
  dirs.push(state);
  assert.equal(MAX_TURNS_TOTAL, 6, 'the default is two owners at their per-owner cap and then some');
  const turns = createChatTurns({ nogg, stateDir: state, maxTotal: 3 });
  const fields = { request: 'req-0001', message: 'm', provider: 'zai', model: 'glm-5.3', thinking: 'low' };
  const go = (owner, chat) => turns.start({ owner, chat: chat.repeat(32), fields, sessionHash: 'h' }, { onEvent() {}, onEnd() {} });
  go('o1', 'a'); go('o1', 'b'); go('o2', 'c');
  const grantsBefore = readdirSync(join(state, 'grants')).length;
  assert.throws(() => go('o3', 'd'), { code: 'planner_busy', status: 429 });
  assert.throws(() => turns.check('o3', 'd'.repeat(32)), { code: 'planner_busy' });
  assert.equal(started.length, 3, 'nothing started');
  assert.equal(readdirSync(join(state, 'grants')).length, grantsBefore, 'no grant was written');
  assert.equal(turns.running, 3, 'earlier turns keep running');
  assert.throws(() => go('o1', 'e'), { code: 'too_many_turns' }, 'the per-owner cap still answers first');
});

// --- medium: the routes on a real server, with a fake turn runner in place of nogg ---

const SECRET = Buffer.alloc(32, 9);
const CAPS = { runtime: 'pi', available: true, reason: null, models: [{ provider: 'zai', model: 'glm-5.3', effort: 'high', state: 'ready' }],
  efforts: ['low', 'high'], tools: ['project_list', 'project_read', 'project_search'] };

function fakeNogg(caps = CAPS) {
  const turns = [];
  return {
    turns,
    plannerCapabilities: async () => caps,
    plannerTurn({ grant, message }, { onEvent, onEnd }) {
      const turn = { grant, message, onEvent, onEnd, cancelled: 0 };
      turns.push(turn);
      const handle = { cancel() { turn.cancelled += 1; onEvent({ api_version: 1, event: 'done', status: 'cancelled', text: 'part' }); onEnd(null); } };
      handle.stop = handle.cancel;
      return handle;
    },
  };
}

async function chatServer(nogg, extraDeps = () => ({})) {
  const root = mkdtempSync(join(tmpdir(), 'nogg-planner-chat-root-'));
  dirs.push(root);
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const state = openPlannerState({ stateDir, root });
  const owners = createOwners(state);
  const mine = await owners.enrol('Laptop');
  const theirs = await owners.enrol('Other');
  const drafts = createDrafts(state);
  const draft = drafts.create(mine.owner, { title: 'Idea' });
  const foreign = drafts.create(theirs.owner, { title: 'Not yours' });
  const sessionCheck = { check: () => ({ ok: true, session: { id: 'session-1' } }) };
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck, routes: [plannerRoute],
    deps: { stateDir, root, secrets: { current: () => SECRET }, nogg, streamHeartbeatMs: 50, ...extraDeps(stateDir) },
  });
  const { port } = await server.listen();
  after(() => server.close());
  const origin = `http://127.0.0.1:${port}`;
  const cookieOf = (made) => `nogg-owner-${port}=${made.key}`;
  const call = (method, path, { body, cookie = cookieOf(mine), signal } = {}) => fetch(`${origin}${path}`, {
    method, signal,
    headers: { ...(cookie ? { cookie } : {}), ...(method === 'POST' ? { origin, 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, 'session-1') } : {}) },
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });
  return { call, draft, foreign, theirs: cookieOf(theirs), owners, mine };
}

const lines = (text) => text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
const TURN = { request: 'req-00000001', message: 'Compare two queues', provider: 'zai', model: 'glm-5.3', thinking: 'high' };
const tick = () => new Promise((r) => setTimeout(r, 20));

test('routes: only the owner of a draft starts its turn, and the stream is NDJSON of browser events', async () => {
  const nogg = fakeNogg();
  const { call, draft, foreign, theirs } = await chatServer(nogg);
  assert.equal((await call('GET', '/api/v1/planner/chat', { cookie: null })).status, 403, 'a login alone sees no chat');
  assert.deepEqual(await (await call('GET', '/api/v1/planner/chat')).json(), CAPS);
  const notMine = await call('POST', `/api/v1/planner/drafts/${foreign.id}/turn`, { body: TURN });
  assert.equal((await notMine.json()).error.code, 'unknown_draft');
  const noCookie = await call('POST', `/api/v1/planner/drafts/${draft.id}/turn`, { body: TURN, cookie: null });
  assert.equal(noCookie.status, 403);
  const wrongModel = await call('POST', `/api/v1/planner/drafts/${draft.id}/turn`, { body: { ...TURN, model: 'gpt-6' } });
  assert.equal((await wrongModel.json()).error.code, 'model_unavailable');
  assert.equal(nogg.turns.length, 0, 'no refused request reached nogg');

  const answer = call('POST', `/api/v1/planner/drafts/${draft.id}/turn`, { body: TURN });
  while (!nogg.turns.length) await tick();
  const [turn] = nogg.turns;
  assert.equal(turn.message, TURN.message);
  turn.onEvent({ api_version: 1, event: 'started', request: TURN.request, model: { provider: 'zai', id: 'glm-5.3' }, thinking: 'high' });
  turn.onEvent({ api_version: 1, event: 'tool', name: 'project_read', state: 'running', args: { path: '/etc/passwd' } });
  turn.onEvent({ api_version: 1, event: 'raw', frame: {} });
  turn.onEvent({ api_version: 1, event: 'delta', text: '<b>Hi</b> ' });
  turn.onEvent({ api_version: 1, event: 'done', status: 'completed', text: '<b>Hi</b>' });
  turn.onEnd(null);
  const response = await answer;
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/x-ndjson/);
  const events = lines(await response.text());
  assert.deepEqual(events.map((e) => e.event), ['started', 'tool', 'delta', 'done']);
  assert.deepEqual(events[1], { event: 'tool', name: 'project_read', state: 'running' });
  assert.equal(events[2].text, '<b>Hi</b> ');
  // Another owner cannot stop a turn; a finished turn is no longer there to stop.
  assert.equal((await call('POST', `/api/v1/planner/drafts/${draft.id}/turn/cancel`, { body: { request: TURN.request }, cookie: theirs })).status, 404);
});

test('routes: cancel stops the owner\'s turn, and a closed stream cancels it too', async () => {
  const nogg = fakeNogg();
  const { call, draft } = await chatServer(nogg);
  const answer = call('POST', `/api/v1/planner/drafts/${draft.id}/turn`, { body: TURN });
  while (!nogg.turns.length) await tick();
  const busy = await call('POST', `/api/v1/planner/drafts/${draft.id}/turn`, { body: { ...TURN, request: 'req-00000002' } });
  assert.equal((await busy.json()).error.code, 'turn_running');
  const stopped = await call('POST', `/api/v1/planner/drafts/${draft.id}/turn/cancel`, { body: { request: TURN.request } });
  assert.equal(stopped.status, 202);
  const events = lines(await (await answer).text());
  assert.deepEqual(events.at(-1), { event: 'done', status: 'cancelled', text: 'part' });

  const abort = new AbortController();
  const gone = call('POST', `/api/v1/planner/drafts/${draft.id}/turn`, { body: { ...TURN, request: 'req-00000003' }, signal: abort.signal });
  while (nogg.turns.length < 2) await tick();
  await (await gone).body.getReader().read().catch(() => {});
  abort.abort();
  for (let i = 0; i < 50 && !nogg.turns[1].cancelled; i += 1) await tick();
  assert.equal(nogg.turns[1].cancelled, 1, 'the browser went away: the turn is cancelled');
});

test('routes: a third owner is refused at the server-wide cap, and a revoked device ends its stream', async () => {
  const nogg = fakeNogg();
  const { call, draft, foreign, theirs, owners, mine } = await chatServer(nogg,
    (stateDir) => ({ plannerTurns: createChatTurns({ nogg, stateDir, maxTotal: 1 }) }));
  const first = call('POST', `/api/v1/planner/drafts/${draft.id}/turn`, { body: TURN });
  while (!nogg.turns.length) await tick();
  const busy = await call('POST', `/api/v1/planner/drafts/${foreign.id}/turn`, { body: { ...TURN, request: 'req-00000009' }, cookie: theirs });
  assert.equal(busy.status, 429);
  assert.equal((await busy.json()).error.code, 'planner_busy');
  assert.equal(nogg.turns.length, 1, 'the refused turn started nothing');
  assert.equal(nogg.turns[0].cancelled, 0, 'the earlier owner\'s turn keeps running');

  // The owner revokes the device that streams: the next heartbeat ends the stream and the turn.
  owners.revoke({ owner: mine.owner, device: mine.device }, mine.device);
  for (let i = 0; i < 50 && !nogg.turns[0].cancelled; i += 1) await tick();
  assert.equal(nogg.turns[0].cancelled, 1, 'the revoked device\'s turn was cancelled');
  const events = lines(await (await first).text());
  assert.equal(events.at(-1).event, 'done', 'the stream ended');
});

test('routes: an unavailable chat and an oversized body are refused before nogg runs', async () => {
  const nogg = fakeNogg({ ...CAPS, available: false, reason: 'the planning chat is off on this host' });
  const { call, draft } = await chatServer(nogg);
  const off = await call('POST', `/api/v1/planner/drafts/${draft.id}/turn`, { body: TURN });
  assert.deepEqual([off.status, (await off.json()).error.code], [503, 'unavailable']);
  const big = await call('POST', `/api/v1/planner/drafts/${draft.id}/turn`, { body: { ...TURN, message: 'x'.repeat(17 * 1024) } });
  assert.equal(big.status, 413);
  assert.equal(nogg.turns.length, 0);
});

// --- the panel on the fake document ---

test('the panel: Enter sends, Shift+Enter and an IME do not, answers are text, Stop and Retry act on the turn', async () => {
  const { find, findAll, textOf } = await import('./helpers/fake-dom.js');
  const { mountChat, chatPanel } = await import('../web/views/planner-chat-panel.js');
  const sends = [];
  const view = chatPanel({ send: (text) => sends.push(text), stop() {} });
  const key = (props) => view.message.listeners.keydown.forEach((fn) => fn({ preventDefault() {}, shiftKey: false, isComposing: false, ...props }));
  view.message.value = 'hello';
  key({ key: 'Enter', shiftKey: true });
  key({ key: 'Enter', isComposing: true });
  assert.deepEqual(sends, []);
  key({ key: 'Enter' });
  assert.deepEqual(sends, ['hello']);

  let emit;
  let release;
  const calls = [];
  const api = {
    chat: async () => ({ ok: true, body: CAPS }),
    turn: (id, fields, onEvent) => { calls.push(fields); emit = onEvent; return new Promise((r) => { release = r; }); },
    cancel: async (id, request) => { calls.push({ cancel: request }); return { ok: true }; },
  };
  const host = document.createElement('div');
  const chat = mountChat(host, { api, draftId: CHAT, readUsage: async () => null });
  await tick();
  const textarea = find(host, (n) => n.tag === 'textarea');
  textarea.value = 'Plan alerts';
  textarea.listeners.keydown.forEach((fn) => fn({ key: 'Enter', preventDefault() {} }));
  assert.deepEqual(calls[0], { request: calls[0].request, message: 'Plan alerts', provider: 'zai', model: 'glm-5.3', thinking: 'high', runtime: 'pi' });
  emit({ event: 'started', model: { provider: 'zai', id: 'glm-5.3', name: 'GLM' }, thinking: 'high' });
  emit({ event: 'tool', name: 'project_read', state: 'running' });
  emit({ event: 'delta', text: '<img src=x onerror=alert(1)>' });
  assert.match(textOf(host), /Der Planer liest das Projekt \(project_read\)/);
  assert.equal(findAll(host, (n) => n.tag === 'img').length, 0, 'an answer is text, never markup');
  assert.match(textOf(host), /<img src=x/);
  const stop = find(host, (n) => n.tag === 'button' && textOf(n) === 'Stopp');
  assert.equal(stop.disabled, false);
  stop.listeners.click.forEach((fn) => fn());
  await tick();
  assert.deepEqual(calls[1], { cancel: calls[0].request });
  emit({ event: 'done', status: 'cancelled', text: 'partial' });
  release({ ok: true });
  await tick();
  assert.match(find(host, (n) => n.attrs.role === 'status').textContent, /Gestoppt/);
  const retry = find(host, (n) => n.tag === 'button' && textOf(n) === 'Erneut versuchen');
  retry.listeners.click.forEach((fn) => fn());
  assert.equal(calls[2].message, 'Plan alerts');
  assert.notEqual(calls[2].request, calls[0].request, 'a retry is a new turn');
  chat.leave();
});

// --- the contract: schemas/console-api/v1/planner-chat.schema.json ---

function conforms(schema, value, defs, where = '$') {
  if (schema.$ref) return conforms(defs[schema.$ref.replace('#/$defs/', '')], value, defs, where);
  if (schema.oneOf) {
    const fits = schema.oneOf.filter((option) => { try { return conforms(option, value, defs, where); } catch { return false; } });
    assert.equal(fits.length, 1, `${where} fits ${fits.length} of the oneOf options`);
    return true;
  }
  if (schema.enum) assert.ok(schema.enum.includes(value), `${where}: ${JSON.stringify(value)} is not in the enum`);
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value;
  const types = [schema.type ?? []].flat();
  if (types.length) assert.ok(types.includes(type) || (types.includes('number') && type === 'integer'), `${where} is ${type}`);
  if (schema.pattern) assert.match(value, new RegExp(schema.pattern), where);
  if (schema.maxLength && typeof value === 'string') assert.ok([...value].length <= schema.maxLength, where);
  if (type === 'object') {
    for (const key of schema.required ?? []) assert.ok(key in value, `${where}.${key} is required`);
    for (const [key, item] of Object.entries(value)) {
      if (schema.properties?.[key]) conforms(schema.properties[key], item, defs, `${where}.${key}`);
      else assert.notEqual(schema.additionalProperties, false, `${where}.${key} is not in the contract`);
    }
  }
  if (type === 'array' && schema.items) value.forEach((item, i) => conforms(schema.items, item, defs, `${where}[${i}]`));
  return true;
}

test('the chat contract: its examples, the browser events and the event fields agree', () => {
  const schema = JSON.parse(readFileSync(new URL('../../schemas/console-api/v1/planner-chat.schema.json', import.meta.url), 'utf8'));
  for (const name of ['capabilities', 'turn_event', 'cancelled']) {
    const examples = schema.$defs[name].examples ?? [];
    assert.ok(examples.length > 0, `${name} has an example`);
    for (const value of examples) conforms(schema, value, schema.$defs, name);
  }
  conforms(schema, CAPS, schema.$defs, 'CAPS');
  // Every field the Console passes on is in the contract, and nothing more.
  for (const [type, fields] of Object.entries(ALLOWED_FIELDS)) {
    assert.deepEqual([...fields, 'event'].sort(), Object.keys(schema.$defs[type].properties).sort(), type);
  }
  const shown = browserEvent({ api_version: 1, event: 'done', status: 'failed', code: 'timeout', message: 'too long', extra: 1 });
  conforms(schema, shown, schema.$defs, 'done');
});

// TASK-CS2-011: the planner chat's model states, efforts and sizes are German words.
test('model states, efforts and turn sizes read in German', async () => {
  const { modelStateLabel, effortLabel, usageLabel } = await import('../web/views/planner-chat-panel.js');
  assert.deepEqual(['ready', 'not_ready', 'invalid', 'unknown'].map(modelStateLabel), ['bereit', 'nicht bereit', 'ungültig', 'unbekannt']);
  assert.deepEqual(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map(effortLabel),
    ['aus', 'minimal', 'niedrig', 'mittel', 'hoch', 'sehr hoch', 'maximal']);
  assert.equal(usageLabel({ tokens: { total: 120 }, contextPercent: 4 }), '120 Tokens, Kontext 4 %');
  assert.equal(usageLabel({}), null);
});
