// TASK-AJV-001: the Chat view's retry and read-pace rules, pinned with an injected timer, clock and
// closed flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_DIR } from './helpers/root.js';
import './helpers/fake-dom.js';
import * as view from '../web/views/chat.js';
import { POLL_MS, QUIET_AFTER_MS, QUIET_POLL_MS, chatRetryTimer, createReadPace, createRetryLoop, retryDelay } from '../web/chat-pace.js';

function fakeTimer() {
  const pending = new Map();
  let next = 1;
  return {
    pending,
    delays: [],
    cleared: [],
    set(fn, ms) { const id = next++; pending.set(id, fn); this.delays.push(ms); return id; },
    clear(id) { this.cleared.push(id); pending.delete(id); },
    fire() { const [id, fn] = [...pending][0]; pending.delete(id); fn(); },
  };
}

test('the delay table: 1 s doubling, capped at 30 s, the attempt clamped at 10', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 10, 50].map(retryDelay), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000]);
  assert.equal(retryDelay(-3), 1000);
  assert.deepEqual([POLL_MS, QUIET_AFTER_MS, QUIET_POLL_MS], [3000, 120000, 15000]);
});

test('one pending retry; the attempt grows on schedule, not on after', () => {
  const timer = fakeTimer();
  const loop = createRetryLoop({ isClosed: () => false, timer });
  let runs = 0;
  loop.schedule(() => { runs += 1; });
  loop.schedule(() => { runs += 100; });
  assert.equal(timer.pending.size, 1);
  timer.fire();
  assert.equal(runs, 1);
  loop.after(5000, () => { runs += 10; });
  timer.fire();
  assert.equal(runs, 11);
  loop.schedule(() => {});
  assert.deepEqual(timer.delays, [1000, 5000, 2000]);
});

test('after cancels a pending retry first', () => {
  const timer = fakeTimer();
  const loop = createRetryLoop({ isClosed: () => false, timer });
  loop.schedule(() => assert.fail('cancelled'));
  loop.after(3000, () => {});
  assert.deepEqual(timer.cleared, [1]);
  assert.equal(timer.pending.size, 1);
});

test('settled resets the delay and cancels', () => {
  const timer = fakeTimer();
  const loop = createRetryLoop({ isClosed: () => false, timer });
  loop.schedule(() => {}); timer.fire();
  loop.schedule(() => {});
  loop.settled();
  assert.equal(timer.pending.size, 0);
  loop.schedule(() => {});
  assert.deepEqual(timer.delays, [1000, 2000, 1000]);
});

test('nothing is scheduled or run once closed', () => {
  const timer = fakeTimer();
  let closed = false;
  const loop = createRetryLoop({ isClosed: () => closed, timer });
  let runs = 0;
  loop.schedule(() => { runs += 1; });
  closed = true;
  timer.fire();
  assert.equal(runs, 0);
  loop.schedule(() => { runs += 1; });
  assert.equal(timer.pending.size, 0);
});

test('manual cancels the pending retry, then runs at once', () => {
  const timer = fakeTimer();
  const loop = createRetryLoop({ isClosed: () => false, timer });
  const order = [];
  loop.schedule(() => order.push('auto'));
  loop.manual(() => order.push('manual'))();
  assert.deepEqual(order, ['manual']);
  assert.equal(timer.pending.size, 0);
});

test('the default timer is the shared object, looked up at call time', () => {
  const saved = { ...chatRetryTimer };
  const timer = fakeTimer();
  chatRetryTimer.set = timer.set.bind(timer);
  chatRetryTimer.clear = timer.clear.bind(timer);
  try {
    const loop = createRetryLoop({ isClosed: () => false });
    loop.schedule(() => {});
    assert.deepEqual(timer.delays, [1000]);
    loop.cancel();
    assert.deepEqual(timer.cleared, [1]);
  } finally { Object.assign(chatRetryTimer, saved); }
});

test('due holds for the fast pace, the quiet limit and the quiet read', () => {
  let at = 1_000_000;
  const pace = createReadPace({ now: () => at });
  assert.equal(pace.due(), true);
  pace.read();
  at += QUIET_AFTER_MS - 1;
  assert.equal(pace.due(), true);
  at += 1; // quiet for 120 s; the last read is older than 15 s
  assert.equal(pace.due(), true);
  pace.read();
  at += QUIET_POLL_MS - 1;
  assert.equal(pace.due(), false);
  at += 1;
  assert.equal(pace.due(), true);
  pace.read();
  pace.moved();
  assert.equal(pace.due(), true);
});

test('views/chat.js re-exports the identical timer and rules', () => {
  assert.equal(view.chatRetryTimer, chatRetryTimer);
  assert.equal(view.retryDelay, retryDelay);
  assert.deepEqual([view.POLL_MS, view.QUIET_AFTER_MS, view.QUIET_POLL_MS], [POLL_MS, QUIET_AFTER_MS, QUIET_POLL_MS]);
});

test('the module imports no other file and no DOM global', () => {
  const source = readFileSync(join(CONSOLE_DIR, 'web', 'chat-pace.js'), 'utf8');
  assert.deepEqual([...source.matchAll(/\bfrom\s+'([^']+)'|\bimport\s*\(/g)], []);
  assert.doesNotMatch(source, /\b(document|window)\b/);
});
