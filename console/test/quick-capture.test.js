// The "+" sheet, "Neuer Chat" (console-simple-new-chat Decision 2, TASK-SNC-002): type, tap Senden
// once. The tap is the confirmation; nothing posts before it and nothing but `session.start` posts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { SHEET_ACTIONS, START_CODES, startRefusal, createQuickCapture, defaultTarget, readPlanningRouting, readyAgents, routedFor } from '../web/quick-capture.js';
import { parseActionBody } from '../server/actions.js';
import { STARTED_KEY, readStartedHere } from '../web/chat-read-state.js';

const memoryStore = () => {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
};

const READY = [{ agent: 'claude', error: null }, { agent: 'codex', error: null }, { agent: 'pi', error: null }];
const ALL_ROUTED = [{ agent: 'claude' }, { agent: 'codex' }, { agent: 'pi' }];
const STARTED = { state: 'done', result: { session: 'nogg-planning-console-0a1b2c3d', planning_id: 'console-0a1b2c3d' } };
/** A sheet with recorded effects: actions, reads, navigations and the focus. */
function sheetOf({ enrolled = true, agents = READY, planning = ALL_ROUTED, ended = STARTED } = {}) {
  const calls = { runs: [], went: [], capabilities: 0, focused: [] };
  const store = memoryStore();
  let n = 0;
  const sheet = createQuickCapture({
    api: { owner: async () => ({ ok: true, body: { enrolled } }) },
    run: async (request) => { calls.runs.push(request); return typeof ended === 'function' ? ended(request) : ended; },
    capabilities: async () => { calls.capabilities += 1; return agents; },
    routing: async () => { if (planning instanceof Error) throw planning; return planning; },
    randomUUID: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    storage: () => store,
    go: (hash) => calls.went.push(hash),
    focus: (node) => calls.focused.push(node),
    onRoute: (listener) => { calls.route = listener; },
  });
  return { sheet, calls, store };
}
/** TASK-SNC-006: every pending start of the sheet to its end. */
const settled = (sheet) => Promise.all(sheet.starts.list().map((e) => sheet.starts.wait(e.key)));
const START_ADDRESS = '#/chat/start/00000000-0000-4000-8000-000000000001';
const tap = async (node) => { for (const listener of node.listeners.click ?? []) await listener({ target: node }); };
const type = (sheet, value) => {
  const area = find(sheet.node, (n) => n.tag === 'textarea');
  area.value = value;
  for (const listener of area.listeners.input ?? []) listener({});
};
const senden = (sheet) => find(sheet.node, (n) => hasClass(n, 'capture-send'));
const chip = (sheet) => find(sheet.node, (n) => hasClass(n, 'capture-target'));
/** A guard that fails the test when anything asks the browser for a confirmation. */
const noConfirm = () => {
  const old = globalThis.confirm;
  const asked = [];
  globalThis.confirm = (text) => { asked.push(text); return true; };
  return { asked, restore: () => { if (old === undefined) delete globalThis.confirm; else globalThis.confirm = old; } };
};

test('the sheet is "Neuer Chat": focused text, one default chip, one Senden, no outcome row and no Weiter', async () => {
  const { sheet, calls } = sheetOf();
  await sheet.open();
  assert.equal(sheet.node.hasAttribute('hidden'), false);
  assert.match(textOf(sheet.node), /Neuer Chat/);
  assert.equal(calls.focused[0], find(sheet.node, (n) => n.tag === 'textarea'), 'the text field is focused');
  assert.equal(textOf(chip(sheet)), 'Claude · Standard');
  assert.equal(chip(sheet).getAttribute('aria-expanded'), 'false');
  assert.equal(textOf(senden(sheet)), 'Senden');
  assert.equal(findAll(sheet.node, (n) => hasClass(n, 'capture-send')).length, 1);
  assert.equal(findAll(sheet.node, (n) => n.getAttribute('data-outcome')).length, 0, 'no outcome row');
  assert.doesNotMatch(textOf(sheet.node), /Weiter|Wähle, was passieren soll|Idee merken|Nur fragen/);
  assert.equal(findAll(sheet.node, (n) => hasClass(n, 'capture-agent') || hasClass(n, 'capture-tier')).length, 0, 'chips collapsed');
  assert.equal(senden(sheet).hasAttribute('disabled'), true, 'no text, no Senden');
  assert.deepEqual(SHEET_ACTIONS, ['session.start']);
});

test('one tap on Senden makes one session.start post with confirmed: true and no browser confirmation', async () => {
  const guard = noConfirm();
  try {
    const { sheet, calls, store } = sheetOf();
    await sheet.open();
    type(sheet, 'Wie bauen wir den Export?');
    await tap(senden(sheet));
    await settled(sheet);
    assert.equal(calls.runs.length, 1, 'one post');
    const [run] = calls.runs;
    assert.equal(run.name, 'session.start');
    assert.equal(run.path, '/api/v1/planner/actions/session.start');
    assert.equal(run.confirm, false, 'the tap is the confirmation');
    assert.deepEqual(guard.asked, [], 'no confirm call');
    assert.deepEqual(run.fields, { agent: 'claude', tier: 'standard', text: 'Wie bauen wir den Export?', confirmed: true });
    assert.equal(parseActionBody(JSON.stringify({ ...run.fields, idempotency_key: run.key }), 'session.start').ok, true);
    assert.deepEqual(calls.went, [START_ADDRESS], 'the starting conversation opens at its own address');
    assert.equal(sheet.node.hasAttribute('hidden'), true);
    assert.deepEqual(readStartedHere(store), ['nogg-planning-console-0a1b2c3d']);
    assert.doesNotMatch(store.getItem(STARTED_KEY), /Export/, 'never the text');
  } finally { guard.restore(); }
});

test('typing and opening the chip post nothing; the chosen agent and tier are sent', async () => {
  const { sheet, calls } = sheetOf({ planning: [{ agent: 'claude' }, { agent: 'pi' }] });
  await sheet.open();
  type(sheet, 'Ein Thema');
  await tap(chip(sheet));
  assert.equal(chip(sheet).getAttribute('aria-expanded'), 'true');
  assert.deepEqual(findAll(sheet.node, (n) => hasClass(n, 'capture-agent')).map((n) => n.getAttribute('data-agent')), ['claude', 'pi']);
  await tap(find(sheet.node, (n) => n.getAttribute('data-agent') === 'pi'));
  await tap(find(sheet.node, (n) => n.getAttribute('data-tier') === 'complex'));
  assert.equal(textOf(chip(sheet)), 'Pi · Komplex');
  assert.deepEqual(calls.runs, [], 'nothing posts before Senden');
  await tap(senden(sheet));
  assert.deepEqual(calls.runs[0].fields, { agent: 'pi', tier: 'complex', text: 'Ein Thema', confirmed: true });
});

test('a double tap posts one key; changed text takes a new key', async () => {
  const { sheet, calls } = sheetOf({ ended: { state: 'refused', code: 'cap_reached' } });
  await sheet.open();
  type(sheet, 'Eine Frage');
  await Promise.all([tap(senden(sheet)), tap(senden(sheet))]);
  await tap(senden(sheet));
  assert.ok(calls.runs.length >= 2);
  assert.equal(new Set(calls.runs.map((r) => r.key)).size, 1, 'one key per unchanged agent, tier and text');
  type(sheet, 'Eine andere Frage');
  await tap(senden(sheet));
  assert.notEqual(calls.runs.at(-1).key, calls.runs[0].key);
});

test('a start outlives the closed sheet and a second Senden resumes it with the same key (TASK-SNC-004)', async () => {
  let release;
  const { sheet, calls, store } = sheetOf({ ended: () => new Promise((r) => { release = r; }) });
  await sheet.open();
  type(sheet, 'Eine Frage\nmit Details');
  const first = tap(senden(sheet));
  sheet.close();
  assert.equal(sheet.starts.list()[0].state, 'starting', 'closing the sheet does not cancel the start');
  await sheet.open();
  type(sheet, 'Eine Frage\nmit Details');
  const second = tap(senden(sheet));
  assert.equal(calls.runs.length, 1, 'the running start is not asked twice');
  release(STARTED);
  await Promise.all([first, second]);
  assert.equal(sheet.starts.list()[0].session, 'nogg-planning-console-0a1b2c3d');
  assert.deepEqual(readStartedHere(store), ['nogg-planning-console-0a1b2c3d']);
});

test('a fourth running start has its own German sentence', () => {
  assert.ok(START_CODES.includes('too_many_starts'));
  assert.match(startRefusal('too_many_starts'), /drei/);
});

// TASK-SNC-006: a refusal is said by the starting conversation (chat-start-view); the sheet only says
// the local refusal of a fourth running start, which makes no request and has no address.
test('a refused start is recorded by code, never the server text; the sheet only opens its address', async () => {
  const { sheet, calls, store } = sheetOf({ ended: { state: 'refused', code: 'cap_reached', message: 'SERVER TEXT /home/x' } });
  await sheet.open();
  type(sheet, 'Ein Thema');
  await tap(senden(sheet));
  await settled(sheet);
  assert.deepEqual(calls.went, [START_ADDRESS]);
  assert.deepEqual(sheet.starts.list().map((e) => [e.state, e.code, e.text]), [['failed', 'cap_reached', 'Ein Thema']]);
  assert.doesNotMatch(JSON.stringify(sheet.starts.list()), /SERVER TEXT/);
  assert.deepEqual(readStartedHere(store), []);
});

test('a fourth running start brings the sheet back with its sentence and the text, and posts nothing', async () => {
  const { sheet, calls } = sheetOf({ ended: () => new Promise(() => {}) });
  await sheet.open();
  for (const text of ['a', 'b', 'c']) { type(sheet, text); await tap(senden(sheet)); await sheet.open(); }
  type(sheet, 'd');
  await tap(senden(sheet));
  assert.equal(calls.runs.length, 3);
  assert.equal(sheet.node.hasAttribute('hidden'), false);
  assert.equal(textOf(find(sheet.node, (n) => hasClass(n, 'capture-status'))), startRefusal('too_many_starts'));
  assert.equal(find(sheet.node, (n) => n.tag === 'textarea').value, 'd');
  assert.equal(calls.went.length, 3);
});

test('on a device that is not enrolled Senden is disabled with the link to Geräte and nothing is read', async () => {
  const { sheet, calls } = sheetOf({ enrolled: false });
  await sheet.open();
  type(sheet, 'eine Idee');
  assert.equal(senden(sheet).hasAttribute('disabled'), true);
  const link = find(sheet.node, (n) => hasClass(n, 'capture-devices'));
  assert.equal(link.getAttribute('href'), '#/devices');
  assert.equal(textOf(link), 'Geräte');
  assert.equal(calls.capabilities, 0);
  await tap(senden(sheet));
  assert.deepEqual(calls.runs, []);
});

test('with no default target Senden is disabled and the sheet says no runtime is released', async () => {
  for (const s of [sheetOf({ agents: [] }), sheetOf({ planning: null }), sheetOf({ planning: new Error('down') })]) {
    await s.sheet.open();
    type(s.sheet, 'Text');
    assert.equal(chip(s.sheet), null);
    assert.match(textOf(s.sheet.node), /keine Laufzeit/);
    assert.equal(senden(s.sheet).hasAttribute('disabled'), true);
    await tap(senden(s.sheet));
    assert.deepEqual(s.calls.runs, []);
  }
  assert.deepEqual(readyAgents([{ agent: 'agy', error: null }, { agent: 'pi', error: null }, { agent: 'claude', error: 'x' }, null]), ['pi']);
});

test('the expanded chips offer only runtimes the routing lists at the chosen tier', async () => {
  const { sheet } = sheetOf({ planning: [{ agent: 'pi', tiers: ['complex'] }, { agent: 'codex' }] });
  await sheet.open();
  assert.equal(textOf(chip(sheet)), 'Pi · Komplex', 'the default target');
  await tap(chip(sheet));
  await tap(find(sheet.node, (n) => n.getAttribute('data-tier') === 'standard'));
  assert.deepEqual(findAll(sheet.node, (n) => hasClass(n, 'capture-agent')).map((n) => n.getAttribute('data-agent')), ['codex']);
  assert.equal(textOf(chip(sheet)), 'Codex · Standard', 'a choice the tier does not list moves to a listed one');
  assert.equal(routedFor([{ agent: 'claude', tiers: [] }], 'claude', 'routine'), true);
  assert.equal(routedFor('x', 'claude', 'routine'), false);
});

test('while the start runs the sheet says it can take a minute', async () => {
  let seen = '';
  const box = {};
  box.s = sheetOf({ ended: () => { seen = textOf(box.s.sheet.node); return { state: 'refused', code: 'cap_reached' }; } });
  await box.s.sheet.open();
  type(box.s.sheet, 'x');
  await tap(senden(box.s.sheet));
  assert.match(seen, /kann eine Minute dauern/);
});

test('SPEC-f5dam: a scrim tap and any route change close the sheet and keep its text', async () => {
  const { sheet, calls } = sheetOf();
  await sheet.open();
  type(sheet, 'Eine Idee');
  calls.route();
  assert.equal(sheet.node.hasAttribute('hidden'), true, 'a route change closes it');
  await sheet.open();
  assert.equal(find(sheet.node, (n) => n.tag === 'textarea').value, 'Eine Idee', 'the text stays');
  const panel = find(sheet.node, (n) => hasClass(n, 'capture-panel'));
  for (const listener of sheet.node.listeners.click ?? []) listener({ target: panel });
  assert.equal(sheet.node.hasAttribute('hidden'), false);
  for (const listener of sheet.node.listeners.click ?? []) listener({ target: sheet.node });
  assert.equal(sheet.node.hasAttribute('hidden'), true);
  assert.deepEqual(calls.runs, []);
});

test('SPEC-f5dam: after the ⋯ menu and the sheet the orchestrator composer still sends one turn', async () => {
  const { FakeNode } = await import('./helpers/fake-dom.js');
  const { getView } = await import('../web/router.js');
  await import('../web/views/chat.js');
  const { registerQuickCapture } = await import('../web/quick-capture.js');
  const old = { window: globalThis.window, fetch: globalThis.fetch, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
    add: document.addEventListener, remove: document.removeEventListener };
  const session = memoryStore();
  const posts = [];
  globalThis.window = { location: { protocol: 'http:', hostname: '127.0.0.1', hash: '#/chat/nogg-orchestrator-x' },
    localStorage: { getItem: () => null, setItem: () => {} }, matchMedia: () => ({ matches: true }), sessionStorage: session };
  globalThis.setInterval = () => ({ unref() {} });
  globalThis.clearInterval = () => {};
  document.addEventListener = () => {};
  document.removeEventListener = () => {};
  globalThis.fetch = async (path, init = {}) => {
    path = String(path);
    if (init.method === 'POST') posts.push({ path, headers: init.headers, body: JSON.parse(init.body) });
    if (path === '/api/v1/csrf') return { ok: true, status: 200, json: async () => ({ token: 'tok' }) };
    if (path.startsWith('/api/v1/chat/')) return { ok: true, status: 200, json: async () => ({ data: {
      identity: { session: 'nogg-orchestrator-x', agent: 'claude', conversation: 'c-1', role: 'orchestrator' }, first: null, latest: null, messages: [], cursor: 0, floor: 0 } }) };
    if (path.startsWith('/api/v1/planner/chat-send/')) return { ok: true, status: 200, json: async () => ({ result: 'started' }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 1)); };
  const view = getView('chat');
  const { sheet, calls } = sheetOf();
  registerQuickCapture((from) => sheet.open(from));
  try {
    const container = new FakeNode('main');
    view.render(container, { name: 'nogg-orchestrator-x' });
    await settle();
    const more = find(container, (n) => n.tag === 'details');
    more.open = true;
    more.open = false;
    more.open = true;
    await tap(find(container, (n) => hasClass(n, 'chat-capture')));
    assert.equal(more.open, false, 'the + closes the ⋯ menu');
    assert.equal(sheet.node.hasAttribute('hidden'), false, 'the sheet is open');
    type(sheet, 'Ein Text');
    calls.route?.(); // Back or a header link
    assert.equal(sheet.node.hasAttribute('hidden'), true, 'the sheet no longer covers the composer');
    assert.equal(posts.length, 0, 'the sheet sends no chat turn');
    const field = find(container, (n) => hasClass(n, 'chat-reply-text'));
    field.value = 'Hallo Orchestrator';
    for (const listener of field.listeners.input ?? []) listener({});
    await tap(find(container, (n) => hasClass(n, 'chat-reply-send')));
    await settle();
    assert.equal(posts.length, 1, 'one tap sends one turn');
    assert.equal(posts[0].path, '/api/v1/planner/chat-send/nogg-orchestrator-x');
    assert.equal(posts[0].headers['X-Nogg-Csrf'], 'tok');
    assert.equal(posts[0].body.text, 'Hallo Orchestrator');
    assert.equal(posts[0].body.confirmed, true);
  } finally {
    view.leave();
    registerQuickCapture(null);
    if (old.window === undefined) delete globalThis.window; else globalThis.window = old.window;
    Object.assign(globalThis, { fetch: old.fetch, setInterval: old.setInterval, clearInterval: old.clearInterval });
    document.addEventListener = old.add;
    document.removeEventListener = old.remove;
  }
});

test('readPlanningRouting fails closed', async () => {
  const answer = (status, body) => async () => ({ status, json: async () => body });
  const ok = { data: { routing_file: { status: 'present' }, roles: { planning: [{ agent: 'claude' }] } } };
  assert.deepEqual(await readPlanningRouting(answer(200, ok)), [{ agent: 'claude' }]);
  assert.equal(await readPlanningRouting(answer(200, { data: { routing_file: { status: 'absent' }, roles: {} } })), null);
  assert.equal(await readPlanningRouting(answer(200, { data: { routing_file: { status: 'invalid' }, roles: { planning: [{ agent: 'pi' }] } } })), null);
  assert.equal(await readPlanningRouting(answer(200, { data: { routing_file: { status: 'present' }, roles: { planning: 'x' } } })), null);
  assert.equal(await readPlanningRouting(answer(500, ok)), null);
  assert.equal(await readPlanningRouting(async () => { throw new Error('net'); }), null);
});

// TASK-SNC-001: the default target is the first ready entry of the host's planning routing (Decision 1).
test('defaultTarget: the routing order decides, not a fixed order', () => {
  assert.deepEqual(defaultTarget([{ agent: 'pi' }, { agent: 'claude' }], READY), { agent: 'pi', tier: 'standard' });
  assert.deepEqual(defaultTarget([{ agent: 'claude' }, { agent: 'codex' }], [{ agent: 'claude', error: 'x' }, { agent: 'codex', error: null }]),
    { agent: 'codex', tier: 'standard' }, 'an entry whose runtime is not ready is passed over');
});
test('defaultTarget: standard not listed gives the first listed tier; no tiers allows standard', () => {
  assert.deepEqual(defaultTarget([{ agent: 'codex', tiers: ['complex', 'routine'] }], READY), { agent: 'codex', tier: 'complex' });
  assert.deepEqual(defaultTarget([{ agent: 'codex', tiers: ['routine', 'standard'] }], READY), { agent: 'codex', tier: 'standard' });
  assert.deepEqual(defaultTarget([{ agent: 'codex', tiers: [] }], READY), { agent: 'codex', tier: 'standard' });
  assert.deepEqual(defaultTarget([{ agent: 'codex' }], READY), { agent: 'codex', tier: 'standard' });
});
test('defaultTarget: none ready, routing absent or invalid gives no default', () => {
  assert.equal(defaultTarget([{ agent: 'claude' }], [{ agent: 'claude', error: 'x' }]), null);
  assert.equal(defaultTarget([{ agent: 'unknown' }], READY), null, 'never an agent outside the vocabulary');
  for (const planning of [null, undefined, [], 'x', [null, 7]]) assert.equal(defaultTarget(planning, READY), null);
  assert.equal(defaultTarget([{ agent: 'claude' }], null), null);
});
test('the sheet preselects the default target in its chip, and says so when there is none', async () => {
  const s = sheetOf({ planning: [{ agent: 'pi', tiers: ['complex'] }, { agent: 'codex' }] });
  await s.sheet.open();
  assert.equal(textOf(chip(s.sheet)), 'Pi · Komplex');
  const none = sheetOf({ planning: [{ agent: 'claude' }], agents: [{ agent: 'claude', error: 'x' }] });
  await none.sheet.open();
  assert.match(textOf(none.sheet.node), /keine Laufzeit/);
});

// TASK-SNC-003: no draft outcomes; a ticket is one quiet link that hands the text to the Board form.
test('"Stattdessen als Ticket" hands the text to the Board form and posts nothing', async () => {
  const { takeForTicket } = await import('../web/new-idea.js');
  const { sheet, calls, store } = sheetOf();
  await sheet.open();
  type(sheet, 'CSV-Export\nAlle Spalten.');
  const link = find(sheet.node, (n) => hasClass(n, 'capture-as-ticket'));
  assert.equal(textOf(link), 'Stattdessen als Ticket');
  assert.equal(link.tag, 'a', 'a quiet link, not a button');
  await tap(link);
  assert.deepEqual(calls.runs, [], 'the link posts nothing');
  assert.deepEqual(calls.went, ['#/board']);
  assert.equal(sheet.node.hasAttribute('hidden'), true, 'the sheet closes');
  assert.deepEqual(takeForTicket(store), { title: 'CSV-Export', description: 'CSV-Export\nAlle Spalten.' });
  assert.doesNotMatch(textOf(sheet.node), /Idee merken|Mit Planer ausarbeiten|Nur fragen|Ticket anlegen/);
});

test('TASK-SNC-005: Senden closes the sheet at once, before the start returns', async () => {
  let release;
  const { sheet, calls } = sheetOf({ ended: () => new Promise((r) => { release = r; }) });
  await sheet.open();
  type(sheet, 'Ein Thema');
  const sent = tap(senden(sheet));
  assert.equal(sheet.node.hasAttribute('hidden'), true, 'closed while the start runs');
  assert.equal(sheet.starts.list()[0].state, 'starting');
  assert.deepEqual(calls.went, [START_ADDRESS], 'TASK-SNC-006: the starting conversation opens before the start returns');
  release(STARTED);
  await sent;
  await settled(sheet);
  assert.deepEqual(calls.went, [START_ADDRESS], 'the sheet navigates once; the starting view replaces its address');
});

test('the sheet trims the text once before the start, so a resend matches it', async () => {
  const { sheet } = sheetOf({ ended: () => new Promise(() => {}) });
  await sheet.open();
  type(sheet, 'Ein Thema \n');
  await tap(senden(sheet));
  assert.equal(sheet.starts.list()[0].text, 'Ein Thema');
});
