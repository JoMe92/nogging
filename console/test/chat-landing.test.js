// TASK-AKC-001: literal pins of the Chat landing rules (the bare Chat address), so moving them into
// their own module changes nothing. Written against the view before the move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeNode, textOf } from './helpers/fake-dom.js';
import { getView } from '../web/router.js';
import '../web/views/chat.js';

const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r)); };
const json = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => ({ data }) });

/** Renders the bare Chat address against a fake fetch; `answer(path)` returns a response or throws. */
async function land(answer, { leaveEarly = false } = {}) {
  const view = getView('chat');
  const oldFetch = globalThis.fetch;
  const oldWindow = globalThis.window;
  const store = new Map();
  globalThis.window = { location: { protocol: 'http:', hostname: 'localhost', hash: '#/chat' },
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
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
