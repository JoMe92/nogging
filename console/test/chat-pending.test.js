// TASK-AJU-001: a literal pin of the pending-send rules through the chat panel, written before the
// rules move out of chat.js; every case must hold unchanged after the move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/fake-dom.js';
import { createChatPanel, PENDING_MARK_MS } from '../web/chat.js';

const identity = { session: 'nogg-orchestrator-x', agent: 'claude', conversation: 'c-1' };
const rows = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ cursor: from + i, sender: 'agent', text: `m${from + i}` }));

function panelWith(messages = rows(1, 3)) {
  const timers = [];
  const panel = createChatPanel({ identity, readCursor: 3, later: (fn, ms) => timers.push({ fn, ms }) });
  panel.apply({ identity, messages, cursor: 3 });
  return { panel, timers, view: () => panel.pending.map(({ id, text, state, baseline }) => [id, text, state, baseline]) };
}

test('pin: the fade delay is 20000 ms', () => {
  assert.equal(PENDING_MARK_MS, 20000);
});

test('pin: accepted results are shown, unverified unconfirmed; refused results and empty text add nothing', () => {
  const { panel, view } = panelWith();
  assert.equal(panel.showPending({ text: ' a ', result: 'sending' }), 'local-1');
  assert.equal(panel.showPending({ id: 's', text: 'b', result: 'started' }), 's');
  assert.equal(panel.showPending({ text: 'c', result: 'queued' }), 'local-2');
  assert.equal(panel.showPending({ text: 'd', result: 'unverified' }), 'local-3');
  for (const result of ['failed', 'refused', undefined, 'faded']) assert.equal(panel.showPending({ text: 'x', result }), null);
  assert.equal(panel.showPending({ text: '   ', result: 'sending' }), null);
  assert.deepEqual(view(), [['local-1', 'a', 'pending', 3], ['s', 'b', 'pending', 3], ['local-2', 'c', 'pending', 3], ['local-3', 'd', 'unconfirmed', 3]]);
});

test('pin: a duplicate id is kept once', () => {
  const { panel, view } = panelWith();
  assert.equal(panel.showPending({ id: 'a', text: 'one', result: 'sending' }), 'a');
  assert.equal(panel.showPending({ id: 'a', text: 'two', result: 'queued' }), 'a');
  assert.deepEqual(view(), [['a', 'one', 'pending', 3]]);
});

test('pin: an answer changes the mark and fades it once after the delay', () => {
  const { panel, timers, view } = panelWith();
  panel.showPending({ id: 'a', text: 'hi', result: 'sending' });
  panel.settleAttempt('a', 'sending');
  panel.settleAttempt('none', 'queued');
  assert.equal(timers.length, 0);
  panel.settleAttempt('a', 'unverified');
  assert.deepEqual(view(), [['a', 'hi', 'unconfirmed', 3]]);
  assert.deepEqual(timers.map((t) => t.ms), [PENDING_MARK_MS]);
  timers[0].fn();
  assert.deepEqual(view(), [['a', 'hi', 'faded', 3]]);
});

test('pin: a drop removes the entry and the fade never brings it back; nothing after dispose', () => {
  const { panel, timers, view } = panelWith();
  panel.showPending({ id: 'a', text: 'hi', result: 'sending' });
  panel.settleAttempt('a', 'queued');
  panel.dropAttempt('a');
  timers[0].fn();
  assert.deepEqual(view(), []);
  panel.showPending({ id: 'b', text: 'hi', result: 'sending' });
  panel.settleAttempt('b', 'queued');
  panel.dispose();
  timers[1].fn();
  assert.deepEqual(panel.pending, []);
  assert.equal(panel.showPending({ text: 'late', result: 'sending' }), null);
});

test('pin: a row settles at most the oldest same-text entry past its baseline, owner rows only', () => {
  const { panel, view } = panelWith();
  panel.showPending({ id: 'a', text: 'hi', result: 'sending' });
  panel.showPending({ id: 'b', text: 'hi', result: 'sending' });
  panel.showPending({ id: 'c', text: 'other', result: 'sending' });
  panel.apply({ messages: [{ cursor: 4, sender: 'agent', text: 'hi' }, { cursor: 5, sender: 'system', text: 'hi' }, { cursor: 6, sender: 'input', text: 'hi' }], cursor: 6 });
  assert.equal(panel.pending.length, 3);
  panel.apply({ messages: [{ cursor: 7, sender: 'owner', text: ' hi ' }], cursor: 7 });
  assert.deepEqual(view().map((p) => p[0]), ['b', 'c']);
  // A later entry takes the newest row read as its baseline.
  panel.showPending({ id: 'd', text: 'hi', result: 'sending' });
  assert.equal(view().at(-1)[3], 7);
});

test('pin: an entry a transcript row replaced stays gone when its answer arrives', () => {
  const { panel, timers } = panelWith();
  panel.showPending({ id: 'a', text: 'hi', result: 'sending' });
  panel.apply({ messages: [{ cursor: 4, sender: 'owner', text: 'hi' }], cursor: 4 });
  panel.settleAttempt('a', 'queued');
  assert.equal(timers.length, 0);
  assert.deepEqual(panel.pending, []);
});
