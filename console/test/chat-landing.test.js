// TASK-AKC-001: pins of the Chat landing rules, so their move to chat-landing.js changes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FakeNode, textOf } from './helpers/fake-dom.js';
import { CONSOLE_DIR } from './helpers/root.js';
import { renderLanding } from '../web/chat-landing.js';

const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };
const json = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => ({ data }) });

/** Runs `renderLanding` against a fake fetch; `answer(path)` returns the response or throws. */
async function land(answer, { after } = {}) {
  const oldFetch = globalThis.fetch;
  const oldWindow = globalThis.window;
  globalThis.window = { location: { protocol: 'http:', hostname: 'localhost', hash: '#/chat' } };
  const calls = [];
  let logins = 0;
  globalThis.fetch = async (path) => { calls.push(path); return answer(path); };
  const container = new FakeNode('main');
  try {
    const close = renderLanding(container, { toLogin: () => { logins += 1; }, notice: null });
    if (after) after(close);
    await settle();
    return { calls, logins, container, text: textOf(container), hash: globalThis.window.location.hash, close };
  } finally {
    globalThis.fetch = oldFetch;
    globalThis.window = oldWindow;
  }
}

const orchestrators = { groups: { orchestrator: [
  { name: 'old', started_at: '2026-01-01T00:00:00Z' },
  { name: 'new one', started_at: '2026-03-01T00:00:00Z' },
  { name: 'mid', started_at: '2026-02-01T00:00:00Z' },
] } };

test('the newest readable orchestrator conversation opens first', async () => {
  const r = await land((p) => (p === '/api/v1/sessions' ? json(200, orchestrators) : json(200, {})));
  assert.deepEqual(r.calls, ['/api/v1/sessions', '/api/v1/chat/new%20one']);
  assert.equal(r.hash, '#/chat/new%20one');
});

test('an unreadable one falls through to the next', async () => {
  const r = await land((p) => {
    if (p === '/api/v1/sessions') return json(200, orchestrators);
    if (p.endsWith('new%20one')) return json(404, null);
    if (p.endsWith('mid')) throw new Error('network');
    return json(200, {});
  });
  assert.deepEqual(r.calls.slice(1), ['/api/v1/chat/new%20one', '/api/v1/chat/mid', '/api/v1/chat/old']);
  assert.equal(r.hash, '#/chat/old');
});

test('a 401 on the list calls toLogin and reads no conversation', async () => {
  const r = await land(() => json(401, null));
  assert.equal(r.logins, 1);
  assert.deepEqual(r.calls, ['/api/v1/sessions']);
});

test('a 401 on a conversation calls toLogin and probes no further name', async () => {
  const r = await land((p) => (p === '/api/v1/sessions' ? json(200, orchestrators) : json(401, null)));
  assert.equal(r.logins, 1);
  assert.deepEqual(r.calls, ['/api/v1/sessions', '/api/v1/chat/new%20one']);
  assert.equal(r.hash, '#/chat');
});

test('with no orchestrator the others are listed with a link each', async () => {
  const r = await land(() => json(200, { groups: { orchestrator: [], execution: [
    { name: 'lead-a', role: 'lead', harness: 'pi', state: 'running' },
    { name: 'lead-b', role: 'lead', harness: 'pi', state: 'running' }] } }));
  assert.deepEqual(r.calls, ['/api/v1/sessions']);
  assert.match(r.text, /lead-a/);
  assert.match(r.text, /lead-b/);
  assert.equal(r.hash, '#/chat');
});

test('with none the empty message shows and the guide reads its sources once', async () => {
  const r = await land((p) => (p === '/api/v1/sessions' ? json(200, { groups: { orchestrator: [] } }) : json(200, [])));
  assert.match(r.text, /Kein aufgezeichnetes Gespräch verfügbar/);
  assert.deepEqual(r.calls.slice(1).sort(), ['/api/v1/planner/drafts', '/api/v1/tickets']);
});

test('a failed list says so', async () => {
  const r = await land(() => { throw new Error('down'); });
  assert.deepEqual(r.calls, ['/api/v1/sessions']);
  assert.match(r.text, /Sitzungsliste konnte nicht gelesen werden/);
  assert.equal(r.logins, 0);
});

test('the returned close function stops every later write', async () => {
  const r = await land((p) => (p === '/api/v1/sessions' ? json(200, orchestrators) : json(401, null)), { after: (close) => close() });
  assert.deepEqual(r.calls, ['/api/v1/sessions'], 'closed before the answer: no conversation read, no guide');
  assert.equal(r.logins, 0);
  assert.equal(r.hash, '#/chat');
});

test('chat-landing.js imports no view; the page loads it before chat.js', () => {
  const source = readFileSync(join(CONSOLE_DIR, 'web', 'chat-landing.js'), 'utf8');
  assert.doesNotMatch(source, /from '\.\/views\//);
  assert.doesNotMatch(source, /innerHTML/);
  const html = readFileSync(join(CONSOLE_DIR, 'web', 'index.html'), 'utf8');
  const at = html.indexOf('src="/chat-landing.js"');
  assert.ok(at > 0 && at < html.indexOf('src="/chat.js"'));
  const viewSource = readFileSync(join(CONSOLE_DIR, 'web', 'views', 'chat.js'), 'utf8');
  assert.match(viewSource, /from '\.\.\/chat-landing\.js'/);
});
