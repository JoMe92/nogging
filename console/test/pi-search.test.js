// TASK-PLR-001 (pi-planner-research Decision 1): a Pi public search waits in this Console's memory
// until the logged-in owner approves the exact displayed query with the session's CSRF token.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { createAuth } from '../server/auth.js';
import { createLoginCode } from '../server/login-codes.js';
import { rotateSecret } from '../server/secret.js';
import { checkMethod } from '../server/policy.js';
import { ApprovalRefused, createApprovals, listenApprovals, livePiPlanner, parseSubmission, SOCKET_NAME } from '../server/pi-search.js';

const cleanups = [];
after(async () => {
  for (const fn of cleanups.reverse()) await fn();
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'nogg-pi-search-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const SUBMISSION = { v: 1, session: 'sf-plan-x', query: 'pi coding agent extensions' };

// ---- small: the request policy -----------------------------------------------------------

test('only the closed, normalized request shape is accepted', () => {
  assert.deepEqual(parseSubmission(SUBMISSION), { session: 'sf-plan-x', query: 'pi coding agent extensions' });
  for (const doc of [null, [], 'x', {}, { ...SUBMISSION, v: 2 }, { ...SUBMISSION, grant: 'a' }, { session: 'a', query: 'b' },
    { ...SUBMISSION, session: '../x' }, { ...SUBMISSION, session: '' }, { ...SUBMISSION, query: '  padded  query ' },
    { ...SUBMISSION, query: 'line\nbreak' }, { ...SUBMISSION, query: 'x'.repeat(501) }, { ...SUBMISSION, query: 7 }]) {
    assert.throws(() => parseSubmission(doc), ApprovalRefused, JSON.stringify(doc));
  }
});

test('Approval is bound to the exact scrubbed query and supervised session, expires and is consumed once', () => {
  let now = 1_000;
  const timers = [];
  const approvals = createApprovals({ now: () => now, ttlMs: 60_000, setTimer: (fn) => (timers.push(fn), {}), clearTimer: () => {} });
  const decisions = [];
  const ticket = approvals.submit({ session: 'sf-plan-x', query: 'one query' }, (d) => decisions.push(d));
  assert.deepEqual(approvals.list().map(({ id, session, query, expires_in_s }) => ({ id, session, query, expires_in_s })),
    [{ id: ticket.id, session: 'sf-plan-x', query: 'one query', expires_in_s: 60 }]);
  assert.throws(() => approvals.approve(ticket.id, { session: 'sf-plan-x', query: 'one query!' }), /exactly/);
  assert.throws(() => approvals.approve(ticket.id, { session: 'sf-plan-y', query: 'one query' }), /exactly/);
  assert.throws(() => approvals.approve(ticket.id, {}), /exactly/);
  assert.deepEqual(decisions, [], 'a mismatch decides nothing');
  assert.deepEqual(approvals.approve(ticket.id, { session: 'sf-plan-x', query: 'one query' }), { id: ticket.id, decision: 'approved' });
  assert.deepEqual(decisions, [{ decision: 'approved' }]);
  assert.throws(() => approvals.approve(ticket.id, { session: 'sf-plan-x', query: 'one query' }), /already decided/, 'one use');
  assert.throws(() => approvals.decline(ticket.id), /already decided/);

  const late = approvals.submit({ session: 'sf-plan-x', query: 'late' }, (d) => decisions.push(d));
  now += 60_000;
  assert.throws(() => approvals.approve(late.id, { session: 'sf-plan-x', query: 'late' }), /expired/);
  assert.deepEqual(decisions.at(-1), { decision: 'expired' });
  assert.deepEqual(approvals.list(), []);

  const withdrawn = approvals.submit({ session: 'sf-plan-x', query: 'gone' }, (d) => decisions.push(d));
  withdrawn.cancel();
  assert.equal(decisions.length, 2, 'a cancelled request delivers nothing');
  assert.throws(() => approvals.approve(withdrawn.id, { session: 'sf-plan-x', query: 'gone' }), /cancelled/);
  for (const fn of timers) fn();
  assert.equal(decisions.length, 2, 'a settled request is never settled again');
});

test('a query with invisible or control characters is never shown for approval', () => {
  for (const query of ['rust async tutorial\u200b\u200c\u200d', 'look\u202eright', 'a\u00a0b', 'tag\u{e0041}', 'bom\ufeffq', 'x\u2028y', 'c1\u0085']) {
    assert.throws(() => parseSubmission({ ...SUBMISSION, query }), (error) => error.code === 'bad_query', JSON.stringify(query));
  }
  assert.equal(parseSubmission({ ...SUBMISSION, query: 'Größe café 東京' }).query, 'Größe café 東京', 'ordinary text stays');
});

test('one session cannot fill every waiting slot', () => {
  const approvals = createApprovals({ maxPending: 8, perSession: 2 });
  approvals.submit({ session: 'a', query: 'q1' }, () => {});
  approvals.submit({ session: 'a', query: 'q2' }, () => {});
  assert.throws(() => approvals.submit({ session: 'a', query: 'q3' }, () => {}), (error) => error.code === 'busy');
  assert.doesNotThrow(() => approvals.submit({ session: 'b', query: 'q1' }, () => {}));
});

test('pending requests are capped and closing settles every one as unavailable', () => {
  const approvals = createApprovals({ maxPending: 2 });
  const decisions = [];
  approvals.submit({ session: 'a', query: 'q1' }, (d) => decisions.push(d));
  approvals.submit({ session: 'b', query: 'q2' }, (d) => decisions.push(d));
  assert.throws(() => approvals.submit({ session: 'c', query: 'q3' }, () => {}), (error) => error.code === 'busy');
  approvals.closeAll();
  assert.deepEqual(decisions, [{ decision: 'unavailable' }, { decision: 'unavailable' }]);
});

test('only a decision path takes a POST, with an Origin and JSON', () => {
  const json = { origin: 'http://127.0.0.1:1', 'content-type': 'application/json' };
  const id = 'a'.repeat(32);
  assert.deepEqual(checkMethod('POST', `/api/v1/planner/pi-search/${id}/approve`, json), { ok: true });
  assert.deepEqual(checkMethod('POST', `/api/v1/planner/pi-search/${id}/decline`, json), { ok: true });
  assert.equal(checkMethod('POST', `/api/v1/planner/pi-search/${id}/approve`, { 'content-type': 'application/json' }).status, 403);
  // The old address still takes a POST, so that its route can answer owner_required.
  assert.deepEqual(checkMethod('POST', `/api/v1/pi-search/${id}/approve`, json), { ok: true });
  for (const path of ['/api/v1/pi-search', `/api/v1/pi-search/${id}`, `/api/v1/pi-search/${id}/grant`, '/api/v1/pi-search/x/approve']) {
    assert.equal(checkMethod('POST', path, json).status, 405, path);
  }
});

// ---- medium: a temporary Console server and broker-side sockets --------------------------

function http(port, { method = 'GET', path, cookie, csrf, body, origin = `http://127.0.0.1:${port}` }) {
  const headers = { host: `127.0.0.1:${port}` };
  if (cookie) headers.cookie = cookie;
  if (csrf) headers['x-nogg-csrf'] = csrf;
  if (body !== undefined) Object.assign(headers, { origin, 'content-type': 'application/json' });
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, json: text ? JSON.parse(text) : null });
      });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

/** What a broker does: send one line and wait for the one decision line. */
function brokerAsk(path, line) {
  const conn = createConnection(path);
  let text = '';
  const decided = new Promise((resolve) => {
    conn.on('data', (chunk) => { text += chunk.toString('utf8'); });
    conn.on('close', () => resolve(text ? JSON.parse(text.trim()) : null));
    conn.on('error', () => {});
  });
  conn.on('connect', () => line !== null && conn.write(line));
  return { conn, decided };
}

async function waitFor(check, what) {
  const until = Date.now() + 3000;
  while (Date.now() < until) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function consoleFixture(deps = {}) {
  const stateDir = tempDir();
  const auth = createAuth({ stateDir });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck: auth,
    deps: { stateDir, root: stateDir, auth, piSearchLive: async (name) => name === 'sf-plan-x', ...deps } });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  const socket = join(stateDir, SOCKET_NAME);
  await waitFor(() => existsSync(socket), 'the approval socket');
  const login = async () => {
    const { code } = createLoginCode(stateDir);
    const done = await http(port, { method: 'POST', path: '/api/v1/login', body: { code } });
    assert.equal(done.status, 200);
    const cookie = done.headers['set-cookie'][0].split(';')[0];
    const csrf = (await http(port, { path: '/api/v1/csrf', cookie })).json.token;
    return { cookie, csrf };
  };
  /** A logged-in browser that also enrolled as an owner: its cookie carries both keys. */
  const enrol = async () => {
    const session = await login();
    const done = await http(port, { method: 'POST', path: '/api/v1/planner/owner/enrol', ...session, body: { label: 'Phone' } });
    assert.equal(done.status, 201);
    const ownerCookie = done.headers['set-cookie'][0].split(';')[0];
    return { session, owner: { cookie: `${session.cookie}; ${ownerCookie}`, csrf: session.csrf }, ownerCookie };
  };
  const pending = async (owner) => (await http(port, { path: '/api/v1/pi-search', ...owner })).json.requests;
  return { stateDir, port, socket, login, enrol, pending, server };
}

test('an enrolled owner approves the exact displayed query once', async () => {
  const f = await consoleFixture();
  assert.equal(statSync(f.socket).mode & 0o777, 0o600, 'the approval socket is private');
  const ask = brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`);
  assert.equal((await http(f.port, { path: '/api/v1/pi-search' })).status, 401, 'nobody logged out sees a request');
  const { owner } = await f.enrol();
  const [shown] = await waitFor(async () => (await f.pending(owner)).length && f.pending(owner), 'the request');
  assert.equal(shown.session, 'sf-plan-x');
  assert.equal(shown.query, SUBMISSION.query);
  const path = `/api/v1/planner/pi-search/${shown.id}/approve`;
  const exact = { session: shown.session, query: shown.query };
  assert.equal((await http(f.port, { method: 'POST', path, cookie: owner.cookie, body: exact })).status, 403, 'no CSRF token');
  assert.equal((await http(f.port, { method: 'POST', path, csrf: owner.csrf, body: exact })).status, 401, 'no session');
  assert.equal((await http(f.port, { method: 'POST', path, ...owner, body: { ...exact, query: 'other' } })).status, 409, 'another query');
  assert.equal((await http(f.port, { method: 'POST', path, ...owner, body: { ...exact, grant: 'x' } })).status, 400, 'an extra field');
  const approved = await http(f.port, { method: 'POST', path, ...owner, body: exact });
  assert.deepEqual([approved.status, approved.json.decision], [200, 'approved']);
  assert.deepEqual(await ask.decided, { decision: 'approved' });
  assert.equal((await http(f.port, { method: 'POST', path, ...owner, body: exact })).status, 404, 'consumed once');
});

test('Decline, expiry, cancellation and logout make no provider request', async () => {
  const f = await consoleFixture({ piSearch: createApprovals({ ttlMs: 600 }) });
  const { owner } = await f.enrol();
  const declined = brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`);
  const [first] = await waitFor(async () => (await f.pending(owner)).length && f.pending(owner), 'the request');
  assert.equal((await http(f.port, { method: 'POST', path: `/api/v1/planner/pi-search/${first.id}/decline`, ...owner, body: {} })).status, 200);
  assert.deepEqual(await declined.decided, { decision: 'declined' });

  const expired = brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`);
  assert.deepEqual(await expired.decided, { decision: 'expired' });

  const cancelled = brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`);
  await waitFor(async () => (await f.pending(owner)).length === 1, 'the request');
  cancelled.conn.destroy();
  await waitFor(async () => (await f.pending(owner)).length === 0, 'the withdrawal');

  const loggedOut = brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`);
  const [last] = await waitFor(async () => (await f.pending(owner)).length && f.pending(owner), 'the request');
  rotateSecret(f.stateDir);
  const after = await http(f.port, { method: 'POST', path: `/api/v1/planner/pi-search/${last.id}/approve`, ...owner, body: { session: last.session, query: last.query } });
  assert.equal(after.status, 401, 'an ended Console session approves nothing');
  assert.deepEqual(await loggedOut.decided, { decision: 'expired' });
});

test('a decision without the owner cookie is refused with owner_required and the search stays undecided', async () => {
  const f = await consoleFixture();
  const ask = brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`);
  const login = await f.login();
  const [shown] = await waitFor(async () => (await f.pending(login)).length && f.pending(login), 'the request');
  const exact = { session: shown.session, query: shown.query };
  for (const verb of ['approve', 'decline']) {
    const answer = await http(f.port, { method: 'POST', path: `/api/v1/planner/pi-search/${shown.id}/${verb}`, ...login, body: verb === 'approve' ? exact : {} });
    assert.deepEqual([answer.status, answer.json.error.code], [403, 'owner_required'], verb);
  }
  assert.equal((await f.pending(login)).length, 1, 'the search is still waiting');
  ask.conn.destroy();
});

test('a foreign Origin, a missing CSRF token or an ambiguous owner is refused', async () => {
  const f = await consoleFixture();
  const ask = brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`);
  const first = await f.enrol();
  const second = await f.enrol();
  const { owner } = first;
  const [shown] = await waitFor(async () => (await f.pending(owner)).length && f.pending(owner), 'the request');
  const path = `/api/v1/planner/pi-search/${shown.id}/approve`;
  const exact = { session: shown.session, query: shown.query };
  const foreign = await http(f.port, { method: 'POST', path, ...owner, body: exact, origin: 'http://evil.example' });
  assert.equal(foreign.status, 403, 'a foreign Origin');
  const noCsrf = await http(f.port, { method: 'POST', path, cookie: owner.cookie, body: exact });
  assert.deepEqual([noCsrf.status, noCsrf.json.error.code], [403, 'csrf_required']);
  const both = { cookie: `${owner.cookie}; ${second.ownerCookie}`, csrf: owner.csrf };
  const ambiguous = await http(f.port, { method: 'POST', path, ...both, body: exact });
  assert.deepEqual([ambiguous.status, ambiguous.json.error.code], [403, 'owner_required']);
  assert.equal((await f.pending(owner)).length, 1, 'nothing was decided');
  ask.conn.destroy();
});

test('a decision posted to the old address with login and CSRF decides nothing', async () => {
  const f = await consoleFixture();
  const ask = brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`);
  const { owner } = await f.enrol();
  const [shown] = await waitFor(async () => (await f.pending(owner)).length && f.pending(owner), 'the request');
  for (const [verb, body] of [['approve', { session: shown.session, query: shown.query }], ['decline', {}]]) {
    const answer = await http(f.port, { method: 'POST', path: `/api/v1/pi-search/${shown.id}/${verb}`, ...owner, body });
    assert.deepEqual([answer.status, answer.json.error.code], [403, 'owner_required'], verb);
  }
  assert.equal((await f.pending(owner)).length, 1, 'the search is still waiting');
  ask.conn.destroy();
});

test('Malformed, partial and oversized submissions are refused and never shown', async () => {
  const stateDir = tempDir();
  const approvals = createApprovals();
  const listener = await listenApprovals(approvals, stateDir, { readMs: 150 });
  cleanups.push(() => listener.close());
  const cases = [
    ['not json\n', 'bad_request'],
    [`${JSON.stringify({ ...SUBMISSION, grant: 'x' })}\n`, 'bad_request'],
    [`${JSON.stringify(SUBMISSION)}\n{}\n`, 'bad_request'],
    [`${JSON.stringify({ ...SUBMISSION, query: 'x'.repeat(5000) })}\n`, 'too_large'],
    ['{"v":1,', 'timeout'],
    [null, 'timeout'],
  ];
  for (const [line, code] of cases) {
    const ask = brokerAsk(listener.path, line);
    assert.deepEqual(await ask.decided, { decision: 'refused', code }, String(line).slice(0, 40));
  }
  assert.equal(approvals.size(), 0);
});

test('a stray file at the socket path disables Pi search without stopping the Console', async () => {
  const stateDir = tempDir();
  writeFileSync(join(stateDir, SOCKET_NAME), 'not a socket');
  const errors = [];
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets: new Map(),
    deps: { stateDir, logError: (message) => errors.push(message) } });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  await waitFor(() => errors.length > 0, 'the logged refusal');
  assert.match(errors[0], /Pi search approvals are unavailable/);
  assert.equal((await http(port, { path: '/api/v1/csrf' })).status, 401, 'the Console still answers');
  assert.equal(readFileSync(join(stateDir, SOCKET_NAME), 'utf8'), 'not a socket', 'the file is left alone');
});

test('only a live supervised Pi planner may ask', async () => {
  const source = (planning) => ({ current: async () => ({ data: { groups: { planning } } }) });
  const live = { name: 'sf-plan-x', role: 'planning', harness: 'pi', state: 'idle' };
  assert.equal(await livePiPlanner(source([live]))('sf-plan-x'), true);
  for (const [entry, why] of [[{ ...live, state: 'ended' }, 'ended'], [{ ...live, harness: 'claude' }, 'not Pi'],
    [{ ...live, role: 'lead' }, 'not a planner'], [{ ...live, name: 'sf-plan-y' }, 'another name']]) {
    assert.equal(await livePiPlanner(source([entry]))('sf-plan-x'), false, why);
  }
  assert.equal(await livePiPlanner(undefined)('sf-plan-x'), false, 'no session list refuses');
  assert.equal(await livePiPlanner({ current: async () => null })('sf-plan-x'), false, 'an unread session list refuses');
});

test('a fake client cannot fill the waiting slots: unknown names are refused, a live name holds at most two', async () => {
  const f = await consoleFixture();
  const owner = await f.login();
  for (let i = 0; i < 8; i += 1) {
    const ask = brokerAsk(f.socket, `${JSON.stringify({ ...SUBMISSION, session: `sf-fake-${i}` })}\n`);
    assert.deepEqual(await ask.decided, { decision: 'refused', code: 'unknown_session' });
  }
  assert.deepEqual(await f.pending(owner), []);
  const held = [brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`), brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`)];
  await waitFor(async () => (await f.pending(owner)).length === 2, 'two requests');
  const third = brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`);
  assert.deepEqual(await third.decided, { decision: 'refused', code: 'busy' });
  for (const ask of held) ask.conn.destroy();
});

test('closing the Console settles a waiting request as unavailable and removes its socket', async () => {
  const f = await consoleFixture();
  const ask = brokerAsk(f.socket, `${JSON.stringify(SUBMISSION)}\n`);
  const owner = await f.login();
  await waitFor(async () => (await f.pending(owner)).length === 1, 'the request');
  await f.server.close();
  assert.deepEqual(await ask.decided, { decision: 'unavailable' });
  assert.equal(existsSync(f.socket), false);
});

// ---- the Inbox panel ----------------------------------------------------------------------

const { findAll, textOf } = await import('./helpers/fake-dom.js');
const { approvalRows, createApprovalPanel } = await import('../web/pi-search-approvals.js');

test('the Inbox panel shows the session and exact query and sends back exactly what it showed', async () => {
  const id = 'c'.repeat(32);
  const requests = [];
  let waiting = [{ id, session: 'sf-plan-x', query: 'pi extension api', expires_in_s: 97 }];
  const fetchFn = async (url, init = {}) => {
    requests.push({ url, method: init.method ?? 'GET', headers: init.headers, body: init.body });
    if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't'.repeat(43) }) };
    if (url === '/api/v1/pi-search') return { status: 200, json: async () => ({ requests: waiting }) };
    waiting = [];
    return { status: 200, json: async () => ({ id, decision: 'approved' }) };
  };
  const panel = createApprovalPanel({ fetch: fetchFn, setInterval: () => 1, clearInterval: () => {} });
  await panel.read();
  const text = textOf(panel.node);
  assert.match(text, /angefragt von sf-plan-x/);
  assert.match(text, /pi extension api/);
  assert.match(text, /Läuft ab um /);
  const approve = findAll(panel.node, (node) => node.tag === 'button' && textOf(node) === 'Freigeben')[0];
  await approve.listeners.click[0]();
  const post = requests.find((row) => row.method === 'POST');
  assert.equal(post.url, `/api/v1/planner/pi-search/${id}/approve`, 'the card posts to the new path');
  assert.equal(post.headers['X-Nogg-Csrf'], 't'.repeat(43));
  assert.deepEqual(JSON.parse(post.body), { session: 'sf-plan-x', query: 'pi extension api' });
  assert.match(textOf(panel.node), /Erlaubt\. Der Host sendet nur diese Anfrage/);
  assert.equal(findAll(panel.node, (node) => node.tag === 'button').length, 0, 'a decided request leaves the panel');
});

test('the panel does not repaint while the pointer is over it', async () => {
  let waiting = [{ id: 'e'.repeat(32), session: 's', query: 'first', expires_in_s: 60 }];
  const panel = createApprovalPanel({ fetch: async () => ({ status: 200, json: async () => ({ requests: waiting }) }), setInterval: () => 1, clearInterval: () => {} });
  await panel.read();
  const before = panel.node.children[0];
  panel.node.listeners.pointerenter[0]();
  waiting = [{ id: 'f'.repeat(32), session: 's', query: 'decoy', expires_in_s: 60 }, ...waiting];
  await panel.read();
  assert.equal(panel.node.children[0], before, 'the cards stay where they were');
  panel.node.listeners.pointerleave[0]();
  await panel.read();
  assert.match(textOf(panel.node), /decoy/);
});

test('the panel ignores malformed rows and shows nothing when no search waits', async () => {
  assert.deepEqual(approvalRows({ requests: [{ id: 'x', session: 's', query: 'q' }, null, { id: 'd'.repeat(32), session: 's' }] }), []);
  const panel = createApprovalPanel({ fetch: async () => ({ status: 200, json: async () => ({ requests: [] }) }), setInterval: () => 1, clearInterval: () => {} });
  await panel.read();
  assert.equal(panel.node.children.length, 0);
});

// ---- Wartet cards (console-chat-first-stage-2 TASK-CST-001) --------------------------------------

const { createSearchFeed } = await import('../web/pi-search-approvals.js');
const consoleWith = (answer) => {
  const posts = [];
  let waiting = [{ id: 'b'.repeat(32), session: 'sf-planner-pi-1', query: 'pi extension api', expires_in_s: 60 }];
  const fetchFn = async (url, init = {}) => {
    if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't'.repeat(43) }) };
    if (url === '/api/v1/pi-search') return { status: 200, json: async () => ({ requests: waiting }) };
    posts.push({ url, method: init.method, body: init.body });
    const reply = answer(url);
    if (reply.status === 200) waiting = [];
    return { status: reply.status, json: async () => reply.body };
  };
  return { posts, fetchFn };
};
const buttonNamed = (node, label) => findAll(node, (n) => n.tag === 'button' && textOf(n) === label)[0];

test('Freigeben posts exactly the displayed session and query, and Ablehnen posts {} only after its confirmation', async () => {
  for (const [label, verb] of [['Freigeben', 'approve'], ['Ablehnen…', 'decline']]) {
    const side = consoleWith(() => ({ status: 200, body: { decision: verb } }));
    const asked = [];
    let consent = false;
    const panel = createApprovalPanel({ feed: createSearchFeed({ fetch: side.fetchFn, setInterval: () => 1, clearInterval: () => {} }),
      confirm: (text) => { asked.push(text); return consent; } });
    await panel.read();
    if (verb === 'decline') {
      await buttonNamed(panel.node, label).listeners.click[0]();
      assert.equal(side.posts.length, 0, 'a cancelled confirmation posts nothing');
      assert.match(asked[0], /„pi extension api“/, 'the confirmation names the query');
      consent = true;
    }
    await buttonNamed(panel.node, label).listeners.click[0]();
    assert.deepEqual(side.posts, [{ url: `/api/v1/planner/pi-search/${'b'.repeat(32)}/${verb}`, method: 'POST',
      body: verb === 'approve' ? JSON.stringify({ session: 'sf-planner-pi-1', query: 'pi extension api' }) : '{}' }]);
    if (verb === 'approve') assert.deepEqual(asked, [], 'Freigeben asks nothing more');
  }
});

test('an owner_required refusal is shown and the request stays undecided', async () => {
  const side = consoleWith(() => ({ status: 403, body: { error: { code: 'owner_required', message: 'Only an enrolled owner device decides a search' } } }));
  const feed = createSearchFeed({ fetch: side.fetchFn, setInterval: () => 1, clearInterval: () => {} });
  const panel = createApprovalPanel({ feed, confirm: () => true });
  await panel.read();
  await buttonNamed(panel.node, 'Freigeben').listeners.click[0]();
  assert.match(textOf(panel.node), /Nicht gesendet: Only an enrolled owner device decides a search/);
  assert.equal(feed.count(), 1, 'the request still waits');
  assert.ok(buttonNamed(panel.node, 'Freigeben'), 'and can still be decided');
});

test('the shared feed reads at the attention pace, and every three seconds only while held', () => {
  const timers = [];
  const feed = createSearchFeed({ fetch: async () => ({ status: 200, json: async () => ({ requests: [] }) }),
    setInterval: (fn, ms) => (timers.push(ms), timers.length), clearInterval: () => {} });
  feed.start();
  const release = feed.hold();
  release();
  release();
  assert.deepEqual(timers, [30000, 3000, 30000]);
});
