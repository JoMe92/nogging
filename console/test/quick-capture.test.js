// TASK-CST-003: the "+" sheet (console-chat-first-stage-2 design Decision 4). Only Weiter acts,
// through existing writes; a prefill never sends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { OUTCOMES, SHEET_ACTIONS, createQuickCapture, outcomeAllowed, researchLine, restWaits } from '../web/quick-capture.js';
import { PREFILL_KEY, takePrefill } from '../web/chat-prefill.js';
import { parseActionBody } from '../server/actions.js';

const memoryStore = () => {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
};

/** A sheet with recorded effects: draft creates, actions, navigations and the stored text. */
function sheetOf({ enrolled = true } = {}) {
  const calls = { creates: [], runs: [], went: [], fetches: [] };
  const store = memoryStore();
  const drafts = new Map();
  let n = 0;
  const sheet = createQuickCapture({
    api: {
      owner: async () => ({ ok: true, body: { enrolled } }),
      // As the draft route does: the same request id answers with the draft it made first.
      create: async (title, requestId) => {
        calls.creates.push({ title, requestId });
        if (!drafts.has(requestId)) drafts.set(requestId, `d${drafts.size + 1}`);
        return { ok: true, body: { draft: { id: drafts.get(requestId) } } };
      },
    },
    run: async (request) => { calls.runs.push(request); return { state: 'done', result: { ticket: 'SPEC-n1' } }; },
    randomUUID: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    storage: () => store,
    leave: (text) => { store.setItem(PREFILL_KEY, JSON.stringify({ text, at: Date.now() })); return text; },
    go: (hash) => calls.went.push(hash),
    onRoute: (listener) => { calls.route = listener; },
  });
  return { sheet, calls, store };
}
const tap = async (node) => { for (const listener of node.listeners.click ?? []) await listener({ target: node }); };
const type = (sheet, value) => {
  const area = find(sheet.node, (n) => n.tag === 'textarea');
  area.value = value;
  for (const listener of area.listeners.input ?? []) listener({});
};
const outcome = (sheet, id) => find(sheet.node, (n) => n.getAttribute('data-outcome') === id);
const weiter = (sheet) => find(sheet.node, (n) => hasClass(n, 'capture-next'));

test('the sheet offers the five outcomes and one Weiter, and research lines are cleaned', async () => {
  const { sheet } = sheetOf();
  await sheet.open();
  assert.equal(sheet.node.hasAttribute('hidden'), false);
  assert.deepEqual(OUTCOMES.map((o) => o.id), ['idea', 'ticket', 'plan', 'askOrchestrator', 'askPlanner']);
  assert.match(textOf(sheet.node), /Idee merken.*Ticket anlegen.*Mit Planer ausarbeiten.*Nur fragen › Orchestrator.*Nur fragen › Planer \(privat\)/);
  assert.equal(researchLine('  Warum ist CI rot?\u200b '), 'Nur recherchieren, nichts ändern: Warum ist CI rot?');
  assert.equal(restWaits('eine Zeile'), false);
  assert.equal(restWaits('Titel\nmehr Text'), true);
  assert.equal(weiter(sheet).hasAttribute('disabled'), true, 'nothing to act on without text');
});

test('a double tap on Ticket anlegen posts ticket.create twice with one idempotency key', async () => {
  const { sheet, calls } = sheetOf();
  await sheet.open();
  type(sheet, 'Login bricht ab\nBeim zweiten Versuch.');
  await tap(outcome(sheet, 'ticket'));
  await tap(find(sheet.node, (n) => hasClass(n, 'capture-type') && textOf(n) === 'bug'));
  await tap(find(sheet.node, (n) => hasClass(n, 'capture-priority') && n.getAttribute('aria-checked') === 'false'));
  await tap(weiter(sheet));
  await tap(weiter(sheet));
  assert.equal(calls.runs.length, 2);
  assert.deepEqual(calls.runs.map((r) => r.name), ['ticket.create', 'ticket.create']);
  assert.equal(calls.runs[0].key, calls.runs[1].key, 'one key while the fields are unchanged');
  assert.equal(calls.runs[0].confirm, false, 'Weiter is the act; no second confirmation');
  assert.deepEqual(calls.runs[0].fields, { title: 'Login bricht ab', type: 'bug', priority: 0, description: 'Login bricht ab\nBeim zweiten Versuch.' });
  assert.equal(parseActionBody(JSON.stringify({ ...calls.runs[0].fields, idempotency_key: calls.runs[0].key }), 'ticket.create').ok, true, 'the body passes the allow-list');
  assert.equal(find(sheet.node, (n) => hasClass(n, 'capture-link')).getAttribute('href'), '#/ticket/SPEC-n1', 'a toast links the ticket');
  type(sheet, 'Login bricht ab\nanders');
  await tap(weiter(sheet));
  assert.notEqual(calls.runs[2].key, calls.runs[0].key, 'changed fields take a new key');
  assert.deepEqual([...new Set(calls.runs.map((r) => r.name))], SHEET_ACTIONS);
});

test('Nur fragen › Orchestrator sets the composer value and makes no chat-send request', async () => {
  const { sheet, calls, store } = sheetOf();
  await sheet.open();
  type(sheet, 'Was kostet der Nachtlauf?');
  await tap(outcome(sheet, 'askOrchestrator'));
  await tap(weiter(sheet));
  assert.deepEqual(calls.runs, [], 'no action');
  assert.deepEqual(calls.creates, [], 'no draft');
  assert.deepEqual(calls.went, ['#/chat']);
  assert.equal(sheet.node.hasAttribute('hidden'), true, 'the sheet closes');
  assert.equal(takePrefill({ storage: store }), 'Nur recherchieren, nichts ändern: Was kostet der Nachtlauf?', 'only the prefill waits');
});

test('Idee merken and Nur fragen › Planer create one draft per unchanged text and send no turn', async () => {
  const { sheet, calls, store } = sheetOf();
  await sheet.open();
  type(sheet, 'Dunkles Thema\nfür die Ticketseite, mit Kontrast');
  await tap(outcome(sheet, 'idea'));
  await tap(weiter(sheet));
  await tap(weiter(sheet));
  assert.equal(calls.creates.length, 2);
  assert.equal(calls.creates[0].title, 'Dunkles Thema');
  assert.equal(calls.creates[0].requestId, calls.creates[1].requestId, 'one draft per unchanged text');
  assert.equal(store.getItem('nogg-planner-unsent-d1'), 'Dunkles Thema\nfür die Ticketseite, mit Kontrast', 'the full text waits unsent');
  assert.match(textOf(sheet.node), /der restliche Text wartet im Entwurf auf diesem Gerät/);
  assert.equal(find(sheet.node, (n) => hasClass(n, 'capture-link')).getAttribute('href'), '#/planner/d1');

  await tap(outcome(sheet, 'askPlanner'));
  await tap(weiter(sheet));
  assert.equal(calls.creates.length, 3);
  assert.notEqual(calls.creates[2].requestId, calls.creates[0].requestId, 'a research draft is its own draft');
  assert.equal(store.getItem('nogg-planner-unsent-d2'), 'Nur recherchieren, nichts ändern: Dunkles Thema\nfür die Ticketseite, mit Kontrast');
  assert.deepEqual(calls.went, ['#/planner/d2']);
  assert.deepEqual(calls.runs, [], 'no chat turn and no action is posted');
});

test('planner outcomes are disabled with a Geräte link on a device that is not enrolled', async () => {
  const { sheet, calls } = sheetOf({ enrolled: false });
  await sheet.open();
  for (const id of ['idea', 'plan', 'askPlanner']) {
    assert.equal(outcome(sheet, id).hasAttribute('disabled'), true, id);
    assert.equal(outcomeAllowed(id, false), false);
  }
  for (const id of ['ticket', 'askOrchestrator']) assert.equal(outcome(sheet, id).hasAttribute('disabled'), false, id);
  assert.equal(sheet.state.outcome, 'ticket', 'Ticket anlegen stays available');
  const link = find(sheet.node, (n) => hasClass(n, 'capture-devices'));
  assert.equal(link.getAttribute('href'), '#/devices');
  assert.equal(textOf(link), 'Geräte');
  await tap(outcome(sheet, 'idea'));
  type(sheet, 'eine Idee');
  assert.equal(sheet.state.outcome, 'ticket', 'a disabled outcome cannot be chosen');
  assert.deepEqual(calls.creates, []);
});

test('the sheet offers no start, wake, loop or dispatch control', async () => {
  const { sheet } = sheetOf();
  await sheet.open();
  type(sheet, 'x');
  await tap(outcome(sheet, 'ticket'));
  const controls = findAll(sheet.node, (n) => n.tag === 'button' || n.tag === 'a');
  const text = controls.map((n) => `${textOf(n)} ${n.getAttribute('data-action') ?? ''} ${n.getAttribute('href') ?? ''}`).join('|');
  assert.doesNotMatch(text, /start|wake|weck|loop|schleife|dispatch|verteil|session/i);
  assert.deepEqual(SHEET_ACTIONS, ['ticket.create']);
});

// SPEC-f5dam: an open sheet covered the chat's composer on the phone after "Idee merken", and Back
// or a link kept it open over the next page, so no turn could be typed or sent.
test('SPEC-f5dam: a scrim tap and any route change close the sheet and keep its text', async () => {
  const { sheet, calls } = sheetOf();
  await sheet.open();
  type(sheet, 'Eine Idee');
  await tap(weiter(sheet));
  assert.equal(calls.creates.length, 1, 'Idee merken made its draft');
  assert.equal(sheet.node.hasAttribute('hidden'), false, 'the sheet stays to show the draft link');
  calls.route();
  assert.equal(sheet.node.hasAttribute('hidden'), true, 'a route change closes it');
  await sheet.open();
  assert.equal(find(sheet.node, (n) => n.tag === 'textarea').value, 'Eine Idee', 'the text stays');
  const panel = find(sheet.node, (n) => hasClass(n, 'capture-panel'));
  for (const listener of sheet.node.listeners.click ?? []) listener({ target: panel });
  assert.equal(sheet.node.hasAttribute('hidden'), false, 'a tap inside the panel keeps it');
  for (const listener of sheet.node.listeners.click ?? []) listener({ target: sheet.node });
  assert.equal(sheet.node.hasAttribute('hidden'), true, 'a tap on the scrim closes it');
});

test('SPEC-f5dam: after the ⋯ menu and every sheet outcome the orchestrator composer still sends one turn', async () => {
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
    for (const id of OUTCOMES.map((o) => o.id)) {
      more.open = true;
      await tap(find(container, (n) => hasClass(n, 'chat-capture')));
      assert.equal(more.open, false, 'the + closes the ⋯ menu');
      assert.equal(sheet.node.hasAttribute('hidden'), false, `${id}: the sheet is open`);
      type(sheet, `Text für ${id}`);
      await tap(outcome(sheet, id));
      await tap(weiter(sheet));
      calls.route?.(); // the outcome's link, Back or the redirect to #/chat
      assert.equal(sheet.node.hasAttribute('hidden'), true, `${id}: the sheet no longer covers the composer`);
    }
    assert.equal(posts.length, 0, 'no outcome sends a chat turn');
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
