// TASK-CON-005, small: the server's watcher supervision with a fake `nogg` and an injected
// clock, and the frames of the event stream. Nothing sleeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromSnapshot } from '../web/live-state.js';
import { createLive } from '../server/live.js';
import { frameOf } from '../server/routes/events.js';
import { manualClock } from './helpers/clock.js';

const entry = (name, fields = {}) => ({ name, group: 'execution', status: 'working', ...fields });
const SNAPSHOT = {
  groups: { orchestrator: [entry('orch', { group: 'orchestrator' })], planning: [], execution: [entry('lead-a'), entry('lead-b')], loop: [] },
  unmanaged: [{ harness: 'claude', status: 'idle' }],
  herdr_down: false,
};

test('the server frames: snapshot, change, heartbeat, and nothing else', () => {
  const state = fromSnapshot(SNAPSHOT);
  assert.match(frameOf({ type: 'snapshot', at: 0, state }), /^event: snapshot\ndata: \{"at":"1970-01-01T00:00:00.000Z","data":\{"groups":/);
  const change = frameOf({ type: 'change', at: 0, event: { type: 'session.removed', name: 'x' } });
  assert.equal(change, 'event: change\ndata: {"at":"1970-01-01T00:00:00.000Z","event":{"type":"session.removed","name":"x"}}\n\n');
  assert.equal(frameOf({ type: 'heartbeat', at: 0 }), 'event: heartbeat\ndata: {"at":"1970-01-01T00:00:00.000Z"}\n\n');
  assert.equal(frameOf({ type: 'closed', at: 0 }), null);
  // Text with a line break stays on one data line, so a hostile title cannot forge a frame.
  const hostile = frameOf({ type: 'change', at: 0, event: { type: 'agent.changed', agent: { terminal_title: 'a\n\nevent: x' } } });
  assert.equal(hostile.split('\n\n').length, 2);
  assert.equal(hostile.split('\n').filter((line) => line.startsWith('event:')).length, 1);
});

// ---- the server's watcher supervision, with a fake nogg ------------------------------------

function fakeNogg() {
  const runs = [];
  return {
    runs,
    stream(verb, args, handlers) {
      const run = { verb, args, handlers, stopped: false, handle: { stop() { run.stopped = true; } } };
      runs.push(run);
      return run.handle;
    },
  };
}

function liveWith(options = {}) {
  const time = manualClock();
  const nogg = fakeNogg();
  const source = { log: [], pause() { this.log.push('pause'); }, resume() { this.log.push('resume'); } };
  const live = createLive({ nogg, sessionsSource: source, now: time.now, timers: time.timers, ...options });
  const messages = [];
  return { time, nogg, source, live, messages, listen: () => live.subscribe((m) => messages.push(m)) };
}

const snapshotEvent = { api_version: 1, type: 'snapshot', data: SNAPSHOT };

test('one watch is started, and polling pauses while it delivers and resumes when it ends', async () => {
  const { nogg, source, live, time } = liveWith();
  live.start();
  live.start();
  assert.equal(nogg.runs.length, 1, 'exactly one watcher');
  assert.deepEqual(nogg.runs[0].args, []);
  assert.equal(nogg.runs[0].verb, 'watch');
  assert.equal(live.answer(), null, 'nothing is live before the first snapshot');
  assert.deepEqual(source.log, []);
  nogg.runs[0].handlers.onEvent(snapshotEvent);
  assert.deepEqual(source.log, ['pause']);
  assert.equal(live.answer().live, true);
  nogg.runs[0].handlers.onEvent({ api_version: 1, type: 'heartbeat' });
  assert.deepEqual(source.log, ['pause'], 'a heartbeat pauses nothing again');
  nogg.runs[0].handlers.onEnd(null);
  assert.deepEqual(source.log, ['pause', 'resume']);
  assert.equal(live.answer(), null, 'stale data is not served as live');
  live.stop();
  await time.advance(60_000);
  assert.equal(nogg.runs.length, 1, 'a stopped Console restarts nothing');
});

test('A dead watcher is restarted with a capped backoff', async () => {
  const { nogg, time, live } = liveWith();
  live.start();
  const delays = [];
  for (let i = 0; i < 9; i += 1) {
    const before = nogg.runs.length;
    nogg.runs.at(-1).handlers.onEnd(new Error('exited'));
    let waited = 0;
    while (nogg.runs.length === before && waited < 40_000) {
      await time.advance(100);
      waited += 100;
    }
    delays.push(waited);
  }
  assert.deepEqual(delays, [500, 1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  live.stop();
});

test('a watcher that lived long restarts quickly again', async () => {
  const { nogg, time, live } = liveWith();
  live.start();
  nogg.runs[0].handlers.onEnd(null);
  await time.advance(500);
  nogg.runs[1].handlers.onEnd(null);
  await time.advance(1000);
  assert.equal(nogg.runs.length, 3);
  await time.advance(40_000); // run 3 stays up a while (heartbeats keep the watchdog quiet)
  for (let i = 0; i < 3; i += 1) {
    nogg.runs[2].handlers.onEvent({ api_version: 1, type: 'heartbeat' });
    await time.advance(14_000);
  }
  nogg.runs[2].handlers.onEnd(null);
  await time.advance(500);
  assert.equal(nogg.runs.length, 4);
  live.stop();
});

test('a watcher that goes silent is stopped, which restarts it', async () => {
  const { nogg, time, live } = liveWith({ silenceMs: 45_000 });
  live.start();
  nogg.runs[0].handlers.onEvent(snapshotEvent);
  await time.advance(44_000);
  assert.equal(nogg.runs[0].stopped, false);
  nogg.runs[0].handlers.onEvent({ api_version: 1, type: 'heartbeat' });
  await time.advance(44_000);
  assert.equal(nogg.runs[0].stopped, false, 'a heartbeat resets the watchdog');
  await time.advance(2_000);
  assert.equal(nogg.runs[0].stopped, true);
  nogg.runs[0].handlers.onEnd(null); // what the client reports once the child is gone
  await time.advance(500);
  assert.equal(nogg.runs.length, 2);
  live.stop();
});

test('listeners get the current snapshot, then changes and heartbeats; a change before a snapshot is ignored', () => {
  const { nogg, live, messages, listen } = liveWith();
  live.start();
  const run = nogg.runs[0].handlers;
  run.onEvent({ api_version: 1, type: 'session.changed', session: entry('x') });
  assert.equal(live.answer(), null);
  const early = listen();
  assert.deepEqual(messages, [], 'nothing to replay before the first snapshot');
  run.onEvent(snapshotEvent);
  run.onEvent({ api_version: 1, type: 'session.changed', session: entry('lead-a', { status: 'blocked' }) });
  run.onEvent({ api_version: 1, type: 'heartbeat' });
  run.onEvent({ api_version: 1, type: 'something.new' });
  assert.deepEqual(messages.map((m) => m.type), ['snapshot', 'change', 'heartbeat']);
  const late = [];
  live.subscribe((m) => late.push(m));
  assert.deepEqual(late.map((m) => m.type), ['snapshot']);
  assert.equal(late[0].state.groups.execution.find((s) => s.name === 'lead-a').status, 'blocked', 'a late listener starts from the current state');
  early();
  assert.equal(live.streams, 1);
  live.stop();
  assert.equal(late.at(-1).type, 'closed');
  assert.equal(live.streams, 0);
});

test('a failing listener does not stop the others', () => {
  const { nogg, live, messages, listen } = liveWith();
  live.start();
  live.subscribe(() => { throw new Error('broken'); });
  listen();
  nogg.runs[0].handlers.onEvent(snapshotEvent);
  assert.equal(messages.length, 1);
  assert.equal(live.streams, 1, 'the broken listener is dropped');
  live.stop();
});

test('a watcher that cannot be started is retried', async () => {
  const time = manualClock();
  let calls = 0;
  const live = createLive({
    nogg: { stream() { calls += 1; throw new Error('no spawn'); } },
    sessionsSource: { pause() {}, resume() {} }, now: time.now, timers: time.timers,
  });
  live.start();
  assert.equal(calls, 1);
  await time.advance(500);
  assert.equal(calls, 2);
  live.stop();
});
