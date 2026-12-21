// TASK-CST-003: the "+" sheet (console-chat-first-stage-2 design Decision 4). Only Weiter acts,
// through existing writes; a prefill never sends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { OUTCOMES, SHEET_ACTIONS, START_CODES, startRefusal, createQuickCapture, defaultTarget, outcomeAllowed, readPlanningRouting, readyAgents, researchLine, restWaits, routedFor } from '../web/quick-capture.js';
import { PREFILL_KEY, takePrefill } from '../web/chat-prefill.js';
import { parseActionBody } from '../server/actions.js';
import { STARTED_KEY, readStartedHere } from '../web/chat-read-state.js';

const memoryStore = () => {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
};

/** A sheet with recorded effects: draft creates, actions, navigations and the stored text. */
const READY = [{ agent: 'claude', error: null }, { agent: 'codex', error: null }, { agent: 'pi', error: null }];
const ALL_ROUTED = [{ agent: 'claude' }, { agent: 'codex' }, { agent: 'pi' }];
function sheetOf({ enrolled = true, agents = READY, planning = ALL_ROUTED, ended = { state: 'done', result: { ticket: 'SPEC-n1' } } } = {}) {
  const calls = { creates: [], runs: [], went: [], fetches: [], capabilities: 0 };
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
    run: async (request) => { calls.runs.push(request); return typeof ended === 'function' ? ended(request) : ended; },
    capabilities: async () => { calls.capabilities += 1; return agents; },
    routing: async () => { if (planning instanceof Error) throw planning; return planning; },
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

test('the sheet offers the six outcomes and one Weiter, and research lines are cleaned', async () => {
  const { sheet } = sheetOf();
  await sheet.open();
  assert.equal(sheet.node.hasAttribute('hidden'), false);
  assert.deepEqual(OUTCOMES.map((o) => o.id), ['idea', 'ticket', 'plan', 'askOrchestrator', 'askPlanner', 'startSession']);
  assert.match(textOf(sheet.node), /Idee merken.*Ticket anlegen.*Mit Planer ausarbeiten.*Nur fragen › Orchestrator.*Nur fragen › Planer \(privat\).*Neue Sitzung starten/);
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
  assert.deepEqual([...new Set(calls.runs.map((r) => r.name))], ['ticket.create']);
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
  assert.match(textOf(sheet.node), /der restliche Text wartet im Entwurf auf diesem Gerät/);
  await tap(weiter(sheet));
  assert.equal(calls.creates.length, 2);
  assert.match(textOf(sheet.node), /Schon gemerkt/, 'a repeat press says so');
  assert.equal(calls.creates[0].title, 'Dunkles Thema');
  assert.equal(calls.creates[0].requestId, calls.creates[1].requestId, 'one draft per unchanged text');
  assert.equal(store.getItem('nogg-planner-unsent-d1'), 'Dunkles Thema\nfür die Ticketseite, mit Kontrast', 'the full text waits unsent');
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
  for (const id of ['idea', 'plan', 'askPlanner', 'startSession']) {
    assert.equal(outcome(sheet, id).hasAttribute('disabled'), true, id);
    assert.equal(outcomeAllowed(id, false), false);
  }
  for (const id of ['ticket', 'askOrchestrator']) assert.equal(outcome(sheet, id).hasAttribute('disabled'), false, id);
  assert.equal(sheet.state.outcome, null, 'nothing is preselected');
  const link = find(sheet.node, (n) => hasClass(n, 'capture-devices'));
  assert.equal(link.getAttribute('href'), '#/devices');
  assert.equal(textOf(link), 'Geräte');
  await tap(outcome(sheet, 'idea'));
  type(sheet, 'eine Idee');
  assert.equal(sheet.state.outcome, null, 'a disabled outcome cannot be chosen');
  assert.deepEqual(calls.creates, []);
});

// TASK-CIM-005 (Decision 3): exactly one outcome starts an agent, Neue Sitzung starten; nothing wakes,
// loops or dispatches, and no other control names a start or a session.
test('the sheet offers one start outcome and no wake, loop or dispatch control', async () => {
  const { sheet } = sheetOf();
  await sheet.open();
  type(sheet, 'x');
  await tap(outcome(sheet, 'ticket'));
  const controls = findAll(sheet.node, (n) => (n.tag === 'button' || n.tag === 'a') && n.getAttribute('data-outcome') !== 'startSession');
  const text = controls.map((n) => `${textOf(n)} ${n.getAttribute('data-action') ?? ''} ${n.getAttribute('href') ?? ''}`).join('|');
  assert.doesNotMatch(text, /start|wake|weck|loop|schleife|dispatch|verteil|session/i);
  assert.doesNotMatch(textOf(sheet.node), /wake|weck|loop|schleife|dispatch|verteil/i);
  assert.deepEqual(SHEET_ACTIONS, ['ticket.create', 'session.start']);
});

test('the sheet offers the outcome only on an enrolled device, shows only ready runtimes, and posts once after the confirmation', async () => {
  assert.deepEqual(readyAgents([{ agent: 'agy', error: null }, { agent: 'pi', error: null }, { agent: 'claude', error: 'no binary' },
    { agent: 'codex' }, null, 'x']), ['codex', 'pi']);
  const off = sheetOf({ enrolled: false });
  await off.sheet.open();
  assert.equal(outcome(off.sheet, 'startSession').hasAttribute('disabled'), true);
  assert.equal(off.calls.capabilities, 0, 'no capabilities read on a device that is not enrolled');

  const { sheet, calls, store } = sheetOf({ agents: [{ agent: 'claude', error: 'not installed' }, { agent: 'codex', error: null },
    { agent: 'pi', error: null }, { agent: 'agy', error: null }],
  ended: (request) => ({ state: 'done', result: { session: 'nogg-planning-console-0a1b2c3d', planning_id: 'console-0a1b2c3d' }, request }) });
  await sheet.open();
  assert.equal(calls.capabilities, 1, 'one capabilities read per opening');
  await tap(outcome(sheet, 'startSession'));
  const agents = findAll(sheet.node, (n) => hasClass(n, 'capture-agent')).map((n) => n.getAttribute('data-agent'));
  assert.deepEqual(agents, ['codex', 'pi'], 'only ready runtimes');
  assert.equal(find(sheet.node, (n) => hasClass(n, 'capture-agent') && n.getAttribute('aria-checked') === 'true').getAttribute('data-agent'), 'codex');
  assert.equal(find(sheet.node, (n) => hasClass(n, 'capture-tier') && n.getAttribute('aria-checked') === 'true').getAttribute('data-tier'), 'standard');
  assert.equal(weiter(sheet).hasAttribute('disabled'), true, 'no text, no start');
  type(sheet, 'Wie bauen wir den Export?');
  await tap(find(sheet.node, (n) => n.getAttribute('data-agent') === 'pi'));
  await tap(find(sheet.node, (n) => n.getAttribute('data-tier') === 'complex'));
  assert.equal(weiter(sheet).hasAttribute('disabled'), false);
  await tap(weiter(sheet));
  assert.equal(calls.runs.length, 1, 'one post');
  const [run] = calls.runs;
  assert.equal(run.name, 'session.start');
  assert.equal(run.path, '/api/v1/planner/actions/session.start');
  assert.equal(run.confirm, true, 'exactly one confirmation');
  assert.deepEqual(run.fields, { agent: 'pi', tier: 'complex', text: 'Wie bauen wir den Export?', confirmed: true });
  assert.match(run.lines.join(' '), /Planer-Sitzung auf Pi mit Stufe complex starten\?/);
  assert.equal(parseActionBody(JSON.stringify({ ...run.fields, idempotency_key: run.key }), 'session.start').ok, true);
  assert.deepEqual(calls.went, ['#/chat/nogg-planning-console-0a1b2c3d'], 'the new conversation opens');
  assert.equal(sheet.node.hasAttribute('hidden'), true);
  // TASK-HS3-008: the device remembers the name only, so the first reply is marked unread.
  assert.deepEqual(readStartedHere(store), ['nogg-planning-console-0a1b2c3d']);
  assert.doesNotMatch(store.getItem(STARTED_KEY), /Export/, 'never the text');
});

test('a refused start says why, keeps the sheet, and a retry of the same text reuses its key', async () => {
  const { sheet, calls, store } = sheetOf({ ended: { state: 'refused', code: 'cap_reached', message: 'two Console sessions run already' } });
  await sheet.open();
  await tap(outcome(sheet, 'startSession'));
  type(sheet, 'Eine Frage');
  await tap(weiter(sheet));
  await tap(weiter(sheet));
  assert.equal(calls.runs.length, 2);
  assert.equal(calls.runs[0].key, calls.runs[1].key, 'one key per unchanged agent, tier and text');
  assert.match(textOf(sheet.node), /es laufen schon genug Console-Sitzungen/);
  assert.doesNotMatch(textOf(sheet.node), /two Console sessions/, 'never the server text');
  assert.equal(sheet.node.hasAttribute('hidden'), false);
  assert.deepEqual(calls.went, []);
  assert.deepEqual(readStartedHere(store), [], 'a refused start remembers no name');
  const none = sheetOf({ agents: [] });
  await none.sheet.open();
  await tap(outcome(none.sheet, 'startSession'));
  type(none.sheet, 'x');
  assert.equal(weiter(none.sheet).hasAttribute('disabled'), true, 'no ready runtime, no start');
  assert.match(textOf(none.sheet.node), /keine Laufzeit/);
});

// SPEC-f5dam: an open sheet covered the chat's composer on the phone after "Idee merken", and Back
// or a link kept it open over the next page, so no turn could be typed or sent.
test('SPEC-f5dam: a scrim tap and any route change close the sheet and keep its text', async () => {
  const { sheet, calls } = sheetOf();
  await sheet.open();
  type(sheet, 'Eine Idee');
  await tap(outcome(sheet, 'idea'));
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

// SPEC-bsfp2: the PO pressed Weiter on a phone and saw nothing happen.
test('SPEC-bsfp2: no outcome is preselected and Weiter waits with a hint until one is chosen', async () => {
  const { sheet, calls } = sheetOf();
  await sheet.open();
  type(sheet, 'Eine Idee');
  const hint = find(sheet.node, (n) => hasClass(n, 'capture-pick'));
  assert.equal(sheet.state.outcome, null);
  assert.equal(findAll(sheet.node, (n) => n.getAttribute('data-outcome') && n.getAttribute('aria-checked') === 'true').length, 0);
  assert.equal(weiter(sheet).hasAttribute('disabled'), true, 'Weiter waits for a choice');
  assert.equal(hint.hasAttribute('hidden'), false);
  assert.match(textOf(hint), /Wähle, was passieren soll/);
  await tap(weiter(sheet));
  assert.equal(calls.creates.length, 0, 'a press without a choice does nothing silently');
  await tap(outcome(sheet, 'idea'));
  assert.equal(outcome(sheet, 'idea').getAttribute('aria-checked'), 'true');
  assert.equal(weiter(sheet).hasAttribute('disabled'), false);
  assert.equal(hint.hasAttribute('hidden'), true);
});

test('SPEC-bsfp2: Idee merken shows a prominent result, and a repeat press says schon gemerkt with the link', async () => {
  const { sheet } = sheetOf();
  await sheet.open();
  type(sheet, 'Eine Idee');
  await tap(outcome(sheet, 'idea'));
  await tap(weiter(sheet));
  const status = find(sheet.node, (n) => hasClass(n, 'capture-status'));
  assert.equal(hasClass(status, 'capture-status-done'), true, 'the result is shown prominently');
  assert.match(textOf(status), /Als privater Entwurf gemerkt/);
  await tap(weiter(sheet));
  assert.match(textOf(status), /Schon gemerkt/);
  assert.equal(find(status, (n) => hasClass(n, 'capture-link')).getAttribute('href'), '#/planner/d1');
  type(sheet, 'Eine andere Idee');
  await tap(weiter(sheet));
  assert.doesNotMatch(textOf(status), /Schon gemerkt/, 'new text is a new draft');
});

test('the sheet offers only runtimes the planning routing lists at the chosen tier (Decision 1)', async () => {
  const chipsOf = (sheet) => findAll(sheet.node, (n) => hasClass(n, 'capture-agent')).map((n) => n.getAttribute('data-agent'));
  const opened = async (planning) => {
    const s = sheetOf({ planning });
    await s.sheet.open();
    await tap(outcome(s.sheet, 'startSession'));
    return s.sheet;
  };
  // All three ready, the routing lists Claude only.
  const claudeOnly = await opened([{ agent: 'claude' }]);
  assert.deepEqual(chipsOf(claudeOnly), ['claude']);

  // Tiers: Pi only for complex, Codex for any tier.
  const tiered = await opened([{ agent: 'pi', tiers: ['complex'] }, { agent: 'codex' }]);
  await tap(find(tiered.node, (n) => n.getAttribute('data-tier') === 'standard'));
  assert.deepEqual(chipsOf(tiered), ['codex'], 'standard: pi is not listed');
  await tap(find(tiered.node, (n) => n.getAttribute('data-tier') === 'complex'));
  assert.deepEqual(chipsOf(tiered), ['codex', 'pi']);
  await tap(find(tiered.node, (n) => n.getAttribute('data-agent') === 'pi'));
  await tap(find(tiered.node, (n) => n.getAttribute('data-tier') === 'routine'));
  assert.equal(find(tiered.node, (n) => hasClass(n, 'capture-agent') && n.getAttribute('aria-checked') === 'true').getAttribute('data-agent'),
    'codex', 'a choice the new tier does not list moves to a listed one');

  // Absent or invalid (null), empty, and a failing read: no chip, one line.
  for (const planning of [null, [], new Error('down')]) {
    const sheet = await opened(planning);
    assert.deepEqual(chipsOf(sheet), []);
    assert.match(textOf(sheet.node), /Für die Planung ist auf dem Host noch keine Laufzeit freigegeben/);
    type(sheet, 'Text');
    assert.equal(weiter(sheet).hasAttribute('disabled'), true);
  }
  assert.equal(routedFor([{ agent: 'claude', tiers: [] }], 'claude', 'routine'), true);
  assert.equal(routedFor('x', 'claude', 'routine'), false);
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

// TASK-HS3-004 (stage-3 Decision 3): the start reports in the owner's words.
const startWith = async (ended) => {
  const s = sheetOf({ ended });
  await s.sheet.open();
  await tap(outcome(s.sheet, 'startSession'));
  type(s.sheet, 'Ein Thema');
  return s;
};

test('TASK-HS3-004: each refusal code has its own German sentence, an unknown one the generic', async () => {
  const sentences = new Set();
  for (const code of START_CODES) {
    const { sheet } = await startWith({ state: 'refused', code, message: 'SERVER TEXT /home/x' });
    await tap(weiter(sheet));
    const shown = textOf(find(sheet.node, (n) => hasClass(n, 'capture-status')));
    assert.equal(shown, startRefusal(code), code);
    assert.doesNotMatch(shown, /SERVER TEXT/);
    sentences.add(shown);
  }
  assert.equal(sentences.size, START_CODES.length, 'one sentence per code');
  const { sheet } = await startWith({ state: 'refused', code: 'something_new', message: 'SERVER TEXT' });
  await tap(weiter(sheet));
  assert.match(textOf(sheet.node), /Versuch es später noch einmal/);
  assert.doesNotMatch(textOf(sheet.node), /SERVER TEXT|something_new/);
});

test('TASK-HS3-004: while the start runs the sheet says it can take a minute', async () => {
  let seen = '';
  const box = {};
  box.s = await startWith(() => { seen = textOf(box.s.sheet.node); return { state: 'refused', code: 'cap_reached' }; });
  await tap(weiter(box.s.sheet));
  assert.match(seen, /kann eine Minute dauern/);
});

test('TASK-HS3-004: an undelivered first message keeps the sheet, the text and links the chat', async () => {
  const { sheet, calls } = await startWith({ state: 'done', result: { session: 'nogg-planning-console-1', first_message: 'failed' } });
  await tap(weiter(sheet));
  assert.equal(sheet.node.hasAttribute('hidden'), false);
  assert.deepEqual(calls.went, []);
  assert.match(textOf(sheet.node), /Sitzung gestartet, aber die erste Nachricht kam nicht an/);
  const link = find(sheet.node, (n) => hasClass(n, 'capture-link'));
  assert.equal(link.getAttribute('href'), '#/chat/nogg-planning-console-1');
  assert.equal(find(sheet.node, (n) => n.tag === 'textarea').value, 'Ein Thema');
  assert.equal(calls.runs.length, 1, 'nothing is sent again');
});

test('TASK-HS3-004: a sheet closed while the start runs leaves the page alone', async () => {
  const box = {};
  box.s = await startWith(() => { box.s.sheet.close(); return { state: 'done', result: { session: 'nogg-planning-console-2', first_message: 'sent' } }; });
  await tap(weiter(box.s.sheet));
  assert.deepEqual(box.s.calls.went, []);
  assert.equal(box.s.sheet.node.hasAttribute('hidden'), true);
});

test('TASK-HS3-004: a disabled Weiter names its gap', async () => {
  const { sheet } = sheetOf({ agents: [] });
  await sheet.open();
  const hint = () => find(sheet.node, (n) => hasClass(n, 'capture-pick'));
  assert.match(textOf(hint()), /Wähle, was passieren soll/);
  await tap(outcome(sheet, 'startSession'));
  assert.match(textOf(hint()), /Gib zuerst einen Text ein/);
  type(sheet, 'x');
  assert.match(textOf(hint()), /Wähle zuerst eine Laufzeit/);
  assert.equal(weiter(sheet).hasAttribute('disabled'), true);
  const ok = sheetOf();
  await ok.sheet.open();
  await tap(outcome(ok.sheet, 'idea'));
  type(ok.sheet, 'y');
  assert.equal(find(ok.sheet.node, (n) => hasClass(n, 'capture-pick')).hasAttribute('hidden'), true);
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
test('the sheet preselects the default target, and says so when there is none', async () => {
  const s = sheetOf({ planning: [{ agent: 'pi', tiers: ['complex'] }, { agent: 'codex' }] });
  await s.sheet.open();
  await tap(outcome(s.sheet, 'startSession'));
  const checked = (cls) => find(s.sheet.node, (n) => hasClass(n, cls) && n.getAttribute('aria-checked') === 'true');
  assert.equal(checked('capture-agent').getAttribute('data-agent'), 'pi');
  assert.equal(checked('capture-tier').getAttribute('data-tier'), 'complex');
  const none = sheetOf({ planning: [{ agent: 'claude' }], agents: [{ agent: 'claude', error: 'x' }] });
  await none.sheet.open();
  await tap(outcome(none.sheet, 'startSession'));
  assert.match(textOf(none.sheet.node), /keine Laufzeit/);
});
