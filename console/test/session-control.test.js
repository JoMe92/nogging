// TASK-CIM-005 (console-chat-images-and-model-switch Decision 3): the PO starts one Planner session
// from the "+" sheet and stops a Console-started one from its conversation. Small: the handlers put
// the text only on standard input. Medium: the planner-path routes on a real server on 127.0.0.1
// port 0 with a fake nogg need login, an enrolled device, CSRF, Origin and the confirmation, and
// write their audit lines; the generic action path refuses both.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { csrfToken } from '../server/csrf.js';
import plannerRoute from '../server/routes/planner.js';
import actionsRoute from '../server/routes/actions.js';
import sessionControlRoute from '../server/routes/session-control.js';
import { ROUTES } from '../server/routes/index.js';
import { AUDIT_FILE } from '../server/audit.js';
import { GRANTS_DIR } from '../server/grants.js';
import { sessionStartHandler } from '../server/actions/session-start.js';
import { sessionStopHandler } from '../server/actions/session-stop.js';
import { checkMethod } from '../server/policy.js';
import routingRoute from '../server/routes/routing.js';
import chatRoute from '../server/routes/chat.js';
import { createQuickCapture, readPlanningRouting, routedFor, START_PATH as SHEET_START_PATH } from '../web/quick-capture.js';
import { find, hasClass } from './helpers/fake-dom.js';

const START_PATH = '/api/v1/planner/actions/session.start';
const STOP_PATH = '/api/v1/planner/actions/session.stop';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const SENTINEL = 'SENTINEL-c1m5-never-stored';
const KEY = '2b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const KEY2 = '3b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const SECRET = Buffer.alloc(32, 9);
const SESSION = 'nogg-planning-console-0a1b2c3d';
const STARTED = '2026-12-20T11:59:00Z';
const cleanups = [];
after(() => { for (const fn of cleanups.splice(0)) fn(); });

function project() {
  const root = mkdtempSync(join(tmpdir(), 'nogg-session-control-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  return { root, stateDir };
}

function fakeNogg(stateDir, calls, fail = null, control = {}) {
  return {
    ticket: async (verb, args, options = {}) => {
      const grant = JSON.parse(readFileSync(join(stateDir, GRANTS_DIR, `${args[args.length - 1]}.json`), 'utf8'));
      calls.push({ verb, args, grant, stdin: options.stdinText });
      if (control.hold) await control.hold;
      const failure = control.fail ?? fail;
      if (failure) throw Object.assign(new Error(failure.message ?? 'refused'), failure);
      if (verb === 'session-start') {
        return { session: SESSION, planning_id: 'console-0a1b2c3d', agent: grant.params.agent, tier: grant.params.tier,
          outcome: 'launched', first_message: 'sent', launched: [SESSION] };
      }
      return { session: grant.params.session, result: 'stopped' };
    },
  };
}

// --- small -------------------------------------------------------------------------------------

test('the start handler puts the text on standard input only and the grant holds its length and digest', async () => {
  const { stateDir } = project();
  const calls = [];
  const handler = sessionStartHandler({ stateDir, nogg: fakeNogg(stateDir, calls), now: () => NOW });
  const text = `Plane ${SENTINEL} – bitte`;
  const outcome = await handler({ params: { agent: 'codex', tier: 'complex', text, confirmed: true }, key: KEY,
    actionId: 'a'.repeat(32), sessionHash: 'b'.repeat(16) });
  assert.equal(outcome.state, 'done');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].verb, 'session-start');
  assert.deepEqual(calls[0].args.slice(0, 1), ['--grant']);
  assert.equal(calls[0].stdin, text);
  assert.equal(calls[0].grant.action, 'session.start');
  assert.equal(calls[0].grant.ticket, null);
  assert.deepEqual(calls[0].grant.params, { agent: 'codex', tier: 'complex', length: Buffer.byteLength(text),
    digest: createHash('sha256').update(text).digest('hex'), key: KEY });
  assert.ok(!JSON.stringify(calls[0].args).includes(SENTINEL));
  assert.ok(!JSON.stringify(outcome).includes(SENTINEL));
  assert.equal(outcome.result.session, SESSION);
  assert.deepEqual(outcome.launched, [SESSION]);
  assert.equal(readdirSync(join(stateDir, GRANTS_DIR)).length, 0, 'the grant is removed');
});

test('the start and stop handlers map refusals and client failures', async () => {
  const { stateDir } = project();
  for (const [code, state] of [['cap_reached', 'refused'], ['usage_denied', 'refused'], ['bad_config', 'refused'], ['timeout', 'failed']]) {
    const handler = sessionStartHandler({ stateDir, nogg: fakeNogg(stateDir, [], { code }) });
    const outcome = await handler({ params: { agent: 'pi', tier: 'standard', text: 'x' }, key: KEY, actionId: 'a'.repeat(32), sessionHash: 'b'.repeat(16) });
    assert.equal(outcome.state, state, code);
    assert.equal(outcome.code, code);
  }
  const calls = [];
  const stop = sessionStopHandler({ stateDir, nogg: fakeNogg(stateDir, calls) });
  const outcome = await stop({ params: { session: SESSION, instance: STARTED, confirmed: true }, actionId: 'a'.repeat(32), sessionHash: 'b'.repeat(16) });
  assert.equal(outcome.state, 'done');
  assert.equal(calls[0].verb, 'session-stop');
  assert.equal(calls[0].stdin, undefined);
  assert.equal(calls[0].grant.action, 'session.stop');
  assert.deepEqual(calls[0].grant.params, { session: SESSION, instance: STARTED, confirmed: true });
});

test('the session-control route sits before the planner route and matches only its two actions', () => {
  assert.ok(ROUTES.indexOf(sessionControlRoute) >= 0 && ROUTES.indexOf(sessionControlRoute) < ROUTES.indexOf(plannerRoute));
  assert.deepEqual(sessionControlRoute.match('/api/v1/planner/actions/session.start'), { name: 'session.start' });
  assert.deepEqual(sessionControlRoute.match('/api/v1/planner/actions/session.stop'), { name: 'session.stop' });
  assert.equal(sessionControlRoute.match('/api/v1/planner/actions/ticket.create'), null);
  assert.equal(sessionControlRoute.match('/api/v1/actions/session.start'), null);
  const json = { origin: 'http://x', 'content-type': 'application/json' };
  for (const path of [START_PATH, STOP_PATH]) assert.deepEqual(checkMethod('POST', path, json), { ok: true }, path);
  assert.equal(checkMethod('POST', START_PATH, { 'content-type': 'application/json' }).status, 403, 'an Origin is required');
  assert.equal(checkMethod('POST', '/api/v1/planner/actions/session.wake', json).status, 405);
});

// --- medium: a real server ---------------------------------------------------------------------

const READY = { data: { agents: [{ agent: 'claude', error: null }, { agent: 'codex', error: null },
  { agent: 'pi', error: { code: 'profile', message: 'no profile' } }] }, error: null };

const ROUTED = { at: NOW, error: null, stale: false, data: { routing_file: { status: 'present' },
  roles: { planning: [{ agent: 'claude' }, { agent: 'codex', tiers: ['complex'] }] } } };

async function startConsole(routing = { current: async () => ROUTED }) {
  const where = project();
  const calls = [];
  const control = {};
  const sessionCheck = {
    check: (req) => (req.headers['x-test-session']
      ? { ok: true, session: { id: String(req.headers['x-test-session']) } }
      : { ok: false, status: 401, code: 'login_required', message: 'log in' }),
  };
  const deps = { stateDir: where.stateDir, root: where.root, secrets: { current: () => SECRET },
    nogg: fakeNogg(where.stateDir, calls, null, control), now: () => NOW,
    capabilitiesSource: { current: async () => READY, snapshot: () => READY }, routingReader: routing };
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck, routes: [sessionControlRoute, actionsRoute, plannerRoute], deps,
  });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  return { ...where, port, calls, control };
}

function browser(port, session = 'sess-1') {
  let cookie = null;
  const origin = `http://127.0.0.1:${port}`;
  const request = async (method, path, body, extra = {}) => {
    const headers = { 'x-test-session': session, origin, 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, session),
      ...(cookie ? { cookie } : {}), ...extra };
    for (const [k, v] of Object.entries(headers)) if (v === null) delete headers[k];
    const answer = await fetch(`${origin}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const set = answer.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: answer.status, body: await answer.json() };
  };
  return { post: (path, body, extra) => request('POST', path, body, extra), get: (path) => request('GET', path, undefined, { 'content-type': null }) };
}

async function settle(b, id) {
  for (let i = 0; i < 200; i += 1) {
    const polled = await b.get(`/api/v1/actions/${id}`);
    if (polled.body.action.state !== 'running') return polled.body.action;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('the action did not settle');
}

const START = '/api/v1/planner/actions/session.start';
const STOP = '/api/v1/planner/actions/session.stop';
const startBody = (over = {}) => ({ idempotency_key: KEY, agent: 'claude', tier: 'standard', text: `Neue Idee ${SENTINEL}`, confirmed: true, ...over });
const stopBody = (over = {}) => ({ idempotency_key: KEY2, session: SESSION, instance: STARTED, confirmed: true, ...over });

test('both actions need login, enrolled device, CSRF, Origin and confirmed, and write their audit lines', async () => {
  const where = await startConsole();
  const b = browser(where.port);
  for (const [path, body] of [[START, startBody()], [STOP, stopBody()]]) {
    assert.equal((await b.post(path, body, { 'x-test-session': null })).status, 401, 'login');
    assert.equal((await b.post(path, body)).body.error.code, 'owner_required', 'an enrolled device');
  }
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  for (const [path, body, name] of [[START, startBody(), 'session.start'], [STOP, stopBody(), 'session.stop']]) {
    assert.equal((await b.post(path, body, { 'x-nogg-csrf': null })).body.error.code, 'csrf_required');
    assert.equal((await b.post(path, body, { origin: 'http://evil.example' })).status, 403);
    assert.equal((await b.post(path, { ...body, confirmed: false })).status, 400, 'confirmed');
    const generic = await b.post(`/api/v1/actions/${name}`, body);
    assert.equal(generic.status, 403);
    assert.equal(generic.body.error.code, 'owner_route');
  }
  for (const text of ['/clear', '!ls', '  ', 'a\u202eb', 'x'.repeat(4097)]) {
    assert.equal((await b.post(START, startBody({ text }))).status, 400, JSON.stringify(text).slice(0, 20));
  }
  assert.equal((await b.post(START, startBody({ agent: 'agy' }))).status, 400);
  assert.equal(where.calls.length, 0, 'nothing reaches nogg before every check has passed');

  const started = await b.post(START, startBody());
  assert.equal(started.status, 202);
  const done = await settle(b, started.body.action.id);
  assert.equal(done.state, 'done');
  assert.equal(done.result.session, SESSION);
  const repeat = await b.post(START, startBody());
  assert.equal(repeat.body.action.id, started.body.action.id, 'a repeated key starts nothing more');
  const stopped = await b.post(STOP, stopBody());
  assert.equal((await settle(b, stopped.body.action.id)).state, 'done');
  assert.deepEqual(where.calls.map((c) => c.verb), ['session-start', 'session-stop']);
  assert.equal(where.calls[0].stdin, `Neue Idee ${SENTINEL}`);

  const audit = readFileSync(join(where.stateDir, AUDIT_FILE), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const acts = audit.filter((l) => l.action === 'session.start' || l.action === 'session.stop').map((l) => `${l.act} ${l.action} ${l.code}`);
  assert.deepEqual(acts, ['action-start session.start null', 'action-result session.start ok',
    'action-start session.stop null', 'action-result session.stop ok']);
  const stored = [];
  const walk = (dir) => { for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path); else stored.push(readFileSync(path, 'utf8'));
  } };
  walk(where.stateDir);
  for (const text of stored) assert.ok(!text.includes(SENTINEL), 'the text is in no stored record');
});

test('the start handler shows fixed messages, never the text nogg printed', async () => {
  const { stateDir } = project();
  for (const code of ['launch_uncertain', 'source_error', 'usage_denied']) {
    const handler = sessionStartHandler({ stateDir, nogg: fakeNogg(stateDir, [], { code, message: 'failed at /home/someone/.nogging/x' }) });
    const outcome = await handler({ params: { agent: 'claude', tier: 'standard', text: 'x' }, key: KEY, actionId: 'a'.repeat(32), sessionHash: 'b'.repeat(16) });
    assert.ok(!outcome.message.includes('/home'), code);
  }
  const stop = sessionStopHandler({ stateDir, nogg: fakeNogg(stateDir, [], { code: 'stop_failed', message: 'at /home/someone/x' }) });
  const stopped = await stop({ params: { session: SESSION, instance: STARTED, confirmed: true }, actionId: 'a'.repeat(32), sessionHash: 'b'.repeat(16) });
  assert.ok(!stopped.message.includes('/home'));
});

test('route: an unready agent, busy, cap_reached, ticket_busy and audit_unavailable', async () => {
  const where = await startConsole();
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  // pi is listed with an error in the capabilities read: refused before any grant, nothing reaches nogg.
  const unready = await b.post(START, startBody({ agent: 'pi' }));
  assert.deepEqual([unready.status, unready.body.error.code], [409, 'agent_not_ready']);
  assert.equal(where.calls.length, 0);
  for (const code of ['busy', 'cap_reached']) {
    where.control.fail = { code, message: 'refused at /home/someone/x' };
    const posted = await b.post(START, startBody({ idempotency_key: code === 'busy' ? KEY : KEY2 }));
    const ended = await settle(b, posted.body.action.id);
    assert.deepEqual([ended.state, ended.code], ['refused', code]);
    assert.ok(!ended.message.includes('/home'));
  }
  where.control.fail = null;
  let release;
  where.control.hold = new Promise((resolve) => { release = resolve; });
  const first = await b.post(START, startBody({ idempotency_key: '4b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d' }));
  assert.equal(first.status, 202);
  const second = await b.post(START, startBody({ idempotency_key: '5b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d' }));
  assert.deepEqual([second.status, second.body.error.code], [429, 'ticket_busy']);
  release();
  where.control.hold = null;
  await settle(b, first.body.action.id);
  const before = where.calls.length;
  rmSync(join(where.stateDir, AUDIT_FILE), { force: true });
  mkdirSync(join(where.stateDir, AUDIT_FILE));
  const unaudited = await b.post(START, startBody({ idempotency_key: '6b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d' }));
  assert.deepEqual([unaudited.status, unaudited.body.error.code], [503, 'audit_unavailable']);
  assert.equal(where.calls.length, before, 'nothing reaches nogg without its audit line');
});

test('route: an agent the planning routing does not list is refused with agent_not_listed before any grant', async () => {
  const absent = { at: NOW, error: null, stale: false, data: { routing_file: { status: 'absent' }, roles: {} } };
  const failed = { at: null, error: { code: 'timeout' }, stale: true, data: null };
  const staleGood = { ...ROUTED, error: { code: 'timeout' }, stale: true };
  const cases = [
    ['unlisted tier', { current: async () => ROUTED }, { agent: 'codex', tier: 'standard' }],
    ['absent file', { current: async () => absent }, {}],
    ['unreadable routing', { current: async () => failed }, {}],
    ['stale routing', { current: async () => staleGood }, {}],
    ['throwing reader', { current: async () => { throw new Error('boom'); } }, {}],
  ];
  for (const [label, reader, fields] of cases) {
    const where = await startConsole(reader);
    const b = browser(where.port);
    assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
    const refused = await b.post(START, startBody(fields));
    assert.deepEqual([refused.status, refused.body.error.code], [409, 'agent_not_listed'], label);
    assert.equal(where.calls.length, 0, `${label}: nothing reaches nogg`);
    assert.deepEqual(readdirSafe(join(where.stateDir, GRANTS_DIR)), [], `${label}: no grant is written`);
  }
  // Listed: codex at complex passes the check and reaches nogg.
  const where = await startConsole();
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const posted = await b.post(START, startBody({ agent: 'codex', tier: 'complex' }));
  assert.equal(posted.status, 202);
  assert.equal((await settle(b, posted.body.action.id)).state, 'done');
  assert.equal(where.calls[0].grant.params.agent, 'codex');
});

function readdirSafe(dir) {
  try { return readdirSync(dir); } catch { return []; }
}

// --- medium: the whole path (TASK-HS3-012) -----------------------------------------------------
// The sheet's own routing read and chip rule pick the runtime, its request reaches the real
// session-control route and a stub nogg, and the new session's chat reads go from
// transcript_missing to present with the first message as the owner's, by the start digest only.
test('walk: sheet request, route, stub nogg and the new session first reads', async () => {
  const where = project();
  const calls = [];
  const control = {};
  const ticketNogg = fakeNogg(where.stateDir, calls, null, control);
  let started = null;
  const reads = [];
  const nogg = {
    ticket: async (verb, args, options) => {
      const answer = await ticketNogg.ticket(verb, args, options);
      if (verb === 'session-start') started = { session: answer.session, digest: calls.at(-1).grant.params.digest };
      return answer;
    },
    // The stub chat API: no transcript until the runtime writes it, then a row is the owner's only
    // when its digest is the start receipt's digest for this very session.
    call: async (verb, args) => {
      reads.push([verb, ...args]);
      if (reads.length === 1) throw Object.assign(new Error('missing'), { code: 'transcript_missing' });
      const rows = [`Neue Idee ${SENTINEL}`, `Neue Idee ${SENTINEL}`, 'Verstanden, ich plane.'];
      return { session: args[0], messages: rows.map((text, i) => ({
        sender: i === 0 && started?.session === args[0] && createHash('sha256').update(text).digest('hex') === started.digest
          ? 'owner' : i === 2 ? 'agent' : 'user', text })) };
    },
  };
  const sessionCheck = { check: (req) => (req.headers['x-test-session']
    ? { ok: true, session: { id: String(req.headers['x-test-session']) } } : { ok: false, status: 401, code: 'login_required', message: 'log in' }) };
  const deps = { stateDir: where.stateDir, root: where.root, secrets: { current: () => SECRET }, nogg, now: () => NOW,
    capabilitiesSource: { current: async () => READY, snapshot: () => READY }, routingReader: { current: async () => ROUTED } };
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck, deps,
    routes: [sessionControlRoute, actionsRoute, plannerRoute, routingRoute, chatRoute] });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  const b = browser(port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);

  // The sheet: its routing read offers Claude at standard and Codex only at complex.
  const planning = await readPlanningRouting(async (url) => {
    const read = await b.get(url);
    return { status: read.status, json: async () => read.body };
  });
  assert.equal(routedFor(planning, 'claude', 'standard'), true);
  assert.equal(routedFor(planning, 'codex', 'standard'), false);
  const posted = await b.post(SHEET_START_PATH, startBody());
  assert.equal(posted.status, 202);
  const done = await settle(b, posted.body.action.id);
  assert.deepEqual([done.state, done.result.session, done.result.first_message], ['done', SESSION, 'sent']);
  assert.equal(calls[0].stdin, `Neue Idee ${SENTINEL}`, 'the text reached nogg on standard input');

  // The new session's first read finds no transcript yet; the next one finds it.
  const first = await b.get(`/api/v1/chat/${SESSION}`);
  assert.deepEqual([first.status, first.body.error.code], [503, 'transcript_missing']);
  const second = await b.get(`/api/v1/chat/${SESSION}`);
  assert.equal(second.status, 200);
  assert.deepEqual(second.body.data.messages.map((m) => m.sender), ['owner', 'user', 'agent'],
    'only the first row with the start digest is the owner\'s');
  assert.deepEqual(reads, [['chat', SESSION], ['chat', SESSION]]);
});

// TASK-SNC-002 (console-simple-new-chat Decision 2): the "Neuer Chat" sheet's Senden reaches the real
// route with `confirmed: true` and its one key; a double tap launches one session, and a body without
// `confirmed` is still refused.
test('walk: a double tap on Senden reaches the route with one key and starts one session', async () => {
  const where = await startConsole();
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const unconfirmed = await b.post(START, (({ confirmed, ...rest }) => rest)(startBody()));
  assert.equal(unconfirmed.status, 400);
  assert.equal(where.calls.length, 0);
  const posts = [];
  let n = 0;
  const kept = new Map();
  const memory = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
  const sheet = createQuickCapture({
    api: { owner: async () => ({ ok: true, body: { enrolled: true } }) },
    run: async ({ path, fields, key, confirm }) => {
      assert.equal(confirm, false, 'no browser confirmation');
      const posted = await b.post(path, { ...fields, idempotency_key: key });
      posts.push(posted);
      return settle(b, posted.body.action.id);
    },
    capabilities: async () => [{ agent: 'claude', error: null }],
    routing: async () => [{ agent: 'claude' }],
    randomUUID: () => `7b1c2d3e-4f50-4a6b-8c7d-${String(++n).padStart(12, '0')}`,
    go: () => {}, focus: () => {}, onRoute: () => {}, storage: () => memory,
  });
  await sheet.open();
  const area = find(sheet.node, (node) => node.tag === 'textarea');
  area.value = `Neue Idee ${SENTINEL}`;
  for (const listener of area.listeners.input ?? []) listener({});
  const send = find(sheet.node, (node) => hasClass(node, 'capture-send'));
  const tap = async () => { for (const listener of send.listeners.click ?? []) await listener({ target: send }); };
  await Promise.all([tap(), tap()]);
  await Promise.all(sheet.starts.list().map((e) => sheet.starts.wait(e.key)));
  assert.equal(posts.length, 1);
  assert.equal(posts[0].status, 202);
  assert.equal(where.calls.length, 1, 'one session starts');
  assert.equal(where.calls[0].grant.params.agent, 'claude');
  assert.equal(where.calls[0].grant.params.tier, 'standard');
  const again = await b.post(START, startBody({ idempotency_key: '7b1c2d3e-4f50-4a6b-8c7d-000000000001' }));
  if (again.body.action?.id) await settle(b, again.body.action.id);
  assert.equal(where.calls.length, 1, 'the repeated key starts no second session');
});

// TASK-SNC-006 (console-simple-new-chat Decision 4): a start that takes seconds through the real route
// and a stub nogg. The starting conversation shows the owner's bubble at once, then replaces its address
// by the real conversation when the start returns.
test('walk: a slow start shows the starting conversation, then replaces it by the real one', async () => {
  const { createChatStarts } = await import('../web/chat-starts.js');
  const { renderStartingConversation } = await import('../web/chat-start-view.js');
  const { FakeNode, textOf } = await import('./helpers/fake-dom.js');
  const where = await startConsole();
  let release;
  where.control.hold = new Promise((resolve) => { release = resolve; });
  const timer = setTimeout(() => release(), 1500);
  cleanups.push(() => clearTimeout(timer));
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const kept = new Map();
  const memory = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
  const starts = createChatStarts({ storage: () => memory, randomUUID: () => KEY2,
    run: async ({ path, fields, key }) => {
      const posted = await b.post(path, { ...fields, idempotency_key: key });
      for (let i = 0; i < 400; i += 1) {
        const polled = await b.get(`/api/v1/actions/${posted.body.action.id}`);
        if (polled.body.action.state !== 'running') return polled.body.action;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error('the action did not settle');
    } });
  const began = Date.now();
  const pending = starts.submit({ agent: 'claude', tier: 'standard', text: `Neue Idee ${SENTINEL}` });
  const container = new FakeNode('main');
  const went = [];
  renderStartingConversation(container, pending.key, { starts, replace: (hash) => went.push(hash) });
  assert.match(textOf(container), /Wird gesendet/);
  assert.match(textOf(container), /Der Chat wird gestartet/);
  const ended = await pending;
  assert.ok(Date.now() - began >= 1000, 'the start took seconds');
  assert.deepEqual([ended.state, ended.result.session], ['done', SESSION]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(went, [`#/chat/${SESSION}`]);
  assert.equal(where.calls.length, 1, 'one session started');
  assert.equal(JSON.parse(kept.get('nogging-console-chat-starts:v1'))[0].text, '', 'the text is dropped from the start once delivered');
});
