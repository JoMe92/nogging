// TASK-TKT-003: the browser side of an action, pure: it asks first, posts once with a fresh
// idempotency key and the CSRF token, and follows the action until it ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmationText, runAction } from '../web/actions.js';

function fakeBrowser({ confirmed = true, answers = [] } = {}) {
  const requests = [];
  const queue = [...answers];
  return {
    requests,
    deps: {
      confirm: (text) => {
        requests.push({ confirm: text });
        return confirmed;
      },
      randomUUID: () => 'AAAAAAAA-2222-4333-8444-555555555555',
      wait: async () => {},
      fetch: async (url, init = {}) => {
        requests.push({ url, ...init });
        const [status, body] = queue.shift();
        return { status, json: async () => body };
      },
    },
  };
}

const running = { id: 'a'.repeat(32), state: 'running' };

test('nothing is sent before the Product Owner confirms', async () => {
  const browser = fakeBrowser({ confirmed: false });
  const outcome = await runAction({ name: 'ticket.plan', ticket: 'SPEC-ab12', title: 'Hand to planner', lines: ['Role: planner'] }, browser.deps);
  assert.deepEqual(outcome, { state: 'cancelled' });
  assert.equal(browser.requests.length, 1);
  assert.match(browser.requests[0].confirm, /^Hand to planner\n\nRole: planner\n\nJetzt starten\?$/);
});

test('an action is posted once with the token and a fresh key, then followed to its end', async () => {
  const progress = [];
  const browser = fakeBrowser({ answers: [
    [200, { token: 't'.repeat(43) }],
    [202, { action: running }],
    [200, { action: running }],
    [200, { action: { ...running, state: 'done', launched: ['sf-plan-x'] } }],
  ] });
  const outcome = await runAction({ name: 'ticket.release', ticket: 'SPEC-ab12', planCommit: 'abc1234', title: 'Release', lines: [] },
    { ...browser.deps, onProgress: (a) => progress.push(a.state) });
  assert.equal(outcome.state, 'done');
  assert.deepEqual(progress, ['running', 'running', 'done']);
  const post = browser.requests.find((r) => r.method === 'POST');
  assert.equal(post.url, '/api/v1/actions/ticket.release');
  assert.equal(post.headers['X-Nogg-Csrf'], 't'.repeat(43));
  assert.deepEqual(JSON.parse(post.body), { ticket: 'SPEC-ab12', idempotency_key: 'aaaaaaaa-2222-4333-8444-555555555555', plan_commit: 'abc1234' });
  assert.equal(browser.requests.filter((r) => r.method === 'POST').length, 1);
});

test('a refusal is reported with its code', async () => {
  const browser = fakeBrowser({ answers: [[200, { token: 't'.repeat(43) }], [429, { error: { code: 'ticket_busy', message: 'busy' } }]] });
  assert.deepEqual(await runAction({ name: 'ticket.plan', ticket: 'SPEC-ab12', title: 'x', lines: [] }, browser.deps),
    { state: 'error', code: 'ticket_busy', message: 'busy' });
});

test('the confirmation skips empty lines', () => {
  assert.equal(confirmationText('T', ['a', '', null, 'b']), 'T\n\na\nb\n\nJetzt starten?');
  assert.equal(confirmationText('T', ['a'], undefined, 'en'), 'T\n\na\n\nStart it now?');
});

// architecture-improvements-5 Decision 4: an action never throws and always ends visibly.
function droppingBrowser(answers) {
  const browser = fakeBrowser({ answers: [] });
  const queue = [...answers];
  browser.deps.fetch = async (url, init = {}) => {
    browser.requests.push({ url, ...init });
    const next = queue.shift();
    if (next === 'drop') throw new TypeError('Failed to fetch');
    return { status: next[0], json: async () => next[1] };
  };
  return browser;
}

test('a failed token request resolves to a network error', async () => {
  const browser = droppingBrowser(['drop']);
  const outcome = await runAction({ name: 'ticket.plan', ticket: 'SPEC-ab12', title: 'x', lines: [] }, browser.deps);
  assert.equal(outcome.state, 'error');
  assert.equal(outcome.code, 'network');
  assert.ok(outcome.message.length > 0);
});

test('a failed POST resolves to a network error and a retry with the key sends the same key', async () => {
  const browser = droppingBrowser([[200, { token: 't'.repeat(43) }], 'drop', [200, { token: 't'.repeat(43) }], 'drop']);
  let n = 0;
  browser.deps.randomUUID = () => `aaaaaaaa-2222-4333-8444-55555555555${n++}`;
  const key = browser.deps.randomUUID();
  for (let i = 0; i < 2; i += 1) {
    const outcome = await runAction({ name: 'ticket.create', fields: { title: 't' }, key, confirm: false }, browser.deps);
    assert.equal(outcome.code, 'network');
  }
  const keys = browser.requests.filter((r) => r.method === 'POST').map((r) => JSON.parse(r.body).idempotency_key);
  assert.deepEqual(keys, [key, key]);
});

test('one failed status read is retried with the same action id and ends done', async () => {
  const browser = droppingBrowser([[200, { token: 't'.repeat(43) }], [202, { action: running }], 'drop',
    [200, { action: { ...running, state: 'done' } }]]);
  const outcome = await runAction({ name: 'ticket.plan', ticket: 'SPEC-ab12', title: 'x', lines: [] }, browser.deps);
  assert.equal(outcome.state, 'done');
  const reads = browser.requests.filter((r) => r.url?.startsWith('/api/v1/actions/') && !r.method).map((r) => r.url);
  assert.deepEqual(reads, [`/api/v1/actions/${running.id}`, `/api/v1/actions/${running.id}`]);
});

test('three failed status reads end as unknown, naming the ticket', async () => {
  const browser = droppingBrowser([[200, { token: 't'.repeat(43) }], [202, { action: running }], 'drop', [503, {}], 'drop', [200, {}]]);
  const outcome = await runAction({ name: 'ticket.plan', ticket: 'SPEC-ab12', title: 'x', lines: [] }, browser.deps);
  assert.equal(outcome.state, 'error');
  assert.equal(outcome.code, 'unknown');
  assert.match(outcome.message, /SPEC-ab12/);
  assert.equal(browser.requests.length, 6);
});

// TASK-CST-002: pin today's review action requests byte for byte (endpoint and body), written against
// the code before the review card, so a card that reuses them cannot drift.
test('TASK-CST-002: the accept and reject requests stay byte for byte', async () => {
  const { rejectThenSendBack } = await import('../web/ticket-sendback.js');
  const KEY = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
  const posts = [];
  const deps = {
    confirm: () => true, randomUUID: () => KEY, wait: async () => {},
    fetch: async (url, init) => {
      if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posts.push([url, init.method, init.headers['Content-Type'], init.body]);
      return { status: 202, json: async () => ({ action: { id: 'a'.repeat(32), state: 'done' } }) };
    },
  };
  await runAction({ name: 'ticket.accept', ticket: 'SPEC-a1', fields: {}, title: 't', lines: [] }, deps);
  await runAction({ name: 'ticket.reject', ticket: 'SPEC-a1', fields: { note: 'Nein' }, key: KEY, title: 't', lines: [] }, deps);
  await rejectThenSendBack({ ticket: 'SPEC-a1', note: 'Nein', destination: 'later', key: KEY, confirmation: { title: 't', lines: [] } }, deps, runAction);
  assert.deepEqual(posts, [
    ['/api/v1/actions/ticket.accept', 'POST', 'application/json', `{"ticket":"SPEC-a1","idempotency_key":"${KEY}"}`],
    ['/api/v1/actions/ticket.reject', 'POST', 'application/json', `{"note":"Nein","ticket":"SPEC-a1","idempotency_key":"${KEY}"}`],
    ['/api/v1/actions/ticket.reject', 'POST', 'application/json', `{"note":"Nein","return_path":"later","ticket":"SPEC-a1","idempotency_key":"${KEY}"}`],
  ]);
});

// TASK-CFT-004: the segmented ticket page moves the start actions, never their requests. A literal
// pin of hand to planner, release, both send-backs, accept and reject, method, path and body bytes.
test('TASK-CFT-004: each ticket action posts the former method, path and body bytes', async () => {
  const KEY = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
  const posts = [];
  const confirms = [];
  const deps = {
    confirm: (text) => { confirms.push(text); return true; }, randomUUID: () => KEY, wait: async () => {},
    fetch: async (url, init) => {
      if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posts.push([url, init.method, init.body]);
      return { status: 202, json: async () => ({ action: { id: 'a'.repeat(32), state: 'done' } }) };
    },
  };
  await runAction({ name: 'ticket.plan', ticket: 'SPEC-a1', title: 'Plan', lines: [] }, deps);
  await runAction({ name: 'ticket.release', ticket: 'SPEC-a1', planCommit: 'abc1234', fields: { tasks: ['TASK-A-001'] }, title: 'Release', lines: [] }, deps);
  await runAction({ name: 'ticket.plan', ticket: 'SPEC-a1', key: KEY, title: 'Back', lines: [] }, deps);
  await runAction({ name: 'ticket.rework', ticket: 'SPEC-a1', key: KEY, title: 'Back', lines: [] }, deps);
  await runAction({ name: 'ticket.accept', ticket: 'SPEC-a1', fields: {}, title: 't', lines: [] }, deps);
  await runAction({ name: 'ticket.reject', ticket: 'SPEC-a1', fields: { note: 'Nein' }, key: KEY, title: 't', lines: [] }, deps);
  assert.deepEqual(posts, [
    ['/api/v1/actions/ticket.plan', 'POST', (`{"ticket":"SPEC-a1","idempotency_key":"${KEY}"}`)],
    ['/api/v1/actions/ticket.release', 'POST', (`{"tasks":["TASK-A-001"],"ticket":"SPEC-a1","idempotency_key":"${KEY}","plan_commit":"abc1234"}`)],
    ['/api/v1/actions/ticket.plan', 'POST', (`{"ticket":"SPEC-a1","idempotency_key":"${KEY}"}`)],
    ['/api/v1/actions/ticket.rework', 'POST', (`{"ticket":"SPEC-a1","idempotency_key":"${KEY}"}`)],
    ['/api/v1/actions/ticket.accept', 'POST', (`{"ticket":"SPEC-a1","idempotency_key":"${KEY}"}`)],
    ['/api/v1/actions/ticket.reject', 'POST', (`{"note":"Nein","ticket":"SPEC-a1","idempotency_key":"${KEY}"}`)],
  ]);
  assert.equal(confirms.length, 6, 'every action confirms before it posts');
});

// TASK-CIM-005: an owner action posts on its planner path; the polling stays on /api/v1/actions/<id>.
test('an action with a path posts there once and is polled as any other', async () => {
  const browser = fakeBrowser({ answers: [
    [200, { token: 't'.repeat(43) }],
    [202, { action: running }],
    [200, { action: { ...running, state: 'done', result: { session: 's' } } }],
  ] });
  const outcome = await runAction({ name: 'session.stop', path: '/api/v1/planner/actions/session.stop',
    fields: { session: 's', instance: '2026-12-20T11:59:00Z', confirmed: true }, title: 'Stop', lines: [] }, browser.deps);
  assert.equal(outcome.state, 'done');
  const urls = browser.requests.filter((r) => r.url).map((r) => `${r.method ?? 'GET'} ${r.url}`);
  assert.deepEqual(urls, ['GET /api/v1/csrf', 'POST /api/v1/planner/actions/session.stop', `GET /api/v1/actions/${'a'.repeat(32)}`]);
});
