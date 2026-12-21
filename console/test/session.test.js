// TASK-CON-006: the session detail route and view. Small (pure): name validation and the
// view's text model. Medium (the real server, a fixed login, a stub `scripts/nogg` that counts
// its calls): the detail and output answers, errors, and that nothing here can send input.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { createNoggClient } from '../server/nogg-client.js';
import { loadAssets } from '../server/assets.js';
import { ROUTES } from '../server/routes/index.js';
import sessionRoute from '../server/routes/session.js';
import { parseRoute, getView } from '../web/router.js';
import { FakeNode, find, hasClass, textOf } from './helpers/fake-dom.js';
import { activityLine, displayControl, refreshNote, signalHeading } from '../web/activity-model.js';
import { detailFields, outputBlock, sessionPurpose } from '../web/views/session.js';
import { actionFields, checkGuidance, guidanceConfirmation, interventionModel, scopeHandoff, stopConfirmation } from '../web/session-intervention.js';
import { atBottom, collapseLifecycle, describeTime, nextScrollTop, signalSummary, statusText } from '../web/format.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

const EXAMPLES = join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples');
const example = (verb) => JSON.parse(readFileSync(join(EXAMPLES, `${verb}.json`), 'utf8'));
const NOW = Date.parse('2026-12-08T12:00:00Z');

// ---- small ----

test('name validation refuses ../x and an over-long name', () => {
  for (const path of ['/api/v1/sessions/../x', '/api/v1/sessions/..', '/api/v1/sessions/%2e%2e%2fx', '/api/v1/sessions/-x',
    '/api/v1/sessions/a b', '/api/v1/sessions/a/b', `/api/v1/sessions/${'x'.repeat(129)}`, `/api/v1/sessions/${'x'.repeat(129)}/output`,
    '/api/v1/sessions/a/output/x', '/api/v1/sessions/a/Output', '/api/v1/sessions/']) {
    assert.equal(sessionRoute.match(path), null, path);
  }
  assert.deepEqual(sessionRoute.match('/api/v1/sessions/sf-lead-a.1_x'), { name: 'sf-lead-a.1_x', output: false });
  assert.deepEqual(sessionRoute.match(`/api/v1/sessions/${'x'.repeat(128)}/output`), { name: 'x'.repeat(128), output: true });
  assert.equal(sessionRoute.match('/api/v1/sessions'), null, 'the list is another route');
});

test('the route reads only and sits behind the session check', () => {
  assert.equal(sessionRoute.auth, true);
  assert.deepEqual(sessionRoute.methods, ['GET', 'HEAD']);
});

test('the detail page is reachable by its own address', () => {
  assert.deepEqual(parseRoute('#/session/sf-lead-a'), { view: 'session', params: { name: 'sf-lead-a' } });
});

test('the detail lists the fields it has and skips the rest', () => {
  const session = example('session').data.session;
  const fields = Object.fromEntries(detailFields({ ...session, ended_at: null }, NOW, 'UTC').map((f) => [f.label, f.value]));
  assert.equal(fields.Rolle, 'lead');
  assert.equal(fields.Backend, 'tmux');
  assert.equal(fields.Aufgabe, 'SPEC-abc');
  assert.equal(fields.Gestartet, '10:00:00 (vor 2 h)');
  assert.ok(!('Beendet' in fields) && !('Beendigungsgrund' in fields) && !('Spezialist von' in fields));
});

test('the phone heading uses a short purpose and status stays in plain words', () => {
  assert.equal(sessionPurpose({ task: 'TASK-CMF-003', role: 'lead', name: 'sf-lead-very-long-id' }), 'TASK-CMF-003');
  assert.equal(sessionPurpose({ role: 'orchestrator' }), 'orchestrator');
  assert.equal(statusText({ state: 'running', status: 'working' }), 'running · working');
});

test('Times are readable: local time, the date on another day, the age and the full value', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  assert.deepEqual(describeTime('2026-12-08T11:55:00Z', now, 'UTC'), { text: '11:55:00', age: '5 min ago', full: '2026-12-08T11:55:00Z' });
  assert.equal(describeTime('2026-12-08T11:55:00Z', now, 'Europe/Berlin').text, '12:55:00', 'the reader\'s zone, not UTC');
  assert.equal(describeTime('2026-12-07T09:30:00Z', now, 'UTC').text, '2026-12-07 09:30:00', 'the date when it is not today');
  assert.equal(describeTime('2026-12-08T11:59:59Z', now, 'UTC').age, 'just now');
  assert.equal(describeTime('2026-12-06T12:00:00Z', now, 'UTC').age, '2 d ago');
  assert.equal(describeTime('soon', now, 'UTC'), null);
  assert.equal(describeTime(null, now, 'UTC'), null);
  const midnight = Date.parse('2026-12-09T00:10:00Z');
  assert.equal(describeTime('2026-12-08T23:30:00Z', midnight, 'UTC').text, '2026-12-08 23:30:00', 'yesterday in UTC');
  assert.equal(describeTime('2026-12-08T23:30:00Z', midnight, 'Europe/Berlin').text, '00:30:00', 'today is the reader\'s day');
});

test('The lifecycle collapses equal neighbours and keeps the last 20 lines', () => {
  const step = (state, minute) => ({ state, at: `2026-12-08T10:${String(minute).padStart(2, '0')}:00Z` });
  const collapsed = collapseLifecycle([step('started', 0), step('working', 1), step('working', 2), step('working', 3), step('idle', 4), step('working', 5)]);
  assert.deepEqual(collapsed.lines.map((l) => [l.state, l.count]), [['started', 1], ['working', 3], ['idle', 1], ['working', 1]]);
  assert.deepEqual([collapsed.lines[1].first, collapsed.lines[1].last], ['2026-12-08T10:01:00Z', '2026-12-08T10:03:00Z']);
  assert.equal(collapsed.hidden, 0);
  const long = Array.from({ length: 30 }, (_, i) => step(i % 2 ? 'idle' : 'working', i));
  const cut = collapseLifecycle(long);
  assert.equal(cut.lines.length, 20);
  assert.equal(cut.hidden, 10);
  assert.equal(cut.lines.at(-1).first, long.at(-1).at, 'the newest line stays');
  const all = collapseLifecycle(long, { showAll: true });
  assert.equal(all.lines.length, 30);
  assert.equal(all.hidden, 0);
  assert.deepEqual(collapseLifecycle(null), { lines: [], hidden: 0 });
});

test('The reader keeps their place: the end follows only a reader at the end', () => {
  const pane = { scrollTop: 600, clientHeight: 400, scrollHeight: 1000 };
  assert.equal(atBottom(pane), true);
  assert.equal(atBottom({ ...pane, scrollTop: 200 }), false);
  assert.equal(atBottom({ ...pane, scrollTop: 598 }), true, 'a pixel or two of slack');
  const grown = { scrollHeight: 1400, clientHeight: 400 };
  assert.equal(nextScrollTop({ first: true, wasAtBottom: false, scrollTop: 0, ...grown }), 1000, 'the first read starts at the end');
  assert.equal(nextScrollTop({ first: false, wasAtBottom: true, scrollTop: 600, ...grown }), 1000, 'at the end: follow');
  assert.equal(nextScrollTop({ first: false, wasAtBottom: false, scrollTop: 200, ...grown }), 200, 'scrolled up: stay');
  assert.equal(nextScrollTop({ first: false, wasAtBottom: false, scrollTop: 900, scrollHeight: 500, clientHeight: 400 }), 100, 'never past the end');
});

test('An old signal does not head the page', () => {
  const session = { ...example('session').data.session, status: 'working', status_source: 'event' };
  const data = { session, latest_signal: { event: 'blocked', timestamp: '2026-12-08T10:00:00Z', excerpt: 'waiting' }, signal_is_current: false };
  assert.equal(statusText({ ...session, state: 'running' }), 'running · working · event', 'the headline is the live state alone');
  const summary = signalSummary(data, NOW, 'UTC');
  assert.equal(summary.before, true);
  assert.equal(summary.time.text, '10:00:00');
  assert.equal(summary.time.age, '2 h ago');
  assert.equal(signalSummary({ ...data, signal_is_current: true }, NOW, 'UTC').before, false);
  assert.equal(signalSummary({ session, latest_signal: null, signal_is_current: false }, NOW), null);
});

test('output is one block of text, and an empty output says so', () => {
  assert.equal(outputBlock({ lines: ['a', '<b>x</b>'] }), 'a\n<b>x</b>');
  assert.equal(outputBlock({ lines: [] }), '(keine Ausgabe aufgezeichnet)');
  assert.equal(outputBlock(null), '(keine Ausgabe aufgezeichnet)');
});

test('the view builds no markup from agent text', () => {
  const source = readFileSync(join(CONSOLE_DIR, 'web', 'views', 'session.js'), 'utf8');
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('bounded same-task guidance has a preview and refuses scope-breaking text limits', () => {
  const model = interventionModel({ session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc',
    task: 'TASK-NCW-025', active: true, worktree: { state: 'dirty', paths: ['src/a.js'], fingerprint: 'b'.repeat(64) } });
  assert.deepEqual(checkGuidance(model, '  finish the current test  '), { ok: true, text: 'finish the current test' });
  assert.equal(checkGuidance(model, '').ok, false);
  assert.equal(checkGuidance(model, 'x'.repeat(2049)).ok, false);
  assert.equal(checkGuidance(model, 'hidden\u200b').ok, false);
  const preview = guidanceConfirmation(model, 'finish the current test');
  assert.deepEqual(preview.target, { session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc',
    task: 'TASK-NCW-025', text: 'finish the current test' });
  assert.deepEqual(actionFields(model, 'steer', 'finish the current test'), {
    action: 'steer', session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc', task: 'TASK-NCW-025',
    confirmed: true, text: 'finish the current test',
  });
});

test('stop preview and action retain the exact dirty-tree snapshot', () => {
  const model = interventionModel({ session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc', task: 'TASK-NCW-025',
    active: true, worktree: { state: 'dirty', paths: ['src/a.js', 'test/a.js'], fingerprint: 'b'.repeat(64) } });
  const preview = stopConfirmation(model);
  assert.deepEqual(preview.target, { session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc', task: 'TASK-NCW-025',
    worktree: { state: 'dirty', paths: ['src/a.js', 'test/a.js'], fingerprint: 'b'.repeat(64) } });
  assert.deepEqual(actionFields(model, 'stop'), { action: 'stop', session: 'sf-lead-a', instance: 'a'.repeat(16),
    bead: 'SPEC-abc', task: 'TASK-NCW-025', confirmed: true, worktree: 'b'.repeat(64) });
});

test('unknown ownership and unsupported worker targets are read-only', () => {
  const foreign = interventionModel({ active: false, reason: 'unknown_ownership' });
  assert.equal(foreign.active, false);
  assert.equal(scopeHandoff(foreign).ok, false);
  assert.equal(interventionModel({ active: false, reason: 'unsupported_transport' }).active, false);
});

test('scope handoff data is bounded to the current Bead and task identifiers', () => {
  const model = interventionModel({ session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc', task: 'TASK-NCW-025', active: true });
  assert.deepEqual(scopeHandoff(model), { ok: true, bead: 'SPEC-abc', task: 'TASK-NCW-025', title: 'SPEC-abc TASK-NCW-025' });
  assert.equal(scopeHandoff(interventionModel({ active: false, reason: 'unknown_task' })).ok, false);
});

test('current activity is told from a historical signal', () => {
  const running = example('session').data.session;
  assert.deepEqual(activityLine({ ...running, state: 'running' }), { state: 'running', current: true, word: 'Active now' });
  assert.deepEqual(activityLine({ ...running, state: 'idle' }), { state: 'idle', current: false, word: 'Not working now' });
  assert.equal(activityLine({ ...running, state: 'stopped', ended_at: '2026-12-08T11:00:00Z' }).word, 'Ended');
  const old = signalHeading({ before: true });
  assert.deepEqual([old.title, old.historical], ['Historical signal', true]);
  assert.match(old.note, /not what the worker does now/);
  assert.deepEqual([signalHeading({ before: false }).title, signalHeading({ before: false }).historical], ['Latest signal', false]);
  assert.match(signalHeading(null).note, /No signal/);
});

test('pausing is named as display-only and resuming sends nothing to the worker', () => {
  const live = displayControl({ paused: false, active: true });
  assert.equal(live.label, 'Live-Aktualisierung pausieren');
  assert.match(live.note, /es stoppt den Worker nicht und schickt ihm nichts/);
  const paused = displayControl({ paused: true, active: true });
  assert.equal(paused.label, 'Live-Aktualisierung fortsetzen');
  assert.match(paused.note, /Der Worker arbeitet weiter/);
  assert.match(paused.note, /sendet dem Worker nichts/);
  const ended = displayControl({ paused: false, active: false });
  assert.equal(ended.disabled, true, 'an ended session has nothing to pause');
  assert.match(refreshNote, /Der Agent wird dadurch nicht verändert/);
});

// ---- medium ----

test('pause and resume in the view: the worker is untouched, resume reads again, only GET is used', async () => {
  const sessionDoc = example('session');
  const realFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (path, init = {}) => {
    requests.push({ path, method: init.method ?? 'GET' });
    const data = path.endsWith('/output') ? { lines: ['working…'], truncated: false }
      : path.endsWith('/intervention') ? { active: false, reason: 'unknown_ownership' } : sessionDoc.data;
    return { ok: true, status: 200, json: async () => ({ data, fetched_at: new Date().toISOString() }) };
  };
  FakeNode.prototype.querySelector = function querySelector(selector) {
    const wanted = selector.slice(1);
    return find(this, (node) => (selector[0] === '#' ? node.getAttribute('id') === wanted : hasClass(node, wanted))) ?? null;
  };
  globalThis.document.addEventListener = () => {};
  globalThis.document.removeEventListener = () => {};
  await import('../web/views/session.js');
  const view = getView('session');
  const container = new FakeNode('div');
  view.render(container, { name: 'sf-lead-a' });
  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const button = (text) => find(container, (node) => node.tag === 'button' && textOf(node).startsWith(text));
  try {
    await settle();
    const first = requests.length;
    assert.equal(first, 3, 'one read each of detail, output and intervention preview');
    assert.ok(button('Live-Aktualisierung pausieren'), 'the display control is named in German');
    assert.equal(button('Jetzt aktualisieren'), null, 'TASK-SNC-014: a live page has no manual Refresh');
    button('Live-Aktualisierung pausieren').listeners.click[0]();
    assert.ok(button('Live-Aktualisierung fortsetzen'), 'the pause is named as such');
    assert.match(textOf(container), /Live-Aktualisierungen sind nur auf dieser Seite pausiert/);
    assert.match(textOf(container), /Beim Pausieren liest nur diese Seite nicht weiter/);
    assert.equal(requests.length, first, 'pausing reads nothing');
    button('Live-Aktualisierung fortsetzen').listeners.click[0]();
    await settle();
    assert.equal(requests.length, first + 3, 'resuming fetches the current evidence');
    assert.ok(requests.every((request) => request.method === 'GET' && request.path.startsWith('/api/v1/sessions/')), 'refresh reads; it never sends to the worker');
    assert.ok(button('Live-Aktualisierung pausieren'), 'back to live');
    assert.ok(find(container, (node) => node.getAttribute('role') === 'toolbar' && node.getAttribute('aria-label') === 'Sitzungsanzeige'));
  } finally {
    view.leave();
    globalThis.fetch = realFetch;
  }
});

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => {
  for (const fn of cleanups) await fn();
});

async function startWith(stub = {}, clientOptions = {}) {
  const made = makeRoot(stub);
  const nogg = createNoggClient({ root: made.root, env: stubEnv(), ...clientOptions });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => {
    await server.close();
    made.remove();
  });
  const get = (path, method = 'GET') => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}` } });
  return { get, calls: () => made.calls() };
}

const doc = (data) => ({ stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-08T12:00:00Z', data }) });

test('The detail shows output', async () => {
  const output = { name: 'sf-lead-abc', lines: ['first line', 'last line <b>'], truncated: false };
  const { get, calls } = await startWith({ output: doc(output) });
  const detail = await get('/api/v1/sessions/sf-lead-abc');
  assert.equal(detail.status, 200);
  assert.equal(detail.headers['content-type'], 'application/json');
  const detailBody = JSON.parse(detail.body);
  assert.deepEqual(detailBody.data, example('session').data);
  assert.ok(Date.parse(detailBody.fetched_at) > 0);
  const text = await get('/api/v1/sessions/sf-lead-abc/output');
  assert.equal(text.status, 200);
  assert.deepEqual(JSON.parse(text.body).data, output);
  assert.deepEqual(calls(), ['api session sf-lead-abc', 'api output sf-lead-abc --lines 200']);
});

test('intervention preview reads only the named preview verb', async () => {
  const preview = { session: 'sf-lead-abc', instance: 'a'.repeat(16), bead: 'SPEC-abc', task: 'TASK-NCW-025',
    active: true, worktree: { state: 'dirty', paths: ['src/a.js'], fingerprint: 'b'.repeat(64) } };
  const { get, calls } = await startWith({ intervention: doc(preview) });
  const answer = await get('/api/v1/sessions/sf-lead-abc/intervention');
  assert.equal(answer.status, 200);
  assert.deepEqual(JSON.parse(answer.body).data, preview);
  assert.deepEqual(calls(), ['api intervention sf-lead-abc']);
});

test('An unknown session is an error answer', async () => {
  const failure = { stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-08T12:00:00Z',
    error: { code: 'unknown_session', message: 'no managed session has that name /home/x' } }), status: 1 };
  const { get } = await startWith({ session: failure, output: failure });
  for (const path of ['/api/v1/sessions/sf-lead-nope', '/api/v1/sessions/sf-lead-nope/output']) {
    const answer = await get(path);
    assert.equal(answer.status, 404, path);
    assert.deepEqual(JSON.parse(answer.body), { error: { code: 'unknown_session', message: 'no managed session has that name' } });
  }
});

test('A failing source is an error answer that leaks no raw text', async () => {
  const failure = { stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-08T12:00:00Z',
    error: { code: 'source_error', message: 'secret path /home/x' } }), status: 1 };
  const { get } = await startWith({ session: failure, output: { stdout: 'not json' } });
  for (const path of ['/api/v1/sessions/a', '/api/v1/sessions/a/output']) {
    const answer = await get(path);
    assert.equal(answer.status, 502, path);
    assert.doesNotMatch(answer.body, /secret|\/home/);
  }
});

test('An invalid name starts no process', async () => {
  const { get, calls } = await startWith();
  for (const path of ['/api/v1/sessions/..%2fx', '/api/v1/sessions/%2e%2e', '/api/v1/sessions/-x', '/api/v1/sessions/a%20b',
    `/api/v1/sessions/${'x'.repeat(129)}`, `/api/v1/sessions/${'x'.repeat(129)}/output`, '/api/v1/sessions/a/b/output']) {
    const answer = await get(path);
    assert.ok([400, 404].includes(answer.status), `${path}: ${answer.status}`);
  }
  assert.deepEqual(calls(), []);
});

test('Session previews are reads; writes use only the named confirmed action route', async () => {
  for (const route of ROUTES.filter((candidate) => candidate.name !== 'static')) {
    if (route.match('/api/v1/sessions/a') || route.match('/api/v1/sessions/a/output')
        || route.match('/api/v1/sessions/a/intervention')) {
      assert.deepEqual(route.methods, ['GET', 'HEAD'], route.name);
    }
  }
  const { get, calls } = await startWith();
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const path of ['/api/v1/sessions/a', '/api/v1/sessions/a/output', '/api/v1/sessions/a/input', '/api/v1/sessions/a/send']) {
      const answer = await get(path, method);
      assert.ok([404, 405].includes(answer.status), `${method} ${path}: ${answer.status}`);
    }
  }
  assert.deepEqual(calls(), []);
});

test('Reads at once are bounded', async () => {
  const { get, calls } = await startWith({ session: { hang: true } }, { timeoutMs: 800, killGraceMs: 200 });
  const answers = await Promise.race([
    Promise.all(Array.from({ length: 8 }, () => get('/api/v1/sessions/a'))),
    new Promise((resolve) => setTimeout(() => resolve(null), 500)),
  ]);
  assert.equal(answers, null, 'the hanging reads are still waiting');
  assert.ok(calls().length <= 4, `${calls().length} processes for 8 requests`);
});

test('TASK-CAG-001: the rendered session list links each supported conversation and the link opens a GET-only read', async () => {
  const { agentsNodes } = await import('../web/views/agents.js');
  await import('../web/views/chat.js');
  const now = Date.parse('2026-12-14T20:10:00Z');
  const at = '2026-12-14T20:00:00Z';
  const data = { groups: {
    orchestrator: [{ name: 'nogg-orchestrator-a', role: 'orchestrator', harness: 'codex', state: 'running', started_at: at }],
    planning: [{ name: 'sf-plan-b', role: 'planning', harness: 'claude', state: 'running', started_at: at }],
    execution: [{ name: 'sf-lead-pi', role: 'lead', harness: 'pi', state: 'running', started_at: at },
      { name: 'sf-spec-c', role: 'specialist:code-reviewer', harness: 'claude', state: 'running', started_at: at, parent: 'sf-lead-pi' },
      { name: 'sf-agy-d', role: 'lead', harness: 'agy', state: 'running', started_at: at }],
    loop: [{ name: 'sf-loop-e', role: 'loop', harness: 'claude', state: 'running', started_at: at }],
  } };
  const root = new FakeNode('div');
  root.append(...agentsNodes({ data }, now));
  const links = [];
  const walk = (node) => {
    if (node?.tag === 'a' && hasClass(node, 'agent-row-chat')) links.push(node);
    for (const child of node?.children ?? []) walk(child);
  };
  walk(root);
  const hrefs = links.map((link) => link.getAttribute('href')).sort();
  assert.deepEqual(hrefs, ['#/chat/nogg-orchestrator-a', '#/chat/sf-lead-pi', '#/chat/sf-plan-b', '#/chat/sf-spec-c']);

  // Follow the Pi Lead link: the chat view reads only that session and offers no Reply.
  const route = parseRoute('#/chat/sf-lead-pi');
  assert.deepEqual(route, { view: 'chat', params: { name: 'sf-lead-pi' } });
  const old = { window: globalThis.window, fetch: globalThis.fetch, setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval, add: document.addEventListener, remove: document.removeEventListener };
  const calls = [];
  const identity = { session: 'sf-lead-pi', agent: 'pi', role: 'lead', conversation: 'p-1' };
  globalThis.window = { localStorage: { getItem: () => null, setItem: () => {} }, matchMedia: () => ({ matches: false }) };
  globalThis.fetch = async (path, init) => {
    calls.push([String(path), init?.method ?? 'GET']);
    return { ok: true, json: async () => ({ data: { identity, first: null, latest: null,
      messages: [{ cursor: 5, sender: 'agent', text: 'lead says hi' }], cursor: 5, floor: 5, truncated: false } }) };
  };
  globalThis.setInterval = () => ({ unref() {} });
  globalThis.clearInterval = () => {};
  document.addEventListener = () => {};
  document.removeEventListener = () => {};
  const view = getView(route.view);
  const container = new FakeNode('div');
  try {
    view.render(container, route.params);
    await new Promise((resolve) => setImmediate(resolve));
    // The transcript read, the Chat selector's session-list read (TASK-CCU-003) and, since the composer
    // is drawn at once (TASK-CPX-001), its dictation status read; all GET only.
    assert.deepEqual(calls.sort(), [['/api/v1/chat/sf-lead-pi', 'GET'], ['/api/v1/planner/chat-voice/status', 'GET'],
      ['/api/v1/sessions', 'GET']]);
    assert.match(textOf(container), /lead says hi/);
    // TASK-CPX-001: the Lead's composer row is drawn at once, but opening the read sends nothing (GET only above).
    assert.equal(find(container, (node) => node.tag === 'form'), null, 'no form for a Lead read');
  } finally {
    view.leave();
    Object.assign(globalThis, { fetch: old.fetch, setInterval: old.setInterval, clearInterval: old.clearInterval });
    if (old.window === undefined) delete globalThis.window; else globalThis.window = old.window;
    document.addEventListener = old.add;
    document.removeEventListener = old.remove;
  }
});

test('TASK-SNC-014: a failed agents read says so and offers "Erneut versuchen", which retries', async () => {
  const { agentsNodes } = await import('../web/views/agents.js');
  let retried = 0;
  const nodes = agentsNodes({ fetched_at: null, stale: false, data: null, error: { code: 'network', message: 'down' } }, Date.now(), () => { retried += 1; });
  const retry = find(nodes, (n) => n.tag === 'button');
  assert.equal(textOf(retry), 'Erneut versuchen');
  assert.match(textOf(nodes), /down/);
  retry.listeners.click[0]();
  assert.equal(retried, 1);
});
