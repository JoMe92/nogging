// TASK-ARD-004: exercise the handlers after login, without opening a listening socket.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { csrfToken } from '../server/csrf.js';
import { createOwners } from '../server/planner/owner.js';
import { openPlannerState } from '../server/planner/store.js';
import { ownerCookieHeader } from '../server/routes/planner.js';
import send from '../server/routes/chat-send.js';
import control, { agentReady } from '../server/routes/session-control.js';
import csrf from '../server/routes/csrf.js';
import unread from '../server/routes/chat-unread.js';
import { chatReads } from '../server/routes/chat.js';

async function request(route, deps, overrides = {}) {
  const replies = [];
  await route.handle({
    deps,
    session: { id: 'logged-in' },
    req: { headers: {} },
    ...overrides,
    sendJson(status, body, headers = {}) {
      replies.push({ status, body, headers });
    },
  });
  assert.equal(replies.length, 1, 'the handler must answer exactly once');
  return replies[0];
}

function refused(reply, status, code) {
  assert.equal(reply.status, status);
  assert.equal(reply.body.error.code, code);
  assert.equal('data' in reply.body, false);
}

test('CSRF issues no token without a secret source', async () => {
  const reply = await request(csrf, {});
  refused(reply, 503, 'actions_unavailable');
  assert.equal('token' in reply.body, false);
});

test('CSRF also refuses when the current secret is missing', async () => {
  let reads = 0;
  const secrets = {
    current() {
      reads++;
      return null;
    },
  };
  const reply = await request(csrf, { secrets });
  assert.equal(reads, 1);
  refused(reply, 503, 'actions_unavailable');
  assert.equal('token' in reply.body, false);
});

// Reserve all but one transcript slot. A leak now blocks the very next read,
// and a double release would let a second caller in alongside it.
function reserveOtherReads(t) {
  let held = 0;
  t.after(() => {
    while (held > 0) {
      chatReads.release();
      held--;
    }
  });
  while (chatReads.take()) held++;
  assert.ok(held > 0);
  chatReads.release();
  held--;
}

test('unread without a source reports unavailable and leaves capacity untouched', async (t) => {
  reserveOtherReads(t);
  refused(await request(unread, {}), 503, 'unavailable');
  assert.ok(chatReads.take(), 'the last slot is still available');
  try {
    assert.equal(chatReads.take(), false, 'no extra slot was released');
  } finally {
    chatReads.release();
  }
});

test('a synchronous unread failure is sanitised and frees both the slot and the shared read', async (t) => {
  reserveOtherReads(t);
  const calls = [];
  const data = { conversations: [] };
  const nogg = {
    call(verb, args) {
      calls.push([verb, args]);
      if (calls.length === 1) throw new Error('private source detail');
      return Promise.resolve(data);
    },
  };

  const failed = await request(unread, { nogg });
  refused(failed, 503, 'source_error');
  assert.equal(failed.headers['Cache-Control'], 'no-store');
  assert.doesNotMatch(JSON.stringify(failed.body), /private source detail/);
  assert.deepEqual(calls, [['chat-unread', []]], 'no implicit retry');

  const retry = await request(unread, { nogg });
  assert.equal(retry.status, 200);
  assert.deepEqual(retry.body, { data });
  assert.deepEqual(calls, [
    ['chat-unread', []],
    ['chat-unread', []],
  ]);
});

const start = '/api/v1/planner/actions/session.start';
for (const [route, path, code] of [
  [send, '/api/v1/planner/chat-send/nogg-orchestrator-demo', 'send_unavailable'],
  [control, start, 'actions_unavailable'],
  [control, '/api/v1/planner/actions/session.stop', 'actions_unavailable'],
]) {
  for (const stateDir of [undefined, '']) {
    const condition = stateDir === undefined ? 'missing' : 'empty';
    test(`${path} refuses a ${condition} state directory before checking ownership`, async () => {
      const calls = [];
      const deps = {
        stateDir,
        secrets: { current: () => calls.push('owner CSRF check') },
        chatSender: {
          existing: () => calls.push('lookup'),
          send: () => calls.push('send'),
        },
        actions: { submit: () => calls.push('submit') },
        capabilitiesSource: { current: () => calls.push('capabilities') },
      };
      const params = route.match(path);
      assert.ok(params);
      const reply = await request(route, deps, { params });
      refused(reply, 503, code);
      assert.equal(reply.headers['Cache-Control'], 'no-store');
      assert.deepEqual(calls, []);
    });
  }
}

test('a rejected capability refresh cannot reuse a previously ready runtime', async () => {
  const ready = { data: { agents: [{ agent: 'claude', error: null }] } };
  let reads = 0;
  const capabilitiesSource = {
    snapshot: () => ready,
    async current() {
      if (++reads === 1) return ready;
      throw new Error('refresh failed');
    },
  };
  const deps = { capabilitiesSource };
  assert.equal(await agentReady(deps, 'claude'), true);
  assert.equal(await agentReady(deps, 'claude'), false);
  assert.equal(reads, 2);
});

test('an enrolled start stops before routing or submission when capabilities throw synchronously', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'route-unavailable-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const owners = createOwners(openPlannerState({ root, stateDir }));
  const device = await owners.enrol('Phone');
  const secret = Buffer.alloc(32, 9);
  const host = '127.0.0.1:7480';
  const headers = {
    host,
    origin: `http://${host}`,
    cookie: ownerCookieHeader(7480, device.key).split(';')[0],
    'x-nogg-csrf': csrfToken(secret, 'logged-in'),
  };
  const calls = [];
  const deps = {
    root,
    stateDir,
    secrets: { current: () => secret },
    capabilitiesSource: {
      current() {
        calls.push('capabilities');
        throw new Error('private capability detail');
      },
    },
    routingReader: { current: () => calls.push('routing') },
    actions: { submit: () => calls.push('submit') },
  };
  const body = Buffer.from(JSON.stringify({
    idempotency_key: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d',
    agent: 'claude',
    tier: 'standard',
    text: 'Plan a change',
    confirmed: true,
  }));
  const reply = await request(control, deps, {
    req: { headers },
    params: control.match(start),
    body,
    secureCookie: false,
  });
  refused(reply, 409, 'agent_not_ready');
  assert.equal(reply.headers['Cache-Control'], 'no-store');
  assert.doesNotMatch(JSON.stringify(reply.body), /private capability detail/);
  assert.deepEqual(calls, ['capabilities']);
});
