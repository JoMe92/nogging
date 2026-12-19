// Tests for console/server/capped-run.js (architecture-improvements-38, TASK-AJR-001).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cappedRun } from '../server/capped-run.js';

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = [];
  child.kill = (signal) => child.killed.push(signal);
  return child;
}

const base = { name: 'tool', command: 'tool --x', timeoutMs: 1000, maxBytes: 8 };

test('passes the exit status and both streams through', async () => {
  const child = fakeChild();
  const run = cappedRun({ ...base, start: () => child });
  child.stdout.emit('data', Buffer.from('out'));
  child.stderr.emit('data', Buffer.from('err'));
  child.emit('close', 3);
  assert.deepEqual(await run, { status: 3, stdout: 'out', stderr: 'err' });
});

test('drops output past the shared cap while the run continues', async () => {
  const child = fakeChild();
  const run = cappedRun({ ...base, start: () => child });
  child.stdout.emit('data', Buffer.from('12345'));
  child.stderr.emit('data', Buffer.from('678'));
  child.stdout.emit('data', Buffer.from('9'));
  child.stderr.emit('data', Buffer.from('X'));
  child.emit('close', 0);
  assert.deepEqual(await run, { status: 0, stdout: '12345', stderr: '678' });
});

test('a throwing start resolves status null with a cannot-run message', async () => {
  const result = await cappedRun({ ...base, start: () => { throw new Error('boom'); } });
  assert.deepEqual(result, { status: null, stdout: '', stderr: 'cannot run tool: boom' });
});

test('an error event resolves like a throwing start, keeping captured output', async () => {
  const child = fakeChild();
  const run = cappedRun({ ...base, start: () => child });
  child.stderr.emit('data', Buffer.from('e:'));
  child.emit('error', new Error('spawn tool ENOENT'));
  child.emit('close', 1);
  assert.deepEqual(await run, { status: null, stdout: '', stderr: 'e:cannot run tool: spawn tool ENOENT' });
});

test('a time-out kills with SIGKILL and appends the command message', async () => {
  const child = fakeChild();
  const result = await cappedRun({ ...base, timeoutMs: 20, start: () => child });
  assert.deepEqual(child.killed, ['SIGKILL']);
  assert.deepEqual(result, { status: null, stdout: '', stderr: 'tool --x gave no answer within 20 ms' });
});

test('the first outcome wins and the timer is cleared', async () => {
  const child = fakeChild();
  const run = cappedRun({ ...base, timeoutMs: 30, start: () => child });
  child.emit('close', 0);
  child.emit('error', new Error('late'));
  child.emit('close', 9);
  assert.deepEqual(await run, { status: 0, stdout: '', stderr: '' });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(child.killed, []);
});

