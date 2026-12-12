import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOCK_WAIT_MS, withFileLock } from '../server/planner/store.js';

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
