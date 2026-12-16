// TASK-CVS-002: one confirmed message to the recorded orchestrator from an enrolled device; since
// TASK-CCC-004 the send needs no terminal-code step-up; since TASK-CVD-001 dictation needs none either, while
// the step-up endpoint itself stays until a follow-up removes it.
// Small: the step-up grant (expiry, one use, session/device/origin binding), the body bounds, the
// audit's allow-list. Medium: the routes on a real server on 127.0.0.1 port 0 with a fake nogg; the
// sentinel text never reaches a stored record. Nothing sleeps: the clock is injected.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  STEP_UP_TTL_MS, TEXT_MAX_BYTES, appendChatAudit, createChatSender, createStepUps, parseSendBody, textDigest,
} from '../server/chat-send.js';
import { createLoginCode } from '../server/login-codes.js';
import { createConsoleServer } from '../server/server.js';
import { csrfToken } from '../server/csrf.js';
import plannerRoute from '../server/routes/planner.js';
import chatSendRoute from '../server/routes/chat-send.js';
import { AUDIT_FILE } from '../server/audit.js';
import { GRANTS_DIR } from '../server/grants.js';
import { ROUTES } from '../server/routes/index.js';
import { createNoggClient } from '../server/nogg-client.js';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const SENTINEL = 'SENTINEL-9b2e-never-stored';
const TARGET = 'nogg-orchestrator-demo';
const KEY = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const KEY2 = '1b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const SECRET = Buffer.alloc(32, 7);
const cleanups = [];
after(() => { for (const fn of cleanups.splice(0)) fn(); });

function project() {
  const root = mkdtempSync(join(tmpdir(), 'nogg-chat-send-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  return { root, stateDir };
}

// --- small -------------------------------------------------------------------------------------

test('a step-up grant expires, works once and is bound to its session, device and origin', () => {
  let now = NOW;
  const ups = createStepUps({ now: () => now });
  const who = { sessionId: 's1', device: 'd1', origin: 'https://host:8443' };
  const one = ups.issue(who);
  assert.deepEqual(ups.consume(one.id, who), { ok: true });
  assert.equal(ups.consume(one.id, who).reason, 'unknown', 'a replayed grant is refused');
  for (const [other, reason] of [[{ ...who, sessionId: 's2' }, 'wrong_session'], [{ ...who, device: 'd2' }, 'wrong_device'],
    [{ ...who, origin: 'https://evil:8443' }, 'wrong_origin']]) {
    const grant = ups.issue(who);
    assert.equal(ups.consume(grant.id, other).reason, reason);
    assert.equal(ups.consume(grant.id, who).reason, 'unknown', 'a refused grant is gone too');
  }
  const late = ups.issue(who);
  now += STEP_UP_TTL_MS;
  assert.equal(ups.consume(late.id, who).reason, 'expired');
  assert.equal(ups.consume('', who).reason, 'missing');
  const first = ups.issue(who);
  const second = ups.issue(who);
  assert.equal(ups.consume(first.id, who).reason, 'unknown', 'a new step-up replaces the older one');
  assert.deepEqual(ups.consume(second.id, who), { ok: true });
});

test('a message body is confirmed, bounded and free of hidden characters', () => {
  const body = (over) => Buffer.from(JSON.stringify({ idempotency_key: KEY, text: 'Hallo', confirmed: true,
    agent: 'claude', conversation: 'conv-1', ...over }));
  assert.equal(parseSendBody(body({})).ok, true);
  assert.equal(parseSendBody(body({ confirmed: false })).code, 'confirmation_required');
  assert.equal(parseSendBody(body({ text: 'x'.repeat(TEXT_MAX_BYTES + 1) })).code, 'too_long');
  assert.equal(parseSendBody(body({ text: 'x'.repeat(TEXT_MAX_BYTES) })).ok, true);
  assert.equal(parseSendBody(body({ text: '  ' })).code, 'bad_request');
  assert.equal(parseSendBody(body({ text: 'a\u202eb' })).code, 'bad_request');
  assert.equal(parseSendBody(body({ agent: 'agy' })).code, 'unsupported_agent');
  assert.equal(parseSendBody(body({ agent: 'pi' })).ok, true, 'a Pi Planner or Lead may be named; nogg checks the role');
  assert.equal(parseSendBody(body({ idempotency_key: 'nope' })).code, 'bad_request');
  assert.equal(parseSendBody(body({ extra: 1 })).code, 'bad_request');
  assert.equal(parseSendBody(body({ step_up: 'x' })).code, 'bad_request', 'a chat send carries no step-up');
  for (const text of ['!ls -la', '/clear', '  \n /compact', '\t!ls']) {
    const refused = parseSendBody(body({ text }));
    assert.equal(refused.code, 'command_prefix', JSON.stringify(text));
    assert.ok(!refused.message.includes(text.trim()));
  }
  assert.equal(parseSendBody(body({ text: 'Pfad a/b und !wichtig' })).text, 'Pfad a/b und !wichtig');
});

test('a chat audit line holds target, outcome, length and digest, never text', () => {
  const { stateDir } = project();
  const line = appendChatAudit(stateDir, { act: 'chat-send', sessionHash: 'a'.repeat(16), device: 'b'.repeat(16), target: TARGET,
    agent: 'codex', outcome: 'started', length: 12, digest: textDigest(SENTINEL), text: SENTINEL }, { now: () => NOW });
  assert.deepEqual(Object.keys(line).sort(), ['act', 'agent', 'at', 'class', 'device', 'digest', 'length', 'outcome', 'session_hash', 'target']);
  assert.ok(!readFileSync(join(stateDir, AUDIT_FILE), 'utf8').includes(SENTINEL));
  assert.throws(() => appendChatAudit(stateDir, { act: 'other' }));
});

test('the sender reports unverified when the transport cannot acknowledge, and a refusal as a refusal', async () => {
  const { stateDir } = project();
  const lines = [];
  for (const [error, status, result] of [[{ code: 'timeout' }, 200, 'unverified'], [{ code: 'not_ready', message: 'not running' }, 409, null]]) {
    let calls = 0;
    const sender = createChatSender({ stateDir, now: () => NOW, audit: (l) => lines.push(l),
      nogg: { ticket: async () => { calls += 1; throw Object.assign(new Error(error.message ?? ''), error); } } });
    const sent = await sender.send({ sessionId: 's', device: 'd', key: KEY, target: TARGET, agent: 'claude', conversation: 'c', text: 'Hallo' });
    assert.equal(sent.status, status);
    if (result) assert.equal(sent.body.result, result);
    else assert.equal(sent.body.error.code, 'not_ready');
    assert.equal(calls, 1, 'one attempt, never retried');
  }
  assert.deepEqual(lines.map((l) => l.outcome), ['attempt', 'unverified', 'attempt', 'not_ready']);
  const refused = createChatSender({ stateDir, nogg: { ticket: async () => assert.fail('no send without an audit line') },
    audit: () => { throw new Error('read-only'); } });
  const sent = await refused.send({ sessionId: 's', device: 'd', key: KEY, target: TARGET, agent: 'claude', conversation: 'c', text: 'x' });
  assert.equal(sent.body.error.code, 'audit_unavailable');
});

test('the send route sits before the planner route and only matches its own paths', () => {
  assert.ok(ROUTES.indexOf(chatSendRoute) >= 0 && ROUTES.indexOf(chatSendRoute) < ROUTES.indexOf(plannerRoute));
  assert.deepEqual(chatSendRoute.match('/api/v1/planner/chat-send/step-up'), { kind: 'step-up' });
  assert.deepEqual(chatSendRoute.match(`/api/v1/planner/chat-send/${TARGET}`), { kind: 'send', target: TARGET });
  assert.equal(chatSendRoute.match('/api/v1/planner/chat-send/../x'), null);
  assert.equal(chatSendRoute.match('/api/v1/chat/x/send'), null);
});

// --- medium: a real server ---------------------------------------------------------------------

async function startConsole({ result = 'started', fail = null } = {}) {
  const where = project();
  const sends = [];
  const nogg = {
    ticket: async (verb, args, options = {}) => {
      const grant = JSON.parse(readFileSync(join(where.stateDir, GRANTS_DIR, `${args[1]}.json`), 'utf8'));
      sends.push({ verb, args, params: grant.params, stdin: options.stdinText });
      if (fail) throw Object.assign(new Error(fail.message ?? 'refused'), fail);
      return { result, session: grant.params.session };
    },
  };
  const sessionCheck = {
    check: (req) => (req.headers['x-test-session']
      ? { ok: true, session: { id: String(req.headers['x-test-session']) } }
      : { ok: false, status: 401, code: 'login_required', message: 'log in' }),
  };
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck, routes: [chatSendRoute, plannerRoute],
    deps: { stateDir: where.stateDir, root: where.root, secrets: { current: () => SECRET }, nogg, now: () => NOW },
  });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  return { ...where, port, sends };
}

function browser(port, session = 'sess-1') {
  let cookie = null;
  const origin = `http://127.0.0.1:${port}`;
  const post = async (path, body, extra = {}) => {
    const headers = { 'x-test-session': session, origin, 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, session),
      ...(cookie ? { cookie } : {}), ...extra };
    for (const [k, v] of Object.entries(headers)) if (v === null) delete headers[k];
    const answer = await fetch(`${origin}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const set = answer.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: answer.status, body: await answer.json() };
  };
  return { post, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}

const message = (_unused, over = {}) => ({ idempotency_key: KEY, text: `Bitte prüfe ${SENTINEL}`, confirmed: true,
  agent: 'claude', conversation: 'conv-1', ...over });

async function enrolledWithStepUp(where, b) {
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const { code } = createLoginCode(where.stateDir, { now: () => NOW });
  const up = await b.post('/api/v1/planner/chat-send/step-up', { code });
  assert.equal(up.status, 200);
  assert.match(up.body.step_up, /^[0-9a-f]{64}$/);
  return up.body.step_up;
}

test('a typed, confirmed message is sent once without step-up; a duplicate request returns the same result', async () => {
  const where = await startConsole({ result: 'queued' });
  const b = browser(where.port);
  const stepUp = await enrolledWithStepUp(where, b);
  const logOutput = [];
  const priorError = console.error;
  let sent;
  try {
    console.error = (...parts) => logOutput.push(parts.join(' '));
    sent = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp));
  } finally {
    console.error = priorError;
  }
  assert.equal(sent.status, 200);
  assert.ok(logOutput.every((line) => !line.includes(SENTINEL)), 'Console logs never contain the message');
  assert.equal(sent.body.result, 'queued');
  assert.equal(sent.body.repeat, false);
  const again = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp));
  assert.equal(again.status, 200);
  assert.equal(again.body.result, 'queued');
  assert.equal(again.body.repeat, true);
  assert.equal(where.sends.length, 1, 'the duplicate sends nothing');
  assert.equal(where.sends[0].verb, 'chat-send');
  assert.equal(where.sends[0].params.digest, textDigest(`Bitte prüfe ${SENTINEL}`));
  assert.equal(where.sends[0].stdin, `Bitte prüfe ${SENTINEL}`);
  assert.deepEqual(Object.keys(where.sends[0].params).sort(), ['agent', 'conversation', 'digest', 'key', 'length', 'session']);
  const conflict = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp, { text: 'other' }));
  assert.equal(conflict.body.error.code, 'idempotency_conflict');
  assert.equal(where.sends.length, 1, 'neither a repeat nor a conflict sends');
  // The sentinel is in no stored record: audit, grants, any file of the state directory.
  const stored = [];
  const walk = (dir) => { for (const name of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, name.name);
    if (name.isDirectory()) walk(path); else stored.push(readFileSync(path, 'utf8'));
  } };
  walk(where.stateDir);
  assert.ok(stored.length > 0);
  for (const text of stored) assert.ok(!text.includes(SENTINEL));
  assert.equal(readdirSync(join(where.stateDir, GRANTS_DIR)).length, 0, 'the grant is removed after the call');
  const audit = readFileSync(join(where.stateDir, AUDIT_FILE), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const queued = audit.find((l) => l.act === 'chat-send' && l.outcome === 'queued');
  assert.equal(queued.target, TARGET);
  assert.equal(queued.length, Buffer.byteLength(`Bitte prüfe ${SENTINEL}`));
});

test('expired, revoked, foreign-device and invalid-origin sends are refused before nogg is called', async () => {
  const where = await startConsole();
  const b = browser(where.port);
  const stepUp = await enrolledWithStepUp(where, b);
  const withStepUp = await b.post(`/api/v1/planner/chat-send/${TARGET}`, { ...message(), step_up: stepUp });
  assert.equal(withStepUp.body.error.code, 'bad_request', 'a send takes no step-up field');
  const noCsrf = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp), { 'x-nogg-csrf': null });
  assert.equal(noCsrf.body.error.code, 'csrf_required');
  const foreign = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp), { origin: 'http://evil.example' });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.body.error.code, 'wrong_origin');
  const unconfirmed = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp, { confirmed: false }));
  assert.equal(unconfirmed.body.error.code, 'confirmation_required');
  const oversized = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(null, { text: 'x'.repeat(TEXT_MAX_BYTES + 1) }));
  assert.equal(oversized.body.error.code, 'too_long');
  // An expired login is refused by the server's session check before the route runs.
  const expired = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(), { 'x-test-session': null });
  assert.equal(expired.status, 401);
  // An unenrolled browser gets nothing.
  const stranger = browser(where.port, 'sess-3');
  assert.equal((await stranger.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp))).body.error.code, 'owner_required');
  assert.equal((await stranger.post('/api/v1/planner/chat-send/step-up', { code: 'x' })).body.error.code, 'owner_required');
  const badCode = await b.post('/api/v1/planner/chat-send/step-up', { code: 'A'.repeat(43) });
  assert.equal(badCode.body.error.code, 'bad_code');
  // A revoked device sends nothing, even with its old cookie.
  const devices = await fetch(`http://127.0.0.1:${where.port}/api/v1/planner/owner/devices`,
    { headers: { 'x-test-session': 'sess-1', cookie: b.cookie } });
  const [device] = (await devices.json()).devices;
  const kept = b.cookie;
  assert.equal((await b.post(`/api/v1/planner/owner/devices/${device.id}/revoke`, {})).status, 200);
  b.cookie = kept;
  assert.equal((await b.post(`/api/v1/planner/chat-send/${TARGET}`, message())).body.error.code, 'owner_required');
  assert.equal(where.sends.length, 0);
});

test('a send needs no step-up grant at all, however long after the last one', async () => {
  let now = NOW;
  const where = project();
  const ups = createStepUps({ now: () => now });
  const sends = [];
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets: new Map(), routes: [chatSendRoute, plannerRoute],
    sessionCheck: { check: () => ({ ok: true, session: { id: 'sess-1' } }) },
    deps: { ...where, secrets: { current: () => SECRET }, stepUps: ups, now: () => now,
      nogg: { ticket: async () => { sends.push(1); return { result: 'started' }; } } },
  });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  const b = browser(port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  now += STEP_UP_TTL_MS + 1;
  const sent = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message());
  assert.equal(sent.status, 200);
  assert.equal(sent.body.result, 'started');
  assert.equal(sends.length, 1);
  const audit = readFileSync(join(where.stateDir, AUDIT_FILE), 'utf8');
  assert.ok(!audit.includes(SENTINEL), 'the audit holds no message text');
  assert.ok(!audit.includes('chat-step-up'), 'no step-up was asked for');
});

test('an unverified delivery is reported as such and never retried', async () => {
  const where = await startConsole({ fail: { code: 'timeout' } });
  const b = browser(where.port);
  const stepUp = await enrolledWithStepUp(where, b);
  const sent = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp));
  assert.equal(sent.body.result, 'unverified');
  const again = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp));
  assert.equal(again.body.result, 'unverified');
  assert.equal(where.sends.length, 1);
});

test('a target that is not a ready orchestrator is refused by nogg and reported', async () => {
  const where = await startConsole({ fail: { code: 'not_orchestrator', message: 'only the selected orchestrator session takes a Console message' } });
  const b = browser(where.port);
  const stepUp = await enrolledWithStepUp(where, b);
  const sent = await b.post('/api/v1/planner/chat-send/nogg-lead-x', message(stepUp));
  assert.equal(sent.status, 409);
  assert.equal(sent.body.error.code, 'not_orchestrator');
});

test('the route itself refuses any Origin but its own, even past the server policy', async () => {
  const where = project();
  const answers = [];
  for (const origin of [undefined, '', 'http://evil.example', 'https://127.0.0.1:9', 'http://127.0.0.1:9/']) {
    const ctx = {
      req: { headers: { host: '127.0.0.1:9', origin, 'x-nogg-csrf': csrfToken(SECRET, 's') }, socket: { localPort: 9 } },
      session: { id: 's' }, params: { kind: 'step-up' }, body: Buffer.from('{"code":"x"}'), secureCookie: false,
      deps: { ...where, secrets: { current: () => SECRET } },
      sendJson: (status, value) => answers.push({ status, code: value.error?.code }),
    };
    await chatSendRoute.handle(ctx);
  }
  assert.deepEqual(answers.map((a) => a.code), Array(5).fill('wrong_origin'));
  assert.ok(answers.every((a) => a.status === 403));
});

test('a multi-line message reaches nogg literally and as one message', async () => {
  const where = await startConsole();
  const b = browser(where.port);
  const stepUp = await enrolledWithStepUp(where, b);
  const text = `Zeile 1 ${SENTINEL}\n\n  Zeile 2 mit $HOME und \`x\`\n\tEnde`;
  const sent = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp, { text }));
  assert.equal(sent.status, 200);
  assert.equal(where.sends.length, 1);
  assert.equal(where.sends[0].stdin, text, 'the exact text travels on standard input');
  assert.equal(where.sends[0].params.text, undefined, 'the grant file never holds the text');
  assert.ok(!where.sends[0].args.join(' ').includes(SENTINEL), 'no argument holds the text');
  assert.equal(where.sends[0].params.length, Buffer.byteLength(text));
});

test('refusals are not cached: a retry after a not-ready target sends anew', async () => {
  let now = NOW;
  const where = project();
  const ups = createStepUps({ now: () => now });
  const sends = [];
  let ready = false;
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets: new Map(), routes: [chatSendRoute, plannerRoute],
    sessionCheck: { check: () => ({ ok: true, session: { id: 'sess-1' } }) },
    deps: { ...where, secrets: { current: () => SECRET }, stepUps: ups, now: () => now,
      nogg: { ticket: async () => {
        sends.push(1);
        if (!ready) throw Object.assign(new Error('the orchestrator is not running; nothing was sent'), { code: 'not_ready' });
        return { result: 'started' };
      } } },
  });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  const b = browser(port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const notReady = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message());
  assert.equal(notReady.status, 409);
  assert.equal(notReady.body.error.code, 'not_ready');
  assert.ok(!JSON.stringify(notReady.body).includes(SENTINEL), 'a refusal body never echoes the text');
  ready = true;
  const sent = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message());
  assert.equal(sent.status, 200);
  assert.equal(sent.body.result, 'started');
  assert.equal(sent.body.repeat, false, 'the refused attempt was not cached under the key');
  assert.equal(sends.length, 2);
});

test('no refusal body contains the message text', async () => {
  const where = await startConsole({ fail: { code: 'stale_target', message: 'the orchestrator changed after the message was confirmed; nothing was sent' } });
  const b = browser(where.port);
  const stepUp = await enrolledWithStepUp(where, b);
  const bodies = [
    await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp)),
    await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp, { idempotency_key: KEY2 })),
    await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp, { confirmed: false })),
    await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp, { text: `${SENTINEL}${'x'.repeat(TEXT_MAX_BYTES)}` })),
    await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp, { text: `/${SENTINEL}` })),
    await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(stepUp), { origin: 'http://evil.example' }),
  ];
  assert.deepEqual(bodies.map((a) => a.body.error?.code),
    ['stale_target', 'stale_target', 'confirmation_required', 'too_long', 'command_prefix', 'wrong_origin']);
  for (const answer of bodies) {
    assert.ok(answer.status >= 400);
    assert.ok(!JSON.stringify(answer.body).includes(SENTINEL));
  }
});

// --- TASK-CAG-002: Planner and Lead targets through the same protected flow ----------------------

test('TASK-CAG-002: a confirmed Planner and Lead message is sent once; the sentinel is stored nowhere', async () => {
  const where = await startConsole({ result: 'started' });
  const b = browser(where.port);
  const targets = [['sf-planning-demo', 'claude', 'conv-p'], ['sf-lead-demo', 'pi', 'pi-s-1']];
  for (const [index, [target, agent, conversation]] of targets.entries()) {
    const stepUp = index === 0 ? await enrolledWithStepUp(where, b)
      : (await b.post('/api/v1/planner/chat-send/step-up', { code: createLoginCode(where.stateDir, { now: () => NOW }).code })).body.step_up;
    const key = index === 0 ? KEY : KEY2;
    const body = message(stepUp, { agent, conversation, idempotency_key: key });
    const sent = await b.post(`/api/v1/planner/chat-send/${target}`, body);
    assert.equal(sent.status, 200, target);
    assert.deepEqual([sent.body.result, sent.body.target, sent.body.agent, sent.body.repeat], ['started', target, agent, false]);
    const again = await b.post(`/api/v1/planner/chat-send/${target}`, body);
    assert.equal(again.body.repeat, true, 'a duplicate returns the first result');
    assert.ok(!JSON.stringify(sent.body).includes(SENTINEL) && !JSON.stringify(again.body).includes(SENTINEL));
  }
  assert.deepEqual(where.sends.map((s) => [s.verb, s.params.session, s.params.agent]),
    [['chat-send', 'sf-planning-demo', 'claude'], ['chat-send', 'sf-lead-demo', 'pi']], 'each target was sent to exactly once');
  const stored = [];
  const walk = (dir) => { for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path); else stored.push(readFileSync(path, 'utf8'));
  } };
  walk(where.stateDir);
  for (const text of stored) assert.ok(!text.includes(SENTINEL), 'no audit, grant or state file keeps the text');
  const audit = readFileSync(join(where.stateDir, AUDIT_FILE), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  for (const [target, agent] of targets) {
    const line = audit.find((l) => l.act === 'chat-send' && l.target === target && l.outcome === 'started');
    assert.equal(line.agent, agent);
    assert.equal(line.length, Buffer.byteLength(`Bitte prüfe ${SENTINEL}`));
    assert.equal(line.digest, textDigest(`Bitte prüfe ${SENTINEL}`));
    assert.deepEqual(Object.keys(line).sort(), ['act', 'agent', 'at', 'class', 'device', 'digest', 'length', 'outcome', 'session_hash', 'target']);
  }
});

test('TASK-CAG-002: unsupported roles, unready sessions and command markers send nothing to a Lead', async () => {
  for (const [code, status] of [['unsupported_role', 409], ['not_ready', 409], ['unknown_session', 404], ['stale_target', 409]]) {
    const where = await startConsole({ fail: { code, message: 'refused; nothing was sent' } });
    const b = browser(where.port);
    const stepUp = await enrolledWithStepUp(where, b);
    const refused = await b.post('/api/v1/planner/chat-send/sf-researcher-x', message(stepUp, { agent: 'codex' }));
    assert.equal(refused.status, status, code);
    assert.equal(refused.body.error.code, code);
    assert.ok(!JSON.stringify(refused.body).includes(SENTINEL));
    const audit = readFileSync(join(where.stateDir, AUDIT_FILE), 'utf8');
    assert.ok(!audit.includes(SENTINEL));
    assert.ok(audit.includes(`"outcome":"${code}"`), 'the refusal is audited without the text');
  }
  const where = await startConsole();
  const b = browser(where.port);
  const stepUp = await enrolledWithStepUp(where, b);
  for (const text of [`!${SENTINEL}`, `/${SENTINEL}`, ` \n!${SENTINEL}`]) {
    const refused = await b.post('/api/v1/planner/chat-send/sf-lead-demo', message(stepUp, { text, agent: 'pi', conversation: 'p' }));
    assert.equal(refused.body.error.code, 'command_prefix');
  }
  assert.equal(where.sends.length, 0, 'a command marker never reaches nogg');
  const agy = await b.post('/api/v1/planner/chat-send/sf-lead-demo', message(stepUp, { agent: 'agy' }));
  assert.equal(agy.body.error.code, 'unsupported_agent');
  assert.equal(where.sends.length, 0);
});

// --- medium: the real nogg client and a command stub (console-chat-ux TASK-CCU-001) ------------

function commandStub({ exit = 0 } = {}) {
  const where = project();
  const out = join(where.root, 'seen');
  mkdirSync(join(where.root, 'scripts'), { recursive: true });
  mkdirSync(out);
  // The stub keeps what a real nogg would see (argv, environment, the grant file, stdin) for the
  // assertions, then answers like `nogg ticket chat-send`, or exits without an answer.
  writeFileSync(join(where.root, 'scripts', 'nogg'), `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const out = ${JSON.stringify(out)};
const n = fs.readdirSync(out).length;
const grantId = process.argv[process.argv.indexOf('--grant') + 1];
const grant = fs.readFileSync(path.join(${JSON.stringify(where.stateDir)}, ${JSON.stringify(GRANTS_DIR)}, grantId + '.json'), 'utf8');
const stdin = fs.readFileSync(0);
fs.writeFileSync(path.join(out, n + '.json'), JSON.stringify({ argv: process.argv, env: process.env, grant, stdin: stdin.toString('base64') }));
if (${exit} !== 0) process.exit(${exit});
process.stdout.write(JSON.stringify({ api_version: 1, generated_at: '2026-12-14T12:00:00Z', data: { result: 'started' } }));
`);
  chmodSync(join(where.root, 'scripts', 'nogg'), 0o755);
  const nogg = createNoggClient({ root: where.root, env: { PATH: process.env.PATH ?? '' } });
  const seen = () => readdirSync(out).sort().map((name) => JSON.parse(readFileSync(join(out, name), 'utf8')));
  return { ...where, nogg, seen };
}

test('a confirmed Orchestrator, Planner or Lead send delivers the exact text on standard input once, and nowhere else', async () => {
  const stub = commandStub();
  const lines = [];
  const sender = createChatSender({ stateDir: stub.stateDir, nogg: stub.nogg, now: () => NOW, audit: (l) => lines.push(l) });
  const targets = [[TARGET, 'claude'], ['sf-planning-demo', 'codex'], ['sf-lead-demo', 'pi']];
  const text = `Bitte prüfe ${SENTINEL}\n  zweite Zeile mit $HOME`;
  for (const [index, [target, agent]] of targets.entries()) {
    const sent = await sender.send({ sessionId: 's', device: 'd', key: `${index}${KEY.slice(1)}`, target, agent, conversation: 'c', text });
    assert.equal(sent.status, 200);
    assert.equal(sent.body.result, 'started');
    assert.ok(!JSON.stringify(sent.body).includes(SENTINEL), 'the answer holds no text');
  }
  const seen = stub.seen();
  assert.equal(seen.length, 3, 'one call per send');
  for (const call of seen) {
    assert.equal(Buffer.from(call.stdin, 'base64').toString('utf8'), text, 'the exact text on standard input');
    assert.ok(!call.argv.join('\0').includes(SENTINEL), 'no argument holds the text');
    assert.ok(!JSON.stringify(call.env).includes(SENTINEL), 'no environment variable holds the text');
    assert.ok(!call.grant.includes(SENTINEL), 'the grant file never holds the text');
    assert.equal(JSON.parse(call.grant).params.text, undefined);
  }
  assert.ok(!JSON.stringify(lines).includes(SENTINEL), 'no audit line holds the text');
  assert.deepEqual(Object.keys(lines[1]).sort(), ['act', 'agent', 'device', 'digest', 'length', 'outcome', 'sessionHash', 'target']);
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory()
    ? walk(join(dir, entry.name)) : [readFileSync(join(dir, entry.name), 'utf8')]));
  assert.ok(walk(stub.stateDir).every((body) => !body.includes(SENTINEL)), 'no Console state file holds the text');
  assert.equal(readdirSync(join(stub.stateDir, GRANTS_DIR)).length, 0, 'every grant is removed after its call');
});

test('a delivery that ends without an answer is unverified and is not retried', async () => {
  const stub = commandStub({ exit: 3 });
  const sender = createChatSender({ stateDir: stub.stateDir, nogg: stub.nogg, now: () => NOW, audit: () => {} });
  const sent = await sender.send({ sessionId: 's', device: 'd', key: KEY, target: TARGET, agent: 'claude', conversation: 'c', text: `Hallo ${SENTINEL}` });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.result, 'unverified');
  const again = sender.existing({ sessionId: 's', key: KEY, target: TARGET, text: `Hallo ${SENTINEL}` });
  assert.equal((await again.done).body.result, 'unverified', 'a repeat reports the first outcome');
  assert.equal(stub.seen().length, 1, 'one attempt only');
});

test('only chat-send takes standard input from the Console', async () => {
  const stub = commandStub();
  await assert.rejects(stub.nogg.ticket('create', ['--grant', 'x'], { stdinText: 'x' }), { code: 'not_allowed' });
  assert.equal(stub.seen().length, 0);
});
