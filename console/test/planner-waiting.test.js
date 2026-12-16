// The owner-held waiting-list record (console-agentic-ux TASK-CAX-001): validation and bounds.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPlannerState, writeDoc } from '../server/planner/store.js';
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

// ---- TASK-AIL-003: the return time is bounded; expired deferrals leave first ------------------
function fixed(at) {
  const root = mkdtempSync(join(tmpdir(), 'nogg-waiting-'));
  dirs.push(root);
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const state = openPlannerState({ root, stateDir });
  const clock = { t: Date.parse(at) };
  return { state, clock, waiting: createWaiting(state, { now: () => clock.t }) };
}

test('a return time in the past, now or beyond seven days is refused; one day ahead is kept', () => {
  const { waiting, clock } = fixed('2026-12-12T12:00:00Z');
  const iso = (ms) => new Date(clock.t + ms).toISOString();
  for (const until of [iso(8 * 864e5), iso(-60_000), iso(0)]) {
    assert.throws(() => waiting.put(OWNER, { key: 'k', revision: '1', until }), (e) => e instanceof WaitingRefused && e.status === 400, until);
  }
  assert.deepEqual(waiting.list(OWNER), []);
  assert.equal(waiting.put(OWNER, { key: 'k', revision: '1', until: iso(864e5) })[0].until, iso(864e5));
});

test('a full record drops expired deferrals before the oldest dismissal', () => {
  const { waiting, clock } = fixed('2026-12-12T12:00:00Z');
  waiting.put(OWNER, { key: 'old', revision: '' });
  waiting.put(OWNER, { key: 'gone', revision: '', until: new Date(clock.t + 60_000).toISOString() });
  for (let i = 0; i < MAX_ENTRIES - 2; i += 1) waiting.put(OWNER, { key: `k${i}`, revision: '' });
  clock.t += 120_000;
  const keys = waiting.put(OWNER, { key: 'new', revision: '' }).map((e) => e.key);
  assert.equal(keys.length, MAX_ENTRIES);
  assert.ok(keys.includes('old') && !keys.includes('gone') && keys.includes('new'));
});

test('a record stored before the bound with a far return time is still read', () => {
  const { state, waiting } = fixed('2026-12-12T12:00:00Z');
  state.ensure('owners', OWNER);
  writeDoc(state.path('owners', OWNER, 'waiting.json'), { entries: [{ key: 'far', revision: '1', until: '2027-06-01T00:00:00.000Z', at: '2026-12-01T00:00:00.000Z' }] });
  assert.equal(waiting.list(OWNER)[0].until, '2027-06-01T00:00:00.000Z');
});

// ---- TASK-AIC-004: dead keys leave before live dismissals; a return time carries a zone --------
test('a full record of 300 live dismissals and 200 junk keys keeps every live dismissal', () => {
  const { state, waiting } = fixed('2026-12-12T12:00:00Z');
  const entries = [];
  for (let i = 0; i < 300; i += 1) entries.push({ key: `live${i}`, revision: '', until: null, at: '2026-12-01T00:00:00.000Z' });
  for (let i = 0; i < 200; i += 1) entries.push({ key: `junk${i}`, revision: '', until: null, at: '2026-12-02T00:00:00.000Z' });
  state.ensure('owners', OWNER);
  writeDoc(state.path('owners', OWNER, 'waiting.json'), { entries });
  const live = new Set([...entries.slice(0, 300).map((e) => e.key), 'new']);
  const keys = waiting.put(OWNER, { key: 'new', revision: '' }, { live }).map((e) => e.key);
  assert.equal(keys.length, MAX_ENTRIES);
  for (let i = 0; i < 300; i += 1) assert.ok(keys.includes(`live${i}`));
  assert.ok(!keys.includes('junk0') && keys.includes('junk1') && keys.includes('new'));
});

test('without a held attention answer the oldest entry leaves; expired deferrals still first', () => {
  const { waiting, clock } = fixed('2026-12-12T12:00:00Z');
  waiting.put(OWNER, { key: 'old', revision: '' });
  for (let i = 0; i < MAX_ENTRIES - 1; i += 1) waiting.put(OWNER, { key: `k${i}`, revision: '' });
  let keys = waiting.put(OWNER, { key: 'new', revision: '' }, { live: null }).map((e) => e.key);
  assert.ok(!keys.includes('old') && keys.includes('new'));
  waiting.put(OWNER, { key: 'gone', revision: '', until: new Date(clock.t + 60_000).toISOString() });
  clock.t += 120_000;
  keys = waiting.put(OWNER, { key: 'n2', revision: '' }, { live: new Set(['k0']) }).map((e) => e.key);
  assert.ok(!keys.includes('gone') && keys.includes('k1'));
});

test('a return time must be an ISO date and time with a zone', () => {
  const { waiting } = fixed('2026-12-20T08:00:00Z');
  for (const until of ['2026-12-20T10:00', '2026-12-20', 'Dec 20 2026']) {
    assert.throws(() => waiting.put(OWNER, { key: 'k', revision: '1', until }), (e) => e instanceof WaitingRefused && e.status === 400 && e.code === 'bad_request', until);
  }
  assert.deepEqual(waiting.list(OWNER), []);
  assert.equal(waiting.put(OWNER, { key: 'a', revision: '1', until: '2026-12-20T10:00:00Z' })[0].until, '2026-12-20T10:00:00.000Z');
  assert.equal(waiting.put(OWNER, { key: 'b', revision: '1', until: '2026-12-20T11:00:00+01:00' })[1].until, '2026-12-20T10:00:00.000Z');
});

test('the live keys of a dismissal come from held answers and start no read', async () => {
  const { heldLiveKeys } = await import('../server/routes/planner.js');
  let reads = 0;
  const source = (data) => ({ snapshot: () => (data ? { data } : null), current: async () => { reads += 1; return null; } });
  assert.equal(heldLiveKeys({ attentionSource: source(null), deliverySource: source(null), ticketsSource: source(null) }, Date.now()), null);
  const keys = heldLiveKeys({ attentionSource: source({ items: [] }), deliverySource: source(null), ticketsSource: source(null) }, Date.now());
  assert.ok(keys instanceof Set);
  assert.equal(reads, 0);
});

// ---- TASK-AID-006: the live keys are built only when the record passes its bound -------------
test('a dismissal into a record of 10 entries reads no held answer', () => {
  const { waiting } = setup();
  for (let i = 0; i < 10; i += 1) waiting.put(OWNER, { key: `k${i}`, revision: '' });
  let calls = 0;
  const keys = waiting.put(OWNER, { key: 'new', revision: '' }, { live: () => { calls += 1; return new Set(); } }).map((e) => e.key);
  assert.equal(calls, 0);
  assert.equal(keys.length, 11);
});

test('a full record built on demand keeps its live dismissals; a null answer drops the oldest', () => {
  const { state, waiting } = setup();
  const entries = [];
  for (let i = 0; i < 300; i += 1) entries.push({ key: `live${i}`, revision: '', until: null, at: '2026-12-01T00:00:00.000Z' });
  for (let i = 0; i < 200; i += 1) entries.push({ key: `junk${i}`, revision: '', until: null, at: '2026-12-02T00:00:00.000Z' });
  state.ensure('owners', OWNER);
  writeDoc(state.path('owners', OWNER, 'waiting.json'), { entries });
  let calls = 0;
  const live = () => { calls += 1; return new Set(entries.slice(0, 300).map((e) => e.key)); };
  let keys = waiting.put(OWNER, { key: 'new', revision: '' }, { live }).map((e) => e.key);
  assert.equal(calls, 1);
  assert.equal(keys.length, MAX_ENTRIES);
  for (let i = 0; i < 300; i += 1) assert.ok(keys.includes(`live${i}`));
  assert.ok(!keys.includes('junk0'));
  keys = waiting.put(OWNER, { key: 'n2', revision: '' }, { live: () => null }).map((e) => e.key);
  assert.ok(!keys.includes('live0') && keys.includes('n2'));
});
