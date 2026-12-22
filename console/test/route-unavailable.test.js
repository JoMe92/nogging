// TASK-ARD-004: exercise the handlers after login, without opening a listening socket.
import assert from 'node:assert/strict';
import test from 'node:test';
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
