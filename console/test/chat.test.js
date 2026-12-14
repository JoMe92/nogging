// TASK-CCH-002: authenticated chat reads use only the versioned read-only nogg API.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import chatRoute from '../server/routes/chat.js';
import { chatAtBottom, chatCursorKey, createChatPanel, readChatCursor, safeChatText, writeChatCursor } from '../web/chat.js';
import { FakeNode, findAll, textOf } from './helpers/fake-dom.js';
import { getView, parseRoute } from '../web/router.js';
import { CONSOLE_DIR, send } from './helpers/root.js';
import '../web/views/chat.js';

const assets = loadAssets(`${CONSOLE_DIR}/web`);
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const servers = [];
after(async () => { for (const server of servers) await server.close(); });

test('chat route and Console cursor stay scoped to the session identity', () => {
  const identity = { session: 'nogg-orchestrator-codex', agent: 'codex', conversation: 'thread-1' };
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.deepEqual(parseRoute('#/'), { view: 'chat', params: { default: '1' } });
  assert.deepEqual(parseRoute('#/chat'), { view: 'chat', params: { default: '1' } });
  assert.equal(parseRoute('#/chat/nogg-orchestrator-codex').view, 'chat');
  assert.equal(parseRoute('#/chat/%2e%2e').view, 'not-found');
  assert.equal(chatCursorKey(identity), 'nogging-console-chat:v1:nogg-orchestrator-codex:codex:thread-1');
  assert.equal(readChatCursor(storage, identity), null);
  assert.equal(writeChatCursor(storage, identity, 42), true);
  assert.equal(readChatCursor(storage, identity), 42);
  assert.notEqual(chatCursorKey(identity), chatCursorKey({ ...identity, conversation: 'thread-2' }));
  assert.equal(safeChatText('\u061c\u200b\u200c\u200d\u2028\u2029\ufeff<b>literal</b>\u0000\u202e'), '<b>literal</b>');
});

test('root Chat shows a safe empty selection when no recorded orchestrator conversation exists', async () => {
  const view = getView('chat');
  const oldFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (path) => {
    calls.push(path);
    return { ok: true, json: async () => ({ data: { groups: { orchestrator: [] } } }) };
  };
  const container = new FakeNode('main');
  try {
    view.render(container, { default: '1' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(textOf(container), /Kein aufgezeichnetes Gespräch verfügbar/);
    assert.match(textOf(container), /startet keine Sitzung/);
    assert.deepEqual(calls, ['/api/v1/sessions'], 'empty selection does not call chat or start an agent');
  } finally {
    view.leave();
    globalThis.fetch = oldFetch;
  }
});

test('root Chat reports a session-list failure without probing guessed conversation names', async () => {
  const view = getView('chat');
  const oldFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (path) => { calls.push(path); throw new Error('offline'); };
  const container = new FakeNode('main');
  try {
    view.render(container, { default: '1' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(textOf(container), /Sitzungsliste konnte nicht gelesen werden/);
    assert.match(textOf(container), /startet keine Sitzung/);
    assert.deepEqual(calls, ['/api/v1/sessions']);
  } finally {
    view.leave();
    globalThis.fetch = oldFetch;
  }
});

test('stored cursors outside the transcript window preserve unread state but poll from the server cursor', () => {
  const identity = { session: 's', agent: 'claude', conversation: 'c' };
  const belowFloor = createChatPanel({ identity, readCursor: 10 });
  const snapshot = { first: { cursor: 50, sender: 'owner', text: 'first' },
    latest: { cursor: 100, sender: 'agent', text: 'latest' },
    messages: [{ cursor: 50, sender: 'owner', text: 'first' }, { cursor: 100, sender: 'agent', text: 'latest' }],
    cursor: 100, floor: 50 };
  belowFloor.apply(snapshot);
  assert.equal(belowFloor.cursor, 10, 'the stored read cursor still marks retained messages unread');
  assert.equal(belowFloor.requestCursor, 100, 'the event request starts at the snapshot cursor');
  belowFloor.apply({ ...snapshot, reset: true, cursor: 110, latest: { cursor: 110, sender: 'agent', text: 'new' },
    messages: [...snapshot.messages, { cursor: 110, sender: 'agent', text: 'new' }] });
  assert.equal(belowFloor.cursor, 10);
  assert.equal(belowFloor.requestCursor, 110, 'a reset snapshot advances the transport cursor');

  const aboveCurrent = createChatPanel({ identity, readCursor: 200 });
  aboveCurrent.apply(snapshot);
  assert.equal(aboveCurrent.cursor, 100, 'a stored cursor ahead of the transcript is clamped');
  assert.equal(aboveCurrent.requestCursor, 100, 'polling starts from the current transcript cursor');
});

test('the component renders sender, first and latest text, with inert unread markers', () => {
  const identity = { session: 's', agent: 'claude', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 10, isPhone: () => false });
  panel.apply({ identity, first: { cursor: 10, sender: 'owner', text: 'first <img src=x>' },
    latest: { cursor: 20, sender: 'agent', text: 'latest' },
    messages: [{ cursor: 10, sender: 'owner', text: 'first <img src=x>' }, { cursor: 20, sender: 'agent', text: 'latest' }],
    cursor: 20, floor: 10 });
  const content = textOf(panel.node);
  assert.match(content, /Erste Nachricht/);
  assert.match(content, /Neueste Nachricht/);
  assert.match(content, /Du/);
  assert.match(content, /Claude/);
  assert.match(content, /first <img src=x>/);
  assert.match(content, /1 ungelesene Nachricht/);
  assert.equal(findAll(panel.node, (node) => node.tag === 'li' && node.className.includes('chat-unread-marker')).length, 1);
  assert.equal(findAll(panel.node, (node) => node.tag === 'img').length, 0);
  assert.equal(chatAtBottom({ scrollTop: 96, clientHeight: 100, scrollHeight: 200 }), false);
  assert.ok(panel.node instanceof FakeNode);
});

test('phone follows smoothly only when already at the bottom; a reader above the end stays put', () => {
  const identity = { session: 's', agent: 'codex', conversation: 'c' };
  const atTop = createChatPanel({ identity, readCursor: 10, isPhone: () => true });
  atTop.apply({ messages: [{ cursor: 10, sender: 'owner', text: 'one' }], first: { cursor: 10, sender: 'owner', text: 'one' }, cursor: 10 });
  atTop.pane.clientHeight = 100;
  atTop.pane.scrollHeight = 600;
  atTop.pane.scrollTop = 90;
  atTop.apply({ messages: [{ cursor: 20, sender: 'agent', text: 'two' }], cursor: 20 });
  assert.equal(atTop.pane.scrollTop, 90);
  assert.equal(atTop.cursor, 10);
  assert.match(textOf(atTop.node), /1 ungelesene Nachricht/);

  const followed = createChatPanel({ identity, readCursor: 10, isPhone: () => true });
  followed.apply({ messages: [{ cursor: 10, sender: 'owner', text: 'one' }], first: { cursor: 10, sender: 'owner', text: 'one' }, cursor: 10 });
  followed.pane.clientHeight = 100;
  followed.pane.scrollHeight = 600;
  followed.pane.scrollTop = 500;
  const scrolls = [];
  followed.pane.scrollTo = (value) => scrolls.push(value);
  followed.apply({ messages: [{ cursor: 20, sender: 'agent', text: 'two' }], cursor: 20 });
  assert.deepEqual(scrolls, [{ top: 600, behavior: 'smooth' }]);
  assert.equal(followed.cursor, 20);
});

test('desktop updates preserve the reader position and leave unread state visible', () => {
  const panel = createChatPanel({ identity: { session: 's', agent: 'claude', conversation: 'c' }, readCursor: 10, isPhone: () => false });
  panel.apply({ messages: [{ cursor: 10, sender: 'owner', text: 'one' }], first: { cursor: 10, sender: 'owner', text: 'one' }, cursor: 10 });
  panel.pane.clientHeight = 100;
  panel.pane.scrollHeight = 600;
  panel.pane.scrollTop = 500;
  let followed = false;
  panel.pane.scrollTo = () => { followed = true; };
  panel.apply({ messages: [{ cursor: 20, sender: 'agent', text: 'two' }], cursor: 20 });
  assert.equal(panel.pane.scrollTop, 500);
  assert.equal(followed, false);
  assert.equal(panel.cursor, 10);
  assert.match(textOf(panel.node), /1 ungelesene Nachricht/);
});

test('the transcript route is authenticated and read-only', () => {
  assert.equal(chatRoute.auth, true);
  assert.deepEqual(chatRoute.methods, ['GET']);
  assert.deepEqual(chatRoute.match('/api/v1/chat/nogg-orchestrator-claude'), {
    name: 'nogg-orchestrator-claude', events: false,
  });
  assert.deepEqual(chatRoute.match('/api/v1/chat/nogg-orchestrator-codex/events'), {
    name: 'nogg-orchestrator-codex', events: true,
  });
  for (const path of ['/api/v1/chat/../x', '/api/v1/chat/a/b/c', '/api/v1/chat/-bad', '/api/v1/chat/x/send']) {
    assert.equal(chatRoute.match(path), null, path);
  }
});

async function serverFor({ authorized, call }) {
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets,
    ...(authorized ? { sessionCheck: fixedSession } : {}), deps: { nogg: { call } } });
  const bound = await server.listen();
  servers.push(server);
  return { port: bound.port, headers: { Host: `127.0.0.1:${bound.port}` } };
}

test('unauthenticated transcript reads are rejected before nogg is called', async () => {
  let calls = 0;
  const endpoint = await serverFor({ authorized: false, call: async () => { calls += 1; return {}; } });
  const response = await send({ ...endpoint, path: '/api/v1/chat/nogg-orchestrator-claude' });
  assert.equal(response.status, 401);
  assert.equal(calls, 0);
});

test('snapshot and resumable event reads for Claude and Codex call only nogg api chat', async () => {
  for (const agent of ['claude', 'codex']) {
    const calls = [];
    const answer = { identity: { session: `nogg-orchestrator-${agent}`, agent, conversation: `${agent}-id` },
      first: { cursor: 10, sender: 'owner', text: 'first <b>text</b>' },
      latest: { cursor: 20, sender: 'agent', text: 'latest' }, messages: [{ cursor: 10, sender: 'owner', text: 'first <b>text</b>' },
        { cursor: 20, sender: 'agent', text: 'latest' }], cursor: 20, floor: 10, truncated: false };
    const endpoint = await serverFor({ authorized: true, call: async (verb, args) => { calls.push([verb, args]); return answer; } });
    const snapshot = await send({ ...endpoint, path: `/api/v1/chat/nogg-orchestrator-${agent}` });
    assert.equal(snapshot.status, 200);
    assert.deepEqual(JSON.parse(snapshot.body).data, answer);
    const gapAnswer = { reset: false, identity: answer.identity, messages: [answer.latest], cursor: 20, floor: 10 };
    const gapEndpoint = await serverFor({ authorized: true, call: async (verb, args) => { calls.push([verb, args]); return gapAnswer; } });
    const gap = await send({ ...gapEndpoint, path: `/api/v1/chat/nogg-orchestrator-${agent}/events?cursor=10` });
    assert.deepEqual(JSON.parse(gap.body).data, gapAnswer);
    assert.deepEqual(calls, [['chat', [`nogg-orchestrator-${agent}`]],
      ['chat', [`nogg-orchestrator-${agent}`, '--cursor', '10']]]);
  }
});

test('unrecorded sessions and invalid cursors return bounded errors', async () => {
  const endpoint = await serverFor({ authorized: true, call: async () => { const error = new Error('private source detail'); error.code = 'unknown_session'; throw error; } });
  const missing = await send({ ...endpoint, path: '/api/v1/chat/not-recorded' });
  assert.equal(missing.status, 404);
  assert.doesNotMatch(missing.body, /private source detail/);
  const badCursor = await send({ ...endpoint, path: '/api/v1/chat/not-recorded/events?cursor=-1' });
  assert.equal(badCursor.status, 400);
  const duplicateCursor = await send({ ...endpoint, path: '/api/v1/chat/not-recorded/events?cursor=1&cursor=2' });
  assert.equal(duplicateCursor.status, 400);
});

test('chat polling pauses while hidden and refreshes when the document becomes visible', async () => {
  const old = { hidden: document.hidden, hadHidden: Object.hasOwn(document, 'hidden'),
    addEventListener: document.addEventListener, removeEventListener: document.removeEventListener,
    window: globalThis.window, fetch: globalThis.fetch, setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval };
  const listeners = new Map();
  const calls = [];
  let interval = null;
  const name = 'nogg-orchestrator-chat';
  const identity = { session: name, agent: 'claude', conversation: 'chat-id' };
  const snapshot = { identity, first: null, latest: null, messages: [], cursor: 10, floor: 0, truncated: false };
  const gap = { reset: false, identity, messages: [], cursor: 10, floor: 0 };
  document.hidden = false;
  document.addEventListener = (type, listener) => listeners.set(type, listener);
  document.removeEventListener = (type, listener) => { if (listeners.get(type) === listener) listeners.delete(type); };
  globalThis.window = { localStorage: { getItem: () => null, setItem: () => {} }, matchMedia: () => ({ matches: false }) };
  globalThis.fetch = async (path) => {
    calls.push(String(path));
    return { ok: true, json: async () => ({ data: String(path).includes('/events?') ? gap : snapshot }) };
  };
  globalThis.setInterval = (callback) => { interval = callback; return { unref() {} }; };
  globalThis.clearInterval = () => {};
  const view = getView('chat');
  try {
    view.render(new FakeNode('div'), { name });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.length, 1, 'initial snapshot loads');
    document.hidden = true;
    await interval();
    assert.equal(calls.length, 1, 'a timer tick while hidden does not poll');
    document.hidden = false;
    listeners.get('visibilitychange')();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.length, 2, 'becoming visible triggers one immediate poll');
    assert.match(calls[1], /\/events\?cursor=10$/);
  } finally {
    view.leave();
    document.addEventListener = old.addEventListener;
    document.removeEventListener = old.removeEventListener;
    if (old.hadHidden) document.hidden = old.hidden;
    else delete document.hidden;
    if (old.window === undefined) delete globalThis.window;
    else globalThis.window = old.window;
    globalThis.fetch = old.fetch;
    globalThis.setInterval = old.setInterval;
    globalThis.clearInterval = old.clearInterval;
  }
});
