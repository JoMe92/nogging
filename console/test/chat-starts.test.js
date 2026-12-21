// TASK-SNC-004 (console-simple-new-chat Decision 3): a start is a pending object that outlives the sheet,
// kept only in this tab's sessionStorage, resumed with the same key and dropped when listed, discarded or old.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STARTS_KEY, STARTS_CAP, STARTS_TTL_MS, TOO_MANY_STARTS, createChatStarts, startTitle, startedTitle } from '../web/chat-starts.js';
import { readStartedHere } from '../web/chat-read-state.js';

const memoryStore = () => {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
};
const done = (session) => ({ state: 'done', result: { session } });

function storeOf({ session = memoryStore(), local = memoryStore(), ended = done('nogg-planning-a'), clock = { t: 1_000 } } = {}) {
  const runs = [];
  let n = 0;
  const starts = createChatStarts({
    storage: () => session,
    run: async (request) => { runs.push(request); return typeof ended === 'function' ? ended(request) : ended; },
    randomUUID: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    now: () => clock.t,
  });
  return { starts, runs, session, local, clock };
}
const A = { agent: 'claude', tier: 'standard', text: 'Plan the login page\nwith details' };

test('a reload resumes the pending start with the same key and no second session', async () => {
  const session = memoryStore();
  const first = storeOf({ session, ended: () => new Promise(() => {}) });
  first.starts.submit(A);
  const key = first.runs[0].key;
  // The tab reloads: a new store over the same sessionStorage asks again with that key.
  const second = storeOf({ session });
  await second.starts.resume();
  assert.equal(second.runs.length, 1);
  assert.equal(second.runs[0].key, key);
  assert.equal(second.runs[0].name, 'session.start');
  assert.equal(second.runs[0].fields.confirmed, true);
  // A second Senden with the same text after the refusal reuses the key too.
  const third = storeOf({ session: memoryStore(), ended: { state: 'failed', code: 'cap_reached' } });
  await third.starts.submit(A);
  await third.starts.submit(A);
  assert.equal(new Set(third.runs.map((r) => r.key)).size, 1);
});

test('a double Senden while starting runs one request', async () => {
  let release;
  const { starts, runs } = storeOf({ ended: () => new Promise((r) => { release = r; }) });
  const one = starts.submit(A);
  const two = starts.submit(A);
  release(done('nogg-planning-a'));
  await Promise.all([one, two]);
  assert.equal(runs.length, 1);
});

test('a fourth start is refused locally without a request', async () => {
  const { starts, runs } = storeOf({ ended: () => new Promise(() => {}) });
  for (let i = 0; i < STARTS_CAP; i += 1) starts.submit({ ...A, text: `idea ${i}` });
  const fourth = await starts.submit({ ...A, text: 'idea 4' });
  assert.equal(fourth.code, TOO_MANY_STARTS);
  assert.equal(runs.length, STARTS_CAP);
  assert.equal(starts.list().length, STARTS_CAP);
});

test('a start is dropped after 30 minutes, when listed and when discarded', async () => {
  const { starts, clock } = storeOf({ ended: { state: 'failed', code: 'agent_not_ready' } });
  await starts.submit(A);
  clock.t += STARTS_TTL_MS - 1;
  assert.equal(starts.list().length, 1);
  clock.t += 1;
  assert.equal(starts.list().length, 0);

  const listed = storeOf();
  await listed.starts.submit(A);
  listed.starts.seen(['other']);
  assert.equal(listed.starts.list().length, 1);
  listed.starts.seen(['nogg-planning-a']);
  assert.equal(listed.starts.list().length, 0);
  assert.equal(listed.session.getItem(STARTS_KEY), null);

  const gone = storeOf({ ended: { state: 'failed', code: 'cap_reached' } });
  await gone.starts.submit(A);
  gone.starts.discard(gone.starts.list()[0].key);
  assert.equal(gone.starts.list().length, 0);
});

test('the text is written to the tab session storage only, never local storage', async (t) => {
  const touch = () => { throw new Error('localStorage touched'); };
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: touch });
  t.after(() => { if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete globalThis.localStorage; });
  const writes = [];
  const session = memoryStore();
  const spy = { ...session, setItem: (k, v) => { writes.push(k); session.setItem(k, v); } };
  const { starts } = storeOf({ session: spy });
  await starts.submit(A);
  assert.match(session.getItem(STARTS_KEY), /nogg-planning-a/);
  assert.ok(writes.includes(STARTS_KEY));
});

test('only starts still running count toward the cap of three', async () => {
  let pending = true;
  const { starts, runs } = storeOf({ ended: (r) => (pending ? new Promise(() => {}) : (r.fields.text.startsWith('bad') ? { state: 'failed', code: 'cap_reached' } : done(`s-${r.fields.text}`))) });
  pending = false;
  await starts.submit({ ...A, text: 'ok 1' });
  await starts.submit({ ...A, text: 'bad 2' });
  await starts.submit({ ...A, text: 'ok 3' });
  const fourth = await starts.submit({ ...A, text: 'ok 4' });
  assert.equal(fourth.state, 'done', 'started and failed entries do not block');
  pending = true;
  starts.submit({ ...A, text: 'p1' }); starts.submit({ ...A, text: 'p2' }); starts.submit({ ...A, text: 'p3' });
  const refused = await starts.submit({ ...A, text: 'p4' });
  assert.equal(refused.code, TOO_MANY_STARTS);
  assert.equal(runs.length, 7);
  assert.equal(starts.list().filter((e) => e.state === 'starting').length, 3);
});

test('a started entry no longer keeps its text', async () => {
  const { starts } = storeOf();
  await starts.submit(A);
  assert.equal(starts.list()[0].text, '');
});

test('a stored entry with an unknown agent, tier or a non-UUID key is dropped before resume', async () => {
  const session = memoryStore();
  const base = { agent: 'claude', tier: 'standard', text: 'x', startedAt: 1_000, state: 'starting' };
  session.setItem(STARTS_KEY, JSON.stringify([
    { ...base, key: '00000000-0000-4000-8000-000000000009' },
    { ...base, key: '00000000-0000-4000-8000-00000000000a', agent: 'evil' },
    { ...base, key: '00000000-0000-4000-8000-00000000000b', tier: 'root' },
    { ...base, key: 'not-a-uuid' },
  ]));
  const { starts, runs } = storeOf({ session });
  await starts.resume();
  assert.deepEqual(runs.map((r) => r.key), ['00000000-0000-4000-8000-000000000009']);
});

test('success records the session as started here with a title of at most 60 characters', async () => {
  const { starts, session } = storeOf();
  await starts.submit({ ...A, text: `\n  ${'x'.repeat(80)}  \nsecond line` });
  const [entry] = starts.list();
  assert.equal(entry.state, 'started');
  assert.equal(entry.text, '');
  assert.equal(entry.session, 'nogg-planning-a');
  assert.deepEqual(readStartedHere(session), ['nogg-planning-a']);
  assert.equal(startedTitle(session, 'nogg-planning-a'), 'x'.repeat(60));
  assert.equal(startTitle('Plan the login page\nwith details'), 'Plan the login page');
});

test('a refusal keeps the text and reports the code', async () => {
  const { starts, session } = storeOf({ ended: { state: 'failed', code: 'agent_not_ready' } });
  await starts.submit(A);
  const [entry] = starts.list();
  assert.equal(entry.state, 'failed');
  assert.equal(entry.code, 'agent_not_ready');
  assert.equal(entry.text, A.text);
  assert.deepEqual(readStartedHere(session), []);
});

test('two tabs keep their starts apart', async () => {
  const one = storeOf({ session: memoryStore(), ended: () => new Promise(() => {}) });
  const two = storeOf({ session: memoryStore(), ended: () => new Promise(() => {}) });
  one.starts.submit(A);
  two.starts.submit({ ...A, text: 'other' });
  assert.deepEqual(one.starts.list().map((e) => e.text), [A.text]);
  assert.deepEqual(two.starts.list().map((e) => e.text), ['other']);
  two.starts.resume();
  assert.equal(two.runs.length, 1, 'the running start is not asked twice');
  assert.equal(two.runs.every((r) => r.fields.text === 'other'), true);
});
