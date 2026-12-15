// The owner-held waiting-list record (console-agentic-ux TASK-CAX-001): validation and bounds.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPlannerState } from '../server/planner/store.js';
import { MAX_BYTES, MAX_ENTRIES, WaitingRefused, createWaiting } from '../server/planner/waiting.js';

const OWNER = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'nogg-waiting-'));
  dirs.push(root);
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const state = openPlannerState({ root, stateDir });
  let t = Date.parse('2026-12-12T12:00:00Z');
  return { state, waiting: createWaiting(state, { now: () => (t += 1000) }) };
}

test('a repeated put moves the entry to the newest place; owners are apart; remove forgets', () => {
  const { waiting } = setup();
  waiting.put(OWNER, { key: 'a', revision: '1' });
  waiting.put(OWNER, { key: 'b', revision: '1', until: '2026-12-13T00:00:00Z' });
  const entries = waiting.put(OWNER, { key: 'a', revision: '2' });
  assert.deepEqual(entries.map((e) => [e.key, e.revision]), [['b', '1'], ['a', '2']]);
  assert.equal(entries[0].until, '2026-12-13T00:00:00.000Z');
  assert.deepEqual(waiting.list(OTHER), []);
  assert.deepEqual(waiting.remove(OWNER, 'b').map((e) => e.key), ['a']);
  assert.deepEqual(waiting.remove(OWNER, 'unknown').map((e) => e.key), ['a']);
});

test('at most 500 entries: the oldest is dropped, never the new one', () => {
  const { waiting } = setup();
  for (let i = 0; i <= MAX_ENTRIES; i += 1) waiting.put(OWNER, { key: `k${i}`, revision: '' });
  const entries = waiting.list(OWNER);
  assert.equal(entries.length, MAX_ENTRIES);
  assert.equal(entries[0].key, 'k1');
  assert.equal(entries.at(-1).key, `k${MAX_ENTRIES}`);
});

test('the byte bound drops the oldest entries and refuses an entry too large alone', () => {
  const { state, waiting } = setup();
  for (let i = 0; i < 40; i += 1) waiting.put(OWNER, { key: `k${i}`, revision: 'r'.repeat(4000) });
  const entries = waiting.list(OWNER);
  assert.ok(entries.length < 40);
  assert.equal(entries.at(-1).key, 'k39');
  const bytes = readFileSync(state.path('owners', OWNER, 'waiting.json')).length;
  assert.ok(bytes <= MAX_BYTES, `${bytes} bytes`);
  assert.throws(() => waiting.put(OWNER, { key: 'big', revision: 'r'.repeat(5000) }), (e) => e instanceof WaitingRefused && e.code === 'too_large');
  assert.equal(waiting.list(OWNER).length, entries.length);
});

test('malformed keys, revisions and times are refused and store nothing', () => {
  const { waiting } = setup();
  const bad = [
    { key: '', revision: '' }, { key: '../x', revision: '' }, { key: 'k'.repeat(201), revision: '' },
    { key: 'k', revision: 'a\nb' }, { key: 'k', revision: 3 }, { key: 'k', revision: '', until: 'later' },
  ];
  for (const entry of bad) {
    assert.throws(() => waiting.put(OWNER, entry), (e) => e instanceof WaitingRefused && e.status === 400, JSON.stringify(entry));
  }
  assert.throws(() => waiting.remove(OWNER, '/etc'), WaitingRefused);
  assert.deepEqual(waiting.list(OWNER), []);
});
