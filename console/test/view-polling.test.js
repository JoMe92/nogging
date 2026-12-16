// TASK-AIV-005 (small): the shared poller of the six views and the read bound of readJson, with
// fake timers and a visibility switch; no browser and no server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createViewPoller } from '../web/view-poller.js';
import { readJson, READ_TIMEOUT_MS } from '../web/ticket-read.js';

function fakeDoc(hidden = false) {
  const listeners = new Set();
  return {
    hidden,
    addEventListener: (type, fn) => listeners.add(fn),
    removeEventListener: (type, fn) => listeners.delete(fn),
    show() {
      this.hidden = false;
      for (const fn of listeners) fn();
    },
    listeners,
  };
}

function fakeTimers() {
  const intervals = new Map();
  let next = 1;
  return {
    setInterval(fn) { intervals.set(next, fn); return next++; },
    clearInterval(id) { intervals.delete(id); },
    tick() { for (const fn of intervals.values()) fn(); },
    count: () => intervals.size,
  };
}

/** A read the test answers by hand, in any order. */
function manualRead() {
  const waiting = [];
  return {
    waiting,
    read: () => new Promise((resolve) => waiting.push(resolve)),
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('a hidden tab reads nothing, and becoming visible reads once at once', async () => {
  const doc = fakeDoc(true);
  const timers = fakeTimers();
  let reads = 0;
  const poller = createViewPoller({ read: async () => ++reads, apply() {}, intervalMs: 30_000, doc, timers });
  await poller.start();
  timers.tick();
  await settle();
  assert.equal(reads, 0);
  doc.show();
  await settle();
  assert.equal(reads, 1, 'one read as soon as the tab is visible');
  poller.stop();
  assert.equal(doc.listeners.size, 0);
  assert.equal(timers.count(), 0);
});

test('two overlapping loads make one fetch', async () => {
  const doc = fakeDoc();
  const reader = manualRead();
  const shown = [];
  const poller = createViewPoller({ read: reader.read, apply: (v) => shown.push(v), intervalMs: 60_000, doc, timers: fakeTimers() });
  const first = poller.start();
  const second = poller.load();
  await settle();
  assert.equal(reader.waiting.length, 1);
  reader.waiting[0]('a');
  await Promise.all([first, second]);
  assert.deepEqual(shown, ['a']);
  poller.stop();
});

test('a read asked for during a timed read follows it, so the older answer is not the last shown', async () => {
  const doc = fakeDoc();
  const reader = manualRead();
  const shown = [];
  const poller = createViewPoller({ read: reader.read, apply: (v) => shown.push(v), intervalMs: 30_000, doc, timers: fakeTimers() });
  poller.start();
  await settle();
  const afterAct = poller.load({ fresh: true });
  reader.waiting[0]('before the act');
  await settle();
  assert.equal(reader.waiting.length, 2, 'one more read after the one in progress');
  reader.waiting[1]('after the act');
  await afterAct;
  assert.deepEqual(shown, ['before the act', 'after the act']);
  poller.stop();
});

test('an answer that started earlier than the one shown is ignored', async () => {
  // Reads never overlap through the poller; a stopped page is the one way an answer arrives late.
  const doc = fakeDoc();
  const reader = manualRead();
  const shown = [];
  const poller = createViewPoller({ read: reader.read, apply: (v) => shown.push(v), intervalMs: 30_000, doc, timers: fakeTimers() });
  poller.start();
  await settle();
  poller.stop();
  reader.waiting[0]('late');
  await settle();
  assert.deepEqual(shown, []);
});

test('a hung read ends after the bound with the failure text', async () => {
  const realFetch = globalThis.fetch;
  let aborted = false;
  globalThis.fetch = (path, init) => {
    init.signal.addEventListener('abort', () => { aborted = true; });
    return new Promise(() => {});
  };
  const pending = [];
  const timers = { setTimeout: (fn, ms) => { pending.push({ fn, ms }); return pending.length; }, clearTimeout() {} };
  try {
    const answer = readJson('/api/v1/tickets', { timers });
    await settle();
    assert.equal(pending[0].ms, READ_TIMEOUT_MS);
    assert.equal(READ_TIMEOUT_MS, 25_000);
    pending[0].fn();
    assert.deepEqual(await answer, { failure: 'Die Console hat nicht geantwortet.', status: 0 });
    assert.ok(aborted, 'the request is cancelled');
  } finally {
    globalThis.fetch = realFetch;
  }
});
