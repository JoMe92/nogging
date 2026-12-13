import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, watch, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOCK_WAIT_MS, lockIdentity, takeOver, withFileLock } from '../server/planner/store.js';

const roots = [];
after(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const lockInTemp = () => {
  const root = mkdtempSync(join(tmpdir(), 'nogg-store-lock-'));
  roots.push(root);
  return join(root, 'state.lock');
};

test('withFileLock runs and releases an uncontended synchronous callback immediately', () => {
  const lock = lockInTemp();
  assert.equal(withFileLock(lock, () => 'done'), 'done');
  assert.equal(existsSync(lock), false);
  assert.throws(() => withFileLock(lock, () => { throw new Error('failed'); }), /failed/);
  assert.equal(existsSync(lock), false);
});

test('a bounded lock wait yields to the event loop before refusing a live holder', async () => {
  const lock = lockInTemp();
  writeFileSync(lock, JSON.stringify({ v: 1, pid: process.pid, at: new Date().toISOString(), nonce: 'held' }), { mode: 0o600 });
  let beats = 0;
  const timer = setInterval(() => { beats += 1; }, 2);
  try {
    await assert.rejects(withFileLock(lock, () => undefined, { waitMs: 30 }), (error) => error.code === 'busy');
  } finally { clearInterval(timer); }
  assert.ok(beats > 0);
  assert.ok(LOCK_WAIT_MS > 0);
});

test('an async lock holder refreshes its mtime so a live long operation cannot be taken over', async () => {
  const lock = lockInTemp();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let started;
  const entered = new Promise((resolve) => { started = resolve; });
  const holder = withFileLock(lock, async () => { started(); await gate; }, { staleMs: 120 });
  await entered;
  const aged = new Date(Date.now() - 10_000);
  let watcher;
  let timer;
  const refreshed = new Promise((resolve, reject) => {
    watcher = watch(lock, { persistent: false }, () => {
      const current = lockIdentity(lock);
      if (current && current.mtimeMs > aged.getTime() && current.held?.nonce) resolve();
    });
    timer = setTimeout(() => reject(new Error('lock mtime was not refreshed')), 1500);
  });
  try {
    utimesSync(lock, aged, aged);
    await refreshed;
  } finally {
    clearTimeout(timer);
    watcher.close();
  }
  let contenderEntered = false;
  await assert.rejects(withFileLock(lock, () => { contenderEntered = true; }, { waitMs: 25, staleMs: 120 }), (error) => error.code === 'busy');
  assert.equal(contenderEntered, false);
  release();
  await holder;
});

test('two processes racing for the stale lock claim let exactly one take over', async () => {
  const lock = lockInTemp();
  const results = `${lock}.results`;
  const old = new Date(Date.now() - 60_000);
  writeFileSync(lock, JSON.stringify({ v: 1, pid: 2 ** 22 + 17, at: old.toISOString(), nonce: 'stale' }), { mode: 0o600 });
  utimesSync(lock, old, old);
  const storeUrl = new URL('../server/planner/store.js', import.meta.url).href;
  const source = `
    import { appendFileSync } from 'node:fs';
    const { lockIdentity, takeOver } = await import(process.argv[1]);
    const lock = process.argv[2];
    const judged = lockIdentity(lock);
    process.send({ ready: Boolean(judged), ino: judged?.ino, mtimeMs: judged?.mtimeMs });
    process.on('message', (message) => {
      if (message !== 'go') return;
      appendFileSync(process.argv[3], String(takeOver(lock, judged, { staleMs: 1000 })) + '\\n');
      process.exit(0);
    });
  `;
  const workers = [0, 1].map(() => spawn(process.execPath,
    ['--input-type=module', '-e', source, storeUrl, lock, results], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }));
  const ready = workers.map((worker) => new Promise((resolve, reject) => {
    let stderr = '';
    worker.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
    worker.once('error', reject);
    worker.on('message', resolve);
    worker.once('close', (code) => { if (code !== 0) reject(new Error(stderr || `worker exited ${code}`)); });
  }));
  const snapshots = await Promise.all(ready);
  assert.deepEqual(snapshots.map(({ ready: sawLock }) => sawLock), [true, true]);
  assert.equal(snapshots[0].ino, snapshots[1].ino);
  assert.equal(snapshots[0].mtimeMs, snapshots[1].mtimeMs);
  const closed = workers.map((worker) => new Promise((resolve, reject) => {
    worker.once('error', reject);
    worker.once('close', (code) => code === 0 ? resolve() : reject(new Error(`worker exited ${code}`)));
  }));
  for (const worker of workers) worker.send('go');
  await Promise.all(closed);
  assert.equal(readFileSync(results, 'utf8').trim().split('\n').filter((result) => result === 'true').length, 1);
});

test('two processes contend for one stale lock without entering together', async () => {
  const lock = lockInTemp();
  const marker = `${lock}.entries`;
  const active = `${lock}.active`;
  const old = new Date(Date.now() - 60_000);
  writeFileSync(lock, JSON.stringify({ v: 1, pid: 2 ** 22 + 17, at: old.toISOString() }), { mode: 0o600 });
  utimesSync(lock, old, old);
  const storeUrl = new URL('../server/planner/store.js', import.meta.url).href;
  const source = `
    import { appendFileSync, unlinkSync, writeFileSync } from 'node:fs';
    const [{ withFileLock }] = await Promise.all([import(process.argv[1])]);
    await withFileLock(process.argv[2], async () => {
      writeFileSync(process.argv[4], String(process.pid), { flag: 'wx' });
      try {
        appendFileSync(process.argv[3], String(process.pid) + '\\n');
        await new Promise((resolve) => setTimeout(resolve, 40));
      } finally { unlinkSync(process.argv[4]); }
    });
  `;
  const run = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', source, storeUrl, lock, marker, active], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(stderr || `worker exited ${code}`)));
  });
  await Promise.all([run(), run()]);
  assert.equal(readFileSync(marker, 'utf8').trim().split('\n').length, 2);
});
