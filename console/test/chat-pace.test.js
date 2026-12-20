// TASK-AJV-001: a literal pin of the Chat view's retry delays and read pace, written before the
// rules move out of views/chat.js; every value must hold unchanged after the move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/fake-dom.js';
import * as view from '../web/views/chat.js';

test('pin: the delay table, 1 s doubling, capped at 30 s, the attempt clamped at 10', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 10, 50].map(view.retryDelay), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000]);
  assert.equal(view.retryDelay(-3), 1000);
});

test('pin: the 3 s tick, the 120 s quiet limit and the 15 s quiet read', () => {
  assert.deepEqual([view.POLL_MS, view.QUIET_AFTER_MS, view.QUIET_POLL_MS], [3000, 120000, 15000]);
  assert.equal(typeof view.chatRetryTimer.set, 'function');
  assert.equal(typeof view.chatRetryTimer.clear, 'function');
});
