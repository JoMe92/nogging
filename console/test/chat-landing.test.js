// TASK-AKC-001: literal pins of the Chat landing rules (the bare Chat address), so moving them into
// their own module changes nothing. Written against the view before the move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeNode, textOf } from './helpers/fake-dom.js';
import { getView } from '../web/router.js';
import '../web/views/chat.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_DIR } from './helpers/root.js';
import { renderLanding } from '../web/chat-landing.js';

const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r)); };
const json = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => ({ data }) });

/** Renders the bare Chat address against a fake fetch; `answer(path)` returns a response or throws. */
async function land(answer, { leaveEarly = false, before = null } = {}) {
  const view = getView('chat');
  const oldFetch = globalThis.fetch;
  const oldWindow = globalThis.window;
  const store = new Map();
  globalThis.window = { location: { protocol: 'http:', hostname: 'localhost', hash: '#/chat' },
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
  before?.(globalThis.window.sessionStorage);
  const calls = [];
  globalThis.fetch = async (path) => { calls.push(String(path)); return answer(String(path)); };
  const container = new FakeNode('main');
  try {
    view.render(container, { default: '1' });
    if (leaveEarly) view.leave();
    await settle();
    return { calls, text: textOf(container), hash: globalThis.window.location.hash };
  } finally {
    if (!leaveEarly) view.leave();
    globalThis.fetch = oldFetch;
    globalThis.window = oldWindow;
  }
}

const orchestrators = { groups: { orchestrator: [
  { name: 'old', started_at: '2026-01-01T00:00:00Z' },
  { name: 'new one', started_at: '2026-03-01T00:00:00Z' },
  { name: 'mid', started_at: '2026-02-01T00:00:00Z' },
] } };

test('landing: the newest readable orchestrator conversation opens first, name percent-encoded', async () => {
  const r = await land((p) => (p === '/api/v1/sessions' ? json(200, orchestrators) : json(200, {})));
  assert.deepEqual(r.calls.slice(0, 2), ['/api/v1/sessions', '/api/v1/chat/new%20one']);
  assert.equal(r.hash, '#/chat/new%20one');
});

test('landing: an unreadable conversation falls through to the next', async () => {
  const r = await land((p) => {
    if (p === '/api/v1/sessions') return json(200, orchestrators);
    if (p.endsWith('new%20one')) return json(404, null);
    if (p.endsWith('/mid')) throw new Error('network');
    return json(200, {});
  });
  assert.deepEqual(r.calls.slice(0, 4), ['/api/v1/sessions', '/api/v1/chat/new%20one', '/api/v1/chat/mid', '/api/v1/chat/old']);
  assert.equal(r.hash, '#/chat/old');
});

test('landing: a 401 on the list goes to login and reads no conversation', async () => {
  const r = await land(() => json(401, null));
  assert.deepEqual(r.calls, ['/api/v1/sessions']);
  assert.equal(r.hash, '#/login');
  assert.match(r.text, /Anmeldung|anmelden|Login/i);
});

test('landing: a 401 on a conversation goes to login and probes no further name', async () => {
  const r = await land((p) => (p === '/api/v1/sessions' ? json(200, orchestrators) : json(401, null)));
  assert.deepEqual(r.calls, ['/api/v1/sessions', '/api/v1/chat/new%20one']);
  assert.equal(r.hash, '#/login', 'never lands in a conversation');
});

test('landing: with no orchestrator the others are listed with a link each', async () => {
  const r = await land(() => json(200, { groups: { orchestrator: [], execution: [
    { name: 'lead-a', role: 'lead', harness: 'pi', state: 'running' },
    { name: 'lead-b', role: 'lead', harness: 'pi', state: 'running' }] } }));
  assert.deepEqual(r.calls, ['/api/v1/sessions']);
  assert.match(r.text, /Kein Gespräch des Orchestration Agent ist aufgezeichnet/);
  assert.match(r.text, /lead-a/);
  assert.match(r.text, /lead-b/);
  assert.equal(r.hash, '#/chat');
});

test('TASK-SNC-007: landing rows carry the title from this tab\'s text, the Bead, the planning id or the name', async () => {
  const { rememberStartedTitle } = await import('../web/chat-starts.js');
  const r = await land(() => json(200, { groups: { orchestrator: [], planning: [
    { name: 'plan-1', role: 'planning', harness: 'pi', state: 'running', planning_id: 'plan-export' },
    { name: 'plan-2', role: 'planning', harness: 'claude', state: 'running' }], execution: [
    { name: 'lead-a', role: 'lead', harness: 'pi', state: 'running', bead_id: 'SPEC-a1' },
    { name: 'lead-b', role: 'lead', harness: 'pi', state: 'running' }] } }), {
    before: (storage) => rememberStartedTitle(storage, 'plan-2', 'Wie bauen wir den Export?') });
  assert.match(r.text, /plan-export · Planer · Pi/);
  assert.match(r.text, /Wie bauen wir den Export\? · Planer · Claude/);
  assert.match(r.text, /SPEC-a1 · Lead · Pi/);
  assert.match(r.text, /lead-b · Lead · Pi/);
});

test('landing: with none the empty message shows and the guide reads its sources', async () => {
  const r = await land((p) => (p === '/api/v1/sessions' ? json(200, { groups: { orchestrator: [] } }) : json(200, [])));
  assert.match(r.text, /Kein aufgezeichnetes Gespräch verfügbar/);
  assert.deepEqual(r.calls.slice(1).sort(), ['/api/v1/planner/drafts', '/api/v1/tickets']);
});

test('landing: a failed list says so and probes nothing', async () => {
  const r = await land(() => { throw new Error('down'); });
  assert.deepEqual(r.calls, ['/api/v1/sessions']);
  assert.match(r.text, /Sitzungsliste konnte nicht gelesen werden/);
  assert.equal(r.hash, '#/chat');
});

test('landing: leaving the page closes it, so no late answer reads, routes or writes', async () => {
  const r = await land((p) => (p === '/api/v1/sessions' ? json(200, orchestrators) : json(200, {})), { leaveEarly: true });
  assert.deepEqual(r.calls, ['/api/v1/sessions']);
  assert.equal(r.hash, '#/chat');
  assert.doesNotMatch(r.text, /Kein aufgezeichnetes/);
});

test('renderLanding: the returned close function stops every later write and login', async () => {
  const oldFetch = globalThis.fetch;
  const oldWindow = globalThis.window;
  globalThis.window = { location: { protocol: 'http:', hostname: 'localhost', hash: '#/chat' } };
  const calls = [];
  let logins = 0;
  globalThis.fetch = async (path) => { calls.push(path); return path === '/api/v1/sessions' ? json(200, orchestrators) : json(401, null); };
  try {
    const close = renderLanding(new FakeNode('main'), { toLogin: () => { logins += 1; }, notice: null });
    assert.equal(typeof close, 'function');
    close();
    await settle();
    assert.deepEqual(calls, ['/api/v1/sessions']);
    assert.equal(logins, 0);
    assert.equal(globalThis.window.location.hash, '#/chat');
  } finally {
    globalThis.fetch = oldFetch;
    globalThis.window = oldWindow;
  }
});

test('chat-landing.js imports no view, builds no markup from strings, and the page loads it before chat.js', () => {
  const source = readFileSync(join(CONSOLE_DIR, 'web', 'chat-landing.js'), 'utf8');
  assert.doesNotMatch(source, /from '\.\.?\/views\//);
  assert.doesNotMatch(source, /innerHTML/);
  const html = readFileSync(join(CONSOLE_DIR, 'web', 'index.html'), 'utf8');
  const at = html.indexOf('src="/chat-landing.js"');
  assert.ok(at > 0 && at < html.indexOf('src="/chat.js"'));
  assert.match(readFileSync(join(CONSOLE_DIR, 'web', 'views', 'chat.js'), 'utf8'), /from '\.\.\/chat-landing\.js'/);
});

test('TASK-HS3-003: a young orchestrator session without its transcript yet opens and waits there', async () => {
  const young = new Date(Date.now() - 60000).toISOString();
  const r = await land((p) => (p === '/api/v1/sessions'
    ? json(200, { groups: { orchestrator: [{ name: 'fresh', state: 'running', started_at: young }, { name: 'old', state: 'running', started_at: '2026-01-01T00:00:00Z' }] } })
    : { ok: false, status: 503, json: async () => ({ error: { code: 'transcript_missing' } }) }));
  assert.equal(r.hash, '#/chat/fresh');
});

// TASK-SNC-005: this tab's pending start leads the landing's list until its session is listed.
test('landing: a pending start of this tab is the first entry, marked; a listed one is replaced', async () => {
  const { createChatStarts, setTabChatStarts } = await import('../web/chat-starts.js');
  const map = new Map();
  const store = { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
  let n = 0;
  const answers = [{ state: 'refused', code: 'cap_reached' }, { state: 'done', result: { session: 'lead-b' } }];
  const starts = createChatStarts({ storage: () => store, run: async () => answers.shift(),
    randomUUID: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  setTabChatStarts(starts);
  try {
    await starts.submit({ agent: 'claude', tier: 'standard', text: 'Abgelehnt' });
    await starts.submit({ agent: 'claude', tier: 'standard', text: 'Gestartet' });
    const sessions = (execution) => () => json(200, { groups: { orchestrator: [], execution } });
    const before = await land(sessions([{ name: 'lead-a', role: 'lead', harness: 'pi', state: 'running' }]));
    assert.match(before.text, /Gestartet · wird gestartet.*Abgelehnt · nicht gestartet.*lead-a/);
    const after = await land(sessions([{ name: 'lead-b', role: 'lead', harness: 'pi', state: 'running' }]));
    assert.doesNotMatch(after.text, /Gestartet ·/, 'the listed session replaces it');
    assert.match(after.text, /Abgelehnt · nicht gestartet.*lead-b/);
    const empty = await land(sessions([]));
    assert.match(empty.text, /Abgelehnt · nicht gestartet/, 'listed even with no other conversation');
  } finally { setTabChatStarts(null); }
});

// --- TASK-CS2-008: the landing gives a way out and replaces its address --------------------------
test('TASK-CS2-008: an empty landing offers "Neuer Chat", which opens the sheet, and no longer says no session starts', async () => {
  const { registerQuickCapture } = await import('../web/quick-capture.js');
  let opened = 0;
  registerQuickCapture(() => { opened += 1; });
  const oldFetch = globalThis.fetch;
  const oldWindow = globalThis.window;
  globalThis.window = { location: { protocol: 'http:', hostname: 'localhost', hash: '#/chat' } };
  globalThis.fetch = async (path) => (path === '/api/v1/sessions' ? json(200, { groups: { orchestrator: [] } }) : json(200, []));
  const container = new FakeNode('main');
  try {
    renderLanding(container, { toLogin: () => {}, notice: null });
    await settle();
    assert.doesNotMatch(textOf(container), /startet keine Sitzung/);
    const btn = findAll(container, (n) => n.tag === 'button' && textOf(n) === 'Neuer Chat')[0];
    assert.ok(btn, 'a Neuer Chat button');
    fire(btn);
    assert.equal(opened, 1);
  } finally { registerQuickCapture(null); globalThis.fetch = oldFetch; globalThis.window = oldWindow; }
});

test('TASK-CS2-008: a failed list read offers "Erneut versuchen", which reads the list again', async () => {
  const oldFetch = globalThis.fetch;
  const oldWindow = globalThis.window;
  globalThis.window = { location: { protocol: 'http:', hostname: 'localhost', hash: '#/chat' } };
  const calls = [];
  globalThis.fetch = async (path) => { calls.push(path); if (calls.length === 1) throw new Error('down'); return json(200, { groups: { orchestrator: [], execution: [{ name: 'lead-a', role: 'lead', harness: 'pi', state: 'running' }] } }); };
  const container = new FakeNode('main');
  try {
    renderLanding(container, { toLogin: () => {}, notice: null });
    await settle();
    assert.doesNotMatch(textOf(container), /startet keine Sitzung/);
    const btn = findAll(container, (n) => n.tag === 'button' && textOf(n) === 'Erneut versuchen')[0];
    assert.ok(btn, 'a retry button');
    fire(btn);
    await settle();
    assert.deepEqual(calls, ['/api/v1/sessions', '/api/v1/sessions']);
    assert.match(textOf(container), /lead-a/);
    assert.equal(findAll(container, (n) => n.tag === 'button' && textOf(n) === 'Erneut versuchen').length, 0);
  } finally { globalThis.fetch = oldFetch; globalThis.window = oldWindow; }
});

test('TASK-CS2-008: the landing replaces its address, so Back from the conversation leaves the chat', async () => {
  const oldFetch = globalThis.fetch;
  const oldWindow = globalThis.window;
  const replaced = [];
  const location = { protocol: 'http:', hostname: 'localhost', hash: '#/chat', replace: (to) => { replaced.push(to); } };
  globalThis.window = { location };
  globalThis.fetch = async (path) => (path === '/api/v1/sessions' ? json(200, orchestrators) : json(200, {}));
  try {
    renderLanding(new FakeNode('main'), { toLogin: () => {}, notice: null });
    await settle();
    assert.deepEqual(replaced, ['#/chat/new%20one']);
    assert.equal(location.hash, '#/chat', 'the hash is not pushed');
  } finally { globalThis.fetch = oldFetch; globalThis.window = oldWindow; }
});

function findAll(node, pred, out = []) {
  if (node && typeof node === 'object') { if (pred(node)) out.push(node); for (const c of node.children ?? []) findAll(c, pred, out); }
  return out;
}
function fire(node) {
  for (const listener of node.listeners?.click ?? []) listener({ type: 'click', preventDefault() {}, stopPropagation() {} });
}
