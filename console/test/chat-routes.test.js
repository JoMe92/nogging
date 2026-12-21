// TASK-AKE-001: the chat addresses match the encodeURIComponent form each call site built before.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_DIR, send } from './helpers/root.js';
import { chatEventsPath, chatHistoryPath, chatMessagePath, chatPageHash, chatReadPath, chatSendPath } from '../web/chat-routes.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import chatRoute from '../server/routes/chat.js';

const NAMES = ['sf-lead-a', 'a/b', 'a?b', 'a#b', 'a%b', 'a b', 'Ärger', 'x/?#% ü'];

test('every name encodes byte for byte as before', () => {
  for (const name of NAMES) {
    const e = encodeURIComponent(name);
    assert.equal(chatReadPath(name), '/api/v1/chat/' + e);
    assert.equal(chatSendPath(name), '/api/v1/planner/chat-send/' + e);
    assert.equal(chatPageHash(name), '#/chat/' + e);
  }
  assert.equal(chatReadPath('a/b?c'), '/api/v1/chat/a%2Fb%3Fc');
});

test('cursor and before bounds encode with their exact suffixes', () => {
  for (const name of NAMES) {
    for (const cursor of [0, 42, '7', 'a b/#']) {
      const e = encodeURIComponent(name);
      assert.equal(chatEventsPath(name, cursor), '/api/v1/chat/' + e + '/events?cursor=' + encodeURIComponent(String(cursor)));
      assert.equal(chatHistoryPath(name, cursor), '/api/v1/chat/' + e + '/history?before=' + encodeURIComponent(String(cursor)));
    }
  }
  assert.equal(chatEventsPath('s', 12), '/api/v1/chat/s/events?cursor=12');
  assert.equal(chatHistoryPath('s', 3), '/api/v1/chat/s/history?before=3');
  assert.equal(chatMessagePath('s', 9), '/api/v1/chat/s/message?cursor=9');
  assert.equal(chatMessagePath('a b', 'x/#'), '/api/v1/chat/a%20b/message?cursor=x%2F%23');
});

// --- TASK-HS4-002: the one message read whole ---------------------------------------------------
const assets = loadAssets(`${CONSOLE_DIR}/web`);
const servers = [];
after(async () => { await Promise.all(servers.map((s) => s.close())); });

async function serverFor({ authorized, call }) {
  const session = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets,
    ...(authorized ? { sessionCheck: session } : {}), deps: { nogg: { call } } });
  const bound = await server.listen();
  servers.push(server);
  return { port: bound.port, headers: { Host: `127.0.0.1:${bound.port}` } };
}

test('the message route matches its own suffix only', () => {
  assert.deepEqual(chatRoute.match('/api/v1/chat/sf-lead-x/message'), { name: 'sf-lead-x', events: false, message: true });
  assert.equal(chatRoute.match('/api/v1/chat/sf-lead-x/message/x'), null);
});

test('the message read calls only nogg api chat --message, no-store, and refuses bad cursors', async () => {
  const calls = [];
  const answer = { identity: { session: 'sf-lead-x', agent: 'claude', role: 'lead', conversation: 'c' },
    message: { cursor: 500, sender: 'agent', text: 'whole' } };
  const endpoint = await serverFor({ authorized: true, call: async (verb, args) => { calls.push([verb, args]); return answer; } });
  const ok = await send({ ...endpoint, path: '/api/v1/chat/sf-lead-x/message?cursor=500' });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['cache-control'], 'no-store');
  assert.deepEqual(JSON.parse(ok.body).data, answer);
  for (const query of ['', '?cursor=-1', '?cursor=01', '?cursor=1&cursor=2', '?cursor=99999999999999999', '?before=5']) {
    const refused = await send({ ...endpoint, path: '/api/v1/chat/sf-lead-x/message' + query });
    assert.equal(refused.status, 400, query);
    assert.equal(JSON.parse(refused.body).error.code, 'bad_cursor');
  }
  assert.deepEqual(calls, [['chat', ['sf-lead-x', '--message', '500']]]);
});

test('a missing message is 404 message_missing with no source text', async () => {
  const endpoint = await serverFor({ authorized: true, call: async () => {
    throw Object.assign(new Error('private source detail'), { code: 'message_missing' });
  } });
  const missing = await send({ ...endpoint, path: '/api/v1/chat/sf-lead-x/message?cursor=7' });
  assert.equal(missing.status, 404);
  assert.equal(JSON.parse(missing.body).error.code, 'message_missing');
  assert.doesNotMatch(missing.body, /private source detail/);
});

test('the message read needs the login', async () => {
  let calls = 0;
  const endpoint = await serverFor({ authorized: false, call: async () => { calls += 1; return {}; } });
  const refused = await send({ ...endpoint, path: '/api/v1/chat/sf-lead-x/message?cursor=7' });
  assert.equal(refused.status, 401);
  assert.equal(calls, 0);
});

test('the module imports nothing', () => {
  const src = readFileSync(join(CONSOLE_DIR, 'web', 'chat-routes.js'), 'utf8');
  assert.doesNotMatch(src, /^\s*import\b/m);
});

test('the view and the landing build no chat read address by hand', () => {
  for (const file of ['web/views/chat.js', 'web/chat-landing.js']) {
    const text = readFileSync(join(CONSOLE_DIR, file), 'utf8');
    assert.match(text, /from '\.\.?\/chat-routes\.js'/);
    assert.doesNotMatch(text, /'\/api\/v1\/chat\/' \+/);
  }
});

test('the page address and the send path are built only through chat-routes', () => {
  for (const file of ['web/chat-choices.js', 'web/chat-landing.js', 'web/chat-reply.js']) {
    const text = readFileSync(join(CONSOLE_DIR, file), 'utf8');
    assert.match(text, /from '\.\/chat-routes\.js'/);
    assert.doesNotMatch(text, /'#\/chat\/' \+|'\/api\/v1\/planner\/chat-send\/' \+/);
  }
});

test('TASK-HS4-003: the chat view reads a whole message only through chatMessagePath', () => {
  const text = readFileSync(join(CONSOLE_DIR, 'web', 'views', 'chat.js'), 'utf8');
  assert.match(text, /getJson\(chatMessagePath\(name, cursor\)\)/);
  assert.doesNotMatch(text, /\/message\?cursor=/);
});
