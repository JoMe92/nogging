// TASK-CON-007 and TASK-CSP-002: the routing view behind the Settings area. Small (pure): the table model from the shared example and the
// route's cache; medium (real server, fixed login, stub scripts/nogg): the API answers.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultsRows, entryRow, fileSummary, modelTable, overrideSummary, roleRows } from '../web/settings-model.js';
import { createRoutingReader, planningListed, routingBody } from '../server/routes/routing.js';
import { createConsoleServer } from '../server/server.js';
import { createNoggClient } from '../server/nogg-client.js';
import { loadAssets } from '../server/assets.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

const EXAMPLE = JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'routing.json'), 'utf8'));

test('the table model follows the example: a row per harness, a cell per tier', () => {
  const { tiers, rows } = modelTable(EXAMPLE.data.models);
  assert.deepEqual(tiers, ['routine', 'standard', 'complex']);
  assert.deepEqual(rows.map((r) => r.harness), ['claude', 'codex', 'pi']);
  assert.equal(rows[0].cells[0], null, 'a tier the table lacks is empty, not invented');
  assert.equal(rows[0].cells[2].model, 'claude-opus-5-5');
  assert.equal(rows[0].cells[2].source, 'project');
  assert.match(rows[0].cells[2].sourceText, /^Projekt, Tabelle: xhigh$/);
  assert.equal(rows[0].cells[1].sourceText, 'Tabelle');
  assert.equal(rows[1].cells[1].source, 'project', 'a model override is marked too');
  assert.equal(rows[1].cells[1].sourceText, 'Projekt, Tabelle: gpt-6-luna');
  assert.deepEqual(modelTable(null).rows, []);
});

test('The Console lists Pi: its cells name the provider and the thinking level', () => {
  const pi = modelTable(EXAMPLE.data.models).rows.find((row) => row.harness === 'pi');
  assert.equal(pi.cells[0], null);
  assert.deepEqual([pi.cells[2].model, pi.cells[2].effort, pi.cells[2].sourceText], ['zai/glm-5.3', 'high', 'Tabelle']);
  assert.deepEqual([pi.cells[1].model, pi.cells[1].sourceText], ['zai/glm-5.3-flash', 'Projekt, Tabelle: medium']);
  assert.equal(modelTable({ claude: { routine: { model: 'm', effort: 'low' } } }).rows[0].cells[0].model, 'm');
});

test('A project override is marked', () => {
  const both = modelTable({ claude: { complex: { model: 'm-x', effort: 'high', model_source: 'project', table_model: 'm-t', effort_source: 'project', table_effort: 'xhigh' } } });
  assert.deepEqual([both.rows[0].cells[2].source, both.rows[0].cells[2].sourceText], ['project', 'Projekt, Tabelle: m-t · xhigh']);
  const model = modelTable({ codex: { standard: { model: 'm-x', effort: 'low', model_source: 'project', table_model: 'm-t', effort_source: 'table' } } });
  assert.equal(model.rows[0].cells[1].sourceText, 'Projekt, Tabelle: m-t');
  assert.match(overrideSummary(EXAMPLE.data.models), /^3 Zellen werden durch eine Projektvorgabe/);
});

test('No override is said in words', () => {
  const none = { claude: { standard: { model: 'm', effort: 'high', effort_source: 'table', table_effort: 'high' } } };
  assert.match(overrideSummary(none), /Keine Projektvorgabe aktiv.*tier_overrides in der Nogging-Konfigurationsdatei/);
  assert.match(overrideSummary(undefined), /Keine Projektvorgabe aktiv/);
  assert.equal(modelTable(none).rows[0].cells[1].sourceText, 'Tabelle');
});

test('the Defaults rows say what is in force and where it is set', () => {
  const rows = defaultsRows(EXAMPLE.data, { settings: { max_leads: 3, lead_access: 'full-access' } });
  assert.deepEqual(rows.map((r) => r.label), ['Standard-Harness', 'Standard-Backend', 'Lead-Grenze', 'Lead-Zugriff']);
  assert.deepEqual([rows[0].value, rows[1].value, rows[2].value], ['claude', 'tmux', '3']);
  assert.match(rows[3].value, /^Full Access:/);
  assert.ok(rows.every((r) => r.where.length > 0), 'every row names where it is set');
  assert.match(rows[2].where, /console\.max_leads/);
  assert.match(rows[3].where, /console\.lead_access/);
  const unread = defaultsRows(null, null);
  assert.deepEqual([unread[0].value, unread[1].value], ['nicht gelesen', 'nicht gelesen']);
  assert.match(unread[2].value, /^5 \(Vorgabe/);
  assert.match(unread[3].value, /^Standard: das eingeschränkte Profil/);
});

test('roles keep their written order, lead first', () => {
  const rows = roleRows({ planning: [{ agent: 'pi' }], zeta: [], lead: EXAMPLE.data.roles.lead });
  assert.deepEqual(rows.map((r) => r.role), ['lead', 'planning', 'zeta']);
  assert.deepEqual(rows[0].entries.map((e) => [e.position, e.agent]), [[1, 'codex'], [2, 'claude']]);
  assert.equal(rows[0].entries[0].tiers, 'routine, standard');
  assert.equal(rows[0].entries[0].backend, 'herdr');
  assert.equal(rows[0].entries[1].backend, 'default');
  assert.equal(rows[0].entries[1].tiers, 'alle Stufen');
  assert.equal(rows[0].entries[1].models, 'complex: claude-opus-5-5 · high');
});

test('an entry with an allow list and a hostile note stays text', () => {
  const row = entryRow({ agent: 'codex', allow: [{ model: 'm1', efforts: ['low', 'high'] }, { model: 'm2' }], note: '<img src=x onerror=alert(1)>' }, 1);
  assert.equal(row.allow, 'm1 (low, high); m2');
  assert.equal(row.note, '<img src=x onerror=alert(1)>');
  const view = readFileSync(join(CONSOLE_DIR, 'web', 'views', 'settings.js'), 'utf8');
  assert.doesNotMatch(view, /innerHTML|insertAdjacentHTML|outerHTML/);
});

test('the file summary says no routing file, present, or invalid', () => {
  assert.match(fileSummary({ routing_file: { status: 'absent' }, default_harness: 'codex' }).text, /Keine Weiterleitungsdatei: Jeder Start verwendet codex/);
  assert.equal(fileSummary(EXAMPLE.data).kind, 'present');
  const invalid = fileSummary({ routing_file: { status: 'invalid', path: 'r.json', error: 'roles.lead: empty' } });
  assert.deepEqual([invalid.kind, invalid.error], ['invalid', 'roles.lead: empty']);
});

test('the reader keeps the last good answer and marks it stale when a read fails', async () => {
  let clock = 0;
  const outcomes = [{ ok: EXAMPLE.data }, { fail: 'timeout' }, { fail: 'timeout' }];
  let calls = 0;
  const nogg = { call: async () => {
    const next = outcomes[calls++];
    if (next.fail) throw Object.assign(new Error('x'), { code: next.fail });
    return next.ok;
  } };
  const reader = createRoutingReader(nogg, () => clock, 1000);
  const first = await reader.current();
  assert.equal(first.stale, false);
  clock = 500;
  await reader.current();
  assert.equal(calls, 1, 'inside the interval nothing is read again');
  clock = 2000;
  const stale = routingBody(await reader.current());
  assert.equal(stale.stale, true);
  assert.equal(stale.error.message, 'nogg did not answer in time');
  assert.equal(stale.data.default_harness, 'claude');
});

test('planningListed: listed, unlisted, absent file and unreadable routing, failing closed', async () => {
  const snap = (data, extra = {}) => ({ routingReader: { current: async () => ({ at: 1, data, error: null, stale: false, ...extra }) } });
  const present = { routing_file: { status: 'present' }, roles: { planning: [{ agent: 'claude' }, { agent: 'codex', tiers: ['complex'] }] } };
  assert.equal(await planningListed(snap(present), 'claude', 'routine'), true);
  assert.equal(await planningListed(snap(present), 'codex', 'complex'), true);
  assert.equal(await planningListed(snap(present), 'codex', 'standard'), false, 'tier not listed');
  assert.equal(await planningListed(snap(present), 'pi', 'standard'), false, 'agent not listed');
  assert.equal(await planningListed(snap({ routing_file: { status: 'absent' }, roles: {} }), 'claude', 'standard'), false);
  assert.equal(await planningListed(snap({ ...present, routing_file: { status: 'invalid' } }), 'claude', 'standard'), false);
  assert.equal(await planningListed(snap({ routing_file: { status: 'present' }, roles: {} }), 'claude', 'standard'), false);
  assert.equal(await planningListed(snap(present, { error: { code: 'timeout' }, stale: true }), 'claude', 'standard'), false);
  assert.equal(await planningListed({ routingReader: { current: async () => { throw new Error('x'); } } }, 'claude', 'standard'), false);
  assert.equal(await planningListed({}, 'claude', 'standard'), false, 'no reader');
});

// Medium: the real server, a fixed login, a stub scripts/nogg that counts its calls.
const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => {
  for (const fn of cleanups) await fn();
});

async function startWith(stub) {
  const made = makeRoot(stub);
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => {
    await server.close();
    made.remove();
  });
  const get = (path = '/api/v1/routing', headers = {}) => send({ port: bound.port, path, headers: { Host: `127.0.0.1:${bound.port}`, ...headers } });
  return { get, calls: () => made.calls().filter((line) => line.startsWith('api routing')) };
}

test('Routing is visible', async () => {
  const { get, calls } = await startWith({});
  const answers = await Promise.all(Array.from({ length: 5 }, () => get()));
  assert.ok(answers.every((a) => a.status === 200));
  assert.equal(calls().length, 1, 'many browsers, one process');
  const body = JSON.parse(answers[0].body);
  assert.equal(body.error, null);
  assert.equal(body.stale, false);
  assert.deepEqual(body.data, EXAMPLE.data);
  assert.deepEqual(roleRows(body.data.roles).map((r) => r.role), ['lead']);
});

test('An invalid routing file is shown', async () => {
  const doc = structuredClone(EXAMPLE);
  doc.data.routing_file = { status: 'invalid', path: '.nogging/agent-routing.json', error: 'roles.lead: must be a non-empty list' };
  doc.data.roles = {};
  const { get } = await startWith({ routing: { stdout: JSON.stringify(doc) } });
  const body = JSON.parse((await get()).body);
  assert.equal(body.error, null, 'an invalid file is data, not a failure');
  assert.equal(body.data.routing_file.status, 'invalid');
  assert.equal(fileSummary(body.data).kind, 'invalid');
  assert.equal(body.data.models.claude.standard.model, 'claude-sonnet-5-5', 'the rest of the page still shows');
});

test('No routing file is shown', async () => {
  const doc = structuredClone(EXAMPLE);
  doc.data.routing_file = { status: 'absent', path: null, error: null };
  doc.data.roles = {};
  const { get } = await startWith({ routing: { stdout: JSON.stringify(doc) } });
  const body = JSON.parse((await get()).body);
  assert.match(fileSummary(body.data).text, /Keine Weiterleitungsdatei: Jeder Start verwendet claude/);
});

test('A failing nogg api routing is an error answer without its raw text', async () => {
  const failure = { api_version: 1, generated_at: '2026-12-08T12:00:00Z', error: { code: 'source_error', message: 'secret path /home/x' } };
  const { get } = await startWith({ routing: { status: 1, stdout: JSON.stringify(failure) } });
  const answer = await get();
  assert.equal(answer.status, 200);
  const body = JSON.parse(answer.body);
  assert.equal(body.data, null);
  assert.ok(body.error.code);
  assert.doesNotMatch(answer.body, /secret path/);
});

test('The routing route needs a login and has no write method', async () => {
  const made = makeRoot({});
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => {
    await server.close();
    made.remove();
  });
  const headers = { Host: `127.0.0.1:${bound.port}` };
  assert.equal((await send({ port: bound.port, path: '/api/v1/routing', headers })).status, 401);
  assert.deepEqual(made.calls(), [], 'a refused request starts no process');
  const { get } = await startWith({});
  const mutating = await send({ port: bound.port, method: 'POST', path: '/api/v1/routing', headers: { ...headers, 'Content-Length': '0' } });
  assert.ok([404, 405].includes(mutating.status), `POST answered ${mutating.status}`);
  assert.equal((await get()).status, 200);
});

// TASK-CAX-004: the plan reader's address takes a kebab-case change and one of four tabs.
test('#/plan/<change> opens the plan reader and a malformed change is not found', async () => {
  const { parseRoute, sectionOf } = await import('../web/router.js');
  assert.deepEqual(parseRoute('#/plan/board-filters'), { view: 'plan', params: { change: 'board-filters', tab: 'proposal' } });
  assert.deepEqual(parseRoute('#/plan/2026-09-02-end-to-end?tab=specs'), { view: 'plan', params: { change: '2026-09-02-end-to-end', tab: 'specs' } });
  assert.equal(parseRoute('#/plan/board-filters?tab=evil').params.tab, 'proposal');
  for (const bad of ['#/plan/..%2Fx', '#/plan/Board', '#/plan/archive', '#/plan/a_b', '#/plan/a/b', '#/plan/%E0']) {
    assert.equal(parseRoute(bad).view, 'not-found', bad);
  }
  assert.equal(sectionOf(parseRoute('#/plan/board-filters')), 'work');
});

// TASK-CAX-005: a result's changes under its ticket; both ids are Bead ids.
test('#/ticket/<id>/changes/<bead> opens the changes reader and a malformed id is not found', async () => {
  const { parseRoute, sectionOf } = await import('../web/router.js');
  assert.deepEqual(parseRoute('#/ticket/SPEC-ab12/changes/SPEC-e001'), { view: 'changes', params: { id: 'SPEC-ab12', bead: 'SPEC-e001' } });
  for (const bad of ['#/ticket/SPEC-a/changes/..%2Fx', '#/ticket/SPEC-a/changes/a/b', '#/ticket/SPEC-a/changes/%E0', '#/ticket/..%2Fx/changes/SPEC-a',
    '#/ticket/%E0/changes/SPEC-a', '#/ticket/SPEC-a/changes/']) {
    assert.equal(parseRoute(bad).view, 'not-found', bad);
  }
  assert.equal(sectionOf(parseRoute('#/ticket/SPEC-ab12/changes/SPEC-e001')), 'work');
  assert.equal(parseRoute('#/ticket/SPEC-ab12').view, 'ticket');
});

// ---- console-chat-first-stage-1 TASK-CFS-002: the old Cockpit and Dashboard addresses ------------

test('each of the six old addresses redirects to its tab with range and group kept, and adds no history entry', async () => {
  await import('./helpers/fake-dom.js');
  const { parseRoute, registerView, startRouter } = await import('../web/router.js');
  const OLD = {
    '#/cockpit/delivery': '#/more/delivery', '#/cockpit/usage': '#/more/usage', '#/cockpit/release': '#/more/release',
    '#/cockpit/discoveries': '#/more/discoveries', '#/dashboard?range=90d&group=week': '#/more/delivery?range=90d&group=week',
    '#/dashboard/usage?range=all&group=day': '#/more/usage?range=all&group=day',
  };
  for (const [from, to] of Object.entries(OLD)) assert.deepEqual(parseRoute(from), { view: 'redirect', params: { to } }, from);
  assert.deepEqual(parseRoute('#/more/delivery?range=90d&group=week').params, { page: 'delivery', range: '90d', group: 'week' });
  assert.deepEqual(parseRoute('#/more/usage?range=all&group=day').params, { page: 'usage', range: 'all', group: 'day' });

  // In the router: the address is replaced (location.replace), never pushed, and only the target renders.
  const handlers = new Set();
  const state = { hash: '#/dashboard/usage?range=90d&group=week', replaced: [], pushed: 0 };
  const savedWindow = globalThis.window;
  globalThis.window = {
    location: { get hash() { return state.hash; }, replace(to) { state.replaced.push(to); state.hash = to; for (const fn of [...handlers]) fn(); } },
    history: { state: null, replaceState(value) { this.state = value; }, pushState() { state.pushed += 1; } },
    scrollY: 0, scrollTo() {}, addEventListener: (type, fn) => { if (type === 'hashchange') handlers.add(fn); }, removeEventListener() {},
  };
  const rendered = [];
  registerView('delivery', { title: 'Lieferung', render(_container, params) { rendered.push(params); } });
  const container = { children: [], firstChild: null, removeChild() {}, addEventListener() {}, focus() {} };
  const routes = [];
  try {
    startRouter(container, (route) => routes.push(route.view));
    assert.deepEqual(state.replaced, ['#/more/usage?range=90d&group=week']);
    assert.equal(state.pushed, 0, 'no history entry');
    assert.deepEqual(routes, ['delivery'], 'the old address itself never renders');
    assert.deepEqual(rendered, [{ page: 'usage', range: '90d', group: 'week' }]);
  } finally {
    globalThis.window = savedWindow;
  }
});

test('unknown Cockpit and Dashboard sub-pages are not found', async () => {
  const { parseRoute } = await import('../web/router.js');
  for (const hash of ['#/cockpit/today', '#/cockpit/health', '#/cockpit/x', '#/cockpit/delivery/x', '#/dashboard/work', '#/dashboard/x', '#/dashboard/usage/x', '#/more/x', '#/more/Delivery', '#/more/history']) {
    assert.equal(parseRoute(hash).view, 'not-found', hash);
  }
});

test('#/ and #/chat still open the orchestrator conversation with its composer', async () => {
  const { parseRoute, sectionOf } = await import('../web/router.js');
  for (const hash of ['#/', '#/chat', '', '#']) {
    assert.deepEqual(parseRoute(hash), { view: 'chat', params: { default: '1' } }, hash);
    assert.equal(sectionOf(parseRoute(hash)), 'chat');
  }
});

// ---- The cold-start pending target (console-chat-first-stage-2 Decision 6) ------------------------

import { PENDING_CACHE, PENDING_KEY, PENDING_MAX_MS, takePendingTarget } from '../web/pending-target.js';

/** A Cache API with one optional entry under the fixed key; records the deletes. */
function pendingCaches(entry) {
  const store = new Map();
  if (entry !== undefined) store.set(PENDING_KEY, typeof entry === 'string' ? entry : JSON.stringify(entry));
  const opened = [];
  const cache = {
    match: async (key) => (store.has(key) ? new Response(store.get(key)) : undefined),
    delete: async (key) => store.delete(key),
  };
  return { store, opened, caches: { has: async (name) => name === PENDING_CACHE, open: async (name) => { opened.push(name); return cache; } } };
}

const T0 = Date.parse('2026-12-19T10:00:00Z');

test('a fresh allowed pending target routes once and is deleted', async () => {
  for (const target of ['#/cockpit?card=newest', '#/chat']) {
    for (const hash of ['', '#', '#/']) {
      const where = pendingCaches({ target, at: T0 });
      assert.equal(await takePendingTarget({ caches: where.caches, nowMs: T0 + 5_000, hash }), target, `${target} from "${hash}"`);
      assert.deepEqual(where.opened, [PENDING_CACHE]);
      assert.equal(where.store.size, 0, 'taken once: the entry is gone');
      assert.equal(await takePendingTarget({ caches: where.caches, nowMs: T0 + 6_000, hash }), null, 'a second boot finds nothing');
    }
  }
});

test('a foreign, stale or second pending target is dropped and the start page opens', async () => {
  const cases = [
    [{ target: 'https://evil.example/', at: T0 }, ''],
    [{ target: '#/cockpit?card=SPEC-a', at: T0 }, ''],
    [{ target: '#/inbox', at: T0 }, ''],
    [{ target: '#/chat', at: T0 - PENDING_MAX_MS }, '', 'two minutes old'],
    [{ target: '#/chat', at: T0 + 60_000 }, '', 'from the future'],
    [{ target: '#/chat', at: String(T0) }, ''],
    [{ target: '#/chat', at: T0 }, '#/board', 'not opened at the start address'],
    ['not json', ''],
    [null, ''],
  ];
  for (const [entry, hash] of cases) {
    const where = pendingCaches(entry);
    assert.equal(await takePendingTarget({ caches: where.caches, nowMs: T0, hash }), null, JSON.stringify(entry) + hash);
    assert.equal(where.store.size, 0, 'a dropped entry is deleted too');
  }
  assert.equal(await takePendingTarget({ caches: null, nowMs: T0, hash: '' }), null, 'no Cache API');
  const none = { has: async () => false, open: async () => { throw new Error('not opened'); } };
  assert.equal(await takePendingTarget({ caches: none, nowMs: T0, hash: '' }), null, 'no pending cache is not created');
});

test('every old address resolves, and `#/` and `#/chat` open the orchestrator conversation with its composer', async () => {
  const { parseRoute, sectionOf, segmentOf } = await import('../web/router.js');
  const cases = {
    '#/board': ['board', 'tasks'], '#/board?status=deferred': ['board', 'tasks'], '#/board?kind=all': ['board', 'tasks'],
    '#/planner': ['planner', 'tasks'], '#/planner/new': ['planner', 'tasks'], '#/planner?archived=1': ['planner', 'tasks'],
    '#/ticket/SPEC-a1': ['ticket', 'tasks'], '#/plan/some-change': ['plan', 'tasks'], '#/ticket/SPEC-a1/changes/SPEC-b2': ['changes', 'tasks'],
    '#/agents': ['agents', 'agents'], '#/overview': ['agents', 'agents'], '#/session/sf-x': ['session', 'agents'],
    '#/settings/capabilities': ['settings', null], '#/settings': ['settings', null],
    '#/cockpit': ['cockpit', null], '#/inbox': ['cockpit', null], '#/reviews': ['cockpit', null],
  };
  for (const [hash, [view, segment]] of Object.entries(cases)) {
    const route = parseRoute(hash);
    assert.equal(route.view, view, hash);
    assert.equal(segmentOf(route), segment, hash);
    assert.notEqual(sectionOf(route), null, hash);
  }
  assert.deepEqual(parseRoute('#/board?status=deferred').params, { status: 'deferred' });
  assert.deepEqual(parseRoute('#/board?kind=all').params, { kind: 'all' });
  for (const hash of ['#/', '#/chat']) assert.deepEqual(parseRoute(hash), { view: 'chat', params: { default: '1' } }, hash);
});
