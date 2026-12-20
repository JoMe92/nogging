// TASK-AJU-001: the pending-send rules, isolated from the chat panel without a behavior change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPendingSends, PENDING_MARK_MS } from '../web/chat-pending.js';
import { PENDING_MARK_MS as REEXPORTED } from '../web/chat.js';
import { CONSOLE_DIR } from './helpers/root.js';

function harness() {
  const timers = [];
  let changes = 0;
  const pending = createPendingSends({ later: (fn, ms) => timers.push({ fn, ms }), onChange: () => { changes += 1; } });
  return { pending, timers, changes: () => changes };
}

test('the fade delay is unchanged and chat.js re-exports it', () => {
  assert.equal(PENDING_MARK_MS, 20000);
  assert.equal(REEXPORTED, PENDING_MARK_MS);
});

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
