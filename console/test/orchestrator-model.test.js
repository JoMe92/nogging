// TASK-CIM-004 (console-chat-images-and-model-switch Decision 2): the PO switches the orchestrator's
// model from the Console. Small: the body rule and the audit line. Medium: a real server with a stub nogg;
// a switch needs login, an enrolled device, CSRF, the own Origin and `confirmed: true`, carries the choice
// only in the grant, and writes one audit line.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { csrfToken } from '../server/csrf.js';
import plannerRoute from '../server/routes/planner.js';
import modelRoute from '../server/routes/orchestrator-model.js';
import { ROUTES } from '../server/routes/index.js';
import { AUDIT_FILE } from '../server/audit.js';
import { GRANTS_DIR } from '../server/grants.js';
import { parseActionBody, MODEL_CHOICES } from '../server/actions.js';
import { appendModelAudit } from '../server/actions/orchestrator-model.js';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const KEY = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const KEY2 = '1b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const SECRET = Buffer.alloc(32, 7);
const cleanups = [];
after(() => { for (const fn of cleanups.splice(0)) fn(); });

function project() {
  const root = mkdtempSync(join(tmpdir(), 'nogg-orch-model-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  return { root, stateDir };
}
const auditOf = (stateDir) => (existsSync(join(stateDir, AUDIT_FILE))
  ? readFileSync(join(stateDir, AUDIT_FILE), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);

// --- small -------------------------------------------------------------------------------------

test('the orchestrator.model body takes a tier or default and an explicit confirmation, nothing else', () => {
  const body = (doc) => Buffer.from(JSON.stringify({ idempotency_key: KEY, ...doc }));
  assert.deepEqual([...MODEL_CHOICES], ['default', 'routine', 'standard', 'complex']);
  const ok = parseActionBody(body({ choice: 'complex', confirmed: true }), 'orchestrator.model');
  assert.equal(ok.ok, true);
  assert.equal(ok.ticket, 'orchestrator');
  assert.deepEqual(ok.params, { choice: 'complex', confirmed: true });
  for (const doc of [{ choice: 'claude-opus-5-5', confirmed: true }, { choice: 'complex', confirmed: false },
    { choice: 'complex' }, { confirmed: true }, { choice: 'complex', confirmed: true, model: 'x' }]) {
    assert.equal(parseActionBody(body(doc), 'orchestrator.model').ok, false, JSON.stringify(doc));
  }
});

test('the audit line names the old and new choice and the outcome, and nothing else', () => {
  const { stateDir } = project();
  const line = appendModelAudit(stateDir, { sessionHash: 'a'.repeat(20), device: 'd'.repeat(20), from: 'default',
    to: 'complex', outcome: 'applied', extra: 'never' }, { now: () => NOW });
  assert.deepEqual(Object.keys(line).sort(), ['act', 'at', 'class', 'device', 'from', 'outcome', 'session_hash', 'to']);
  assert.equal(line.act, 'orchestrator-model');
  assert.equal(appendModelAudit(stateDir, { to: 'claude-opus', outcome: 'x y' }).to, null);
});

test('the route sits before the planner route and matches only its own path', () => {
  assert.ok(ROUTES.indexOf(modelRoute) >= 0 && ROUTES.indexOf(modelRoute) < ROUTES.indexOf(plannerRoute));
  assert.deepEqual(modelRoute.match('/api/v1/planner/orchestrator-model'), {});
  assert.equal(modelRoute.match('/api/v1/planner/orchestrator-model/x'), null);
});

// --- medium: a real server ---------------------------------------------------------------------

async function startConsole({ outcome = 'applied', fail = null, current = 'default' } = {}) {
  const where = project();
  const calls = [];
  const nogg = {
    call: async (verb) => {
      calls.push({ verb });
      return { current, model: null, effort: null, choices: [{ choice: 'default' }, { choice: 'complex' }] };
    },
    ticket: async (verb, args) => {
      const grant = JSON.parse(readFileSync(join(where.stateDir, GRANTS_DIR, `${args[args.length - 1]}.json`), 'utf8'));
      calls.push({ verb, args, grant });
      if (fail) throw Object.assign(new Error(fail.message), fail);
      return { outcome, from: 'standard', to: grant.params.choice };
    },
  };
  const sessionCheck = {
    check: (req) => (req.headers['x-test-session']
      ? { ok: true, session: { id: String(req.headers['x-test-session']) } }
      : { ok: false, status: 401, code: 'login_required', message: 'log in' }),
  };
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck, routes: [modelRoute, plannerRoute],
    deps: { stateDir: where.stateDir, root: where.root, secrets: { current: () => SECRET }, nogg, now: () => NOW },
  });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  return { ...where, port, calls };
}

function browser(port, session = 'sess-1') {
  let cookie = null;
  const origin = `http://127.0.0.1:${port}`;
  const request = async (method, path, body, extra = {}) => {
    const headers = { 'x-test-session': session, origin, 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, session),
      ...(cookie ? { cookie } : {}), ...extra };
    for (const [k, v] of Object.entries(headers)) if (v === null) delete headers[k];
    const answer = await fetch(`${origin}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    const set = answer.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: answer.status, body: await answer.json() };
  };
  return { post: (path, body, extra) => request('POST', path, body, extra), get: (path, extra) => request('GET', path, null, extra) };
}

const PATH = '/api/v1/planner/orchestrator-model';
const choose = (over = {}) => ({ idempotency_key: KEY, choice: 'complex', confirmed: true, ...over });
const enrol = async (b) => assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
const tickets = (where) => where.calls.filter((call) => call.verb === 'orchestrator-model' && call.grant);

test('a confirmed switch from an enrolled device carries the choice only in the grant and writes one audit line', async () => {
  const where = await startConsole();
  const b = browser(where.port);
  await enrol(b);
  const sent = await b.post(PATH, choose());
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.result.outcome, 'applied');
  const [call] = tickets(where);
  assert.deepEqual(call.args.slice(0, -1), ['--grant']);
  assert.ok(!call.args.join(' ').includes('complex'), 'the choice is no argument');
  assert.equal(call.grant.action, 'ticket.orchestrator-model');
  assert.deepEqual(call.grant.params, { choice: 'complex', confirmed: true });
  assert.equal(readdirSync(join(where.stateDir, GRANTS_DIR)).length, 0, 'the grant is removed');
  const lines = auditOf(where.stateDir);
  assert.equal(lines.length, 1);
  assert.deepEqual([lines[0].act, lines[0].from, lines[0].to, lines[0].outcome], ['orchestrator-model', 'standard', 'complex', 'applied']);
  const again = await b.post(PATH, choose());
  assert.equal(again.body.repeat, true);
  assert.equal(tickets(where).length, 1, 'a repeated key switches nothing');
  assert.equal((await b.post(PATH, choose({ choice: 'routine' }))).body.error.code, 'idempotency_conflict');
});

test('login, enrolled device, CSRF, Origin and confirmation are each required before nogg runs', async () => {
  const where = await startConsole();
  const b = browser(where.port);
  const stranger = browser(where.port, 'sess-2');
  await enrol(b);
  assert.equal((await b.post(PATH, choose(), { 'x-test-session': null })).status, 401);
  assert.equal((await stranger.post(PATH, choose())).body.error.code, 'owner_required');
  assert.equal((await b.post(PATH, choose(), { 'x-nogg-csrf': null })).body.error.code, 'csrf_required');
  assert.equal((await b.post(PATH, choose(), { origin: 'http://evil.example' })).status, 403);
  assert.equal((await b.post(PATH, choose({ confirmed: false }))).status, 400);
  assert.equal((await b.post(PATH, choose({ choice: 'gpt-6.2-sol', idempotency_key: KEY2 }))).status, 400);
  assert.equal(tickets(where).length, 0);
  assert.equal(auditOf(where.stateDir).length, 0);
});

test('a refusal by nogg is reported with its reason and audited', async () => {
  const where = await startConsole({ fail: { code: 'model_refused', message: 'the orchestrator is in the middle of a turn' } });
  const b = browser(where.port);
  await enrol(b);
  const refused = await b.post(PATH, choose());
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'model_refused');
  assert.match(refused.body.error.message, /middle of a turn/);
  assert.equal(auditOf(where.stateDir)[0].outcome, 'model_refused');
});

test('the read returns the current and the allowed choices to a logged-in browser', async () => {
  const where = await startConsole({ current: 'complex' });
  const read = await browser(where.port).get(PATH);
  assert.equal(read.status, 200);
  assert.equal(read.body.model.current, 'complex');
  assert.equal((await browser(where.port).get(PATH, { 'x-test-session': null })).status, 401);
});
