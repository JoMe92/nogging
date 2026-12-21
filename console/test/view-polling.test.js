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

// TASK-CS2-004 (small): the ticket page polls on its own and never repaints typed input.
const { createTicketPoll, holdsRepaint } = await import('../web/ticket-poll.js');

function ticketPage({ answers }) {
  const page = { note: { value: '' }, scope: { type: 'checkbox', value: 'SPEC-t1', checked: true },
    scopeTouched: false, acting: false, active: null, shown: [], failed: 0 };
  const timers = fakeTimers();
  let reads = 0;
  const poll = createTicketPoll({
    read: async () => answers[Math.min(reads++, answers.length - 1)],
    show: (result) => page.shown.push(result.body.data.stage),
    fail: () => { page.failed += 1; },
    held: () => holdsRepaint({ acting: page.acting, scopeTouched: page.scopeTouched,
      fields: [page.note, page.scope], active: page.active }),
    intervalMs: 30_000, doc: fakeDoc(), timers,
  });
  return { page, poll, timers, reads: () => reads };
}
const facts = (stage) => ({ body: { data: { stage } } });

test('a poll with new facts leaves a typed note and a ticked scope alone', async () => {
  const { page, poll, timers } = ticketPage({ answers: [facts('review'), facts('done')] });
  await poll.start();
  page.note.value = 'Der Knopf fehlt';
  page.scopeTouched = true;
  timers.tick();
  await settle();
  assert.deepEqual(page.shown, ['review'], 'the typed note is not repainted');
  page.note.value = '';
  timers.tick();
  await settle();
  assert.deepEqual(page.shown, ['review'], 'a ticked scope alone holds the page too');
  page.scopeTouched = false;
  page.active = page.note;
  timers.tick();
  await settle();
  assert.deepEqual(page.shown, ['review'], 'the focus in the note holds it too');
  poll.stop();
});

test('a poll with nothing typed shows the new stage, and an action holds it until it ends', async () => {
  const { page, poll, timers } = ticketPage({ answers: [facts('implementation'), facts('review'), facts('done')] });
  await poll.start();
  timers.tick();
  await settle();
  assert.deepEqual(page.shown, ['implementation', 'review'], 'the review card shows without a tap');
  page.acting = true;
  timers.tick();
  await settle();
  assert.deepEqual(page.shown, ['implementation', 'review']);
  page.note.value = 'still typed';
  await poll.reload();
  assert.deepEqual(page.shown, ['implementation', 'review', 'done'], 'the read after an action is always shown');
  poll.stop();
});

test('a failed read is handed to the retry path and no poll runs after the page closes', async () => {
  const { page, poll, timers, reads } = ticketPage({ answers: [{ failure: 'offline', status: 0 }, facts('review')] });
  await poll.start();
  assert.equal(page.failed, 1);
  await poll.reload();
  assert.deepEqual(page.shown, ['review'], '"Erneut versuchen" reads again');
  poll.stop();
  const before = reads();
  timers.tick();
  await settle();
  assert.equal(reads(), before);
  assert.equal(timers.count(), 0);
});
