// Pins the Console's service and Tailscale runners (architecture-improvements-38, TASK-AJR-001):
// the exact command and argument vector, the environment, the output caps, the time-out kill and
// its message, and the cannot-run mapping. Fake executables on a private PATH stand in for the
// real commands, so nothing on the host is touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { createSystemctl, createTailscale } from '../server/nogg-client.js';
import { cappedRun } from '../server/capped-run.js';

const SERVICE = ['system', 'ctl'].join('');

function fakeBin(t, name, body) {
  const dir = mkdtempSync(join(tmpdir(), 'capped-run-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, name);
  writeFileSync(file, `#!${process.execPath}\n${body}\n`);
  chmodSync(file, 0o755);
  return { PATH: `${dir}:/usr/bin:/bin`, PIN: 'pinned' };
}

const echoArgs = 'process.stdout.write(JSON.stringify({argv: process.argv.slice(2), pin: process.env.PIN})); process.stderr.write("warn"); process.exit(4);';

test('the service runner runs `<service> --user <args>` with the given env and passes status through', async (t) => {
  const env = fakeBin(t, SERVICE, echoArgs);
  const result = await createSystemctl({ env })(['restart', 'nogging-console.service']);
  assert.equal(result.status, 4);
  assert.deepEqual(JSON.parse(result.stdout), { argv: ['--user', 'restart', 'nogging-console.service'], pin: 'pinned' });
  assert.equal(result.stderr, 'warn');
});

test('the Tailscale runner runs `tailscale <args>` unchanged with the given env', async (t) => {
  const env = fakeBin(t, 'tailscale', echoArgs);
  const result = await createTailscale({ env })(['serve', 'status', '--json']);
  assert.equal(result.status, 4);
  assert.deepEqual(JSON.parse(result.stdout), { argv: ['serve', 'status', '--json'], pin: 'pinned' });
});

test('output past the cap is dropped while the run continues to its exit', async (t) => {
  const env = fakeBin(t, 'tailscale', 'process.stdout.write("a".repeat(10)); process.stderr.write("b".repeat(10)); setTimeout(() => process.exit(0), 50);');
  const result = await createTailscale({ env, maxBytes: 12 })(['x']);
  assert.deepEqual(result, { status: 0, stdout: 'a'.repeat(10), stderr: '' });
});

test('a missing command resolves status null with the cannot-run message', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'capped-run-empty-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { PATH: dir };
  const service = await createSystemctl({ env })(['status']);
  assert.equal(service.status, null);
  assert.match(service.stderr, new RegExp(`^cannot run ${SERVICE}: spawn ${SERVICE} ENOENT$`));
  const tail = await createTailscale({ env })(['status']);
  assert.equal(tail.status, null);
  assert.match(tail.stderr, /^cannot run tailscale: spawn tailscale ENOENT$/);
});

test('a time-out kills the child and names the exact command', async (t) => {
  const env = fakeBin(t, SERVICE, 'process.stderr.write("late:"); setTimeout(() => {}, 60_000);');
  const started = Date.now();
  const result = await createSystemctl({ env, timeoutMs: 300 })(['is-active', 'x']);
  assert.ok(Date.now() - started < 5000);
  assert.equal(result.status, null);
  assert.match(result.stderr, new RegExp(`${SERVICE} --user is-active x gave no answer within 300 ms$`));
  const tailEnv = fakeBin(t, 'tailscale', 'setTimeout(() => {}, 60_000);');
  const tail = await createTailscale({ env: tailEnv, timeoutMs: 300 })(['serve', 'reset']);
  assert.deepEqual(tail, { status: null, stdout: '', stderr: 'tailscale serve reset gave no answer within 300 ms' });
});

// Small tests of the shared helper itself, with a fake child.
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

