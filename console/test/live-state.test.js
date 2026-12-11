// TASK-CON-005, small and pure: applying snapshot and change events to the state, the banner
// timing, the backoff schedule, and the browser's stream client with a fake EventSource and
// clock. Nothing sleeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SILENCE_MS, applyChange, backoffDelay, bannerVisible, fromSnapshot, liveAnswer,
} from '../web/live-state.js';
import { createLiveClient } from '../web/live.js';
import { createRefresher } from '../web/format.js';
import { manualClock } from './helpers/clock.js';

const entry = (name, fields = {}) => ({ name, group: 'execution', status: 'working', ...fields });
const SNAPSHOT = {
  groups: { orchestrator: [entry('orch', { group: 'orchestrator' })], planning: [], execution: [entry('lead-a'), entry('lead-b')], loop: [] },
  unmanaged: [{ harness: 'claude', status: 'idle' }],
  herdr_down: false,
};

test('a snapshot becomes the state, and a malformed one an empty state', () => {
  const state = fromSnapshot(SNAPSHOT);
  assert.deepEqual(Object.keys(state.groups), ['orchestrator', 'planning', 'execution', 'loop']);
  assert.equal(state.groups.execution.length, 2);
  assert.equal(state.unmanaged.length, 1);
  for (const bad of [null, undefined, 'x', 7, { groups: 'x', unmanaged: 5 }, { groups: { execution: [null, 3, entry('ok')] } }]) {
    const out = fromSnapshot(bad);
    assert.deepEqual(Object.keys(out.groups), ['orchestrator', 'planning', 'execution', 'loop']);
    assert.ok(Array.isArray(out.unmanaged));
  }
  assert.deepEqual(fromSnapshot({ groups: { execution: [null, 3, entry('ok')] } }).groups.execution, [entry('ok')]);
});

test('A status change is applied to the state', () => {
  const before = fromSnapshot(SNAPSHOT);
  const after = applyChange(before, { type: 'session.changed', session: entry('lead-a', { status: 'blocked' }) });
  assert.equal(after.groups.execution.find((s) => s.name === 'lead-a').status, 'blocked');
  assert.equal(before.groups.execution.find((s) => s.name === 'lead-a').status, 'working', 'the old state is untouched');
  assert.equal(after.groups.execution.length, 2, 'a changed entry replaces, it does not add');
});

test('a new session is added, and a session that changes group moves', () => {
  const before = fromSnapshot(SNAPSHOT);
  const added = applyChange(before, { type: 'session.changed', session: entry('plan-1', { group: 'planning' }) });
  assert.deepEqual(added.groups.planning.map((s) => s.name), ['plan-1']);
  const moved = applyChange(added, { type: 'session.changed', session: entry('lead-a', { group: 'loop' }) });
  assert.deepEqual(moved.groups.loop.map((s) => s.name), ['lead-a']);
  assert.deepEqual(moved.groups.execution.map((s) => s.name), ['lead-b']);
});

test('a removed session leaves, a new unmanaged agent arrives, anything else changes nothing', () => {
  const before = fromSnapshot(SNAPSHOT);
  const removed = applyChange(before, { type: 'session.removed', name: 'lead-b' });
  assert.deepEqual(removed.groups.execution.map((s) => s.name), ['lead-a']);
  const agent = applyChange(before, { type: 'agent.changed', agent: { harness: 'codex', status: 'working' } });
  assert.equal(agent.unmanaged.length, 2);
  for (const event of [{ type: 'heartbeat' }, { type: 'session.changed' }, { type: 'session.removed' }, { type: 'agent.changed' }, null, 'x', {}]) {
    assert.equal(applyChange(before, event), before);
  }
});

test('the live answer has the sessions route shape', () => {
  const answer = liveAnswer(fromSnapshot(SNAPSHOT), Date.parse('2026-12-08T12:00:00Z'));
  assert.equal(answer.fetched_at, '2026-12-08T12:00:00.000Z');
  assert.deepEqual([answer.stale, answer.error, answer.live], [false, null, true]);
  assert.deepEqual(Object.keys(answer.data), ['groups', 'unmanaged', 'herdr_down']);
});

test('The banner appears after 30 seconds of silence', () => {
  assert.equal(bannerVisible(null, 1e12), false, 'nothing to be silent about before the first attempt');
  assert.equal(bannerVisible(1000, 1000 + SILENCE_MS), false);
  assert.equal(bannerVisible(1000, 1001 + SILENCE_MS), true);
  assert.equal(SILENCE_MS, 30_000);
});

test('the backoff doubles from half a second to a cap of 30 seconds', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 50].map(backoffDelay), [500, 1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  assert.equal(backoffDelay(-1), 500);
  assert.equal(backoffDelay(NaN), 500);
});

// ---- the browser client, with a fake EventSource -------------------------------------------

class FakeEventSource {
  static all = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.listeners = {};
    this.closed = false;
    FakeEventSource.all.push(this);
  }
  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  emit(type, data) {
    for (const fn of this.listeners[type] ?? []) fn({ data: typeof data === 'string' ? data : JSON.stringify(data) });
  }
}

function clientWith() {
  FakeEventSource.all = [];
  const time = manualClock();
  const updates = [];
  const client = createLiveClient({
    onUpdate: (u) => updates.push(u), EventSourceImpl: FakeEventSource, now: time.now, timers: time.timers,
  });
  return { time, updates, client, last: () => updates.at(-1) };
}

test('the client shows snapshot and change events, and when it last heard', async () => {
  const { time, client, last } = clientWith();
  client.start();
  assert.equal(FakeEventSource.all.length, 1);
  assert.equal(FakeEventSource.all[0].url, '/api/v1/events');
  assert.equal(last().answer, null);
  assert.equal(last().flowing, false);
  const source = FakeEventSource.all[0];
  source.emit('snapshot', { at: 'x', data: SNAPSHOT });
  assert.equal(last().flowing, true);
  assert.equal(last().confirmedAt, time.now());
  await time.advance(10_000);
  source.emit('change', { at: 'x', event: { type: 'session.changed', session: entry('lead-a', { status: 'blocked' }) } });
  assert.equal(last().answer.data.groups.execution.find((s) => s.name === 'lead-a').status, 'blocked');
  assert.equal(last().confirmedAt, time.now(), 'a change confirms the data');
  source.emit('change', 'not json');
  source.emit('heartbeat', { at: 'x' });
  assert.equal(last().banner, false);
  client.stop();
  assert.equal(source.closed, true);
});

test('the banner shows after 30 seconds without an event and goes with the next one', async () => {
  const { time, client, last } = clientWith();
  client.start();
  const source = FakeEventSource.all[0];
  source.emit('snapshot', { at: 'x', data: SNAPSHOT });
  await time.advance(30_000);
  assert.equal(last().banner, false);
  await time.advance(2_000);
  assert.equal(last().banner, true);
  assert.equal(last().flowing, false, 'a silent stream is not live data');
  assert.ok(last().answer, 'the last data stays available');
  source.emit('heartbeat', { at: 'x' });
  assert.equal(last().banner, false);
  assert.equal(last().flowing, true);
  client.stop();
});

test('the banner also shows when the stream never delivers anything', async () => {
  const { time, client, last } = clientWith();
  client.start();
  await time.advance(31_000);
  assert.equal(last().banner, true);
  assert.equal(last().answer, null);
  client.stop();
});

test('a stream the server closed is opened again after a backoff, and the backoff resets', async () => {
  const { time, client } = clientWith();
  client.start();
  const first = FakeEventSource.all[0];
  first.readyState = 0; // the browser reconnects itself: nothing to do
  first.emit('error', {});
  assert.equal(FakeEventSource.all.length, 1);
  first.readyState = 2; // refused for good (a 401 or a full cap)
  first.emit('error', {});
  assert.equal(FakeEventSource.all.length, 1, 'not at once');
  await time.advance(500);
  assert.equal(FakeEventSource.all.length, 2);
  FakeEventSource.all[1].readyState = 2;
  FakeEventSource.all[1].emit('error', {});
  await time.advance(999);
  assert.equal(FakeEventSource.all.length, 2);
  await time.advance(1);
  assert.equal(FakeEventSource.all.length, 3, 'the second wait is one second');
  FakeEventSource.all[2].emit('snapshot', { at: 'x', data: SNAPSHOT });
  FakeEventSource.all[2].readyState = 2;
  FakeEventSource.all[2].emit('error', {});
  await time.advance(500);
  assert.equal(FakeEventSource.all.length, 4, 'a snapshot resets the wait to half a second');
  client.stop();
  await time.advance(60_000);
  assert.equal(FakeEventSource.all.length, 4, 'a stopped client opens nothing');
});

// ---- the session page's refresh schedule (TASK-CSP-004) ----

function refresherHarness({ active = true, visible = true, slow = false } = {}) {
  const clock = manualClock();
  const state = { active, visible, reads: 0, release: null };
  const refresher = createRefresher({
    read: () => {
      state.reads += 1;
      return slow ? new Promise((resolve) => { state.release = resolve; }) : Promise.resolve();
    },
    isActive: () => state.active, isVisible: () => state.visible, timers: clock.timers,
  });
  return { clock, state, refresher };
}

test('A running session refreshes itself every 10 s', async () => {
  const { clock, state, refresher } = refresherHarness();
  await refresher.refresh();
  assert.equal(state.reads, 1);
  await clock.advance(9000);
  assert.equal(state.reads, 1, 'not before the interval');
  await clock.advance(1000);
  assert.equal(state.reads, 2);
  await clock.advance(20000);
  assert.equal(state.reads, 4);
  refresher.stop();
  assert.equal(clock.pending(), 0);
});

test('A paused session does not refresh, and Refresh still reads', async () => {
  const { clock, state, refresher } = refresherHarness();
  await refresher.refresh();
  refresher.pause();
  await clock.advance(60000);
  assert.equal(state.reads, 1);
  await refresher.refresh();
  assert.equal(state.reads, 2, 'Refresh reads now');
  await clock.advance(60000);
  assert.equal(state.reads, 2, 'and does not restart the schedule while paused');
  refresher.resume();
  await clock.advance(10000);
  assert.equal(state.reads, 3);
});

test('An ended session stops refreshing, and Refresh reads it once more', async () => {
  const { clock, state, refresher } = refresherHarness();
  await refresher.refresh();
  state.active = false;
  await clock.advance(10000);
  assert.equal(state.reads, 1, 'no read once the session is not active');
  assert.equal(clock.pending(), 0, 'and nothing stays scheduled');
  await refresher.refresh();
  assert.equal(state.reads, 2);
  await clock.advance(60000);
  assert.equal(state.reads, 2);
  state.active = true;
  await refresher.refresh();
  await clock.advance(10000);
  assert.equal(state.reads, 4, 'a session that runs again is read again');
});

test('A hidden page does not refresh, and reads again once visible', async () => {
  const { clock, state, refresher } = refresherHarness();
  await refresher.refresh();
  state.visible = false;
  await clock.advance(40000);
  assert.equal(state.reads, 1);
  state.visible = true;
  await refresher.tick();
  assert.equal(state.reads, 2);
});

test('At most one read is in flight', async () => {
  const { clock, state, refresher } = refresherHarness({ slow: true });
  const first = refresher.refresh();
  await clock.advance(50000);
  assert.equal(state.reads, 1, 'the ticks wait for the read that is running');
  assert.equal(await refresher.refresh(), false, 'so does a press of Refresh');
  assert.equal(state.reads, 1);
  state.release();
  await first;
  await clock.advance(10000);
  assert.equal(state.reads, 2);
  state.release();
});
