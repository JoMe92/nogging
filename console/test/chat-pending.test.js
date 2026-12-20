// TASK-AJU-001: a literal pin of the pending-send rules through the chat panel, written before the
// rules move out of chat.js; every case must hold unchanged after the move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/fake-dom.js';
import { createChatPanel, PENDING_MARK_MS } from '../web/chat.js';
import { createPendingSends } from '../web/chat-pending.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_DIR } from './helpers/root.js';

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

// --- the isolated module, driven with an injected later and fake rows ---

function harness() {
  const timers = [];
  let changes = 0;
  const pending = createPendingSends({ later: (fn, ms) => timers.push({ fn, ms }), onChange: () => { changes += 1; } });
  return { pending, timers, changes: () => changes };
}

test('each accepted result is shown; unverified is marked unconfirmed; refused results add nothing', () => {
  const { pending } = harness();
  for (const result of ['sending', 'started', 'queued']) {
    assert.deepEqual(pending.add({ id: result, text: ' hi ', result, baseline: 4 }), { key: result, added: true });
  }
  pending.add({ id: 'u', text: 'hi', result: 'unverified' });
  assert.deepEqual(pending.state(), [['sending', 'pending'], ['started', 'pending'], ['queued', 'pending'], ['u', 'unconfirmed']]);
  assert.equal(pending.list()[0].text, 'hi');
  assert.equal(pending.list()[0].baseline, 4);
  assert.equal(pending.list()[3].baseline, -1);
  for (const result of ['failed', 'rejected', undefined, 'faded']) assert.equal(pending.add({ text: 'x', result }), null);
  assert.equal(pending.add({ text: '   ', result: 'sending' }), null);
  assert.equal(pending.size, 4);
});

test('a duplicate id is kept once and local ids count up', () => {
  const { pending } = harness();
  assert.deepEqual(pending.add({ id: 'a', text: 'one', result: 'sending' }), { key: 'a', added: true });
  assert.deepEqual(pending.add({ id: 'a', text: 'two', result: 'queued' }), { key: 'a', added: false });
  assert.equal(pending.add({ text: 'x', result: 'sending' }).key, 'local-1');
  assert.equal(pending.add({ text: 'y', result: 'sending' }).key, 'local-2');
  assert.deepEqual(pending.list().map((p) => p.text), ['one', 'x', 'y']);
});

test('settle changes the mark, then fades it once after PENDING_MARK_MS', () => {
  const { pending, timers, changes } = harness();
  pending.add({ id: 'a', text: 'hi', result: 'sending' });
  assert.equal(pending.settle('a', 'sending'), false);
  assert.equal(pending.settle('missing', 'queued'), false);
  assert.equal(timers.length, 0);
  assert.equal(pending.settle('a', 'unverified'), true);
  assert.deepEqual(pending.state(), [['a', 'unconfirmed']]);
  assert.equal(changes(), 1);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, PENDING_MARK_MS);
  timers[0].fn();
  assert.deepEqual(pending.state(), [['a', 'faded']]);
  assert.equal(changes(), 2);
});

test('the fade does not fire after a drop or a clear', () => {
  for (const end of ['drop', 'clear']) {
    const { pending, timers, changes } = harness();
    pending.add({ id: 'a', text: 'hi', result: 'sending' });
    pending.settle('a', 'queued');
    if (end === 'drop') assert.equal(pending.drop('a'), true); else pending.clear();
    const before = changes();
    timers[0].fn();
    assert.equal(changes(), before);
    assert.deepEqual(pending.state(), []);
  }
  const { pending } = harness();
  assert.equal(pending.drop('none'), false);
});

test('a row settles at most the oldest same-text entry past its baseline, owner rows only', () => {
  const { pending } = harness();
  pending.add({ id: 'old', text: 'hi', result: 'sending', baseline: 10 });
  pending.add({ id: 'a', text: 'hi', result: 'sending', baseline: 3 });
  pending.add({ id: 'b', text: 'hi', result: 'sending', baseline: 3 });
  pending.add({ id: 'c', text: 'other', result: 'sending', baseline: 3 });
  pending.settleRows([
    { cursor: 5, sender: 'agent', text: 'hi' },
    { cursor: 6, sender: 'system', text: 'hi' },
    { cursor: 7, sender: 'input', text: 'hi' },
  ]);
  assert.equal(pending.size, 4);
  pending.settleRows([{ cursor: 3, sender: 'owner', text: 'hi' }]);
  assert.equal(pending.size, 4, 'a row at the baseline was known at the tap');
  pending.settleRows([{ cursor: 8, sender: 'owner', text: ' hi ' }]);
  assert.deepEqual(pending.list().map((p) => p.id), ['old', 'b', 'c']);
});

test('an entry a transcript row replaced stays gone when its answer arrives', () => {
  const { pending, timers } = harness();
  pending.add({ id: 'a', text: 'hi', result: 'sending', baseline: 0 });
  pending.settleRows([{ cursor: 1, sender: 'owner', text: 'hi' }]);
  assert.equal(pending.settle('a', 'queued'), false);
  assert.equal(timers.length, 0);
  assert.equal(pending.size, 0);
});

test('the module never imports chat.js', () => {
  const source = readFileSync(join(CONSOLE_DIR, 'web', 'chat-pending.js'), 'utf8');
  const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['./chat-history.js', './chat-markdown.js', './chat-rows.js', './dom.js', './messages.js']);
});
