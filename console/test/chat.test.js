// TASK-CCH-002: authenticated chat reads use only the versioned read-only nogg API.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import chatRoute from '../server/routes/chat.js';
import { createChatHistory, SENDERS, senderOf } from '../web/chat-history.js';
import { chatAtBottom, chatCursorKey, createChatPanel, createWorkingLine, chatDayLabel, chatSharesByline, formatChatShortTime, openQuestion, questionLine, formatChatTime, readChatCursor, safeChatText, writeChatCursor } from '../web/chat.js';
import { FakeNode, findAll, textOf } from './helpers/fake-dom.js';
import { getView, parseRoute } from '../web/router.js';
import { CONSOLE_DIR, send } from './helpers/root.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chatRetryTimer, retryDelay } from '../web/views/chat.js';
import { message } from '../web/messages.js';
import { chatUnread } from '../web/chat-unread.js';

// TASK-CPY-002: a scroll by the reader (a wheel turn, then the scroll event); a bare scrollTop change is programmatic.
function readerScroll(pane, top) {
  for (const listener of pane.listeners.wheel ?? []) listener({});
  pane.scrollTop = top;
  for (const listener of pane.listeners.scroll ?? []) listener({});
}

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
    assert.doesNotMatch(textOf(container), /startet keine Sitzung/, 'TASK-CS2-008: the landing no longer says so');
    assert.equal(calls[0], '/api/v1/sessions');
    assert.deepEqual(calls.slice(1).sort(), ['/api/v1/planner/drafts', '/api/v1/tickets'],
      'empty selection only reads what the guide needs: it does not call chat or start an agent');
  } finally {
    view.leave();
    globalThis.fetch = oldFetch;
  }
});

test('root Chat without an orchestrator lists recorded conversations as links and reads no transcript', async () => {
  const view = getView('chat');
  const oldFetch = globalThis.fetch;
  const oldWindow = globalThis.window;
  globalThis.window = { location: { protocol: 'http:', hostname: 'localhost', hash: '#/chat' } };
  const calls = [];
  globalThis.fetch = async (path) => {
    calls.push(path);
    return { ok: true, json: async () => ({ data: { groups: { orchestrator: [],
      execution: [{ name: 'lead-one', role: 'lead', harness: 'claude', state: 'running' }] } } }) };
  };
  const container = new FakeNode('main');
  try {
    view.render(container, { default: '1' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(textOf(container), /Kein Gespräch des Orchestration Agent ist aufgezeichnet/);
    const links = findAll(container, (n) => n.tag === 'a' && String(n.getAttribute?.('href') ?? n.href ?? '') === '#/chat/lead-one');
    assert.equal(links.length, 1);
    assert.match(textOf(links[0]), /lead-one/);
    assert.equal(globalThis.window.location.hash, '#/chat', 'stays on the root route');
    assert.deepEqual(calls, ['/api/v1/sessions'], 'no chat read for the Lead');
  } finally {
    view.leave();
    globalThis.fetch = oldFetch;
    globalThis.window = oldWindow;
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
    assert.doesNotMatch(textOf(container), /startet keine Sitzung/, 'TASK-CS2-008: the landing no longer says so');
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
  assert.doesNotMatch(content, /Erste Nachricht/, 'TASK-CCL-001: no first-message summary card');
  assert.equal(findAll(panel.node, hasCls('chat-boundary')).length, 0, 'TASK-CCL-001: no first/latest summary stack');
  assert.match(content, /Du/);
  assert.match(content, /Claude/);
  assert.match(content, /first <img src=x>/);
  assert.match(content, /1 ungelesene Nachricht/);
  const divider = findAll(panel.node, (node) => node.tag === 'li' && node.className.includes('chat-unread-marker'))[0];
  assert.ok(divider, 'unread count and read action stay in the transcript divider');
  assert.equal(findAll(divider, (node) => node.tag === 'button' && textOf(node) === 'Neueste Nachricht als gelesen markieren').length, 1);
  assert.equal(findAll(panel.node, hasCls('chat-read-status')).length, 1, 'read status appears only once inside the divider');
  assert.equal(findAll(panel.node, hasCls('chat-jump-latest')).length, 1, 'latest is a floating transcript action');
  assert.equal(findAll(panel.node, (node) => node.tag === 'img').length, 0);
  assert.equal(chatAtBottom({ scrollTop: 96, clientHeight: 100, scrollHeight: 200 }), false);
  assert.ok(panel.node instanceof FakeNode);
});

test('TASK-CX5-003: an input the Console did not send is "Eingabe", never "Du", in a neutral style', () => {
  const identity = { session: 'sf-lead-x', agent: 'pi', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 30, isPhone: () => false });
  panel.apply({ identity, first: { cursor: 10, sender: 'input', text: 'You are in your worktree' },
    latest: { cursor: 30, sender: 'agent', text: 'ok' },
    messages: [{ cursor: 10, sender: 'input', text: 'You are in your worktree' }, { cursor: 20, sender: 'owner', text: 'mine' },
      { cursor: 30, sender: 'agent', text: 'ok' }], cursor: 30, floor: 10 });
  const input = findAll(panel.node, hasCls('chat-message-input'));
  assert.equal(input.length, 1);
  assert.ok(!input[0].className.includes('chat-message-owner'));
  const sender = findAll(input[0], hasCls('chat-message-sender'))[0];
  assert.equal(textOf(sender), 'Eingabe');
  assert.equal(sender.getAttribute('title'), 'Nicht aus dieser Console gesendet');
  assert.equal(findAll(panel.node, hasCls('chat-message-owner')).length, 1);
  assert.equal(message('chat.input', {}, 'en'), 'Input');
  const history = createChatHistory();
  history.snapshot({ messages: [{ cursor: 5, sender: 'input', text: 'x' }], cursor: 5, older: null });
  assert.deepEqual(history.messages.map((m) => m.sender), ['input'], 'the history keeps an input row');
});

test('TASK-CPY-002: a pinned phone follows smoothly; a reader who scrolled up stays put', () => {
  const identity = { session: 's', agent: 'codex', conversation: 'c' };
  const atTop = createChatPanel({ identity, readCursor: 10, isPhone: () => true });
  atTop.apply({ messages: [{ cursor: 10, sender: 'owner', text: 'one' }], first: { cursor: 10, sender: 'owner', text: 'one' }, cursor: 10 });
  atTop.pane.clientHeight = 100;
  atTop.pane.scrollHeight = 600;
  readerScroll(atTop.pane, 90);
  assert.equal(atTop.pinned, false);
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
  assert.deepEqual(scrolls, [{ top: 500, behavior: 'smooth' }], 'one smooth scroll to the scroll end');
  assert.equal(followed.cursor, 20);
});

test('TASK-CPY-002: desktop keeps the position of a reader who scrolled up and leaves unread state visible', () => {
  const panel = createChatPanel({ identity: { session: 's', agent: 'claude', conversation: 'c' }, readCursor: 10, isPhone: () => false });
  panel.apply({ messages: [{ cursor: 10, sender: 'owner', text: 'one' }], first: { cursor: 10, sender: 'owner', text: 'one' }, cursor: 10 });
  panel.pane.clientHeight = 100;
  panel.pane.scrollHeight = 600;
  readerScroll(panel.pane, 300);
  let followed = false;
  panel.pane.scrollTo = () => { followed = true; };
  panel.apply({ messages: [{ cursor: 20, sender: 'agent', text: 'two' }], cursor: 20 });
  assert.equal(panel.pane.scrollTop, 300);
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
  assert.deepEqual(chatRoute.match('/api/v1/chat/nogg-orchestrator-codex/history'), {
    name: 'nogg-orchestrator-codex', events: false, history: true,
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

test('TASK-CCU-004: history pages call only nogg api chat --before and refuse invalid boundaries', async () => {
  const calls = [];
  const page = { page: true, identity: { session: 'nogg-orchestrator-claude', agent: 'claude', conversation: 'c' },
    before: 500, older: 120, messages: [{ cursor: 300, sender: 'owner', text: 'older' }] };
  const endpoint = await serverFor({ authorized: true, call: async (verb, args) => { calls.push([verb, args]); return page; } });
  const ok = await send({ ...endpoint, path: '/api/v1/chat/nogg-orchestrator-claude/history?before=500' });
  assert.equal(ok.status, 200);
  assert.deepEqual(JSON.parse(ok.body).data, page);
  for (const query of ['', '?before=-1', '?before=01', '?before=1&before=2', '?before=99999999999999999']) {
    const refused = await send({ ...endpoint, path: '/api/v1/chat/nogg-orchestrator-claude/history' + query });
    assert.equal(refused.status, 400, query);
    assert.equal(JSON.parse(refused.body).error.code, 'bad_cursor');
  }
  assert.deepEqual(calls, [['chat', ['nogg-orchestrator-claude', '--before', '500']]]);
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
    if (String(path) === '/api/v1/sessions') return { ok: true, json: async () => ({ data: { groups: {} } }) };
    // TASK-CPX-001: the composer is drawn at once and reads its dictation status; that is not a chat poll.
    if (String(path) === '/api/v1/planner/chat-voice/status') return { ok: false, status: 404, json: async () => ({}) };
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

// --- TASK-CVS-002: the Reply flow -------------------------------------------------------------

const hasCls = (name) => (node) => String(node.className ?? '').split(/\s+/).includes(name);
const click = async (node) => { for (const listener of node.listeners.click ?? []) await listener({}); };

test('TASK-CCC-004: Reply opens the composer without a code; an in-app confirmation sends once, Back sends nothing', async () => {
  const reply = await import('../web/chat-reply.js');
  const { createReplyFlow } = reply;
  // TASK-CVD-001: the dictation-only code prompt is gone, parser included.
  assert.equal(reply.stepUpCodeFrom, undefined);
  const posts = [];
  const confirms = [];
  let minted = 0;
  const deps = {
    confirm: (text) => { confirms.push(text); return true; },
    randomUUID: () => { minted += 1; return '0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D'; },
    fetch: async (path, init) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posts.push({ path, body: JSON.parse(init.body), csrf: init.headers['X-Nogg-Csrf'] });
      return { status: 200, json: async () => ({ result: 'unverified' }) };
    },
  };
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'codex', conversation: 'thread-1' }, deps });
  assert.equal(findAll(flow.node, hasCls('chat-reply-open')).length, 0, 'TASK-CPX-001: no Reply step');
  assert.equal(findAll(flow.node, hasCls('chat-reply-code')).length, 0, 'no terminal code is asked for');
  const text = findAll(flow.node, (n) => n.tag === 'textarea')[0];
  assert.ok(text, 'the composer is drawn at once');
  text.value = 'Bitte stoppe die <b>Schleife</b>.';
  assert.equal(minted, 0, 'no key is minted before the send tap');
  assert.match(findAll(flow.node, hasCls('chat-reply-reason'))[0].textContent, /Codex.*nogg-orchestrator-x/, 'the recipient is the icon\'s description');
  text.value = 'Bitte stoppe die Schleife.';
  // PO decision 2026-12-16: the send tap is the confirmation.
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].body, { idempotency_key: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d',
    text: 'Bitte stoppe die Schleife.', confirmed: true, agent: 'codex', conversation: 'thread-1' });
  assert.equal(posts[0].csrf, 't');
  assert.equal(posts[0].path, '/api/v1/planner/chat-send/nogg-orchestrator-x');
  assert.equal(minted, 1, 'each confirmed attempt mints its own idempotency key');
  assert.equal(flow.draft, '', 'the sent draft is cleared');
  assert.deepEqual(confirms, [], 'no browser dialog: the send tap is the confirmation');
  // TASK-COS-001: an unverified send is ambiguous, so it stays quiet: no warning, no resend.
  assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0, 'no unverified warning');
  assert.equal(flow.state, 'ready', 'the composer row stays');
  assert.equal(findAll(flow.node, (n) => n.tag === 'textarea')[0].value, '', 'with an empty draft');
});

test('only a Claude or Codex orchestrator chat offers Reply', async () => {
  const old = { window: globalThis.window, fetch: globalThis.fetch, setInterval: globalThis.setInterval,
    addEventListener: document.addEventListener, removeEventListener: document.removeEventListener };
  document.addEventListener = () => {};
  document.removeEventListener = () => {};
  globalThis.window = { localStorage: { getItem: () => null, setItem: () => {} }, matchMedia: () => ({ matches: false }) };
  globalThis.setInterval = () => ({ unref() {} });
  const view = getView('chat');
  try {
    for (const [agent, offered] of [['claude', 1], ['codex', 1], ['pi', 0]]) {
      const identity = { session: 'nogg-orchestrator-x', agent, conversation: 'c-1' };
      globalThis.fetch = async () => ({ ok: true, json: async () => ({ data: { identity, messages: [], cursor: 0, floor: 0 } }) });
      const container = new FakeNode('div');
      view.render(container, { name: 'nogg-orchestrator-x' });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(findAll(container, hasCls('chat-reply')).length, offered, agent);
      assert.equal(findAll(container, (n) => n.tag === 'textarea').length, offered, 'TASK-CPX-001: the composer row is shown at once');
      assert.equal(findAll(container, hasCls('chat-reply-open')).length, 0, 'no Reply step');
      view.leave();
    }
  } finally {
    globalThis.window = old.window;
    globalThis.fetch = old.fetch;
    globalThis.setInterval = old.setInterval;
    document.addEventListener = old.addEventListener;
    document.removeEventListener = old.removeEventListener;
  }
});

test('TASK-CAG-002: a Planner or Lead chat offers Reply; a specialist or Researcher chat only reads', async () => {
  const old = { window: globalThis.window, fetch: globalThis.fetch, setInterval: globalThis.setInterval,
    addEventListener: document.addEventListener, removeEventListener: document.removeEventListener };
  document.addEventListener = () => {};
  document.removeEventListener = () => {};
  globalThis.window = { localStorage: { getItem: () => null, setItem: () => {} }, matchMedia: () => ({ matches: false }) };
  globalThis.setInterval = () => ({ unref() {} });
  const view = getView('chat');
  try {
    for (const [role, agent, offered] of [['planning', 'claude', 1], ['lead', 'codex', 1], ['lead', 'pi', 1],
      ['specialist:test-runner', 'claude', 0], ['researcher', 'claude', 0]]) {
      const identity = { session: 'sf-x', agent, role, conversation: 'c-1' };
      globalThis.fetch = async () => ({ ok: true, json: async () => ({ data: { identity, messages: [], cursor: 0, floor: 0 } }) });
      const container = new FakeNode('div');
      view.render(container, { name: 'sf-x' });
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(findAll(container, hasCls('chat-reply')).length, offered, `${role} ${agent}`);
      view.leave();
    }
  } finally {
    globalThis.window = old.window;
    globalThis.fetch = old.fetch;
    globalThis.setInterval = old.setInterval;
    document.addEventListener = old.addEventListener;
    document.removeEventListener = old.removeEventListener;
  }
});

test('TASK-CAG-002: a Lead reply starting with ! or / is refused before confirmation or any send', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const posts = [];
  let confirms = 0;
  const flow = createReplyFlow({ target: 'sf-lead-x', identity: { agent: 'pi', role: 'lead', conversation: 'p-1' }, deps: {
    confirm: () => { confirms += 1; return true; }, randomUUID: () => '0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D',
    fetch: async (path, init) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posts.push({ path, body: JSON.parse(init.body) });
      if (path.endsWith('/step-up')) return { status: 200, json: async () => ({ step_up: 'f'.repeat(64) }) };
      return { status: 200, json: async () => ({ result: 'started' }) };
    },
  } });
  const text = findAll(flow.node, (n) => n.tag === 'textarea')[0];
  const send = findAll(flow.node, hasCls('chat-reply-send'))[0];
  for (const value of ['!ls', '/clear', '  \n/compact', '\t!pwd']) {
    text.value = value;
    await click(send);
  }
  assert.equal(flow.state, 'ready', 'a command marker never reaches the confirmation');
  assert.equal(posts.length, 0, 'nothing was posted');
  assert.match(textOf(findAll(flow.node, hasCls('ds-problem'))[0]), /[!/]/);
  text.value = 'Bitte weiter mit Schritt 2.';
  await click(send);
  assert.equal(confirms, 0);
  assert.deepEqual(posts[0], { path: '/api/v1/planner/chat-send/sf-lead-x', body: {
    idempotency_key: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', text: 'Bitte weiter mit Schritt 2.', confirmed: true, agent: 'pi', conversation: 'p-1' } });
});

test('the reply composer is typed-only when this page offers no microphone (TASK-CVS-003)', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const paths = [];
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps: {
    confirm: () => false, randomUUID: () => 'x',
    fetch: async (path) => {
      paths.push(path);
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      return { status: 200, json: async () => ({ step_up: 'f'.repeat(64) }) };
    },
  } });
  assert.ok(findAll(flow.node, (n) => n.tag === 'textarea')[0], 'typing still works');
  assert.equal(findAll(flow.node, hasCls('chat-reply-voice-unlock')).length, 0);
  assert.equal(findAll(flow.node, hasCls('chat-voice')).length, 0);
  assert.ok(!paths.some((p) => p.includes('chat-voice')), 'no voice request without a microphone');
});

test('TASK-CAG-001: recorded supervised sessions of each runtime and role offer chat, others do not', async () => {
  const { chatEligible, chatHref, replyAllowed } = await import('../web/chat.js');
  for (const harness of ['claude', 'codex', 'pi']) {
    for (const role of ['orchestrator', 'planning', 'lead', 'specialist:code-reviewer']) {
      assert.equal(chatEligible({ name: 's-' + harness, harness, role }), true, harness + ' ' + role);
    }
  }
  assert.equal(chatEligible({ name: 'x', harness: 'agy', role: 'lead' }), false);
  assert.equal(chatEligible({ name: 'x', harness: 'pi', role: 'loop' }), false);
  assert.equal(chatEligible({ name: 'x', harness: 'pi', role: 'researcher' }), false);
  assert.equal(chatEligible({ harness: 'pi', role: 'lead' }), false);
  assert.equal(chatHref('a b/../c'), '#/chat/a%20b%2F..%2Fc');
  // TASK-CAG-002: an Orchestrator, Planner or Lead takes a reply; a specialist or Researcher only reads.
  assert.equal(replyAllowed({ agent: 'claude', role: 'orchestrator', conversation: 'c' }), true);
  assert.equal(replyAllowed({ agent: 'codex', conversation: 'c' }), true);
  for (const role of ['planning', 'lead']) {
    for (const agent of ['claude', 'codex', 'pi']) assert.equal(replyAllowed({ agent, role, conversation: 'c' }), true);
    assert.equal(replyAllowed({ agent: 'agy', role, conversation: 'c' }), false);
    assert.equal(replyAllowed({ agent: 'claude', role, conversation: '' }), false);
  }
  for (const role of ['specialist:x', 'researcher', 'loop']) assert.equal(replyAllowed({ agent: 'claude', role, conversation: 'c' }), false);
  assert.equal(replyAllowed({ agent: 'pi', role: 'orchestrator', conversation: 'c' }), false);
});

test('TASK-CAG-001: unread cursors of different sessions never collide', () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const lead = { session: 'sf-lead-a', agent: 'pi', role: 'lead', conversation: 'p-1' };
  const planner = { session: 'sf-plan-b', agent: 'claude', role: 'planning', conversation: 'c-1' };
  writeChatCursor(storage, lead, 90);
  assert.equal(readChatCursor(storage, planner), null);
  writeChatCursor(storage, planner, 7);
  assert.equal(readChatCursor(storage, lead), 90);
  assert.equal(readChatCursor(storage, planner), 7);
});

test('TASK-CAG-001: a Pi Lead conversation renders as inert text with a Pi sender', () => {
  const restore = globalThis.document;
  const panel = createChatPanel({ identity: { session: 'sf-lead-a', agent: 'pi', role: 'lead', conversation: 'p-1' } });
  panel.apply({ cursor: 20, first: { cursor: 10, sender: 'owner', text: 'hi' }, latest: { cursor: 20, sender: 'agent', text: '<img src=x onerror=alert(1)>\u202e' },
    messages: [{ cursor: 10, sender: 'owner', text: 'hi' }, { cursor: 20, sender: 'agent', text: '<img src=x onerror=alert(1)>\u202e' }] });
  const text = textOf(panel.node);
  assert.match(text, /Pi/);
  assert.match(text, /<img src=x onerror=alert\(1\)>/);
  assert.equal(findAll(panel.node, (node) => node.tagName === 'IMG' || node.tagName === 'img').length, 0);
  assert.equal(text.includes('\u202e'), false);
  globalThis.document = restore;
});

test('TASK-CAG-001: authenticated Planning, Lead and specialist reads on every runtime call only nogg api chat', async () => {
  for (const agent of ['claude', 'codex', 'pi']) {
    for (const role of ['orchestrator', 'planning', 'lead', 'specialist:test-runner']) {
      const name = `s-${agent}-${role.replace(/[^a-z-]/g, '-')}`;
      const calls = [];
      const answer = { identity: { session: name, agent, role, conversation: 'id' }, first: null, latest: null,
        messages: [], cursor: 0, floor: 0, truncated: false };
      const endpoint = await serverFor({ authorized: true, call: async (verb, args) => { calls.push([verb, args]); return answer; } });
      const read = await send({ ...endpoint, path: `/api/v1/chat/${name}` });
      assert.equal(read.status, 200);
      const gap = await send({ ...endpoint, path: `/api/v1/chat/${name}/events?cursor=0` });
      assert.equal(gap.status, 200);
      assert.deepEqual(calls, [['chat', [name]], ['chat', [name, '--cursor', '0']]]);
      // A read never reaches a send, steer, stop or other session action.
      const post = await send({ ...endpoint, method: 'POST', path: `/api/v1/chat/${name}` });
      assert.notEqual(post.status, 200);
      assert.equal(calls.length, 2);
    }
  }
});

test('TASK-CAG-001: an unverifiable Pi transcript is refused without leaking its source', async () => {
  const endpoint = await serverFor({ authorized: true, call: async () => {
    const error = new Error('/home/x/.pi/agent/sessions/secret.jsonl'); error.code = 'pi_identity_unverified'; throw error; } });
  const refused = await send({ ...endpoint, path: '/api/v1/chat/sf-lead-pi' });
  assert.equal(refused.status, 503);
  assert.equal(JSON.parse(refused.body).error.code, 'pi_identity_unverified');
  assert.doesNotMatch(refused.body, /secret\.jsonl/);
});

test('TASK-CAG-001: two session panels keep separate unread state and marking one read leaves the other', () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const lead = { session: 'sf-lead-a', agent: 'pi', role: 'lead', conversation: 'p-1' };
  const planner = { session: 'sf-plan-b', agent: 'claude', role: 'planning', conversation: 'c-1' };
  writeChatCursor(storage, lead, 10);
  writeChatCursor(storage, planner, 10);
  const panels = [lead, planner].map((identity) => createChatPanel({ identity, readCursor: readChatCursor(storage, identity),
    onRead: (cursor) => writeChatCursor(storage, identity, cursor) }));
  const messages = [10, 20, 30].map((cursor) => ({ cursor, sender: 'agent', text: 'm' + cursor }));
  for (const panel of panels) panel.apply({ cursor: 30, first: messages[0], latest: messages[2], messages });
  const unread = (panel) => findAll(panel.node, (node) => hasClassName(node, 'is-unread')).length;
  assert.deepEqual(panels.map(unread), [2, 2]);
  panels[0].markRead();
  assert.deepEqual(panels.map(unread), [0, 2]);
  assert.equal(readChatCursor(storage, lead), 30);
  assert.equal(readChatCursor(storage, planner), 10);
  assert.match(textOf(panels[1].node), /2/);
});

function hasClassName(node, name) {
  return typeof node?.getAttribute === 'function' && (node.getAttribute('class') ?? '').split(/\s+/).includes(name);
}

test('TASK-CCU-009: access and read states stay distinct, each with its own safe next step', async () => {
  const { CHAT_STATES, chatAccessState, chatRetryable, chatStateNotice, isLoopbackHost, needsHttps } = await import('../web/chat-access.js');
  assert.equal(chatAccessState({ status: 401, code: 'login_required' }), 'login');
  assert.equal(chatAccessState({ status: 401 }), 'login');
  assert.equal(chatAccessState({ status: 403, code: 'owner_required' }), 'enroll');
  // TASK-AIP-002: no server path answers step_up_required; a 401 without login_required is the login state.
  assert.equal(chatAccessState({ status: 401, code: 'step_up_required' }), 'login');
  assert.equal(chatAccessState({ status: 403, code: 'step_up_required' }), 'unavailable');
  assert.ok(!CHAT_STATES.includes('step-up'));
  assert.equal(chatAccessState({ status: 404, code: 'unknown_session' }), 'none');
  assert.equal(chatAccessState({ status: 503, code: 'transcript_missing' }), 'none');
  assert.equal(chatAccessState({ status: 400, code: 'bad_cursor' }), 'stale');
  assert.equal(chatAccessState({ offline: true }), 'offline');
  assert.equal(chatAccessState({ status: 503, code: 'source_error' }), 'unavailable');
  assert.ok(needsHttps({ protocol: 'http:', hostname: '100.64.0.7' }));
  assert.ok(!needsHttps({ protocol: 'https:', hostname: 'host.tailnet.ts.net' }));
  for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.ok(isLoopbackHost(host), host);
  assert.ok(!isLoopbackHost('127.example.com'));
  const seen = new Map();
  for (const state of CHAT_STATES) {
    let retried = 0;
    const node = chatStateNotice(state, { onRetry: () => { retried += 1; } });
    assert.equal(node.getAttribute('data-chat-state'), state);
    const text = textOf(node);
    assert.ok(!seen.has(text), `${state} reads differently from ${seen.get(text)}`);
    seen.set(text, state);
    const buttons = findAll(node, (n) => n.tag === 'button');
    assert.equal(buttons.length, chatRetryable(state) ? 1 : 0, `${state}: Retry only where safe`);
    if (buttons.length) { buttons[0].listeners.click[0](); assert.equal(retried, 1); }
    const links = findAll(node, (n) => n.tag === 'a').map((n) => n.getAttribute('href'));
    assert.deepEqual(links, state === 'login' ? ['#/login'] : state === 'enroll' ? ['#/devices'] : state === 'none' ? ['#/chat'] : []);
  }
});

test('TASK-CCU-009: only a Chat route is remembered across login, and it is read once', async () => {
  const { rememberChatReturn, safeChatReturn, takeChatReturn } = await import('../web/chat-access.js');
  const values = new Map();
  const storage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) };
  for (const bad of ['#/settings', 'https://evil.example/#/chat', '#/chat/%2e%2e', '#/chat/a/b', '#/login', null]) {
    assert.equal(safeChatReturn(bad), null, String(bad));
    assert.equal(rememberChatReturn(storage, bad), false);
  }
  assert.equal(rememberChatReturn(storage, '#/chat/nogg-lead-x'), true);
  assert.equal(takeChatReturn(storage), '#/chat/nogg-lead-x');
  assert.equal(takeChatReturn(storage), null, 'used once');
  values.set('nogging-console-return:v1', '#/settings');
  assert.equal(takeChatReturn(storage), null, 'a tampered value is ignored');
});

/** Render a named Chat with scripted answers: `answers(path, n)` returns {status, body} or throws. */
async function renderChat(name, answers, { location = { protocol: 'http:', hostname: '127.0.0.1', hash: '#/chat/' + name }, phone = false, shell = null, visualViewport } = {}) {
  const old = { window: globalThis.window, fetch: globalThis.fetch, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
    add: document.addEventListener, remove: document.removeEventListener };
  const listeners = new Map();
  document.addEventListener = (type, listener) => listeners.set(type, listener);
  document.removeEventListener = (type, listener) => { if (listeners.get(type) === listener) listeners.delete(type); };
  const values = new Map();
  const calls = [];
  let tick = null;
  globalThis.window = { location, localStorage: { getItem: () => null, setItem: () => {} }, matchMedia: (q) => ({ matches: phone && !String(q).includes('reduced-motion') }), visualViewport,
    sessionStorage: { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) } };
  globalThis.fetch = async (path) => {
    // TASK-CPX-001: the composer is drawn at once and reads its dictation status; that is not a chat read.
    if (String(path) === '/api/v1/planner/chat-voice/status') return { ok: false, status: 404, json: async () => ({}) };
    calls.push(String(path));
    const { status, body } = await answers(String(path), calls.length);
    return { ok: status === 200, status, json: async () => body };
  };
  globalThis.setInterval = (callback) => { tick = callback; return { unref() {} }; };
  globalThis.clearInterval = () => {};
  const view = getView('chat');
  const container = new FakeNode('main');
  if (shell) container.closest = (selector) => (selector === '.app-shell' ? shell : null);
  view.render(container, name ? { name } : { default: '1' });
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setImmediate(resolve));
  const settle = async () => { for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const restore = () => {
    view.leave();
    if (old.window === undefined) delete globalThis.window; else globalThis.window = old.window;
    Object.assign(globalThis, { fetch: old.fetch, setInterval: old.setInterval, clearInterval: old.clearInterval });
    document.addEventListener = old.add;
    document.removeEventListener = old.remove;
  };
  return { container, calls, values, settle, restore, tick: () => tick?.(), visible: () => listeners.get('visibilitychange')?.(),
    states: () => findAll(container, (n) => n.getAttribute?.('data-chat-state')).map((n) => n.getAttribute('data-chat-state')) };
}

const chatError = (status, code) => ({ status, body: { error: { code, message: 'bounded ' + code } } });
const chatOk = (data) => ({ status: 200, body: { data } });
const chatIdentity = { session: 'nogg-orchestrator-x', agent: 'claude', conversation: 'c-1' };
const chatSnapshot = { identity: chatIdentity, first: null, latest: null, messages: [], cursor: 5, floor: 0, truncated: false };

test('TASK-CCU-009: an ended login keeps the selected Chat route and opens login', async () => {
  const run = await renderChat('nogg-orchestrator-x', () => chatError(401, 'login_required'));
  try {
    assert.deepEqual(run.states(), ['login']);
    assert.equal(globalThis.window.location.hash, '#/login');
    assert.equal(run.values.get('nogging-console-return:v1'), '#/chat/nogg-orchestrator-x');
  } finally { run.restore(); }
  const root = await renderChat(null, () => chatError(401, 'login_required'), { location: { protocol: 'http:', hostname: 'localhost', hash: '#/chat' } });
  try {
    assert.deepEqual(root.states(), ['login']);
    assert.deepEqual(root.calls, ['/api/v1/sessions'], 'the landing does not probe guessed names after a login refusal');
    assert.equal(root.values.get('nogging-console-return:v1'), '#/chat');
  } finally { root.restore(); }
});

test('TASK-CCU-009: a transcript failure is never shown as an empty conversation, and Retry re-reads', async () => {
  const run = await renderChat('nogg-orchestrator-x', (path, n) => (n === 1 ? chatError(503, 'source_error') : chatOk(chatSnapshot)));
  try {
    assert.deepEqual(run.states(), ['unavailable']);
    assert.doesNotMatch(textOf(run.container), /Keine Nachrichten aufgezeichnet|Kein aufgezeichnetes Gespräch/);
    await click(findAll(run.container, hasCls('chat-state-action'))[0]);
    await run.settle();
    assert.deepEqual(run.states(), [], 'a successful retry clears the notice');
    assert.equal(run.calls.filter((path) => path.startsWith('/api/v1/chat/')).length, 2);
  } finally { run.restore(); }
  const none = await renderChat('nogg-orchestrator-x', () => chatError(404, 'unknown_session'));
  try {
    assert.deepEqual(none.states(), ['none']);
    // TASK-CST-003: the header's "+" only opens the capture sheet; it starts nothing.
    // TASK-CFT-002: the agent strip and its sheet's close button only show or hide the agent sheet.
    // TASK-CFT-003: the title and the switcher sheet's close button only show or hide the switcher; an entry only changes the route.
    // TASK-CIM-004: the orchestrator's model entry only opens its choice sheet.
    // TASK-HS3-006: the switcher's retry only re-reads the session list.
    assert.equal(findAll(none.container, (n) => n.tag === 'button' && !n.hasAttribute('disabled') && !hasCls('capture-open')(n) && !hasCls('chat-switcher-retry')(n)
      && !hasCls('chat-model-entry')(n) && !hasCls('agent-strip')(n) && !hasCls('agent-sheet-close')(n) && !hasCls('chat-title')(n) && !hasCls('chat-switcher-close')(n) && !hasCls('chat-switcher-entry')(n)).length,
    0, 'nothing to retry, nothing is started');
  } finally { none.restore(); }
});

test('TASK-CCU-009: a stale cursor offers recovery from the latest snapshot; offline refresh offers Retry', async () => {
  let mode = 'stale';
  const run = await renderChat('nogg-orchestrator-x', (path) => {
    if (!path.includes('/events?')) return chatOk(chatSnapshot);
    if (mode === 'offline') throw new Error('offline');
    return chatError(400, 'bad_cursor');
  });
  try {
    await run.tick();
    await run.settle();
    assert.deepEqual(run.states(), ['stale']);
    await click(findAll(run.container, hasCls('chat-state-action'))[0]);
    await run.settle();
    assert.deepEqual(run.states(), []);
    assert.ok(!run.calls.at(-1).includes('/events?'), 'recovery re-reads the bounded snapshot');
    mode = 'offline';
    await run.tick();
    await run.settle();
    assert.deepEqual(run.states(), ['offline']);
    assert.match(textOf(run.container), /Erneut versuchen/);
  } finally { run.restore(); }
});

test('TASK-CCU-009: plain HTTP on a network address explains HTTPS Serve; loopback stays quiet', async () => {
  const remote = await renderChat('nogg-orchestrator-x', () => chatOk(chatSnapshot), { location: { protocol: 'http:', hostname: '100.70.1.2', hash: '#/chat/nogg-orchestrator-x' } });
  try { assert.deepEqual(remote.states(), ['https-required']); } finally { remote.restore(); }
  const local = await renderChat('nogg-orchestrator-x', () => chatOk(chatSnapshot));
  try {
    assert.deepEqual(local.states(), []);
    assert.equal(findAll(local.container, hasCls('chat-reply-send')).length, 1, 'loopback composer still offered');
  } finally { local.restore(); }
});

test('TASK-CVD-001: a dictation refused for an unenrolled device or an ended login keeps the draft and sends nothing', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const media = { async start() { return { async stop() { return new Int16Array([1, 2]); }, cancel() {} }; } };
  for (const [status, code] of [[403, 'owner_required'], [401, 'login_required']]) {
    const posts = [];
    const deps = { confirm: () => true, randomUUID: () => 'x', media, fetch: async (path, init) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      if (path === '/api/v1/planner/chat-voice/status') return { status: 200, json: async () => ({ local: { available: true }, cloud: { available: false } }) };
      posts.push({ path, body: JSON.parse(init.body) });
      return { status, json: async () => ({ error: { code, message: 'server ' + code } }) };
    } };
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
    await new Promise((resolve) => setImmediate(resolve)); // the dictation slot fills from its status read
    findAll(flow.node, hasCls('chat-reply-text'))[0].value = 'Entwurf';
    assert.equal(findAll(flow.node, hasCls('chat-reply-voice-unlock')).length, 0, 'no code offer');
    await click(findAll(flow.node, hasCls('chat-voice-start'))[0]);
    await click(findAll(flow.node, hasCls('chat-voice-stop'))[0]);
    assert.equal(flow.state, 'ready', `${code}: no step-up page`);
    assert.equal(findAll(flow.node, hasCls('chat-reply-code')).length, 0, `${code}: no code prompt`);
    assert.equal(findAll(flow.node, hasCls('chat-reply-text'))[0].value, 'Entwurf', `${code}: the draft is kept`);
    assert.deepEqual(posts.map((p) => p.path), ['/api/v1/planner/chat-voice/dictate'], `${code}: no step-up, nothing is sent`);
    assert.equal('step_up' in posts[0].body, false);
  }
});

// TASK-CCU-003: the Chat selector among recorded Orchestrator, Planner and Lead conversations.
const ccuSession = (name, role, harness, startedAt, state = 'running') => ({ name, role, harness, started_at: startedAt, state });
const ccuGroups = {
  orchestrator: [ccuSession('nogg-orchestrator-old', 'orchestrator', 'claude', '2026-12-01T00:00:00Z', 'ended'),
    ccuSession('nogg-orchestrator-new', 'orchestrator', 'codex', '2026-12-10T00:00:00Z')],
  planning: [ccuSession('plan-a', 'planning', 'pi', '2026-12-05T00:00:00Z'), ccuSession('plan-gemini', 'planning', 'agy', '2026-12-06T00:00:00Z')],
  execution: [ccuSession('lead-a', 'lead', 'claude', '2026-12-07T00:00:00Z'), ccuSession('spec-a', 'specialist:architect', 'claude', '2026-12-08T00:00:00Z')],
  loop: [ccuSession('loop-a', 'loop', 'claude', '2026-12-09T00:00:00Z')],
};

test('TASK-CCU-003, TASK-CX4-003: the selector offers supported sessions, running ones first, then by role and start', async () => {
  const { chatChoices } = await import('../web/chat.js');
  assert.deepEqual(chatChoices(ccuGroups), [
    { name: 'nogg-orchestrator-new', role: 'orchestrator', agent: 'codex', ended: false },
    { name: 'plan-a', role: 'planning', agent: 'pi', ended: false },
    { name: 'lead-a', role: 'lead', agent: 'claude', ended: false },
    { name: 'nogg-orchestrator-old', role: 'orchestrator', agent: 'claude', ended: true },
  ]);
  const ended = (name, role, at) => ccuSession(name, role, 'claude', at, 'ended');
  assert.deepEqual(chatChoices({ planning: [ended('p1', 'planning', '2026-12-01T00:00:00Z'), ended('p2', 'planning', '2026-12-03T00:00:00Z')],
    execution: [ended('l1', 'lead', '2026-12-04T00:00:00Z'), ccuSession('l2', 'lead', 'pi', '2026-11-01T00:00:00Z')] }).map((c) => c.name),
  ['l2', 'p2', 'p1', 'l1']);
  assert.deepEqual(chatChoices(null), []);
  assert.deepEqual(chatChoices({ orchestrator: 'bad', execution: [null, { role: 'lead' }] }), []);
});

/** TASK-CFT-003: the switcher sheet's entries by group, as `{group: [[href, label], …]}`. */
const sheetEntries = (node) => Object.fromEntries(findAll(node, hasCls('chat-switcher-group')).map((group) => [group.getAttribute('data-group'),
  findAll(group, hasCls('chat-switcher-entry')).map((entry) => [entry.getAttribute('data-href'), textOf(entry)])]));

test('TASK-SNC-007: one flat list without role headings, Beendet (n) collapsed, drafts below; every choice present', async () => {
  const { createChatSwitcher } = await import('../web/chat-switcher.js');
  const { chatChoices } = await import('../web/chat.js');
  const drafts = Array.from({ length: 12 }, (_, i) => ({ id: 'd' + i, title: 'Idee ' + i, updated_at: `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00Z` }));
  const switcher = createChatSwitcher({ current: 'plan-a', sessions: async () => ({ groups: ccuGroups }), drafts: async () => drafts, navigate: () => {} });
  await switcher.ready;
  await switcher.show();
  const entries = sheetEntries(switcher.node);
  assert.deepEqual(Object.keys(entries), ['chats', 'ended', 'drafts']);
  assert.deepEqual(findAll(switcher.node, hasCls('chat-switcher-group-title')).map(textOf), ['Meine Planer-Chats'], 'no role headings');
  // The orchestrator first, then the others by newest start.
  assert.deepEqual(entries.chats, [['#/chat/nogg-orchestrator-new', 'nogg-orchestrator-new · Orchestrator · Codex'],
    ['#/chat/lead-a', 'lead-a · Lead · Claude'], ['#/chat/plan-a', 'plan-a · Planer · Pi']]);
  const toggle = findAll(switcher.node, hasCls('chat-switcher-ended-toggle'))[0];
  assert.equal(textOf(toggle), 'Beendet (1)');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(entries.ended, [], 'collapsed');
  await click(toggle);
  assert.equal(switcher.open, true, 'expanding keeps the sheet open');
  const open = sheetEntries(switcher.node);
  assert.deepEqual(open.ended, [['#/chat/nogg-orchestrator-old', 'nogg-orchestrator-old · Orchestrator · Claude (beendet)']], 'expands in place');
  assert.equal(findAll(switcher.node, hasCls('chat-switcher-ended-toggle'))[0].getAttribute('aria-expanded'), 'true');
  assert.equal(open.drafts.length, 10, 'at most ten drafts');
  assert.deepEqual(open.drafts[0], ['#/planner/d11', 'Idee 11'], 'newest draft first');
  const hrefs = Object.values(open).flat().map(([href]) => href);
  for (const choice of chatChoices(ccuGroups)) assert.ok(hrefs.includes('#/chat/' + choice.name), choice.name);
  assert.equal(findAll(switcher.node, (n) => n.tag === 'select').length, 0, 'the <select> is gone');
  assert.deepEqual(findAll(switcher.node, (n) => n.getAttribute?.('aria-current') === 'true').map((n) => n.getAttribute('data-href')), ['#/chat/plan-a']);
  const plain = createChatSwitcher({ current: 'plan-a', sessions: async () => ({ groups: ccuGroups }), drafts: async () => null, navigate: () => {} });
  await plain.ready;
  await plain.show();
  assert.deepEqual(Object.keys(sheetEntries(plain.node)), ['chats', 'ended'], 'no drafts on a device that is not enrolled');
});

test('TASK-SNC-007: several roles in one list; the title from this tab\'s text, the Bead, the planning id or the name; unread mark', async () => {
  const { createChatSwitcher, chatTitle } = await import('../web/chat-switcher.js');
  const groups = {
    orchestrator: [ccuSession('nogg-orchestrator-x', 'orchestrator', 'claude', '2026-12-01T00:00:00Z')],
    planning: [{ ...ccuSession('plan-1', 'planning', 'pi', '2026-12-03T00:00:00Z'), planning_id: 'plan-export' },
      ccuSession('plan-2', 'planning', 'claude', '2026-12-05T00:00:00Z')],
    execution: [{ ...ccuSession('lead-1', 'lead', 'codex', '2026-12-04T00:00:00Z'), bead_id: 'SPEC-a1' }],
  };
  const titles = (name) => (name === 'plan-2' ? 'Wie bauen wir den Export?' : '');
  const switcher = createChatSwitcher({ current: 'x', sessions: async () => ({ groups }), navigate: () => {}, titles,
    unread: { isUnread: (name) => name === 'lead-1', subscribe: () => () => {} } });
  await switcher.ready;
  const entries = sheetEntries(switcher.node);
  assert.deepEqual(Object.keys(entries), ['chats']);
  assert.deepEqual(entries.chats.map(([, label]) => label), ['x · Sitzung · Claude',
    'nogg-orchestrator-x · Orchestrator · Claude', 'Wie bauen wir den Export? · Planer · Claude',
    'SPEC-a1 · Lead · Codex ● neu', 'plan-export · Planer · Pi']);
  assert.equal(chatTitle('a', new Map(), () => 'x'.repeat(80)).length, 60, 'at most 60 characters');
});

test('TASK-SNC-007: the Neuer Chat row closes the switcher and opens the sheet', async () => {
  const { createChatSwitcher } = await import('../web/chat-switcher.js');
  const opened = [];
  const switcher = createChatSwitcher({ current: 'x', sessions: async () => ({ groups: ccuGroups }), navigate: () => assert.fail('no navigation'),
    onNew: (from) => opened.push(from) });
  await switcher.ready;
  await switcher.show('title');
  const row = findAll(switcher.node, hasCls('chat-switcher-new'))[0];
  assert.equal(textOf(row), 'Neuer Chat');
  await click(row);
  assert.equal(switcher.open, false);
  assert.deepEqual(opened, ['title']);
});

test('TASK-CFT-003: choosing an entry changes only the route and posts nothing', async () => {
  const { createChatSwitcher } = await import('../web/chat-switcher.js');
  const navigations = [];
  const requests = [];
  const old = globalThis.fetch;
  globalThis.fetch = async (path, init = {}) => { requests.push([init.method ?? 'GET', String(path)]); return { ok: false, status: 500, json: async () => ({}) }; };
  try {
    const switcher = createChatSwitcher({ current: 'plan-a', sessions: async () => ({ groups: ccuGroups }),
      drafts: async () => [{ id: 'd1', title: 'Idee' }], navigate: (hash) => navigations.push(hash) });
    await switcher.ready;
    await switcher.show();
    assert.equal(switcher.open, true);
    const entry = (href) => findAll(switcher.node, (n) => n.getAttribute?.('data-href') === href)[0];
    await click(entry('#/chat/lead-a'));
    assert.equal(switcher.open, false, 'choosing closes the sheet');
    await switcher.show();
    await click(entry('#/chat/plan-a'));
    await switcher.show();
    await click(entry('#/planner/d1'));
    assert.deepEqual(navigations, ['#/chat/lead-a', '#/planner/d1'], 'the current conversation is not navigated again');
    assert.deepEqual(requests, [], 'nothing is read or posted by choosing');
  } finally { globalThis.fetch = old; }
});

test('TASK-CX4-003: a direct link to an unlisted conversation leads the sheet as the current entry', async () => {
  const { createChatSwitcher } = await import('../web/chat-switcher.js');
  const switcher = createChatSwitcher({ current: 'spec-a', sessions: async () => ({ groups: ccuGroups }), navigate: () => {} });
  await switcher.ready;
  switcher.setIdentity({ session: 'spec-a', agent: 'claude', conversation: 'c', role: 'specialist:architect' });
  const entries = sheetEntries(switcher.node);
  assert.deepEqual(entries.chats[0], ['#/chat/spec-a', 'spec-a · Sitzung · Claude']);
  const ended = createChatSwitcher({ current: 'nogg-orchestrator-old', sessions: async () => ({ groups: ccuGroups }), navigate: () => {} });
  await ended.ready;
  assert.ok(!sheetEntries(ended.node).chats.some(([href]) => href === '#/chat/nogg-orchestrator-old'), 'a listed ended conversation stays in Beendet');
  await click(findAll(ended.node, hasCls('chat-switcher-ended-toggle'))[0]);
  assert.deepEqual(findAll(ended.node, (n) => n.getAttribute?.('aria-current') === 'true').map((n) => n.getAttribute('data-href')), ['#/chat/nogg-orchestrator-old']);
});

test('TASK-CCU-003: a failed or empty session list keeps the current conversation and offers nothing else', async () => {
  const { createChatSwitcher } = await import('../web/chat-switcher.js');
  const failed = createChatSwitcher({ current: 'spec-a', sessions: async () => { throw new Error('offline'); }, navigate: () => assert.fail('no navigation') });
  await failed.ready;
  failed.setIdentity({ session: 'spec-a', agent: 'claude', conversation: 'c', role: 'specialist:architect' });
  assert.deepEqual(sheetEntries(failed.node), { chats: [['#/chat/spec-a', 'spec-a · Sitzung · Claude']] });
  const empty = createChatSwitcher({ current: 'x', sessions: async () => null, navigate: () => assert.fail('no navigation') });
  await empty.ready;
  assert.deepEqual(empty.choices, []);
});

test('TASK-HS3-006: reopening the switcher re-reads a list older than 15 s and lists a new Planner', async () => {
  const { createChatSwitcher } = await import('../web/chat-switcher.js');
  let clock = 0;
  let reads = 0;
  let groups = { planning: [] };
  const sessionsRead = async () => { reads += 1; return { groups }; };
  const switcher = createChatSwitcher({ current: 'x', sessions: sessionsRead, navigate: () => {}, now: () => clock });
  await switcher.ready;
  groups = ccuGroups;
  clock = 10000;
  await switcher.show();
  assert.equal(reads, 1, 'a list younger than 15 s is not read again');
  switcher.hide();
  clock = 16000;
  await switcher.show();
  assert.equal(reads, 2);
  assert.ok(sheetEntries(switcher.node).chats.some(([href, label]) => href === '#/chat/plan-a' && label === 'plan-a · Planer · Pi'));
});

test('TASK-HS3-006: a failed list read says so with a retry, not an empty sheet', async () => {
  const { createChatSwitcher } = await import('../web/chat-switcher.js');
  let fail = true;
  const switcher = createChatSwitcher({ current: 'x', navigate: () => {},
    sessions: async () => { if (fail) throw new Error('offline'); return { groups: ccuGroups }; } });
  await switcher.ready;
  await switcher.show();
  assert.equal(switcher.failed, true);
  assert.equal(findAll(switcher.node, hasCls('chat-switcher-failed')).length, 1);
  const retry = findAll(switcher.node, hasCls('chat-switcher-retry'))[0];
  assert.ok(retry, 'a retry button is offered');
  fail = false;
  await click(retry);
  await switcher.retry();
  assert.equal(switcher.failed, false);
  assert.equal(findAll(switcher.node, hasCls('chat-switcher-failed')).length, 0, 'the notice clears on recovery');
  assert.ok(sheetEntries(switcher.node).chats, 'the list is back below no notice');
});

test('TASK-CCU-003: each conversation keeps its own unread cursor', () => {
  const values = new Map();
  const storage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  const orchestrator = { session: 'nogg-orchestrator-new', agent: 'codex', conversation: 'o' };
  const lead = { session: 'lead-a', agent: 'claude', conversation: 'l' };
  const messages = [{ cursor: 1, sender: 'agent', text: 'a' }, { cursor: 2, sender: 'agent', text: 'b' }, { cursor: 3, sender: 'agent', text: 'c' }];
  writeChatCursor(storage, orchestrator, 3);
  writeChatCursor(storage, lead, 1);
  const read = createChatPanel({ identity: orchestrator, readCursor: readChatCursor(storage, orchestrator), onRead: (c) => writeChatCursor(storage, orchestrator, c) });
  read.apply({ messages, cursor: 3 });
  const unread = createChatPanel({ identity: lead, readCursor: readChatCursor(storage, lead), onRead: (c) => writeChatCursor(storage, lead, c) });
  unread.apply({ messages, cursor: 3 });
  assert.match(textOf(read.readStatus), /Keine ungelesenen Nachrichten/, 'the fully read state remains represented by the panel model');
  assert.equal(findAll(read.readStatus, (node) => node.tag === 'button')[0].hidden, true, 'mark-read is unavailable when all messages are read');
  assert.equal(findAll(read.node, hasCls('chat-unread-marker')).length, 0, 'a fully read conversation has no unread divider');
  assert.match(textOf(unread.node), /2 ungelesene Nachrichten/);
  unread.markRead(3);
  assert.equal(readChatCursor(storage, lead), 3);
  assert.equal(readChatCursor(storage, orchestrator), 3, 'reading one conversation leaves the other untouched');
  writeChatCursor(storage, orchestrator, 2);
  assert.equal(readChatCursor(storage, lead), 3);
});

test('TASK-CCU-003: authenticated switching among Orchestrator, Planner and Lead uses only the bounded read path', async () => {
  const verbs = [];
  const transcript = (session, agent) => ({ identity: { session, agent, conversation: session + '-c' },
    first: null, latest: null, messages: [], cursor: 0, floor: 0, truncated: false });
  const agents = { 'nogg-orchestrator-new': 'codex', 'plan-a': 'pi', 'lead-a': 'claude' };
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: {
    sessionsSource: { current: async () => ({ at: Date.now(), stale: false, error: null, data: { groups: ccuGroups, unmanaged: [] } }) },
    nogg: { call: async (verb, args) => { verbs.push([verb, ...args]); return transcript(args[0], agents[args[0]]); } } } });
  const bound = await server.listen();
  servers.push(server);
  const old = { window: globalThis.window, fetch: globalThis.fetch, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
    add: document.addEventListener, remove: document.removeEventListener };
  const requests = [];
  document.addEventListener = () => {};
  document.removeEventListener = () => {};
  globalThis.setInterval = () => ({ unref() {} });
  globalThis.clearInterval = () => {};
  globalThis.window = { location: { protocol: 'http:', hostname: '127.0.0.1', hash: '' }, localStorage: { getItem: () => null, setItem: () => {} },
    matchMedia: () => ({ matches: false }), sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } };
  globalThis.fetch = async (path, init = {}) => {
    requests.push([init.method ?? 'GET', String(path)]);
    const answer = await send({ port: bound.port, method: init.method ?? 'GET', path: String(path), headers: { Host: `127.0.0.1:${bound.port}` } });
    return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => JSON.parse(answer.body) };
  };
  const view = getView('chat');
  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 2)); };
  try {
    let name = 'nogg-orchestrator-new';
    for (const next of ['plan-a', 'lead-a', 'nogg-orchestrator-new']) {
      const container = new FakeNode('main');
      view.render(container, { name });
      await settle();
      assert.match(textOf(container), new RegExp(name), name + ' is shown');
      // TASK-CFT-003: the title opens the switcher sheet; an entry changes the route.
      const sheet = findAll(container, (n) => n.tag === 'div' && hasCls('chat-switcher')(n))[0];
      await click(findAll(container, hasCls('chat-title'))[0]);
      assert.deepEqual(Object.values(sheetEntries(sheet)).flat().map(([href]) => href).filter((href) => href.startsWith('#/chat/')),
        ['#/chat/nogg-orchestrator-new', '#/chat/lead-a', '#/chat/plan-a']);
      await click(findAll(sheet, (n) => n.getAttribute?.('data-href') === '#/chat/' + next)[0]);
      assert.equal(globalThis.window.location.hash, '#/chat/' + next);
      view.leave();
      name = next;
    }
    assert.ok(requests.every(([method]) => method === 'GET'), 'only reads are sent');
    assert.deepEqual([...new Set(requests.map(([, path]) => path))].sort(),
      ['/api/v1/chat/lead-a', '/api/v1/chat/nogg-orchestrator-new', '/api/v1/chat/plan-a', '/api/v1/planner/chat-voice/status',
        '/api/v1/planner/owner', '/api/v1/sessions'], 'opening the sheet asks only whether this device is enrolled');
    assert.ok(verbs.every(([verb]) => verb === 'chat'), 'nogg sees only the chat read: ' + JSON.stringify(verbs));
  } finally {
    view.leave();
    if (old.window === undefined) delete globalThis.window; else globalThis.window = old.window;
    Object.assign(globalThis, { fetch: old.fetch, setInterval: old.setInterval, clearInterval: old.clearInterval });
    document.addEventListener = old.add;
    document.removeEventListener = old.remove;
  }
});

// --- TASK-CCU-004: history pages and gap recovery ---------------------------------------------

/** A synthetic transcript served with the API's semantics: messages at cursors 10, 20, …; a
 * snapshot holds the newest `window`, a page the newest `size` at or below `before`. */
/** A source time per cursor; every third message has none, as a transcript without times would. */
const STAMP_FOR = (cursor) => (cursor % 30 === 0 ? null : new Date(Date.UTC(2026, 11, 14) + cursor * 1000).toISOString());

function fakeTranscript(count, { window = 100, size = 50 } = {}) {
  const all = Array.from({ length: count }, (_, i) => ({ cursor: (i + 1) * 10, sender: i % 2 ? 'owner' : 'agent', text: `m${i}`, time: STAMP_FOR((i + 1) * 10) }));
  const identity = { session: 'nogg-orchestrator-x', agent: 'claude', conversation: 'c-1' };
  return {
    all, identity,
    add(n) { for (let i = 0; i < n; i += 1) all.push({ cursor: (all.length + 1) * 10, sender: 'agent', text: `m${all.length}`, time: STAMP_FOR((all.length + 1) * 10) }); },
    snapshot() {
      const messages = all.slice(-window);
      return { identity, first: all[0] ?? null, latest: all.at(-1) ?? null, messages, cursor: all.at(-1)?.cursor ?? 0,
        floor: messages[0]?.cursor ?? 0, older: all.length > window ? all.at(-window - 1).cursor : null, truncated: all.length > window };
    },
    events(cursor) {
      const snap = this.snapshot();
      if (cursor > snap.cursor) return { reset: true, gap: false, ...snap };
      if (snap.older !== null && cursor < snap.older) return { reset: false, gap: true, ...snap };
      return { reset: false, gap: false, identity, messages: all.filter((m) => m.cursor > cursor), cursor: snap.cursor, floor: snap.floor };
    },
    page(before) {
      const below = all.filter((m) => m.cursor <= before);
      const messages = below.slice(-size);
      return { page: true, identity, before, older: below.length > size ? below.at(-size - 1).cursor : null, messages };
    },
  };
}

test('TASK-CCU-004: the history model orders by cursor, suppresses duplicates and ignores invalid cursors', () => {
  const history = createChatHistory();
  history.snapshot({ messages: [{ cursor: 30, sender: 'agent', text: 'c' }, { cursor: 10, sender: 'owner', text: 'a' }], cursor: 30, older: 5 });
  history.resume({ messages: [{ cursor: 30, sender: 'agent', text: 'c' }, { cursor: 40, sender: 'agent', text: 'd' },
    { cursor: -1, sender: 'agent', text: 'bad' }, { cursor: 1.5, sender: 'agent', text: 'bad' }, { cursor: 50, sender: 'admin', text: 'bad' }], cursor: 40 });
  history.resume({ messages: [{ cursor: 40, sender: 'agent', text: 'd' }, { cursor: 20, sender: 'owner', text: 'late' }], cursor: 40 });
  assert.deepEqual(history.messages.map((m) => m.text), ['a', 'c', 'd'], 'a resume never inserts below its cursor or twice');
  history.page(null, { page: true, older: null, messages: [{ cursor: 5, sender: 'owner', text: 'zero' }, { cursor: 10, sender: 'owner', text: 'a' },
    { cursor: 99, sender: 'agent', text: 'above the boundary' }] });
  assert.deepEqual(history.messages.map((m) => m.cursor), [5, 10, 30, 40]);
  assert.equal(history.older, null);
  assert.equal(history.cursor, 40);
});

test('TASK-CCU-004: a gap holds the unread limit until its pages fill it; memory stays bounded', () => {
  const history = createChatHistory({ max: 4 });
  history.snapshot({ messages: [{ cursor: 10, sender: 'agent', text: 'a' }], cursor: 10, older: null });
  history.resume({ gap: true, older: 60, messages: [{ cursor: 70, sender: 'agent', text: 'g' }], cursor: 70 });
  assert.deepEqual(history.gaps, [{ after: 10, before: 60 }]);
  assert.equal(history.readLimit(10), 10, 'no read past the start of a missing range');
  history.page(history.gaps[0], { page: true, older: 40, messages: [{ cursor: 50, sender: 'agent', text: 'e' }, { cursor: 60, sender: 'agent', text: 'f' }] });
  assert.deepEqual(history.gaps, [{ after: 10, before: 40 }]);
  history.page(history.gaps[0], { page: true, older: 5, messages: [{ cursor: 20, sender: 'agent', text: 'b' }, { cursor: 40, sender: 'agent', text: 'd' }] });
  assert.deepEqual(history.gaps, []);
  assert.equal(history.readLimit(10), Infinity);
  assert.deepEqual(history.messages.map((m) => m.cursor), [40, 50, 60, 70], 'newer reads push the oldest out');
  assert.equal(history.older, 20, 'what was pushed out stays reachable as older history');
  history.page(null, { page: true, older: null, messages: [{ cursor: 10, sender: 'agent', text: 'a' }, { cursor: 20, sender: 'agent', text: 'b' }] });
  assert.deepEqual(history.messages.map((m) => m.cursor), [10, 20, 40, 50]);
  assert.deepEqual(history.gaps, [{ after: 50, before: 70 }], 'an older page pushes the newest out into a loadable gap');
});

test('TASK-CCU-004: Load older pages back through a multi-page transcript to its first message, in order', async () => {
  const source = fakeTranscript(237);
  const requested = [];
  const panel = createChatPanel({ identity: source.identity, readCursor: null,
    loadPage: async (before) => { requested.push(before); return source.page(before); } });
  panel.apply(source.snapshot());
  assert.equal(panel.messages.length, 100);
  // TASK-CS2-009: the button shows only after a failed automatic load; loadOlder still reads a page.
  assert.equal(findAll(panel.node, hasCls('chat-history-older')).length, 0);
  while (panel.older !== null) assert.equal(await panel.loadOlder(), true);
  assert.deepEqual(panel.messages.map((m) => m.text), source.all.map((m) => m.text));
  assert.equal(requested.length, 3);
  assert.equal(findAll(panel.node, hasCls('chat-history-start')).length, 1);
  assert.equal(new Set(panel.messages.map((m) => m.cursor)).size, 237);
});

test('TASK-CCU-004: a reconnect across a gap recovers the missed range once before anything is marked read', async () => {
  const source = fakeTranscript(30);
  const reads = [];
  const panel = createChatPanel({ identity: source.identity, readCursor: null, isPhone: () => true,
    onRead: (cursor) => reads.push(cursor), loadPage: async (before) => source.page(before) });
  panel.apply(source.snapshot());
  const seen = panel.requestCursor;
  source.add(180);
  panel.apply(source.events(seen));
  assert.ok(panel.gaps.length, 'the missed range is recorded, not skipped');
  panel.markRead();
  assert.equal(panel.cursor, seen, 'mark read stops at the start of the missing range');
  source.add(3);
  panel.apply(source.events(panel.requestCursor));
  assert.equal(await panel.recover(), true);
  assert.deepEqual(panel.gaps, []);
  assert.deepEqual(panel.messages.filter((m) => m.cursor > seen).map((m) => m.text), source.all.filter((m) => m.cursor > seen).map((m) => m.text));
  panel.apply(source.events(panel.requestCursor));
  assert.equal(new Set(panel.messages.map((m) => m.cursor)).size, panel.messages.length, 'newer messages arrive once');
  panel.markRead();
  assert.equal(panel.cursor, source.all.at(-1).cursor);
  assert.ok(reads.every((cursor, i) => i === 0 || cursor >= reads[i - 1]));
});

test('TASK-CCU-004: a failed or reset page shows a source error and never advances past the gap', async () => {
  const source = fakeTranscript(10);
  let fail = true;
  const panel = createChatPanel({ identity: source.identity, readCursor: null,
    loadPage: async (before) => { if (fail) throw new Error('the recorded conversation cannot be read safely'); return source.page(before); } });
  panel.apply(source.snapshot());
  const seen = panel.requestCursor;
  source.add(150);
  panel.apply(source.events(seen));
  assert.equal(await panel.recover(), false);
  assert.match(textOf(panel.node), /cannot be read safely/);
  assert.equal(findAll(panel.node, hasCls('chat-gap')).length, 1);
  panel.markRead();
  assert.equal(panel.cursor, seen);
  fail = false;
  assert.equal(await panel.recover(), true);
  assert.equal(findAll(panel.node, hasCls('chat-gap')).length, 0);
  const shrunk = fakeTranscript(2);
  const reset = createChatPanel({ identity: shrunk.identity, readCursor: null,
    loadPage: async () => ({ reset: true, ...shrunk.snapshot() }) });
  reset.apply({ ...fakeTranscript(150).snapshot() });
  assert.equal(await reset.loadOlder(), false);
  assert.deepEqual(reset.messages.map((m) => m.text), ['m0', 'm1'], 'a reset page replaces the stale window');
});

test('TASK-CCU-004: a gap answer in the view reads history pages and keeps the source error visible until it completes', async () => {
  const source = fakeTranscript(20);
  const first = source.snapshot();
  source.add(150);
  let pages = 'fail';
  const run = await renderChat('nogg-orchestrator-x', (path) => {
    if (path.includes('/history?')) {
      return pages === 'fail' ? chatError(503, 'transcript_unavailable') : chatOk(source.page(Number(path.split('before=')[1])));
    }
    if (path.includes('/events?')) return chatOk(source.events(Number(path.split('cursor=')[1])));
    return chatOk(first);
  });
  try {
    await run.tick();
    await run.settle();
    assert.ok(run.calls.some((path) => /\/history\?before=\d+$/.test(path)));
    assert.deepEqual(run.states(), ['unavailable']);
    assert.match(textOf(run.container), /Verpasste Nachrichten/);
    pages = 'ok';
    await click(findAll(run.container, hasCls('chat-state-action'))[0]);
    await run.settle();
    await run.settle();
    assert.deepEqual(run.states(), []);
    assert.equal(findAll(run.container, hasCls('chat-gap')).length, 0);
  } finally { run.restore(); }
});

test('TASK-CCU-004: after a reload, a stored read cursor below the snapshot stops at the unseen range', async () => {
  const source = fakeTranscript(300);
  const stored = source.all[9].cursor;
  const reads = [];
  const panel = createChatPanel({ identity: source.identity, readCursor: stored, isPhone: () => true,
    onRead: (cursor) => reads.push(cursor), loadPage: async (before) => source.page(before) });
  panel.apply(source.snapshot());
  assert.deepEqual(panel.gaps, [{ after: stored, before: source.snapshot().older }]);
  assert.equal(findAll(panel.node, hasCls('chat-gap')).length, 1, 'the unseen range is rendered as a gap');
  await click(findAll(panel.node, (n) => n.tag === 'button' && textOf(n) === 'Neueste Nachricht als gelesen markieren')[0]);
  panel.pane.clientHeight = 100; panel.pane.scrollHeight = 100; panel.pane.scrollTop = 0;
  for (const listener of panel.pane.listeners.scroll ?? []) listener({});
  assert.equal(panel.cursor, stored, 'mark read and phone follow stop at the gap');
  assert.ok(reads.every((cursor) => cursor <= stored));
  assert.equal(await panel.recover(), true);
  panel.markRead();
  assert.equal(panel.cursor, source.all.at(-1).cursor);
  assert.deepEqual(panel.messages.filter((m) => m.cursor > stored).map((m) => m.text), source.all.slice(10).map((m) => m.text));
});

const STAMP = '2026-12-14T20:01:02.345Z';
const clock = { locale: 'en-GB', timeZone: 'UTC' };
const bubbles = (root) => findAll(root, (n) => n.tag === 'li' && n.className.includes('chat-message'));
const byText = (root, label) => findAll(root, (n) => n.tag === 'button' && textOf(n) === label)[0];

test('TASK-CCU-005: bubbles show sender and localized source time; a missing time is labelled unavailable', () => {
  assert.equal(formatChatTime(STAMP, clock), '14 Dec 2026, 20:01');
  for (const bad of [null, '', 'yesterday', '2026-12-14T20:01:02', 17e11]) assert.equal(formatChatTime(bad, clock), null);
  const identity = { session: 's', agent: 'pi', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 10, clock });
  const one = { cursor: 10, sender: 'owner', text: 'hello <b>x</b>', time: STAMP };
  const two = { cursor: 20, sender: 'agent', text: 'reply', time: 'not a time' };
  panel.apply({ identity, first: one, latest: two, messages: [one, two], cursor: 20, floor: 10 });
  const [owner, agent] = bubbles(panel.pane);
  assert.ok(owner.className.includes('chat-message-owner') && agent.className.includes('chat-message-agent'));
  assert.equal(textOf(findAll(owner, hasCls('chat-message-sender'))[0]), 'Du');
  const time = findAll(owner, (n) => n.tag === 'time')[0];
  assert.equal(time.getAttribute('datetime'), STAMP);
  assert.equal(textOf(time), '20:01');
  assert.equal(time.getAttribute('aria-label'), '14 Dec 2026, 20:01', 'the full date and time is the accessible name');
  assert.equal(textOf(findAll(agent, hasCls('chat-message-sender'))[0]), 'Pi');
  assert.equal(findAll(agent, (n) => n.tag === 'time').length, 0, 'no time is invented');
  assert.equal(textOf(findAll(agent, hasCls('is-unavailable'))[0]), 'Zeit nicht verfügbar');
  assert.equal(findAll(panel.node, (n) => n.tag === 'b').length, 0, 'message content stays inert text');
  assert.match(textOf(owner), /Du.*20:01.*hello <b>x<\/b>/s);
  assert.match(textOf(agent), /Pi.*Zeit nicht verfügbar.*reply/s);
});

test('TASK-CPX-006: day labels, short German times, grouped bylines and the beginning marker', () => {
  const now = Date.parse('2026-12-17T10:00:00Z');
  const de = { timeZone: 'Europe/Berlin', now };
  assert.equal(chatDayLabel('2026-12-17T08:00:00Z', de), 'Heute');
  assert.equal(chatDayLabel('2026-12-16T23:30:00Z', de), 'Heute', 'the local day, not the UTC day');
  assert.equal(chatDayLabel('2026-12-16T08:00:00Z', de), 'Gestern');
  assert.equal(chatDayLabel('2026-12-10T08:00:00Z', de), '10. Dez.');
  assert.equal(chatDayLabel('2025-12-10T08:00:00Z', de), '10. Dez. 2025');
  assert.equal(chatDayLabel('nope', de), null);
  assert.equal(formatChatShortTime('2026-12-17T15:03:00Z', de), '16:03');
  assert.equal(formatChatTime('2026-12-17T15:03:00Z', de), '17.12.2026, 16:03');
  const at = (m) => new Date(Date.parse('2026-12-17T08:00:00Z') + m * 60_000).toISOString();
  assert.equal(chatSharesByline({ sender: 'agent', time: at(0) }, { sender: 'agent', time: at(3) }), true);
  assert.equal(chatSharesByline({ sender: 'agent', time: at(0) }, { sender: 'agent', time: at(6) }), false);
  assert.equal(chatSharesByline({ sender: 'owner', time: at(0) }, { sender: 'agent', time: at(1) }), false);
  assert.equal(chatSharesByline({ sender: 'agent', time: null }, { sender: 'agent', time: at(1) }), false);
  const identity = { session: 's', agent: 'pi', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 60, clock: de });
  const messages = [
    { cursor: 10, sender: 'agent', text: 'y', time: '2026-12-16T08:00:00Z' },
    { cursor: 20, sender: 'agent', text: 'a', time: at(0) },
    { cursor: 30, sender: 'agent', text: 'b', time: at(3) },
    { cursor: 40, sender: 'agent', text: 'c', time: at(9) },
    { cursor: 50, sender: 'agent', text: 'd', time: null },
    { cursor: 60, sender: 'agent', text: 'e', time: null }];
  panel.apply({ identity, first: messages[0], latest: messages[5], messages, cursor: 60, floor: 10 });
  const items = panel.pane.children[0].children;
  const kinds = items.map((n) => n.className.includes('chat-day') ? 'day:' + textOf(n)
    : n.className.includes('chat-history-start') ? 'start' : n.getAttribute('data-message-cursor'));
  assert.deepEqual(kinds, ['start', 'day:Gestern', '10', 'day:Heute', '20', '30', '40', '50', '60']);
  assert.equal(textOf(items[0]), 'Beginn des Gesprächs');
  const meta = (cursor) => findAll(items.find((n) => n.getAttribute('data-message-cursor') === cursor), hasCls('chat-message-meta')).length;
  assert.equal(meta('30'), 0, 'three minutes later shares the byline');
  assert.equal(meta('40'), 1, 'six minutes later has its own byline');
  assert.equal(meta('50'), 1);
  assert.equal(meta('60'), 1, 'without times nothing is grouped');
  const unavailable = findAll(items.find((n) => n.getAttribute('data-message-cursor') === '50'), hasCls('is-unavailable'))[0];
  assert.equal(textOf(unavailable), 'Zeit nicht verfügbar');
  const time = findAll(items.find((n) => n.getAttribute('data-message-cursor') === '20'), (n) => n.tag === 'time')[0];
  assert.equal(textOf(time), '09:00');
  assert.equal(time.getAttribute('aria-label'), '17.12.2026, 09:00');
  const partial = createChatPanel({ identity, readCursor: 60, clock: de, loadPage: async () => ({}) });
  partial.apply({ identity, first: messages[0], latest: messages[5], messages: messages.slice(2), cursor: 60, floor: 30, older: 20 });
  assert.equal(findAll(partial.node, hasCls('chat-history-start')).length, 0, 'no beginning marker before the first message is loaded');
});

test('TASK-CCU-005: the unread divider precedes the first unread message and is a labelled separator', () => {
  const identity = { session: 's', agent: 'claude', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 20, clock });
  const messages = [10, 20, 30, 40].map((cursor) => ({ cursor, sender: 'agent', text: 'm' + cursor, time: STAMP }));
  panel.apply({ identity, first: messages[0], latest: messages[3], messages, cursor: 40, floor: 10 });
  const items = panel.pane.children[0].children;
  const marker = items.findIndex((n) => n.className.includes('chat-unread-marker'));
  assert.equal(items[marker + 1].getAttribute('data-message-cursor'), '30');
  assert.equal(items[marker - 1].getAttribute('data-message-cursor'), '20');
  const divider = findAll(items[marker], hasCls('chat-unread-divider'))[0];
  assert.equal(divider.getAttribute('role'), 'separator');
  assert.equal(divider.getAttribute('aria-label'), 'Ungelesene Nachrichten beginnen hier');
});

test('TASK-CCU-005: sticky jump controls move focus to the start or latest message and announce it', async () => {
  const source = fakeTranscript(150);
  const panel = createChatPanel({ identity: source.identity, readCursor: null, isPhone: () => false,
    loadPage: async (before) => source.page(before) });
  const start = byText(panel.jumps, 'Zum Anfang');
  const latest = findAll(panel.node, hasCls('chat-jump-latest'))[0];
  assert.equal(latest.getAttribute('aria-label'), 'Zur neuesten Nachricht');
  assert.equal(findAll(panel.node, hasCls('chat-jumps')).length, 0, 'no jump row inside the panel');
  assert.ok(start.hasAttribute('disabled') && latest.hasAttribute('disabled'), 'nothing to jump to before messages load');
  panel.apply(source.snapshot());
  assert.ok(!start.hasAttribute('disabled') && !latest.hasAttribute('disabled'));
  const nav = panel.jumps;
  assert.ok(nav.className.includes('chat-jumps') && nav.getAttribute('aria-label'));
  const paneWrap = findAll(panel.node, hasCls('chat-pane-wrap'))[0];
  assert.ok(latest.className.includes('chat-jump-latest') && paneWrap.children.includes(latest));
  for (const item of bubbles(panel.pane)) assert.equal(item.getAttribute('tabindex'), '-1', 'a jump target can take focus');
  const readBefore = panel.cursor;
  const focused = [];
  for (const item of bubbles(panel.pane)) item.focus = () => focused.push(item.getAttribute('data-message-cursor'));
  // TASK-CX4-002: while older messages are not loaded, Zum Anfang reaches the first message's row.
  for (const item of findAll(panel.pane, hasCls('chat-first-message'))) item.focus = () => focused.push('first:' + item.getAttribute('data-first-cursor'));
  const scrolls = [];
  panel.pane.scrollHeight = 900; panel.pane.clientHeight = 100;
  panel.pane.scrollTo = (value) => scrolls.push(value);
  let actualTop = 0;
  let maxTop = 800;
  Object.defineProperty(panel.pane, 'scrollTop', { configurable: true, get: () => actualTop,
    set: (value) => { actualTop = Math.min(value, maxTop); } });
  await click(start);
  assert.equal(panel.pane.scrollTop, 0);
  assert.equal(focused.at(-1), 'first:' + source.all[0].cursor);
  assert.match(textOf(findAll(panel.jumps, hasCls('chat-jump-status'))[0]), /ersten Nachricht des Gesprächs/);
  assert.ok(!latest.hasAttribute('hidden'), 'away from the bottom the latest control shows');
  await click(latest);
  assert.equal(panel.pane.scrollTop, 800, 'scrollTop is clamped to the actual scroll end');
  assert.equal(focused.at(-1), String(panel.messages.at(-1).cursor));
  assert.deepEqual(scrolls.map((s) => s.behavior), ['instant', 'instant']);
  assert.ok(latest.hasAttribute('hidden'), 'at the latest message the control hides again');
  assert.equal(panel.cursor, readBefore, 'jumping on desktop leaves the read cursor alone');
  assert.equal(findAll(panel.jumps, hasCls('chat-jump-status'))[0].getAttribute('role'), 'status');
  maxTop = 500;
  actualTop = 30;
  await click(latest);
  assert.match(textOf(findAll(panel.jumps, hasCls('chat-jump-status'))[0]), /neueste Nachricht wurde nicht erreicht/,
    'a scroll that stops short never claims latest');
  while (panel.older !== null) await panel.loadOlder();
  for (const item of bubbles(panel.pane)) item.focus = () => {};
  await click(byText(panel.jumps, 'Zum Anfang'));
  assert.match(textOf(findAll(panel.jumps, hasCls('chat-jump-status'))[0]), /ersten Nachricht des Gesprächs/);
});

test('TASK-CCU-005: older and newer pages keep the reading anchor, times and unread boundary', async () => {
  const source = fakeTranscript(180);
  const readAt = source.all[120].cursor;
  const panel = createChatPanel({ identity: source.identity, readCursor: readAt, isPhone: () => false, clock,
    loadPage: async (before) => source.page(before) });
  panel.apply(source.snapshot());
  panel.pane.clientHeight = 100; panel.pane.scrollHeight = 5000; readerScroll(panel.pane, 1200);
  const scrollHeight = Object.getOwnPropertyDescriptor(panel.pane, 'scrollHeight');
  let grow = 0;
  Object.defineProperty(panel.pane, 'scrollHeight', { configurable: true, get: () => 5000 + grow });
  const older = panel.loadOlder();
  grow = 2000;
  await older;
  assert.equal(panel.pane.scrollTop, 3200, 'the same message stays in view after older history arrives');
  Object.defineProperty(panel.pane, 'scrollHeight', scrollHeight ?? { value: 7000, writable: true });
  source.add(5);
  panel.pane.scrollTop = 3200;
  panel.apply(source.events(panel.requestCursor));
  assert.equal(panel.pane.scrollTop, 3200, 'a newer page never pulls a reader away from the anchor');
  assert.equal(panel.cursor, readAt, 'paging never advances the unread boundary');
  const items = panel.pane.children[0].children;
  const marker = items.findIndex((n) => n.className.includes('chat-unread-marker'));
  assert.equal(Number(items[marker + 1].getAttribute('data-message-cursor')), source.all[121].cursor);
  assert.ok(panel.messages.every((m) => m.time === STAMP_FOR(m.cursor)));
});

// TASK-CCU-006: the Reply flow in a sticky chat dock, gated by the existing step-up.
const replyStates = (node) => node.getAttribute('data-reply-state');
function ccu6Deps(answer = { result: 'started' }) {
  const posts = [];
  const confirms = [];
  const deps = {
    confirm: (text) => { confirms.push(text); return true; },
    randomUUID: () => '0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D',
    fetch: async (path, init) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posts.push({ path, body: JSON.parse(init.body) });
      if (path.endsWith('/step-up')) return { status: 200, json: async () => ({ step_up: 'f'.repeat(64) }) };
      return { status: answer?.error ? 409 : 200, json: async () => answer };
    },
  };
  return { posts, confirms, deps };
}

test('TASK-CCL-002: opening re-aligns to the newest message after the layout settles', async () => {
  const savedFrame = globalThis.requestAnimationFrame;
  const savedCancel = globalThis.cancelAnimationFrame;
  const savedFonts = document.fonts;
  const frames = new Map();
  let nextFrame = 0;
  let finishFonts;
  document.fonts = { ready: new Promise((resolve) => { finishFonts = resolve; }) };
  globalThis.requestAnimationFrame = (callback) => { const id = ++nextFrame; frames.set(id, callback); return id; };
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  const flushFrame = () => { const [id, callback] = frames.entries().next().value; frames.delete(id); callback(); };
  const run = await renderChatFirst(true, []);
  try {
    assert.equal(run.pane.scrollTop, 700, 'the first pass uses the current scroll end');
    Object.defineProperty(run.pane, 'scrollHeight', { configurable: true, value: 1200 });
    flushFrame();
    assert.equal(run.pane.scrollTop, 700, 'the second frame is still pending');
    flushFrame();
    assert.equal(run.pane.scrollTop, 1100, 'the settled pane is at its newest-message boundary');
    Object.defineProperty(run.pane, 'scrollHeight', { configurable: true, value: 1300 });
    finishFonts();
    await run.settle();
    flushFrame();
    flushFrame();
    assert.equal(run.pane.scrollTop, 1200, 'font readiness triggers a final alignment to the resized content');
  } finally {
    run.restore();
    if (savedFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = savedFrame;
    if (savedCancel === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = savedCancel;
    if (savedFonts === undefined) delete document.fonts;
    else document.fonts = savedFonts;
  }
});

test('TASK-CCL-002: scrolling away cancels alignment and leaving Chat cancels queued frames and font completion', async () => {
  const savedFrame = globalThis.requestAnimationFrame;
  const savedCancel = globalThis.cancelAnimationFrame;
  const savedFonts = document.fonts;
  const frames = new Map();
  let nextFrame = 0;
  let finishFonts;
  document.fonts = { ready: new Promise((resolve) => { finishFonts = resolve; }) };
  globalThis.requestAnimationFrame = (callback) => { const id = ++nextFrame; frames.set(id, callback); return id; };
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  const settleGlobals = () => {
    if (savedFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = savedFrame;
    if (savedCancel === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = savedCancel;
    if (savedFonts === undefined) delete document.fonts;
    else document.fonts = savedFonts;
  };
  const moved = await renderChatFirst(true, []);
  try {
    moved.pane.scrollTop = 120;
    for (const listener of moved.pane.listeners.wheel ?? []) listener({});
    for (const listener of moved.pane.listeners.scroll ?? []) listener({});
    assert.equal(frames.size, 0, 'a reader who moves away cancels queued animation frames');
    finishFonts();
    await moved.settle();
    assert.equal(frames.size, 0, 'late font readiness cannot pull the reader back to latest');
    assert.equal(moved.pane.scrollTop, 120);
  } finally { moved.restore(); }

  let finishTeardownFonts;
  document.fonts = { ready: new Promise((resolve) => { finishTeardownFonts = resolve; }) };
  const leaving = await renderChatFirst(true, []);
  try {
    assert.ok(frames.size > 0, 'layout alignment is queued before the view leaves');
    leaving.restore();
    assert.equal(frames.size, 0, 'view teardown cancels queued animation frames');
    finishTeardownFonts();
    await leaving.settle();
    assert.equal(frames.size, 0, 'view teardown invalidates the pending font completion');
  } finally {
    leaving.restore();
    settleGlobals();
  }
});

test('TASK-CCU-006, TASK-CCC-004, TASK-CPX-001: ready, confirm and ready-with-result composer states; no step-up for a send', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const { posts, deps } = ccu6Deps();
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
  assert.equal(replyStates(flow.node), 'ready');
  assert.equal(flow.state, 'ready', 'the composer row is there at once');
  const { message: m } = await import('../web/messages.js');
  assert.match(textOf(findAll(flow.node, hasCls('chat-reply-reason'))[0]), new RegExp(m('reply.gatedReason').slice(0, 20)), 'the gated reason is the send icon\'s description');
  assert.equal(posts.length, 0, 'drawing the composer sends nothing');
  findAll(flow.node, (n) => n.tag === 'textarea')[0].value = 'Weiter.';
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].body, { idempotency_key: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d',
    text: 'Weiter.', confirmed: true, agent: 'claude', conversation: 'c' });
  assert.equal(flow.state, 'ready', 'after a send the composer row is back');
  assert.equal(findAll(flow.node, (n) => n.tag === 'textarea')[0].value, '', 'with an empty draft');
  assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0, 'TASK-CPY-001: a started send shows no notice above the row');
  assert.equal(findAll(flow.node, hasCls('chat-reply-code')).length, 0, 'the next message needs no code either');
});

test('SPEC-2owtx: resultText maps owner_required and login_required to distinct texts; owner_required carries the enrol link', async () => {
  const { resultText } = await import('../web/chat-reply.js');
  const { message: m } = await import('../web/messages.js');
  const owner = resultText({ error: { code: 'owner_required' } });
  const login = resultText({ error: { code: 'login_required' } });
  assert.equal(owner.text, m('reply.notEnrolled'));
  assert.equal(login.text, m('reply.loginEnded'));
  assert.notEqual(owner.text, login.text);
  assert.deepEqual(owner.action, { href: '#/devices', label: m('waiting.enrol') });
  assert.equal(login.action.href, '#/login');
});

test('TASK-CCC-004: a revoked device or ended login is reported and never retried', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const { message: m } = await import('../web/messages.js');
  for (const code of ['owner_required', 'login_required']) {
    const { posts, deps } = ccu6Deps({ error: { code, message: 'x' } });
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
    findAll(flow.node, (n) => n.tag === 'textarea')[0].value = 'Weiter.';
    await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
    assert.equal(posts.length, 1, `${code}: one attempt, no retry`);
    const own = code === 'owner_required' ? { key: 'reply.notEnrolled', href: '#/devices', label: 'waiting.enrol' }
      : { key: 'reply.loginEnded', href: '#/login', label: 'chat.loginAction' };
    const result = findAll(flow.node, hasCls('chat-reply-result'))[0];
    assert.ok(textOf(result).includes(m(own.key)), `${code}: its own text`);
    const link = findAll(result, hasCls('chat-reply-result-action'))[0];
    assert.equal(link.attributes?.href ?? link.getAttribute?.('href'), own.href, `${code}: the way forward`);
    assert.equal(textOf(link), m(own.label));
    assert.equal(flow.draft, 'Weiter.', `${code}: a refused draft is kept`);
  }
});

test('TASK-CCU-006: every step is reachable by keyboard: native buttons, labelled fields and moved focus', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const { deps } = ccu6Deps();
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
  const scrolled = [];
  assert.ok(findAll(flow.node, hasCls('chat-reply-send'))[0].tag === 'button', 'send is a native button');
  assert.ok(findAll(flow.node, hasCls('chat-reply-cancel'))[0].tag === 'button', 'clear is a native button');
  const text = findAll(flow.node, (n) => n.tag === 'textarea')[0];
  const { message: m } = await import('../web/messages.js');
  assert.equal(text.getAttribute('aria-label'), m('reply.textLabel'), 'the field keeps its label as an accessible name');
  assert.equal(findAll(flow.node, hasCls('chat-reply-send'))[0].getAttribute('aria-label'), m('reply.send'), 'the icon send control has an accessible name');
  text.scrollIntoView = () => scrolled.push(text);
  for (const listener of text.listeners.focus ?? []) listener({});
  assert.deepEqual(scrolled, [text], 'a focused composer is brought into view above the keyboard');
});

test('TASK-CCU-006: the rendered view puts Reply in the chat dock after the transcript, and sends nothing on its own', async () => {
  const run = await renderChat('nogg-orchestrator-x', () => chatOk(chatSnapshot));
  try {
    const docks = findAll(run.container, hasCls('chat-dock'));
    assert.equal(docks.length, 1);
    assert.equal(findAll(docks[0], hasCls('chat-reply-open')).length, 0, 'TASK-CPX-001: no Reply step');
    assert.equal(findAll(docks[0], (n) => n.tag === 'textarea').length, 1, 'the composer sits in the dock at once');
    assert.equal(findAll(docks[0], hasCls('chat-reply-send')).length, 1);
    assert.ok(run.calls.every((path) => !path.includes('chat-send')), 'no send request without a confirmation');
    const body = findAll(run.container, hasCls('chat-body'))[0];
    const order = body.children.map((n) => String(n.className));
    assert.ok(order.indexOf('chat-dock') > order.findIndex((c) => c.includes('chat-panel')), 'the dock follows the transcript');
  } finally { run.restore(); }
});

for (const [viewport, phone] of [['desktop', false], ['narrow phone', true]]) {
  test(`TASK-CCU-006: at a ${viewport} viewport with the keyboard open the docked composer stays reachable and focused`, async () => {
    const focused = [];
    const revealed = [];
    FakeNode.prototype.focus = function focus() { focused.push(this); };
    FakeNode.prototype.scrollIntoView = function scrollIntoView() { revealed.push(this); };
    const sent = [];
    const oldConfirm = globalThis.confirm;
    globalThis.confirm = () => false;
    const run = await renderChat('nogg-orchestrator-x', (path) => {
      if (path === '/api/v1/csrf') return { status: 200, body: { token: 't' } };
      if (path.endsWith('/step-up')) { sent.push(path); return { status: 200, body: { step_up: 'f'.repeat(64) } }; }
      if (path.includes('chat-send')) { sent.push(path); return { status: 200, body: { result: 'started' } }; }
      return chatOk(chatSnapshot);
    }, { phone });
    try {
      // The shell marks an open keyboard while a text field has the focus (shell.js).
      const shell = new FakeNode('div');
      shell.setAttribute('class', 'app-shell');
      shell.setAttribute('data-keyboard', 'open');
      shell.appendChild(run.container);
      const dock = findAll(run.container, hasCls('chat-dock'))[0];
      assert.ok(dock, 'the dock is rendered');
      assert.equal(findAll(dock, hasCls('chat-reply-code')).length, 0, 'no code is asked for');
      const text = findAll(dock, (n) => n.tag === 'textarea')[0];
      assert.ok(text, 'the composer is in the dock at once');
      assert.ok(!focused.includes(text), 'the first draw does not take the focus (no uninvited keyboard)');
      for (const listener of text.listeners.focus ?? []) listener({});
      assert.equal(revealed.at(-1), text, 'the focused composer is brought into view above the keyboard');
      assert.equal(findAll(dock, hasCls('chat-reply-send')).length, 1, 'Send stays in the dock');
      text.value = 'Weiter.';
      await click(findAll(dock, hasCls('chat-reply-send'))[0]);
      assert.equal(sent.length, 1, 'the send tap sends once');
      const after = findAll(dock, (n) => n.tag === 'textarea')[0];
      assert.equal(after.value, '');
      assert.ok(!focused.includes(after), 'after a send the field is not refocused');
    } finally {
      run.restore();
      globalThis.confirm = oldConfirm;
      delete FakeNode.prototype.focus;
      delete FakeNode.prototype.scrollIntoView;
    }
  });
}

// TASK-CCL-001: the rendered Chat is chat-first on desktop and phone. A pane reports a fixed
// scroll geometry so the opening position and the phone follow rule are observable.
const ccl = (cursor, text) => ({ cursor, sender: cursor % 2 ? 'agent' : 'owner', text, time: STAMP });
const cclSnapshot = { identity: chatIdentity, first: ccl(1, 'hello'), latest: ccl(3, 'third'),
  messages: [ccl(1, 'hello'), ccl(2, 'second'), ccl(3, 'third')], cursor: 3, floor: 1, truncated: false };

async function renderChatFirst(phone, events) {
  Object.defineProperty(FakeNode.prototype, 'scrollHeight', { configurable: true, get() { return 800; } });
  FakeNode.prototype.clientHeight = 100;
  const scrolls = [];
  FakeNode.prototype.scrollTo = function scrollTo(value) { scrolls.push(value); };
  const run = await renderChat('nogg-orchestrator-x', (path) => (path.includes('/events?') ? chatOk(events.shift())
    : path === '/api/v1/sessions' ? chatOk({ groups: { orchestrator: [] } }) : chatOk(cclSnapshot)), { phone });
  const restore = run.restore;
  run.restore = () => {
    restore();
    delete FakeNode.prototype.scrollHeight;
    delete FakeNode.prototype.clientHeight;
    delete FakeNode.prototype.scrollTo;
  };
  return { ...run, scrolls, pane: findAll(run.container, hasCls('chat-pane'))[0],
    header: findAll(run.container, hasCls('chat-header'))[0] };
}

for (const [viewport, phone] of [['desktop', false], ['phone', true]]) {
  test(`TASK-CCL-001: ${viewport} Chat has a compact header and the transcript, not a summary stack, before the dock`, async () => {
    const run = await renderChatFirst(phone, []);
    try {
      const view = findAll(run.container, hasCls('chat-view'))[0];
      assert.equal(run.container.children.length, 1, 'one chat-first column');
      assert.equal(view.children[0], run.header, 'the header comes first');
      assert.equal(findAll(run.header, hasCls('chat-title')).length, 1, 'the title that opens the switcher is in the header');
      assert.equal(findAll(run.header, (n) => n.tag === 'select').length, 0, 'TASK-CFT-003: no <select>');
      assert.equal(findAll(run.header, (n) => n.tag === 'h1').length, 1);
      assert.equal(findAll(run.header, hasCls('chat-switcher-selected')).length, 0, 'the selected-session summary is omitted');
      assert.equal(findAll(run.header, (n) => n.tag === 'label' && textOf(n) === 'Gespräch').length, 0, 'the compact selector has no separate label');
      assert.equal(findAll(run.header, hasCls('chat-status')).length, 1, 'the load status remains as an inline hint');
      assert.equal(findAll(run.header, hasCls('chat-details-link'))[0].getAttribute('href'), '#/session/nogg-orchestrator-x');
      assert.equal(findAll(run.container, hasCls('chat-boundary')).length, 0, 'no first/latest summary card');
      assert.doesNotMatch(textOf(run.container), /Erste Nachricht|Nur lesbares Transkript/);
      const body = findAll(view, hasCls('chat-body'))[0];
      assert.deepEqual(body.children.map((n) => String(n.className)), ['chat-panel', 'chat-working-slot', 'chat-pinned', 'chat-dock'], 'transcript, its working line (TASK-CX4-004), the pinned cards (TASK-CST-001), then the docked composer');
      const panel = body.children[0];
      const paneWrap = panel.children.at(-1);
      assert.ok(paneWrap.className.includes('chat-pane-wrap') && paneWrap.children.includes(run.pane), 'the pane is the last, expanding region of the transcript');
      // TASK-CCC-002: no jump row above the pane; Zum Anfang sits in the compact header.
      assert.deepEqual(panel.children.map((n) => String(n.className)), ['chat-history-status', 'chat-pane-wrap'], 'no stray row above the transcript');
      assert.equal(findAll(panel, hasCls('chat-jumps')).length, 0);
      assert.equal(findAll(panel, hasCls('chat-jump-start')).length, 0);
      // TASK-CPX-004: Zum Anfang and the details link sit in the header's one overflow control.
      const more = findAll(run.header, hasCls('chat-more'))[0];
      assert.equal(findAll(more, hasCls('chat-jump-start')).length, 1, 'Zum Anfang is in the overflow control');
      assert.equal(findAll(panel, hasCls('chat-jump-latest')).length, 1);
      assert.ok(findAll(panel, hasCls('chat-jump-latest'))[0].hasAttribute('hidden'), 'at the bottom the latest control is hidden');
      assert.equal(findAll(run.header, hasCls('chat-read-status')).length, 0, 'unread controls live with the transcript divider');
      assert.equal(run.pane.scrollTop + run.pane.clientHeight, run.pane.scrollHeight, 'opening reaches the actual scroll end and shows the newest loaded message');
      const dock = body.children.at(-1);
      assert.equal(findAll(dock, hasCls('chat-reply-open')).length, 0, 'TASK-CPX-001: no Reply step');
      assert.equal(findAll(dock, (n) => n.tag === 'textarea').length, 1, 'the composer row is in the dock at once');
    } finally { run.restore(); }
  });
}

test('TASK-CCL-001, TASK-CPY-002: a pinned phone follows smoothly; reading older history keeps the anchor', async () => {
  const run = await renderChatFirst(true, [
    { messages: [ccl(4, 'fourth')], cursor: 4 },
    { messages: [ccl(5, 'fifth')], cursor: 5 },
  ]);
  try {
    run.pane.scrollTop = 700;
    await run.tick();
    await run.settle();
    assert.deepEqual(run.scrolls.at(-1), { top: 700, behavior: 'smooth' }, 'already at latest: follow smoothly to the scroll end');
    assert.equal(run.pane.scrollTop, 700, 'reading the new message preserves the pane bottom after repaint');
    assert.equal(findAll(run.container, hasCls('chat-unread-marker')).length, 0, 'the followed message is read');
    assert.equal(findAll(run.container, (node) => node.tag === 'button' && textOf(node) === 'Neueste Nachricht als gelesen markieren').length, 0,
      'the mark-read action is absent after the last unread message is followed');
    assert.doesNotMatch(textOf(run.container), /Keine ungelesenen Nachrichten/, 'the no-unread copy is not duplicated outside the transcript');
    const seen = run.scrolls.length;
    readerScroll(run.pane, 120);
    await run.tick();
    await run.settle();
    assert.equal(run.scrolls.length, seen, 'no follow while reading older history');
    assert.equal(run.pane.scrollTop, 120, 'the reading anchor is preserved');
    assert.match(textOf(run.container), /1 ungelesene Nachricht/);
    const items = run.pane.children[0].children;
    const marker = items.findIndex((n) => n.className.includes('chat-unread-marker'));
    assert.equal(items[marker + 1].getAttribute('data-message-cursor'), '5', 'the inline divider precedes the unread message');
    assert.ok(!findAll(run.container, hasCls('chat-jump-latest'))[0].hasAttribute('disabled'));
  } finally { run.restore(); }
});

test('TASK-CCL-001, TASK-CPY-002: on desktop a new message never moves a reader who scrolled up and stays unread', async () => {
  const run = await renderChatFirst(false, [{ messages: [ccl(4, 'fourth')], cursor: 4 }]);
  try {
    readerScroll(run.pane, 300);
    await run.tick();
    await run.settle();
    assert.equal(run.scrolls.length, 0);
    assert.equal(run.pane.scrollTop, 300);
    assert.match(textOf(run.container), /1 ungelesene Nachricht/);
  } finally { run.restore(); }
});

test('TASK-CCL-001: an empty conversation shows an inline empty state inside the transcript pane', async () => {
  const run = await renderChat('nogg-orchestrator-x', (path) => (path === '/api/v1/sessions'
    ? chatOk({ groups: { orchestrator: [] } }) : chatOk(chatSnapshot)));
  try {
    const pane = findAll(run.container, hasCls('chat-pane'))[0];
    const empty = findAll(pane, hasCls('chat-empty'));
    assert.equal(empty.length, 1, 'the pane is never blank');
    assert.equal(textOf(empty[0]), 'Hier wurde noch nichts geschrieben. Schreib unten die erste Nachricht.',
      'TASK-CPX-004: nothing written yet, and the composer is pointed to when the conversation can be answered');
    assert.equal(findAll(pane, hasCls('chat-message')).length, 0);
  } finally { run.restore(); }
});

for (const [viewport, phone] of [['desktop', false], ['phone', true]]) {
  test(`TASK-CCL-001, TASK-CPX-001: ${viewport} dock holds the ready composer at once`, async () => {
    const run = await renderChat('nogg-orchestrator-x', (path) => {
      if (path === '/api/v1/csrf') return { status: 200, body: { token: 't' } };
      if (path.endsWith('/step-up')) return { status: 200, body: { step_up: 'f'.repeat(64) } };
      if (path === '/api/v1/sessions') return chatOk({ groups: { orchestrator: [] } });
      return chatOk(cclSnapshot);
    }, { phone });
    try {
      const dock = findAll(run.container, hasCls('chat-dock'))[0];
      assert.equal(findAll(dock, hasCls('chat-reply-open')).length, 0, 'no Reply step');
      assert.equal(findAll(dock, (n) => n.tag === 'textarea').length, 1, 'ready: the composer is inside the dock');
      assert.equal(findAll(dock, hasCls('chat-reply-send')).length, 1);
      assert.ok(run.calls.every((path) => !path.includes('/chat-send')), 'nothing is sent');
    } finally { run.restore(); }
  });
}

test('TASK-CCC-003: owner and agent messages keep order, text, sender, time and unread state', () => {
  const identity = { session: 's', agent: 'pi', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 20, clock });
  const long = 'word '.repeat(400).trim();
  const messages = [
    { cursor: 10, sender: 'agent', text: 'first', time: STAMP },
    { cursor: 20, sender: 'owner', text: 'second', time: STAMP },
    { cursor: 30, sender: 'agent', text: long, time: STAMP },
    { cursor: 40, sender: 'owner', text: 'fourth', time: STAMP }];
  panel.apply({ identity, first: messages[0], latest: messages[3], messages, cursor: 40, floor: 10 });
  const items = bubbles(panel.pane);
  assert.deepEqual(items.map((n) => n.getAttribute('data-message-cursor')), ['10', '20', '30', '40']);
  assert.deepEqual(items.map((n) => /chat-message-(owner|agent)/.exec(n.className)[1]), ['agent', 'owner', 'agent', 'owner']);
  assert.deepEqual(items.map((n) => n.className.includes('is-unread')), [false, false, true, true]);
  for (const item of items) {
    assert.equal(findAll(item, hasCls('chat-message-meta')).length, 1);
    assert.equal(findAll(item, (n) => n.tag === 'time').length, 1);
  }
  assert.ok(textOf(items[2]).includes(long), 'a long message keeps its whole text');
});

// TASK-CAX-003: the "Läuft gerade" strip counts running Leads and planners, links each to its
// ticket or session, is collapsed when nothing runs and never holds a control.
test('the strip is collapsed and control-free when nothing runs', async () => {
  const { runningStrip, runningAgents } = await import('../web/running-strip.js');
  const nodes = (node) => [node, ...(node.children ?? []).flatMap(nodes)];
  const idle = runningStrip({ groups: { execution: [{ name: 'lead-old', role: 'lead', active: false, bead_id: 'SPEC-a1' }], planning: [] } });
  assert.equal(idle.open, false, 'collapsed when nothing runs');
  assert.ok(!nodes(idle).some((n) => ['button', 'input', 'select', 'textarea', 'form'].includes(n.tagName?.toLowerCase?.() ?? n.tag)));
  const groups = { execution: [{ name: 'lead-a', role: 'lead', active: true, bead_id: 'SPEC-a1' }, { name: 'spec-a', role: 'specialist:architect', active: true }],
    planning: [{ name: 'plan-b', role: 'planning', active: true, bead_id: null }], loop: [{ name: 'loop-a', role: 'loop', active: true }] };
  const busy = runningAgents({ groups });
  assert.deepEqual([busy.leads, busy.planners], [1, 1]);
  assert.deepEqual(busy.items.map((i) => i.href), ['#/ticket/SPEC-a1', '#/session/plan-b']);
  const open = runningStrip({ groups });
  assert.equal(open.open, true);
  assert.ok(!nodes(open).some((n) => ['button', 'input', 'select', 'textarea', 'form'].includes(n.tagName?.toLowerCase?.() ?? n.tag)), 'no control');
});

// TASK-CPX-004: the phone header is one row; the transcript owns the screen.
test('TASK-CFT-002: the strip reads its counts, says so when nothing runs and opens the sheet', async () => {
  const at = '2026-12-19T20:00:00Z';
  const idle = { groups: { execution: [{ name: 'lead-old', role: 'lead', state: 'ended', status: 'done', ended_at: at, bead_id: 'SPEC-a1' }] } };
  const busy = { groups: {
    execution: [{ name: 'lead-a', role: 'lead', state: 'running', status: 'working', started_at: at, bead_id: 'SPEC-a1' },
      { name: 'lead-b', role: 'lead', state: 'idle', status: 'needs_input', started_at: at, bead_id: 'SPEC-b2' }],
    planning: [{ name: 'plan-c', role: 'planning', state: 'running', status: 'working', started_at: at, planning_id: 'idea-c' }],
    orchestrator: [{ name: 'nogg-orchestrator-x', role: 'orchestrator', state: 'running', status: 'working', started_at: at }],
  } };
  for (const [sessions, words, rows] of [[idle, 'Gerade arbeitet kein Agent', 0], [busy, '● 2 arbeiten · 1 braucht dich', 3]]) {
    const run = await renderChat('nogg-orchestrator-x', (path) => (path === '/api/v1/sessions' ? chatOk(sessions) : chatOk(cclSnapshot)));
    try {
      await run.settle();
      const [strip] = findAll(run.container, hasCls('agent-strip'));
      assert.equal(textOf(strip), words);
      const [sheet] = findAll(run.container, hasCls('agent-sheet'));
      assert.equal(sheet.hasAttribute('hidden'), true, 'the sheet is closed until the strip is tapped');
      await click(strip);
      assert.equal(sheet.hasAttribute('hidden'), false, 'one tap opens the sheet');
      assert.equal(sheet.getAttribute('role'), 'dialog');
      assert.equal(findAll(sheet, hasCls('agent-row')).length, rows, 'the running Planners and Leads only');
      assert.equal(findAll(sheet, (n) => n.tag === 'a' && n.getAttribute('href') === '#/agents').length, 1, 'a link to Arbeit › Agenten');
    } finally { run.restore(); }
  }
});

test('TASK-CFT-002: the strip is hidden while the keyboard is open', () => {
  const css = readFileSync(join(CONSOLE_DIR, 'web', 'views', 'chat.css'), 'utf8');
  assert.match(css, /\.app-shell\[data-keyboard="open"\] \.agent-strip \{ display: none; \}/);
  assert.doesNotMatch(css, /\.chat-running/, 'the old menu strip is gone');
});

test('TASK-CPX-004: the overflow control holds Zum Anfang and the details link, and both work', async () => {
  const run = await renderChatFirst(true, []);
  try {
    const more = findAll(run.header, hasCls('chat-more'))[0];
    assert.equal(more.tag, 'details');
    assert.ok(findAll(more, (n) => n.tag === 'summary')[0].getAttribute('aria-label'), 'the toggle is named');
    assert.equal(findAll(more, hasCls('chat-details-link'))[0].getAttribute('href'), '#/session/nogg-orchestrator-x');
    const start = findAll(more, hasCls('chat-jump-start'))[0];
    assert.equal(start.hasAttribute('disabled'), false, 'Zum Anfang is usable once a transcript loads');
    run.pane.scrollTop = 500;
    await click(start);
    await run.settle();
    assert.ok(run.scrolls.some((s) => (s?.top ?? s) === 0) || run.pane.scrollTop === 0, 'Zum Anfang moves the pane to the start');
    const view = findAll(run.container, hasCls('chat-view'))[0];
    assert.equal(findAll(view, hasCls('chat-header-bottom')).length, 0, 'one header row, no second line');
  } finally { run.restore(); }
});

test('TASK-CPX-004, TASK-CPY-003: the dot names the state while the full sentence stays in the live region', async () => {
  const events = [{ messages: [], cursor: 3 }, 'offline', 'login'];
  const run = await renderChat('nogg-orchestrator-x', (path) => {
    if (path === '/api/v1/sessions') return chatOk({ groups: {} });
    if (!path.includes('/events?')) return chatOk(cclSnapshot);
    const next = events.shift();
    if (next === 'offline') throw new Error('down');
    if (next === 'login') return chatError(401, 'unauthenticated');
    return chatOk(next);
  });
  const dots = () => findAll(run.container, hasCls('chat-state-dot'));
  const name = () => dots()[0].getAttribute('aria-label');
  const sentence = () => textOf(findAll(run.container, hasCls('chat-status'))[0]);
  try {
    assert.equal(findAll(run.container, hasCls('chat-status'))[0].getAttribute('role'), 'status');
    assert.equal(dots().length, 1, 'one dot');
    assert.equal(dots()[0].getAttribute('role'), 'img');
    assert.equal(findAll(run.container, hasCls('chat-state-word')).length, 0, 'no visible status word');
    assert.equal(name(), 'Verbindung: Live');
    await run.tick(); await run.settle();
    assert.equal(name(), 'Verbindung: Live');
    assert.equal(sentence(), 'Verbunden. Suche alle drei Sekunden nach neuen Nachrichten.', 'the polling sentence is announced');
    await run.tick(); await run.settle();
    assert.equal(name(), 'Verbindung: Offline');
    await run.tick(); await run.settle();
    assert.equal(name(), 'Verbindung: Abgemeldet');
  } finally { run.restore(); }
});

test('TASK-CPX-004: a read that has not answered shows placeholder rows; the answer replaces them', async () => {
  let answer;
  const pending = new Promise((resolve) => { answer = resolve; });
  const run = await renderChat('nogg-orchestrator-x', (path) => (path === '/api/v1/sessions' ? chatOk({ groups: {} })
    : pending.then(() => chatOk(chatSnapshot))));
  try {
    assert.equal(findAll(run.container, hasCls('chat-placeholder')).length, 1, 'placeholder rows while the read is open');
    assert.ok(findAll(run.container, hasCls('chat-placeholder-row')).length >= 2);
    answer();
    await run.settle();
    assert.equal(findAll(run.container, hasCls('chat-placeholder')).length, 0, 'the answer replaces the placeholder');
    assert.equal(findAll(run.container, hasCls('chat-empty')).length, 1, 'an empty conversation says so');
  } finally { run.restore(); }
});

// TASK-CAX-009: the five-step guide of a new owner, on Chat and Ideen.
test('the guide shows only without tickets and drafts and stays hidden after the owner hides it', async () => {
  const { GUIDE_STEPS, guideVisible, loadGuide } = await import('../web/onboarding.js');
  assert.equal(guideVisible({ tickets: false, drafts: false, hidden: false }), true);
  assert.equal(guideVisible({ tickets: true, drafts: false, hidden: false }), false, 'a human ticket ends the guide');
  assert.equal(guideVisible({ tickets: false, drafts: true, hidden: false }), false, 'a draft ends the guide');
  assert.equal(guideVisible({ tickets: null, drafts: false, hidden: false }), false, 'an unread board shows nothing');
  assert.equal(guideVisible({ tickets: false, drafts: false, hidden: true }), false);
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const none = { readTickets: () => ({ tickets: [{ kind: 'execution', id: 'SPEC-x' }] }), readDrafts: () => ({ ok: true, body: { drafts: [] } }), storage };
  assert.equal(await loadGuide({ ...none, readTickets: () => ({ tickets: [{ kind: 'ticket', id: 'SPEC-t' }] }) }), null);
  assert.equal(await loadGuide({ ...none, readDrafts: () => ({ ok: true, body: { drafts: [{ id: 'd1' }] } }) }), null);
  assert.equal(await loadGuide({ ...none, readTickets: () => { throw new Error('down'); } }), null);
  const guide = await loadGuide(none);
  assert.ok(guide, 'a technical Bead alone is not a human ticket; the guide shows');
  const steps = findAll(guide, (n) => n.tag === 'li');
  assert.deepEqual(steps.map((li) => textOf(findAll(li, (n) => n.tag === 'strong')[0])), ['Idee', 'Plan', 'Freigabe', 'Umsetzung', 'Abnahme']);
  assert.deepEqual(steps.map((li) => findAll(li, (n) => n.tag === 'a').map((a) => a.getAttribute('href'))), GUIDE_STEPS.map((s) => [s.href]));
  assert.ok(steps.every((li) => findAll(li, (n) => n.tag === 'span').length === 1), 'one sentence per step');
  const unenrolled = await loadGuide({ ...none, readDrafts: () => ({ ok: false, code: 'owner_required' }) });
  assert.ok(unenrolled, 'a device without an owner has no draft yet');
  const [hide] = findAll(guide, (n) => n.tag === 'button');
  assert.equal(textOf(hide), 'Anleitung ausblenden');
  for (const listener of hide.listeners.click) listener({});
  assert.equal(await loadGuide(none), null, 'hidden in this browser');
  assert.equal(await loadGuide({ ...none, storage: null }) !== null, true, 'another browser still shows it');
});

// --- TASK-AIL-005: an unverified send offers its text back; the guide names pages as the bar does --

test('TASK-AIL-005, TASK-COS-001: a refused send gives the exact text back without sending; quiet results offer nothing', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const answers = [];
  const posts = [];
  const deps = {
    confirm: () => true, randomUUID: () => '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d',
    fetch: async (path, init) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posts.push(JSON.parse(init.body));
      const next = answers.shift();
      if (next === 'fail') throw new Error('network');
      if (next === 'refuse') return { status: 409, json: async () => ({ error: { code: 'not_ready', message: 'gone' } }) };
      return { status: 200, json: async () => ({ result: next }) };
    },
  };
  const writes = [];
  const storage = { setItem: (k) => writes.push(k), getItem: () => null };
  globalThis.localStorage = storage; globalThis.sessionStorage = storage;
  try {
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
    const send = async (text) => {
      if (!findAll(flow.node, (n) => n.tag === 'textarea')[0]) await click(findAll(flow.node, hasCls('chat-reply-open'))[0]);
      findAll(flow.node, (n) => n.tag === 'textarea')[0].value = text;
      await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
    };
    // TASK-COS-001: a refusal while the owner typed on keeps the later edit and offers the text back.
    answers.push('refuse');
    findAll(flow.node, (n) => n.tag === 'textarea')[0].value = 'Bitte  prüfe\n<b>das</b>';
    const tap = click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
    const field = findAll(flow.node, (n) => n.tag === 'textarea')[0];
    field.value = 'später';
    for (const l of field.listeners.input ?? []) l({});
    await tap;
    assert.match(textOf(findAll(flow.node, hasCls('chat-reply-result'))[0]), /Nicht gesendet/);
    assert.equal(flow.draft, 'später', 'the later edit is never overwritten');
    const [restore] = findAll(flow.node, hasCls('chat-reply-restore'));
    assert.equal(textOf(restore), 'Text wieder einsetzen');
    await click(restore);
    assert.equal(posts.length, 1, 'taking the text back sends nothing');
    assert.equal(flow.state, 'ready');
    assert.equal(findAll(flow.node, (n) => n.tag === 'textarea')[0].value, 'Bitte  prüfe\n<b>das</b>', 'the exact text');
    assert.equal(flow.kept, '');
    for (const result of ['started', 'queued', 'unverified', 'fail']) {
      answers.push(result);
      await send('next');
      assert.equal(findAll(flow.node, hasCls('chat-reply-restore')).length, 0, `${result} offers nothing`);
      assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0, `${result} shows no notice`);
      assert.equal(flow.draft, '', `${result} leaves the field empty`);
    }
    answers.push('refuse');
    await send('kept');
    assert.equal(flow.draft, 'kept', 'a refusal with an untouched field puts the text back at once');
    const left = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
    assert.equal(left.kept, '', 'a page opened anew keeps nothing');
    assert.equal(findAll(left.node, hasCls('chat-reply-restore')).length, 0);
    assert.deepEqual(writes, [], 'no storage is written');
  } finally { delete globalThis.localStorage; delete globalThis.sessionStorage; }
});

test('TASK-AIL-005: each guide link names and opens its page as the rail or the segment row does', async () => {
  const { GUIDE_STEPS, guideNodes } = await import('../web/onboarding.js');
  const { SECTIONS, WORK_SEGMENTS } = await import('../web/router.js');
  const links = findAll(guideNodes({ onHide: () => {} }), (n) => n.tag === 'a').map((a) => [textOf(a), a.getAttribute('href')]);
  const segment = (id) => WORK_SEGMENTS.find((e) => e.id === id).href;
  assert.deepEqual(links, [
    ['Neue Idee', '#/planner/new'], ['Ideen öffnen', '#/planner'], ['Aufgaben öffnen', segment('tasks')],
    ['Agenten öffnen', segment('agents')], ['Wartet auf dich öffnen', SECTIONS.find((e) => e.id === 'attention').href]]);
  assert.equal(GUIDE_STEPS.at(-1).href, '#/cockpit', 'the acceptance link opens the waiting list');
});

// --- TASK-AIL-002: the read pace and the shared read ------------------------------------------

function routeCtx(name, cursor, nogg) {
  const sent = [];
  return { sent, ctx: { deps: { nogg }, params: { name, events: true }, req: { url: `/api/v1/chat/${name}/events?cursor=${cursor}` },
    sendJson: (status, body) => sent.push([status, body]) } };
}

test('TASK-AIL-002: same session and cursor at once share one read; different cursors read twice; a failure refuses both', async () => {
  let release = null;
  const calls = [];
  const nogg = { call: (verb, args) => { calls.push(args); return new Promise((resolve, reject) => { release = { resolve, reject }; }); } };
  const a = routeCtx('lead-a', 5, nogg);
  const b = routeCtx('lead-a', 5, nogg);
  const pa = chatRoute.handle(a.ctx);
  const pb = chatRoute.handle(b.ctx);
  assert.equal(calls.length, 1, 'one stand-in nogg call');
  release.resolve({ cursor: 5, messages: [] });
  await Promise.all([pa, pb]);
  assert.deepEqual(a.sent, [[200, { data: { cursor: 5, messages: [] } }]]);
  assert.deepEqual(b.sent, a.sent);

  const c = routeCtx('lead-a', 5, nogg);
  const d = routeCtx('lead-a', 6, nogg);
  const pc = chatRoute.handle(c.ctx);
  const first = release;
  const pd = chatRoute.handle(d.ctx);
  assert.equal(calls.length, 3, 'different cursors start two reads');
  first.resolve({}); release.resolve({});
  await Promise.all([pc, pd]);

  const e = routeCtx('lead-a', 7, nogg);
  const f = routeCtx('lead-a', 7, nogg);
  const pe = chatRoute.handle(e.ctx);
  const pf = chatRoute.handle(f.ctx);
  assert.equal(calls.length, 4);
  release.reject(Object.assign(new Error('x'), { code: 'transcript_missing' }));
  await Promise.all([pe, pf]);
  assert.equal(e.sent[0][0], 503);
  assert.equal(e.sent[0][1].error.code, 'transcript_missing');
  assert.deepEqual(f.sent, e.sent);
});

test('TASK-AIL-002: shared reads count once against the in-flight bound', async () => {
  const pending = [];
  const nogg = { call: () => new Promise((resolve) => pending.push(resolve)) };
  const runs = [];
  for (let i = 0; i < 4; i += 1) runs.push(chatRoute.handle(routeCtx('lead-b', i, nogg).ctx));
  const joined = routeCtx('lead-b', 0, nogg);
  runs.push(chatRoute.handle(joined.ctx));
  const extra = routeCtx('lead-b', 9, nogg);
  chatRoute.handle(extra.ctx);
  assert.equal(pending.length, 4);
  assert.equal(extra.sent[0][0], 429);
  for (const resolve of pending) resolve({});
  await Promise.all(runs);
  assert.equal(joined.sent[0][0], 200);
});

test('TASK-AIL-002: the Chat page reads every 3 s while the talk moves, then at most every 15 s; events restore 3 s', async () => {
  const old = { hidden: document.hidden, hadHidden: Object.hasOwn(document, 'hidden'),
    addEventListener: document.addEventListener, removeEventListener: document.removeEventListener,
    window: globalThis.window, fetch: globalThis.fetch, setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval, now: Date.now };
  const listeners = new Map();
  let clock = 1_000_000;
  let events = 0;
  let fresh = false;
  let cursor = 10;
  let tick = null;
  const name = 'nogg-orchestrator-pace';
  const identity = { session: name, agent: 'claude', conversation: 'pace-id' };
  const snapshot = { identity, first: null, latest: null, messages: [], cursor: 10, floor: 0, truncated: false };
  Date.now = () => clock;
  document.hidden = false;
  document.addEventListener = (type, listener) => listeners.set(type, listener);
  document.removeEventListener = () => {};
  globalThis.window = { localStorage: { getItem: () => null, setItem: () => {} }, matchMedia: () => ({ matches: false }) };
  globalThis.fetch = async (path) => {
    const p = String(path);
    if (p === '/api/v1/sessions') return { ok: true, json: async () => ({ data: { groups: {} } }) };
    if (!p.includes('/events?')) return { ok: true, json: async () => ({ data: snapshot }) };
    events += 1;
    if (fresh) { fresh = false; cursor += 1; }
    return { ok: true, json: async () => ({ data: { reset: false, identity, messages: [], cursor, floor: 0 } }) };
  };
  globalThis.setInterval = (callback) => { tick = callback; return { unref() {} }; };
  globalThis.clearInterval = () => {};
  const flush = async () => { for (let i = 0; i < 4; i += 1) await new Promise((r) => setImmediate(r)); };
  const run = async (ms) => { const start = events; for (let t = 0; t < ms; t += 3000) { clock += 3000; tick(); await flush(); } return events - start; };
  const view = getView('chat');
  try {
    view.render(new FakeNode('div'), { name });
    await flush();
    assert.equal(await run(117000), 39, 'every 3 s for the first two minutes');
    assert.ok(await run(60000) <= 4, 'at most four reads a minute once quiet');
    fresh = true;
    await run(15000);
    assert.equal(await run(30000), 10, 'a new message restores 3 s');
    await run(120000);
    let before = events;
    listeners.get('visibilitychange')();
    await flush();
    assert.equal(events, before + 1, 'a return to the page reads at once');
    assert.equal(await run(30000), 10, 'and restores 3 s');
    document.hidden = true;
    assert.equal(await run(30000), 0, 'a hidden page reads nothing');
  } finally {
    view.leave();
    Date.now = old.now;
    document.addEventListener = old.addEventListener;
    document.removeEventListener = old.removeEventListener;
    if (old.hadHidden) document.hidden = old.hidden; else delete document.hidden;
    if (old.window === undefined) delete globalThis.window; else globalThis.window = old.window;
    Object.assign(globalThis, { fetch: old.fetch, setInterval: old.setInterval, clearInterval: old.clearInterval });
  }
});

test('TASK-AIL-002: a finished send calls onSent so the Chat page reads at once', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../web/chat-reply.js', import.meta.url), 'utf8');
  assert.match(src, /\n\s*hand\('onSent'\);\n\s*\} finally/);
  const view = (await import('node:fs')).readFileSync(new URL('../web/views/chat.js', import.meta.url), 'utf8');
  assert.match(view, /onSent: wake/);
});

// TASK-CVD-001 (replaces TASK-AID-001's grant flow): the microphone is offered directly, every time.
test('TASK-CVD-001: the composer offers the microphone directly; repeated dictations need no code, a failure keeps the draft', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const media = { async start() { return { async stop() { return new Int16Array([1, 2]); }, cancel() {} }; } };
  const run = async (dictateAnswer) => {
    const posts = [];
    const deps = { confirm: () => true, randomUUID: () => 'x', media, fetch: async (path, init) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      if (path === '/api/v1/planner/chat-voice/status') return { status: 200, json: async () => ({ local: { available: true }, cloud: { available: false } }) };
      posts.push({ path, body: init?.body ? JSON.parse(init.body) : null });
      const [status, body] = dictateAnswer;
      return { status, json: async () => body };
    } };
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
    await new Promise((resolve) => setTimeout(resolve, 0)); // the dictation slot fills from its status read
    findAll(flow.node, hasCls('chat-reply-text'))[0].value = 'Entwurf';
    for (const l of findAll(flow.node, hasCls('chat-reply-text'))[0].listeners.input ?? []) l({});
    assert.equal(flow.state, 'ready');
    assert.equal(findAll(flow.node, hasCls('chat-reply-code')).length, 0, 'no code prompt');
    await click(findAll(flow.node, hasCls('chat-voice-start'))[0]);
    await click(findAll(flow.node, hasCls('chat-voice-stop'))[0]);
    return { flow, posts, draft: () => findAll(flow.node, hasCls('chat-reply-text'))[0].value };
  };
  const counts = (flow) => [findAll(flow.node, hasCls('chat-voice-start')).length, findAll(flow.node, hasCls('chat-reply-voice-unlock')).length];

  const ok = await run([200, { text: 'gesprochen' }]);
  assert.equal(ok.draft(), 'Entwurf gesprochen');
  assert.deepEqual(counts(ok.flow), [1, 0], 'recognized: Dictate stays, no code is offered');
  await click(findAll(ok.flow.node, hasCls('chat-voice-start'))[0]);
  await click(findAll(ok.flow.node, hasCls('chat-voice-stop'))[0]);
  assert.equal(ok.draft(), 'Entwurf gesprochen gesprochen', 'a second dictation works without any code');
  assert.ok(ok.posts.every((p) => p.path === '/api/v1/planner/chat-voice/dictate'), 'no step-up and no send request');
  assert.ok(ok.posts.every((p) => !('step_up' in p.body)), 'no step_up field is posted');
  assert.equal(ok.flow.state, 'ready');

  for (const answer of [[422, { error: { code: 'nothing_recognized' } }], [500, { error: { code: 'recognizer_failed' } }]]) {
    const failed = await run(answer);
    assert.equal(failed.draft(), 'Entwurf');
    assert.deepEqual(counts(failed.flow), [1, 0], `${answer[1].error.code}: Dictate stays`);
    await click(findAll(failed.flow.node, hasCls('chat-voice-start'))[0]);
    await click(findAll(failed.flow.node, hasCls('chat-voice-stop'))[0]);
    assert.equal(failed.posts.filter((p) => p.path.endsWith('/dictate')).length, 2, 'a retry needs no code');
    assert.equal(failed.draft(), 'Entwurf');
  }

  // Clearing the row keeps the microphone.
  const cancelled = await run([422, { error: { code: 'nothing_recognized' } }]);
  await click(findAll(cancelled.flow.node, hasCls('chat-reply-cancel'))[0]);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(cancelled.draft(), '', 'TASK-CPX-001: clear empties the row');
  assert.deepEqual(counts(cancelled.flow), [1, 0], 'the microphone stays after a clear');
});

test('TASK-AIG-001: a poll with nothing new keeps the list; new messages and a moved read cursor repaint', () => {
  const identity = { session: 's', agent: 'claude', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 10, isPhone: () => false });
  const one = { cursor: 10, sender: 'owner', text: 'one' };
  const two = { cursor: 20, sender: 'agent', text: 'two' };
  panel.apply({ identity, first: one, latest: two, messages: [one, two], cursor: 20, floor: 10 });
  const items = () => findAll(panel.node, (n) => n.tag === 'li');
  const before = items();
  const focused = before.at(-1);
  panel.apply({ messages: [], cursor: 20 });
  assert.deepEqual(items(), before, 'an empty poll keeps the same list elements');
  assert.ok(items().includes(focused), 'the focused element survives');
  readerScroll(panel.pane, 7);
  panel.apply({ messages: [{ cursor: 30, sender: 'agent', text: 'three' }], cursor: 30 });
  assert.match(textOf(panel.node), /three/);
  assert.equal(panel.pane.scrollTop, 7, 'a reader above the end stays put');
  assert.match(textOf(panel.node), /2 ungelesene Nachrichten/);
  panel.markRead(30);
  assert.match(textOf(panel.readStatus), /Keine ungelesenen Nachrichten/, 'a moved read cursor alone updates the unread line');
});

test('TASK-AIG-001: Retry clears the failed read card, failures show one card, busy waits quietly', async () => {
  // TASK-CS2-008: the one card of a failed first read is its state notice.
  const cards = (run) => run.states().length;
  const statusText = (run) => textOf(findAll(run.container, hasCls('chat-status'))[0]);
  let n = 0;
  const run = await renderChat('nogg-orchestrator-x', (path) => {
    if (path.includes('/events?')) return chatError(429, 'busy');
    if (!path.startsWith('/api/v1/chat/')) return chatError(404, 'unknown');
    n += 1;
    return n <= 2 ? chatError(503, 'source_error') : chatOk(chatSnapshot);
  });
  try {
    assert.equal(cards(run), 1);
    await click(findAll(run.container, hasCls('chat-state-action'))[0]);
    await run.settle();
    assert.equal(cards(run), 1, 'two failed first reads show one card');
    await click(findAll(run.container, hasCls('chat-state-action'))[0]);
    await run.settle();
    assert.equal(cards(run), 0, 'a successful retry removes the failed read card');
    assert.deepEqual(run.states(), []);
    assert.equal(findAll(run.container, hasCls('chat-dock')).length, 1);
    const shown = statusText(run);
    await run.tick();
    await run.settle();
    assert.deepEqual(run.states(), [], 'a busy poll shows no unavailable notice');
    assert.equal(statusText(run), shown, 'the status line is left as it was');
  } finally { run.restore(); }
  let m = 0;
  const retries = fakeRetries();
  const busy = await renderChat('nogg-orchestrator-x', (path) => (path.startsWith('/api/v1/chat/') && ++m === 1 ? chatError(429, 'busy') : chatOk(chatSnapshot)));
  try {
    // TASK-CPY-001: the dock is drawn at once, but its field and icon stay inactive while waiting.
    assert.equal(findAll(busy.container, hasCls('chat-reply-inactive')).length, 1, 'only the inactive composer while waiting');
    assert.equal(findAll(busy.container, hasCls('chat-reply')).length, 0, 'nothing answerable while waiting');
    // TASK-AIP-005: the busy wait runs on the replaceable retry timer, so no real sleep.
    assert.equal(retries.pending, 1, 'one busy wait is scheduled');
    assert.equal(m, 1);
    await retries.fire(busy.settle);
    assert.equal(m, 2, 'the timer reads once more');
    assert.deepEqual(busy.states(), []);
    assert.equal(cards(busy), 0);
    assert.equal(findAll(busy.container, hasCls('chat-dock')).length, 1, 'the transcript shows after the busy wait');
  } finally { busy.restore(); retries.restore(); }
});

test('TASK-AIP-005: leaving during a busy first read schedules and reads nothing more', async () => {
  const retries = fakeRetries();
  let m = 0;
  const run = await renderChat('nogg-orchestrator-x', (path) => (path.startsWith('/api/v1/chat/') && ++m === 1 ? chatError(429, 'busy') : chatOk(chatSnapshot)));
  try {
    assert.equal(retries.pending, 1);
    run.restore();
    assert.equal(retries.pending, 0, 'leaving cancels the busy wait');
    await run.settle();
    assert.equal(m, 1, 'no further read');
    assert.equal(retries.delays.length, 1, 'nothing else scheduled');
  } finally { retries.restore(); }
});

test('TASK-AIP-005: through the view, a return to the page brings a pinned reader to the newest and keeps one who scrolled up', async () => {
  for (const scrolledUp of [false, true]) {
    const run = await renderChatFirst(false, []);
    try {
      const end = run.pane.scrollHeight - run.pane.clientHeight;
      if (scrolledUp) readerScroll(run.pane, 100);
      else run.pane.scrollTop = 50; // a programmatic change while hidden
      run.visible();
      await run.settle();
      assert.equal(run.pane.scrollTop, scrolledUp ? 100 : end);
    } finally { run.restore(); }
  }
});

// --- TASK-AIG-003: a send that never left says so; the composer is drawn at once ----------------

test('TASK-AIG-003: a failed token step sends nothing and keeps the draft; a 401 asks for a login; a later failure stays quiet', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  let token = 'reject';
  let sendFails = false;
  const posts = [];
  const deps = {
    confirm: () => true, randomUUID: () => '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d',
    fetch: async (path, init) => {
      if (path === '/api/v1/csrf') {
        if (token === 'reject') throw new Error('offline');
        if (token === 401) return { status: 401, json: async () => ({}) };
        return { status: 200, json: async () => ({ token: 't' }) };
      }
      posts.push(init.body);
      if (sendFails) throw new Error('network');
      return { status: 200, json: async () => ({ result: 'started' }) };
    },
  };
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
  const send = async (text) => {
    if (!findAll(flow.node, (n) => n.tag === 'textarea')[0]) await click(findAll(flow.node, hasCls('chat-reply-open'))[0]);
    findAll(flow.node, (n) => n.tag === 'textarea')[0].value = text;
    await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  };
  await send('offline text');
  const result = () => textOf(findAll(flow.node, hasCls('chat-reply-result'))[0] ?? new FakeNode('p'));
  assert.match(result(), /Nichts wurde gesendet/);
  assert.doesNotMatch(result(), /Unbestätigt/);
  assert.equal(flow.state, 'ready');
  assert.equal(findAll(flow.node, (n) => n.tag === 'textarea')[0].value, 'offline text', 'the draft stays in the composer');
  assert.equal(findAll(flow.node, hasCls('chat-reply-restore')).length, 0);
  assert.equal(flow.kept, '');
  assert.equal(posts.length, 0);

  token = 401;
  await send('login text');
  assert.match(result(), /Anmeldung/);
  assert.ok(findAll(flow.node, (n) => n.tag === 'a' && n.getAttribute('href') === '#/login').length, 'the login notice');
  assert.equal(findAll(flow.node, (n) => n.tag === 'textarea')[0].value, 'login text');
  assert.equal(posts.length, 0);

  token = 'ok'; sendFails = true;
  await send('posted text');
  // TASK-COS-001: a response lost after posting is ambiguous: quiet, not resent, not a failure.
  assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0, 'no warning after posting');
  assert.equal(flow.draft, '');
  assert.equal(posts.length, 1);
});

test('TASK-AIG-003, TASK-CPX-001: the composer is drawn before the voice status answers, once', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  let answer = null;
  let reads = 0;
  const deps = {
    confirm: () => true, randomUUID: () => 'x', media: {},
    fetch: (path) => {
      if (path === '/api/v1/planner/chat-voice/status') { reads += 1; return new Promise((resolve) => { answer = resolve; }); }
      return Promise.reject(new Error('unexpected ' + path));
    },
  };
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
  assert.equal(findAll(flow.node, hasCls('chat-reply-open')).length, 0, 'no Reply step to tap');
  assert.equal(flow.state, 'ready', 'the composer is drawn at once');
  assert.equal(findAll(flow.node, (n) => n.tag === 'textarea').length, 1, 'one composer, one text field');
  assert.equal(findAll(flow.node, hasCls('chat-voice')).length, 0, 'the dictation slot is still pending');
  assert.equal(reads, 1, 'the status is read once');
  answer({ status: 200, json: async () => ({ local: { available: true }, cloud: { available: false } }) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(findAll(flow.node, hasCls('chat-voice-start')).length, 1, 'the microphone appears once the status answers');
  assert.equal(findAll(flow.node, hasCls('chat-reply-voice-unlock')).length, 0, 'TASK-CVD-001: no code offer');
});

// --- TASK-CPX-001: one compact composer row; every send check stays ----------------------------

const cpxInput = (flow, value) => {
  const text = findAll(flow.node, hasCls('chat-reply-text'))[0];
  text.value = value;
  for (const l of text.listeners.input ?? []) l({});
  return text;
};

test('TASK-CPX-001: a ready conversation shows one row: the text field and send, no Reply button, heading, visible label or hint', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const { message: m } = await import('../web/messages.js');
  const { posts, deps } = ccu6Deps();
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
  assert.equal(flow.state, 'ready');
  assert.equal(findAll(flow.node, hasCls('chat-reply-open')).length, 0, 'no Reply button');
  const rows = findAll(flow.node, hasCls('chat-reply-row'));
  assert.equal(rows.length, 1, 'one composer row');
  const text = findAll(rows[0], hasCls('chat-reply-text'))[0];
  assert.equal(text.tag, 'textarea');
  assert.equal(String(text.getAttribute('rows')), '1', 'the field starts one line tall');
  assert.equal(text.getAttribute('aria-label'), m('reply.textLabel'));
  assert.equal(text.getAttribute('placeholder'), m('reply.placeholder', { target: 'nogg-orchestrator-x' }));
  assert.equal(findAll(rows[0], hasCls('chat-reply-send')).length, 1, 'send is in the row');
  assert.equal(findAll(flow.node, (n) => n.tag === 'h2').length, 0, 'no heading');
  assert.equal(findAll(flow.node, (n) => n.tag === 'label').length, 0, 'no visible label');
  assert.equal(findAll(flow.node, hasCls('ds-hint')).length, 0, 'no hint');
  assert.equal(findAll(flow.node, hasCls('chat-reply-reason'))[0].getAttribute('id'), 'chat-reply-reason', 'the gated reason is a description only (hidden by CSS)');
  assert.equal(findAll(flow.node, hasCls('chat-reply-voice')).length, 0, 'no dictation slot without a microphone');
  assert.ok(findAll(flow.node, hasCls('chat-reply-cancel'))[0].hasAttribute('hidden'), 'clear is hidden while the draft is empty');
  assert.equal(posts.length, 0);
});

test('TASK-CPX-001: the byte counter shows only near the limit', async () => {
  const { createReplyFlow, REPLY_COUNTER_FROM, REPLY_MAX_BYTES } = await import('../web/chat-reply.js');
  assert.equal(REPLY_COUNTER_FROM, REPLY_MAX_BYTES - 512);
  const { deps } = ccu6Deps();
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
  const counter = () => findAll(flow.node, hasCls('chat-reply-counter'))[0];
  assert.ok(counter().hasAttribute('hidden'), 'empty: hidden');
  cpxInput(flow, 'x'.repeat(REPLY_COUNTER_FROM - 1));
  assert.ok(counter().hasAttribute('hidden'), 'one byte below: hidden');
  cpxInput(flow, 'x'.repeat(REPLY_COUNTER_FROM));
  assert.ok(!counter().hasAttribute('hidden'), 'at the threshold: shown');
  assert.equal(textOf(counter()), `${REPLY_COUNTER_FROM} / ${REPLY_MAX_BYTES}`);
  cpxInput(flow, 'ä'.repeat(REPLY_COUNTER_FROM / 2));
  assert.ok(!counter().hasAttribute('hidden'), 'counted in bytes, not characters');
  cpxInput(flow, 'kurz');
  assert.ok(counter().hasAttribute('hidden'), 'hidden again below the limit');
});

test('TASK-CPX-001: empty, oversized and command-prefixed drafts are refused; a valid one is confirmed exactly; Back returns it to the row', async () => {
  const { createReplyFlow, REPLY_MAX_BYTES } = await import('../web/chat-reply.js');
  const { message: m } = await import('../web/messages.js');
  const { posts, deps } = ccu6Deps();
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
  const problem = () => textOf(findAll(flow.node, hasCls('ds-problem'))[0]);
  const send = () => click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  for (const [value, key] of [['', 'reply.empty'], ['   \n', 'reply.empty'], ['x'.repeat(REPLY_MAX_BYTES + 1), 'reply.tooLong'],
    ['/clear', 'reply.commandPrefix'], [' !ls', 'reply.commandPrefix']]) {
    cpxInput(flow, value);
    await send();
    assert.equal(flow.state, 'ready', `${key}: no confirmation`);
    assert.equal(problem(), m(key, { max: REPLY_MAX_BYTES }), key);
  }
  assert.equal(posts.length, 0, 'nothing was posted');
  const exact = 'Zeile eins\n  <i>zwei</i>';
  cpxInput(flow, exact);
  await send();
  assert.equal(posts.length, 1, 'the send tap posts the exact text');
  assert.equal(posts[0].body.text, exact, 'the exact text');
});

test('TASK-CPX-001: clear empties the draft and the row', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const focused = [];
  FakeNode.prototype.focus = function focus() { focused.push(this); };
  try {
    const { posts, deps } = ccu6Deps();
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
    cpxInput(flow, 'Entwurf');
    const cancel = findAll(flow.node, hasCls('chat-reply-cancel'))[0];
    assert.ok(!cancel.hasAttribute('hidden'), 'clear is offered with a draft');
    await click(cancel);
    assert.equal(flow.state, 'ready');
    assert.equal(flow.draft, '');
    const text = findAll(flow.node, hasCls('chat-reply-text'))[0];
    assert.equal(text.value, '', 'the row is empty');
    assert.equal(focused.at(-1), text, 'the focus returns to the field');
    assert.ok(findAll(flow.node, hasCls('chat-reply-cancel'))[0].hasAttribute('hidden'));
    assert.equal(posts.length, 0, 'clear sends nothing');
  } finally { delete FakeNode.prototype.focus; }
});

test('TASK-CPX-001: the German and English catalogs hold the placeholder', async () => {
  const { message: m, CATALOGS } = await import('../web/messages.js');
  assert.equal(m('reply.placeholder', { target: 't' }), 'Nachricht an t');
  assert.equal(m('reply.placeholder', { target: 't' }, 'en'), 'Message to t');
  for (const key of ['reply.placeholder', 'reply.textLabel', 'reply.send', 'reply.cancel', 'reply.gatedReason']) {
    assert.equal(typeof CATALOGS.de[key], 'string', `de ${key}`);
    assert.equal(typeof CATALOGS.en[key], 'string', `en ${key}`);
  }
  // TASK-CVD-001: the dictation code prompt's texts are gone; TASK-AIP-002: no step-up text is left at all.
  for (const lang of ['de', 'en']) {
    assert.deepEqual(Object.keys(CATALOGS[lang]).filter((key) => /step.?up/i.test(key)), [], `${lang}: no step-up key`);
  }
  for (const key of ['reply.voiceUnlock', 'reply.stepUpHint', 'reply.codeLabel', 'reply.stepUp', 'reply.badCode', 'reply.stepUpFailed', 'voice.failed.step_up_required']) {
    assert.equal(CATALOGS.de[key], undefined, `de ${key}`);
    assert.equal(CATALOGS.en[key], undefined, `en ${key}`);
  }
});

// TASK-CPX-002: read means seen. A fake layout: the pane shows 400 px, each message is 100 px and
// every other row (history start, day label, unread divider) 20 px, in list order.
function cpxLayout(panel) {
  const list = panel.pane.children[0];
  const height = (node) => (node.getAttribute('data-message-cursor') !== null ? 100 : 20);
  const total = () => list.children.reduce((sum, child) => sum + height(child), 0);
  Object.defineProperty(panel.pane, 'scrollHeight', { configurable: true, get: total, set() {} });
  panel.pane.clientHeight = 400;
  const original = FakeNode.prototype.getBoundingClientRect;
  FakeNode.prototype.getBoundingClientRect = function rect() {
    if (this === panel.pane) return { top: 0, bottom: 400 };
    const index = list.children.indexOf(this);
    if (index < 0) return { top: 0, bottom: 0 };
    const top = list.children.slice(0, index).reduce((sum, child) => sum + height(child), 0) - panel.pane.scrollTop;
    return { top, bottom: top + height(this) };
  };
  return () => { if (original) FakeNode.prototype.getBoundingClientRect = original; else delete FakeNode.prototype.getBoundingClientRect; };
}
const cpxMessages = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ccl(from + i, 'm' + (from + i)));
const cpxScroll = (panel, top) => { panel.pane.scrollTop = top; for (const listener of panel.pane.listeners.scroll ?? []) listener({}); };

test('TASK-CPX-002, TASK-CPY-002: a phone opens at the end and advances the cursor only over messages fully shown in the pane', () => {
  const reads = [];
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 52, isPhone: () => true, onRead: (c) => reads.push(c) });
  const restore = cpxLayout(panel);
  try {
    panel.pane.scrollTop = 0;
    panel.apply({ identity: chatIdentity, first: ccl(1, 'm1'), latest: ccl(63, 'm63'), messages: cpxMessages(1, 63), cursor: 63, floor: 1, truncated: false });
    cpxScroll(panel, panel.pane.scrollTop);
    assert.ok(chatAtBottom(panel.pane), 'the open lands at the newest message, not at the divider');
    assert.equal(panel.pinned, true);
    assert.equal(panel.cursor, 52, 'the unread messages above the pane were not shown and stay unread');
    assert.ok(reads.every((c) => c <= 52));
    const marker = findAll(panel.node, hasCls('chat-unread-marker'))[0];
    assert.ok(marker, 'the unread divider stays in the transcript');
    const box = marker.getBoundingClientRect();
    assert.ok(box.bottom <= 0, 'the divider lies above the pane, found by scrolling up');
    readerScroll(panel.pane, panel.pane.scrollTop + box.top - 8);
    assert.equal(panel.pinned, false);
    assert.ok(panel.cursor >= 52 && panel.cursor <= 55, `cursor ${panel.cursor} stays within the pane`);
    readerScroll(panel.pane, 5460); // +20: the day label row (TASK-CPX-006)
    assert.equal(panel.cursor, 58);
    readerScroll(panel.pane, 5560);
    assert.equal(panel.cursor, 63, 'with 59 shown the run joins 60 to 63, which the open at the end showed');
    assert.equal(panel.pinned, false);
    readerScroll(panel.pane, panel.pane.scrollHeight - 400);
    assert.equal(panel.pinned, true, 'a reader scroll that ends at the end pins again');
    assert.equal(panel.cursor, 63);
    assert.equal(findAll(panel.node, hasCls('chat-unread-marker')).length, 0);
  } finally { restore(); }
});

test('TASK-CPX-002, TASK-CPY-002: after the reader scrolls up nothing moves the view and the pill counts new messages until used', () => {
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 10, isPhone: () => true });
  const restore = cpxLayout(panel);
  try {
    panel.apply({ identity: chatIdentity, first: ccl(1, 'm1'), latest: ccl(10, 'm10'), messages: cpxMessages(1, 10), cursor: 10, floor: 1, truncated: false });
    readerScroll(panel.pane, 100);
    let smooth = 0;
    panel.pane.scrollTo = () => { smooth += 1; };
    panel.apply({ messages: cpxMessages(11, 12), cursor: 12 });
    assert.equal(panel.pane.scrollTop, 100, 'two new messages leave the position unchanged');
    panel.apply({ messages: [], cursor: 12 });
    panel.markRead(panel.cursor);
    assert.equal(panel.pane.scrollTop, 100, 'a read repaint leaves the position unchanged');
    assert.equal(smooth, 0);
    const latest = findAll(panel.node, hasCls('chat-jump-latest'))[0];
    assert.equal(panel.cursor, 10);
    assert.equal(findAll(latest, hasCls('chat-jump-count')).length, 0, 'the round badge is gone');
    assert.equal(textOf(findAll(latest, hasCls('chat-jump-text'))[0]), '2 neue Nachrichten \u2193');
    assert.equal(latest.getAttribute('aria-label'), 'Zur neuesten Nachricht, 2 neue Nachrichten darunter');
    assert.ok(!latest.hasAttribute('hidden'));
    click(latest);
    assert.equal(panel.cursor, 12);
    assert.ok(chatAtBottom(panel.pane), 'the pill lands at the end');
    assert.equal(panel.pinned, true, 'and pins again');
    assert.ok(latest.hasAttribute('hidden'));
    assert.equal(textOf(findAll(latest, hasCls('chat-jump-text'))[0]), '\u2193');
    assert.equal(latest.getAttribute('aria-label'), 'Zur neuesten Nachricht');
  } finally { restore(); }
});

test('TASK-CPY-002: a programmatic scroll above the end never unpins; the next message follows', () => {
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 10, isPhone: () => false });
  const restore = cpxLayout(panel);
  try {
    panel.apply({ identity: chatIdentity, first: ccl(1, 'm1'), latest: ccl(10, 'm10'), messages: cpxMessages(1, 10), cursor: 10, floor: 1, truncated: false });
    cpxScroll(panel, 100);
    assert.equal(panel.pinned, true);
    const scrolls = [];
    panel.pane.scrollTo = (value) => { scrolls.push(value); panel.pane.scrollTop = value.top; };
    panel.apply({ messages: cpxMessages(11, 11), cursor: 11 });
    // TASK-CS2-009: a wide pane reads the seen message at once, so its unread marker row goes after the follow.
    assert.deepEqual(scrolls.map((s) => s.behavior), ['smooth']);
    assert.ok(chatAtBottom(panel.pane));
  } finally { restore(); }
});

test('TASK-CPY-002: one new message below a reader shows "1 neue Nachricht"; the jump pins and the next message follows', () => {
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 10, isPhone: () => true });
  const restore = cpxLayout(panel);
  try {
    panel.apply({ identity: chatIdentity, first: ccl(1, 'm1'), latest: ccl(10, 'm10'), messages: cpxMessages(1, 10), cursor: 10, floor: 1, truncated: false });
    readerScroll(panel.pane, 100);
    const scrolls = [];
    panel.pane.scrollTo = (value) => { if (value.behavior === 'smooth') scrolls.push(value); panel.pane.scrollTop = value.top; };
    panel.apply({ messages: cpxMessages(11, 11), cursor: 11 });
    assert.equal(panel.pane.scrollTop, 100);
    assert.deepEqual(scrolls, []);
    const latest = findAll(panel.node, hasCls('chat-jump-latest'))[0];
    assert.equal(textOf(findAll(latest, hasCls('chat-jump-text'))[0]), '1 neue Nachricht \u2193');
    assert.equal(latest.getAttribute('aria-label'), 'Zur neuesten Nachricht, 1 neue Nachricht darunter');
    click(latest);
    assert.equal(panel.pinned, true);
    panel.apply({ messages: cpxMessages(12, 12), cursor: 12 });
    assert.deepEqual(scrolls.map((s) => s.behavior), ['smooth'], 'one smooth follow to the end');
    assert.ok(chatAtBottom(panel.pane));
  } finally { restore(); }
});

test('TASK-CPY-002: a pane resize keeps a pinned reader at the end and anyone else in place', () => {
  const original = globalThis.ResizeObserver;
  const observers = [];
  globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); }
    observe(target) { this.targets.push(target); } disconnect() { this.targets = []; } };
  try {
    const panel = createChatPanel({ identity: chatIdentity, readCursor: 10, isPhone: () => true });
    const restore = cpxLayout(panel);
    try {
      panel.apply({ identity: chatIdentity, first: ccl(1, 'm1'), latest: ccl(10, 'm10'), messages: cpxMessages(1, 10), cursor: 10, floor: 1, truncated: false });
      const observer = observers.find((o) => o.targets.includes(panel.pane));
      assert.ok(observer, 'the pane is observed');
      panel.pane.clientHeight = 250; // the keyboard opens
      observer.callback([]);
      assert.equal(panel.pane.scrollTop, panel.pane.scrollHeight - 250, 'pinned: the end stays in view');
      readerScroll(panel.pane, 100);
      panel.pane.clientHeight = 400;
      observer.callback([]);
      assert.equal(panel.pane.scrollTop, 100, 'scrolled up: the position is kept');
      panel.dispose();
      assert.deepEqual(observer.targets, [], 'dispose disconnects the observer');
    } finally { restore(); }
  } finally {
    if (original === undefined) delete globalThis.ResizeObserver; else globalThis.ResizeObserver = original;
  }
});

test('TASK-CPY-002: a foreground return brings a pinned reader to the end and keeps one who scrolled up', () => {
  const pinnedPanel = createChatPanel({ identity: chatIdentity, readCursor: 10, isPhone: () => false });
  let restore = cpxLayout(pinnedPanel);
  try {
    pinnedPanel.apply({ identity: chatIdentity, first: ccl(1, 'm1'), latest: ccl(10, 'm10'), messages: cpxMessages(1, 10), cursor: 10, floor: 1, truncated: false });
    pinnedPanel.pane.scrollTop = 50; // a programmatic change while hidden
    pinnedPanel.foreground();
    assert.ok(chatAtBottom(pinnedPanel.pane));
  } finally { restore(); }
  const above = createChatPanel({ identity: chatIdentity, readCursor: 10, isPhone: () => false });
  restore = cpxLayout(above);
  try {
    above.apply({ identity: chatIdentity, first: ccl(1, 'm1'), latest: ccl(10, 'm10'), messages: cpxMessages(1, 10), cursor: 10, floor: 1, truncated: false });
    readerScroll(above.pane, 100);
    above.foreground();
    assert.equal(above.pane.scrollTop, 100);
    assert.equal(above.pinned, false);
  } finally { restore(); }
});

test('TASK-CPY-002: a pinned desktop reader follows a new message with one smooth scroll', () => {
  const panel = createChatPanel({ identity: { session: 's', agent: 'claude', conversation: 'c' }, readCursor: 10, isPhone: () => false });
  panel.apply({ messages: [{ cursor: 10, sender: 'owner', text: 'one' }], first: { cursor: 10, sender: 'owner', text: 'one' }, cursor: 10 });
  panel.pane.clientHeight = 100;
  panel.pane.scrollHeight = 600;
  panel.pane.scrollTop = 500;
  const scrolls = [];
  panel.pane.scrollTo = (value) => scrolls.push(value);
  panel.apply({ messages: [{ cursor: 20, sender: 'agent', text: 'two' }], cursor: 20 });
  assert.deepEqual(scrolls, [{ top: 500, behavior: 'smooth' }]);
  assert.equal(panel.pinned, true);
});

test('TASK-CPX-003: a system row is folded, expands on tap, is never the owner and never unread', async () => {
  const identity = { session: 's', agent: 'claude', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 10, isPhone: () => false });
  const messages = [{ cursor: 10, sender: 'owner', text: 'hello' },
    { cursor: 20, sender: 'system', text: '[nogg wake] SPEC-abc is ready\nsecond line' },
    { cursor: 30, sender: 'system', text: '<system-reminder>x</system-reminder>' }];
  panel.apply({ identity, messages, latest: messages[2], cursor: 30, floor: 10 });
  const rows = findAll(panel.node, hasCls('chat-message-system'));
  assert.equal(rows.length, 2);
  assert.equal(findAll(panel.node, hasCls('chat-message-owner')).length, 1, 'system rows are never owner bubbles');
  assert.equal(findAll(panel.node, hasCls('chat-unread-marker')).length, 0, 'an unread run of system rows shows no divider');
  assert.doesNotMatch(textOf(panel.node), /ungelesen/);
  assert.match(textOf(rows[0]), /Nogging/);
  assert.match(textOf(rows[1]), /System/);
  const body = findAll(rows[0], hasCls('chat-system-body'))[0];
  assert.equal(body.getAttribute('hidden'), '', 'folded at first');
  const toggle = findAll(rows[0], hasCls('chat-system-toggle'))[0];
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  for (const listener of toggle.listeners.click ?? []) await listener({});
  const open = findAll(panel.node, hasCls('chat-message-system'))[0];
  assert.equal(findAll(open, hasCls('chat-system-body'))[0].getAttribute('hidden'), null, 'expanded on tap');
  assert.equal(findAll(open, hasCls('chat-system-toggle'))[0].getAttribute('aria-expanded'), 'true');
  assert.match(textOf(open), /second line/, 'the folded row stays readable');
});

test('TASK-CPX-003: chat history keeps owner, agent and system and drops any other sender', () => {
  const kept = ['owner', 'agent', 'system', 'admin'];
  const panel = createChatPanel({ identity: { session: 's', agent: 'codex', conversation: 'c' }, readCursor: 0 });
  panel.apply({ messages: kept.map((sender, i) => ({ cursor: i + 1, sender, text: sender })), cursor: 4 });
  assert.equal(findAll(panel.node, (node) => node.getAttribute?.('data-message-cursor') !== null && node.getAttribute?.('data-message-cursor') !== undefined).length, 3);
  assert.doesNotMatch(textOf(panel.node), /admin/);
});

// --- TASK-CPX-007: a sent text shows at the end as a pending owner message until the transcript has it --

test('TASK-CPX-007: a started send while reading above adds a pending owner message at the end and scrolls to it', () => {
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 20, isPhone: () => false });
  const restore = cpxLayout(panel);
  try {
    panel.apply({ identity: chatIdentity, first: ccl(1, 'm1'), latest: ccl(20, 'm20'), messages: cpxMessages(1, 20), cursor: 20, floor: 1, truncated: false });
    readerScroll(panel.pane, 100);
    assert.equal(panel.pinned, false);
    panel.showPending({ text: 'Bitte prüfe das', result: 'started' });
    assert.equal(panel.pinned, true, 'the sent message pins again');
    const items = panel.pane.children[0].children;
    const last = items.at(-1);
    assert.ok(hasCls('chat-message-pending')(last) && hasCls('chat-message-owner')(last));
    assert.ok(!hasCls('is-unconfirmed')(last));
    assert.match(textOf(last), /Wird gesendet/);
    assert.match(textOf(last), /Bitte prüfe das/);
    assert.ok(chatAtBottom(panel.pane), 'the reader is moved to the end');
    // A later read with the same owner text replaces it: one message remains.
    panel.apply({ messages: [{ cursor: 22, sender: 'owner', text: 'Bitte prüfe das', time: STAMP }], cursor: 22 });
    assert.equal(findAll(panel.node, hasCls('chat-message-pending')).length, 0);
    assert.equal(findAll(panel.node, (n) => /Bitte prüfe das/.test(textOf(n)) && hasCls('chat-message')(n)).length, 1);
    assert.deepEqual(panel.pending, []);
    // Another owner text does not replace a pending one.
    panel.showPending({ text: 'zwei', result: 'queued' });
    panel.apply({ messages: [{ cursor: 24, sender: 'owner', text: 'anders', time: STAMP }], cursor: 24 });
    assert.equal(findAll(panel.node, hasCls('chat-message-pending')).length, 1);
  } finally { restore(); }
});

test('TASK-CX3-001: a send answered queued is settled by the queued owner message', () => {
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 3 });
  panel.apply({ identity: chatIdentity, first: ccl(1, 'm1'), latest: ccl(3, 'm3'), messages: cpxMessages(1, 3), cursor: 3, floor: 1, truncated: false });
  panel.showPending({ text: 'während der Arbeit', result: 'queued' });
  assert.equal(findAll(panel.node, hasCls('chat-message-pending')).length, 1);
  panel.apply({ messages: [{ cursor: 5, sender: 'owner', text: 'während der Arbeit', time: STAMP }], cursor: 5 });
  assert.equal(findAll(panel.node, hasCls('chat-message-pending')).length, 0);
  assert.deepEqual(panel.pending, []);
});

test('TASK-CPX-007, TASK-COS-001: an unverified send has only a subtle mark, no warning; a refused send adds nothing', () => {
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 3 });
  panel.apply(cclSnapshot);
  panel.showPending({ text: 'vielleicht', result: 'unverified' });
  panel.showPending({ text: 'nein', result: undefined });
  const pending = findAll(panel.node, hasCls('chat-message-pending'));
  assert.equal(pending.length, 1);
  assert.ok(hasCls('is-unconfirmed')(pending[0]));
  assert.doesNotMatch(textOf(pending[0]), /Unbestätigt/);
  assert.deepEqual(panel.pending.map(({ text, state }) => ({ text, state })), [{ text: 'vielleicht', state: 'unconfirmed' }]);
});

test('TASK-CPX-007, TASK-COS-001: the reply flow shows every tap at once, settles quiet results and drops a refusal, and stores nothing', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const answers = [];
  const handed = [];
  const deps = {
    confirm: () => true, randomUUID: () => '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', onPending: (sent) => handed.push(sent),
    onPendingSettle: (id, result) => handed.push({ settle: id, result }), onPendingDrop: (id) => handed.push({ drop: id }),
    fetch: async (path) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      const next = answers.shift();
      if (next === 'fail') throw new Error('network');
      if (next === 'refused') return { status: 409, json: async () => ({ error: { code: 'not_ready', message: 'no' } }) };
      return { status: 200, json: async () => ({ result: next }) };
    },
  };
  const writes = [];
  const storage = { setItem: (k) => writes.push(k), getItem: () => null };
  globalThis.localStorage = storage; globalThis.sessionStorage = storage;
  try {
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
    const send = async (text) => {
      findAll(flow.node, (n) => n.tag === 'textarea')[0].value = text;
      await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
    };
    for (const answer of ['started', 'queued', 'fail', 'refused']) { answers.push(answer); await send('t-' + answer); }
    assert.deepEqual(handed, [
      { id: 'attempt-1', text: 't-started', result: 'sending' }, { settle: 'attempt-1', result: 'started' },
      { id: 'attempt-2', text: 't-queued', result: 'sending' }, { settle: 'attempt-2', result: 'queued' },
      { id: 'attempt-3', text: 't-fail', result: 'sending' }, { settle: 'attempt-3', result: 'unverified' },
      { id: 'attempt-4', text: 't-refused', result: 'sending' }, { drop: 'attempt-4' }]);
    assert.deepEqual(writes, [], 'no storage is written');
  } finally { delete globalThis.localStorage; delete globalThis.sessionStorage; }
});

// TASK-CPX-008: an append keeps the shown elements; a cursor change only updates markers; one smooth follow.
test('a read that appends keeps every shown message element, and only a reset rebuilds', () => {
  const identity = { session: 's', agent: 'codex', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 10, isPhone: () => false });
  const items = () => findAll(panel.node, (n) => n.getAttribute('data-message-cursor') !== null);
  const first = { cursor: 10, sender: 'owner', text: 'one' };
  panel.apply({ messages: [first, { cursor: 11, sender: 'agent', text: 'two' }], first, cursor: 10 });
  const before = items();
  let focused = before[1];
  before[1].focus = () => { focused = before[1]; };
  panel.apply({ messages: [{ cursor: 12, sender: 'agent', text: 'three' }], cursor: 12 });
  const after = items();
  assert.equal(after.length, 3);
  assert.equal(after[0], before[0]);
  assert.equal(after[1], before[1]);
  assert.equal(focused, after[1]);
  assert.ok(panel.node.contains(focused));

  panel.markRead(12);
  const read = items();
  assert.deepEqual(read, after);
  assert.equal(read.some((n) => n.className.includes('is-unread')), false);
  assert.equal(findAll(panel.node, (n) => n.className === 'chat-unread-marker').length, 0);

  panel.apply({ messages: [first], first, cursor: 10, reset: true });
  assert.notEqual(items()[0], before[0]);
});

test('following the latest message is one smooth scroll the position does not cancel', () => {
  const panel = createChatPanel({ identity: { session: 's', agent: 'codex', conversation: 'c' }, readCursor: 10, isPhone: () => true });
  const first = { cursor: 10, sender: 'owner', text: 'one' };
  panel.apply({ messages: [first], first, cursor: 10 });
  panel.pane.clientHeight = 100; panel.pane.scrollHeight = 600; panel.pane.scrollTop = 500;
  const scrolls = [];
  panel.pane.scrollTo = (value) => scrolls.push(value);
  panel.apply({ messages: [{ cursor: 20, sender: 'agent', text: 'two' }], cursor: 20 });
  panel.showPending({ text: 'hi', result: 'started' });
  assert.deepEqual(scrolls, [{ top: 500, behavior: 'smooth' }, { top: 500, behavior: 'smooth' }]);
  assert.equal(panel.pane.scrollTop, 500);
});

// TASK-AIK-001: a repaint reuses date formatters, computes today once and reads one frozen ordered list.
const dayKinds = (panel) => panel.pane.children[0].children.filter((n) => n.className.includes('chat-day')).map((n) => textOf(n));
const spread = (count, step, start = Date.parse('2024-11-20T10:00:00Z')) => Array.from({ length: count }, (_, i) =>
  ({ cursor: i + 1, sender: i % 3 ? 'agent' : 'owner', text: 'm' + i, time: new Date(start + i * step).toISOString() }));

test('TASK-AIK-001: a panel of 1,000 messages builds no more date formatters per repaint than one of 100', () => {
  const Real = Intl.DateTimeFormat;
  let built = 0;
  Intl.DateTimeFormat = function (...args) { built += 1; return new Real(...args); };
  try {
    const counts = [[100, 'America/Denver'], [1000, 'Asia/Tokyo']].map(([size, timeZone]) => {
      const identity = { session: 's' + size, agent: 'pi', conversation: 'c' };
      const messages = spread(size, Math.floor(800 * 86_400_000 / size));
      const panel = createChatPanel({ identity, readCursor: 1, clock: { timeZone, now: Date.parse('2026-12-17T10:00:00Z') } });
      built = 0;
      panel.apply({ identity, first: messages[0], latest: messages.at(-1), messages, cursor: size, floor: 1 });
      const first = built;
      built = 0;
      panel.apply({ identity, messages: [{ cursor: size + 1, sender: 'agent', text: 'n', time: '2026-12-17T09:00:00Z' }], cursor: size + 1 });
      return { first, repaint: built };
    });
    assert.ok(counts[1].first <= counts[0].first, JSON.stringify(counts));
    assert.ok(counts[1].repaint <= counts[0].repaint, JSON.stringify(counts));
    assert.ok(counts[0].first <= 6, JSON.stringify(counts));
  } finally { Intl.DateTimeFormat = Real; }
});

test('TASK-AIK-001: labels hold across daylight saving and a year boundary, follow the clock past midnight and each panel zone', () => {
  const de = { timeZone: 'Europe/Berlin', now: Date.parse('2027-01-01T10:00:00Z') };
  assert.equal(chatDayLabel('2026-12-31T22:59:00Z', de), 'Gestern');
  assert.equal(chatDayLabel('2026-12-31T23:01:00Z', de), 'Heute');
  assert.equal(chatDayLabel('2026-12-30T08:00:00Z', de), '30. Dez. 2026');
  const dst = { timeZone: 'Europe/Berlin', now: Date.parse('2026-03-29T10:00:00Z') };
  assert.equal(chatDayLabel('2026-03-28T22:30:00Z', dst), 'Gestern');
  assert.equal(chatDayLabel('2026-03-28T23:30:00Z', dst), 'Heute');
  assert.equal(formatChatShortTime('2026-03-29T01:30:00Z', dst), '03:30');
  assert.equal(formatChatTime('2026-03-29T00:30:00Z', dst), '29.03.2026, 01:30');
  let now = Date.parse('2026-12-17T22:00:00Z');
  const identity = { session: 's', agent: 'pi', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 1, clock: { timeZone: 'Europe/Berlin', now: () => now } });
  const first = { cursor: 1, sender: 'agent', text: 'a', time: '2026-12-17T20:00:00Z' };
  panel.apply({ identity, first, latest: first, messages: [first], cursor: 1, floor: 1 });
  assert.deepEqual(dayKinds(panel), ['Heute']);
  now = Date.parse('2026-12-17T23:30:00Z');
  panel.apply({ identity, messages: [{ cursor: 2, sender: 'agent', text: 'b', time: '2026-12-17T23:20:00Z' }], cursor: 2 });
  assert.deepEqual(dayKinds(panel), ['Gestern', 'Heute']);
  const both = ['Europe/Berlin', 'America/New_York'].map((timeZone) => {
    const other = createChatPanel({ identity, readCursor: 1, clock: { timeZone, now: Date.parse('2026-12-17T12:00:00Z') } });
    const message = { cursor: 1, sender: 'agent', text: 'a', time: '2026-12-17T03:00:00Z' };
    other.apply({ identity, first: message, latest: message, messages: [message], cursor: 1, floor: 1 });
    return dayKinds(other)[0];
  });
  assert.deepEqual(both, ['Heute', 'Gestern']);
});

test('TASK-AIK-001: the history hands out one frozen ordered list that keeps its order through every change', () => {
  const history = createChatHistory({ max: 4 });
  const m = (cursor) => ({ cursor, sender: 'agent', text: String(cursor) });
  history.snapshot({ messages: [m(30), m(10)], cursor: 30, older: 5 });
  const list = history.messages;
  assert.equal(history.messages, list, 'unchanged history reuses its list');
  assert.throws(() => list.push(m(1)));
  assert.throws(() => list.sort((a, b) => b.cursor - a.cursor));
  assert.deepEqual(history.messages.map((x) => x.cursor), [10, 30]);
  history.resume({ gap: true, older: 60, messages: [m(70), m(40)], cursor: 70 });
  assert.notEqual(history.messages, list);
  assert.deepEqual(history.messages.map((x) => x.cursor), [10, 30, 40, 70]);
  history.page(null, { older: null, messages: [m(5), m(8)] });
  assert.deepEqual(history.messages.map((x) => x.cursor), [5, 10, 30, 40], 'an older page trims the newest');
  history.page(history.gaps[0], { older: null, messages: [m(50)] });
  assert.deepEqual(history.messages.map((x) => x.cursor), [10, 30, 40, 50], 'a gap fill keeps the order');
  history.resume({ messages: [m(80)], cursor: 80 });
  assert.deepEqual(history.messages.map((x) => x.cursor), [30, 40, 50, 80]);
});

test('a chat read whose source throws and one whose read rejects answer the same error', async () => {
  const answer = async (call, name) => {
    const sent = [];
    await chatRoute.handle({ params: { name }, req: { url: '/api/v1/chat/' + name },
      deps: { nogg: { call } }, sendJson: (status, body, headers) => sent.push({ status, body, headers }) });
    return sent;
  };
  for (const code of ['unknown_session', 'bad_cursor', 'transcript_missing', 'strange_code']) {
    const failure = () => Object.assign(new Error('x'), { code });
    const thrown = await answer(() => { throw failure(); }, 'throws-' + code);
    const rejected = await answer(async () => { throw failure(); }, 'rejects-' + code);
    assert.equal(thrown.length, 1);
    assert.deepEqual(thrown, rejected);
    assert.equal(thrown[0].status, code === 'unknown_session' ? 404 : code === 'bad_cursor' ? 400 : 503);
    assert.equal(thrown[0].body.error.code, code === 'strange_code' ? 'source_error' : code);
  }
});

// TASK-CPY-001: the composer is part of the view and confirms in one tap.
test('TASK-CPY-001: the dock is drawn before the first read, inactive, then enabled or replaced by a short line', async () => {
  let answer = null;
  const gate = new Promise((resolve) => { answer = resolve; });
  const run = await renderChat('nogg-orchestrator-x', (path) => (path.startsWith('/api/v1/chat/') ? gate : chatOk(chatSnapshot)));
  try {
    const dock = findAll(run.container, hasCls('chat-dock'))[0];
    assert.ok(dock, 'the dock is there before the read answers');
    const [field] = findAll(dock, (n) => n.tag === 'textarea');
    assert.ok(field && field.hasAttribute('disabled'), 'the field is there and inactive');
    assert.ok(findAll(dock, (n) => n.tag === 'button' && !hasCls('agent-strip')(n)).every((n) => n.hasAttribute('disabled')), 'the icon is inactive');
    answer(chatOk(chatSnapshot));
    await run.settle();
    assert.equal(findAll(dock, hasCls('chat-reply-inactive')).length, 0);
    assert.equal(findAll(dock, (n) => n.tag === 'textarea' && !n.hasAttribute('disabled')).length, 1, 'answerable: the field is active');
  } finally { run.restore(); }
  const pi = await renderChat('nogg-orchestrator-x', () => chatOk({ ...chatSnapshot, identity: { ...chatIdentity, agent: 'pi' } }));
  try {
    const { message: m } = await import('../web/messages.js');
    const dock = findAll(pi.container, hasCls('chat-dock'))[0];
    assert.equal(findAll(dock, (n) => n.tag === 'textarea').length, 0);
    assert.equal(textOf(findAll(dock, hasCls('chat-reply-none'))[0]), m('reply.cannotAnswer'), 'one short line instead');
  } finally { pi.restore(); }
});

test('TASK-CPY-001: the icon is disabled while blank, Enter sends nothing, and the confirmation is one in-place row', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const { posts, deps } = ccu6Deps();
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'codex', conversation: 'c' }, deps });
  const field = () => findAll(flow.node, (n) => n.tag === 'textarea')[0];
  const send = () => findAll(flow.node, hasCls('chat-reply-send'))[0];
  const type = (value) => { field().value = value; for (const l of field().listeners.input ?? []) l({}); };
  assert.ok(send().hasAttribute('disabled'), 'empty: disabled');
  type('   \n ');
  assert.ok(send().hasAttribute('disabled'), 'blank: disabled');
  type('Zeile 1');
  assert.ok(!send().hasAttribute('disabled'), 'text: enabled');
  for (const l of field().listeners.keydown ?? []) l({ key: 'Enter', preventDefault() { throw new Error('Enter is a new line'); } });
  type('Zeile 1\nZeile 2');
  assert.equal(posts.length, 0, 'typing sends nothing');
  assert.equal(send().getAttribute('aria-describedby'), 'chat-reply-reason', 'recipient and reason describe the icon');
  assert.match(textOf(findAll(flow.node, hasCls('chat-reply-reason'))[0]), /Codex.*nogg-orchestrator-x/);
  // PO decision 2026-12-16: one tap sends at once; the field is never read-only.
  const icon = send();
  await Promise.all([click(icon), click(icon)]);
  assert.equal(posts.length, 1, 'a second tap while in flight posts nothing more');
  assert.equal(posts[0].body.confirmed, true);
  assert.equal(posts[0].body.text, 'Zeile 1\nZeile 2');
  assert.equal(findAll(flow.node, (n) => n.hasAttribute?.('readonly')).length, 0, 'no read-only state');
  assert.equal(flow.state, 'ready');
});

test('TASK-CPY-001: after started the field is empty and blurred with no notice; a refusal keeps the text', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const proto = FakeNode.prototype;
  const focused = [];
  const blurred = [];
  const saved = { focus: proto.focus, blur: proto.blur };
  proto.focus = function focus() { focused.push(this); };
  proto.blur = function blur() { blurred.push(this); };
  try {
    const pending = [];
    const { deps } = ccu6Deps({ result: 'started' });
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' },
      deps: { ...deps, onPending: (sent) => pending.push(sent) } });
    findAll(flow.node, (n) => n.tag === 'textarea')[0].value = 'Los.';
    await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
    const field = findAll(flow.node, (n) => n.tag === 'textarea')[0];
    assert.equal(field.value, '');
    assert.ok(blurred.includes(field), 'the field is blurred, so the keyboard closes');
    assert.ok(!focused.includes(field), 'and not refocused');
    assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0, 'no notice above the row');
    assert.deepEqual(pending, [{ id: 'attempt-1', text: 'Los.', result: 'sending' }], 'the transcript gets the message at the tap');

    const refused = ccu6Deps({ error: { code: 'stale_target', message: 'nothing was sent' } });
    const again = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps: refused.deps });
    findAll(again.node, (n) => n.tag === 'textarea')[0].value = 'Behalten.';
    await click(findAll(again.node, hasCls('chat-reply-send'))[0]);
    focused.length = 0;
    const kept = findAll(again.node, (n) => n.tag === 'textarea')[0];
    assert.equal(kept.value, 'Behalten.', 'a refusal keeps the text');
    assert.match(textOf(findAll(again.node, hasCls('chat-reply-result'))[0]), /nothing was sent/, 'and shows its reason');
    assert.ok(!focused.includes(kept), 'the field does not take the focus back');
  } finally { Object.assign(proto, saved); }
});

test('TASK-CPY-001: an oversized or /-prefixed text is refused before the confirmation; every new text is in both catalogs', async () => {
  const { createReplyFlow, REPLY_MAX_BYTES } = await import('../web/chat-reply.js');
  const { posts, deps } = ccu6Deps();
  for (const text of ['/compact', 'x'.repeat(REPLY_MAX_BYTES + 1)]) {
    const flow = createReplyFlow({ target: 'sf-x', identity: { agent: 'claude', conversation: 'c' }, deps });
    findAll(flow.node, (n) => n.tag === 'textarea')[0].value = text;
    await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
    assert.equal(flow.state, 'ready', 'no confirmation');
    assert.notEqual(textOf(findAll(flow.node, hasCls('ds-problem'))[0]), '');
  }
  assert.equal(posts.length, 0);
  const { CATALOGS } = await import('../web/messages.js');
  for (const key of ['reply.gatedReason', 'reply.textHint']) {
    assert.doesNotMatch(CATALOGS.en[key], /confirm/i, `${key}: one-tap send, no confirm step`);
    assert.doesNotMatch(CATALOGS.de[key], /bestätig/i, key);
  }
  for (const key of ['reply.confirmTo', 'reply.cannotAnswer', 'reply.gatedReason']) {
    assert.ok(CATALOGS.en[key] && CATALOGS.de[key], key);
  }
});

test('TASK-CPY-001 (PO 2026-12-16): after a send the page scrolls the transcript end into view, with no success notice', async () => {
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 20, isPhone: () => true });
  const restore = cpxLayout(panel);
  const seen = [];
  panel.pane.scrollIntoView = (options) => seen.push(options);
  try {
    panel.apply({ identity: chatIdentity, first: ccl(1, 'm1'), latest: ccl(20, 'm20'), messages: cpxMessages(1, 20), cursor: 20, floor: 1, truncated: false });
    cpxScroll(panel, 0);
    panel.showPending({ text: 'Gesendet?', result: 'queued' });
    assert.deepEqual(seen, [{ block: 'end' }], 'the page goes to the transcript end');
  } finally { restore(); panel.dispose(); }
  const { createReplyFlow } = await import('../web/chat-reply.js');
  for (const result of ['started', 'queued']) {
    const { deps } = ccu6Deps({ result });
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
    findAll(flow.node, (n) => n.tag === 'textarea')[0].value = 'Hallo.';
    await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
    assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0, `${result}: no success notice`);
  }
});

// TASK-CPY-003: full screen on a phone, the slim header and Back.
const fakeViewport = (height, offsetTop = 0) => {
  const listeners = {};
  return { height, offsetTop, listeners,
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    removeEventListener(type, fn) { listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn); },
    fire(type) { for (const fn of listeners[type] ?? []) fn(); } };
};
const cpyAnswers = (path) => (path === '/api/v1/sessions' ? chatOk({ groups: { orchestrator: [] } }) : chatOk(cclSnapshot));

test('TASK-CPY-003: a phone conversation marks the shell full screen and leaving clears it', async () => {
  const shell = new FakeNode('div');
  const visualViewport = fakeViewport(508);
  const styles = new WeakMap();
  Object.defineProperty(FakeNode.prototype, 'style', { configurable: true,
    get() { if (!styles.has(this)) styles.set(this, {}); return styles.get(this); } });
  const run = await renderChat('nogg-orchestrator-x', cpyAnswers, { phone: true, shell, visualViewport });
  const view = findAll(run.container, hasCls('chat-view'))[0];
  try {
    assert.ok(shell.hasAttribute('data-chat-full'), 'full-screen mark while the conversation is shown');
    assert.equal(view.style.height, '508px', 'the view takes the visual viewport height');
  } finally { run.restore(); }
  try {
  assert.ok(!shell.hasAttribute('data-chat-full'), 'leaving the route clears the mark');
  assert.deepEqual([visualViewport.listeners.resize, visualViewport.listeners.scroll], [[], []], 'listeners removed on leave');
    assert.equal(view.style.height, '', 'the inline height is dropped on leave');
  } finally { delete FakeNode.prototype.style; }
});

test('TASK-CPY-003: a desktop conversation keeps the shell unmarked and sets no height', async () => {
  const shell = new FakeNode('div');
  const visualViewport = fakeViewport(508);
  const run = await renderChat('nogg-orchestrator-x', cpyAnswers, { phone: false, shell, visualViewport });
  try {
    assert.ok(!shell.hasAttribute('data-chat-full'));
    assert.equal(visualViewport.listeners.resize, undefined, 'the visual viewport is not followed');
  } finally { run.restore(); }
});

test('TASK-CPY-003: the visual viewport sets the view height and offset, without it nothing is inline', async () => {
  const { followVisualViewport } = await import('../web/chat-viewport.js');
  const node = { style: {} };
  const viewport = fakeViewport(844);
  const stop = followVisualViewport(node, { visualViewport: viewport });
  assert.equal(node.style.height, '844px');
  viewport.height = 508;
  viewport.fire('resize');
  assert.deepEqual([node.style.height, node.style.top], ['508px', '0px'], 'resized to the keyboard');
  viewport.offsetTop = 120;
  viewport.fire('scroll');
  assert.equal(node.style.top, '120px', 'the offset follows a scroll');
  stop();
  assert.deepEqual([viewport.listeners.resize, viewport.listeners.scroll], [[], []]);
  assert.deepEqual([node.style.height, node.style.top], ['', '']);
  const plain = { style: {} };
  followVisualViewport(plain, {})();
  assert.deepEqual(plain.style, {}, 'without visualViewport the CSS (100dvh, then 100vh) holds the view');
});

test('TASK-CPY-003: the header holds back, the agent name and one dot; the menu holds the rest', async () => {
  const sessions = { groups: { execution: [{ name: 'lead-a', role: 'lead', active: true, bead_id: 'SPEC-a1' }] } };
  const run = await renderChat('nogg-orchestrator-x', (path) => (path === '/api/v1/sessions' ? chatOk(sessions) : chatOk(cclSnapshot)));
  try {
    await run.settle();
    const header = findAll(run.container, hasCls('chat-header'))[0];
    assert.deepEqual(header.children.map((n) => String(n.className)), ['chat-back', 'chat-heading', 'chat-state', 'capture-open chat-capture', 'chat-more', 'chat-status'],
      'back, name, dot, the "+" of TASK-CST-003, overflow and the hidden live sentence; nothing else');
    assert.equal(findAll(header, hasCls('chat-back'))[0].getAttribute('aria-label'), 'Zurück');
    assert.equal(textOf(findAll(header, hasCls('chat-heading'))[0]), 'Orchestrator · Claude', 'role and runtime');
    const menu = findAll(header, hasCls('chat-more-menu'))[0];
    // TASK-CFT-003: the switcher left the menu; the title opens it as a sheet.
    assert.equal(findAll(menu, hasCls('chat-switcher')).length, 0, 'no switcher in the menu');
    assert.equal(findAll(header, hasCls('chat-title'))[0].getAttribute('aria-haspopup'), 'dialog');
    assert.equal(findAll(menu, hasCls('chat-jump-start')).length, 1, 'Zum Anfang');
    assert.equal(findAll(menu, hasCls('chat-details-link')).length, 1, 'the details link');
    // TASK-CFT-002: the running agents left the menu for the strip above the composer.
    assert.equal(findAll(menu, hasCls('agent-strip')).length, 0, 'no strip in the menu');
    const dock = findAll(run.container, hasCls('chat-dock'))[0];
    assert.equal(dock.children[0].className, 'agent-strip', 'the strip sits directly above the composer');
  } finally { run.restore(); }
});

test('TASK-CPY-003: back leads to the previous Console page, else to Wartet auf dich', async () => {
  const { rememberConsolePage, chatBackHref } = await import('../web/views/chat.js');
  rememberConsolePage(null);
  assert.equal(chatBackHref(), '#/cockpit', 'no previous page: Wartet auf dich');
  rememberConsolePage('#/board');
  rememberConsolePage('#/chat/nogg-lead-a');
  rememberConsolePage('#/chat');
  rememberConsolePage('#/login');
  assert.equal(chatBackHref(), '#/board', 'another conversation, the landing or login are not a way back');
  const run = await renderChat('nogg-orchestrator-x', cpyAnswers);
  try {
    assert.equal(findAll(run.container, hasCls('chat-back'))[0].getAttribute('href'), '#/board');
  } finally { run.restore(); rememberConsolePage(null); }
});

test('TASK-CPY-004: the reader scrolling up near the top reads one older page and keeps the message in view', async () => {
  const source = fakeTranscript(180);
  const requested = [];
  let fail = false;
  let release;
  const panel = createChatPanel({ identity: source.identity, isPhone: () => false, clock,
    loadPage: (before) => { requested.push(before); if (fail) return Promise.reject(new Error('read failed')); return new Promise((resolve) => { release = () => resolve(source.page(before)); }); } });
  panel.apply(source.snapshot());
  const shown = panel.messages.length;
  Object.defineProperty(panel.pane, 'scrollHeight', { configurable: true, get: () => 5000 + (panel.messages.length - shown) * 40 });
  panel.pane.clientHeight = 100;
  panel.pane.scrollTop = 4900;
  for (const listener of panel.pane.listeners.scroll ?? []) listener({});
  panel.apply(source.snapshot());
  assert.equal(requested.length, 0, 'the open, a repaint and a programmatic scroll read nothing');
  readerScroll(panel.pane, 300);
  readerScroll(panel.pane, 400);
  assert.equal(requested.length, 0, 'far from the top or scrolling down reads nothing');
  readerScroll(panel.pane, 90);
  readerScroll(panel.pane, 60);
  readerScroll(panel.pane, 20);
  assert.equal(requested.length, 1, 'one read at a time');
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(panel.pane.scrollTop, 2020, 'the scroll top grows by the added height');
  fail = true;
  readerScroll(panel.pane, 2500);
  readerScroll(panel.pane, 50);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requested.length, 2);
  assert.match(textOf(panel.node), /read failed/);
  const control = byText(panel.pane, 'Ältere Nachrichten laden');
  assert.ok(control, 'the control stays after a failure');
  readerScroll(panel.pane, 200);
  readerScroll(panel.pane, 10);
  assert.equal(requested.length, 2, 'a failed read is not retried by scrolling');
  fail = false;
  const keyed = panel.loadOlder();
  release();
  assert.equal(await keyed, true, 'the control reads the page');
  while (panel.older !== null) { const next = panel.loadOlder(); release(); await next; }
  const count = requested.length;
  readerScroll(panel.pane, 500);
  readerScroll(panel.pane, 0);
  assert.equal(requested.length, count, 'at the beginning of the conversation nothing is read');
});

test('TASK-CPY-004: a short transcript never reads an older page by scrolling', () => {
  const source = fakeTranscript(10);
  const requested = [];
  const panel = createChatPanel({ identity: source.identity, isPhone: () => false, clock,
    loadPage: async (before) => { requested.push(before); return source.page(before); } });
  panel.apply(source.snapshot());
  panel.pane.clientHeight = 100; panel.pane.scrollHeight = 100;
  readerScroll(panel.pane, 50);
  readerScroll(panel.pane, 0);
  assert.equal(requested.length, 0);
});

// --- TASK-CERCHAT-001: conversation reads recover on their own without hiding a usable chat --------

/** Replace the automatic retry timer: `fire()` runs the one pending retry, `delays` records each wait. */
function fakeRetries() {
  const old = { set: chatRetryTimer.set, clear: chatRetryTimer.clear };
  const pending = new Map();
  const delays = [];
  let id = 0;
  chatRetryTimer.set = (fn, ms) => { id += 1; pending.set(id, fn); delays.push(ms); return id; };
  chatRetryTimer.clear = (handle) => { pending.delete(handle); };
  return {
    delays,
    get pending() { return pending.size; },
    async fire(settle) {
      const [[handle, fn]] = [...pending];
      pending.delete(handle);
      fn();
      await settle();
    },
    restore() { Object.assign(chatRetryTimer, old); },
  };
}

test('TASK-CERCHAT-001: retry waits double from 1 s and stay capped at 30 s', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 50].map(retryDelay), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
});

test('TASK-CERCHAT-001: a failed first read recovers automatically, without a click or reload', async () => {
  const retries = fakeRetries();
  let n = 0;
  const run = await renderChat('nogg-orchestrator-x', (path) => {
    if (!path.startsWith('/api/v1/chat/')) return chatError(404, 'unknown');
    n += 1;
    if (n <= 2) throw new Error('offline');
    return chatOk(chatSnapshot);
  });
  try {
    assert.deepEqual(run.states(), ['offline']);
    assert.equal(retries.pending, 1, 'one automatic retry is pending');
    await retries.fire(run.settle);
    assert.deepEqual(run.states(), ['offline']);
    assert.equal(retries.pending, 1, 'single flight: still exactly one retry pending');
    await retries.fire(run.settle);
    assert.deepEqual(run.states(), [], 'the notice clears once the read succeeds');
    assert.equal(findAll(run.container, hasCls('chat-reply')).length, 1, 'the composer is usable');
    assert.deepEqual(retries.delays, [1000, 2000], 'capped backoff grows between attempts');
    assert.equal(retries.pending, 0, 'success ends the retries');
  } finally { run.restore(); retries.restore(); }
});

test('TASK-CERCHAT-001: a loaded transcript, its draft and composer stay under a compact line until a read recovers', async () => {
  const retries = fakeRetries();
  const source = fakeTranscript(3);
  let mode = 'ok';
  const run = await renderChat('nogg-orchestrator-x', (path) => {
    if (!path.includes('/events?')) return chatOk(source.snapshot());
    if (mode === 'down') throw new Error('offline');
    if (mode === 'error') return chatError(503, 'source_error');
    return chatOk(source.events(Number(path.split('cursor=')[1])));
  });
  try {
    const field = findAll(run.container, (n) => n.tag === 'textarea')[0];
    field.value = 'half a thought';
    mode = 'down';
    await run.tick();
    await run.settle();
    assert.deepEqual(run.states(), ['offline']);
    const line = findAll(run.container, hasCls('chat-state-compact'));
    assert.equal(line.length, 1, 'one compact line, not an alert box');
    assert.equal(line[0].getAttribute('role'), 'status');
    assert.equal(findAll(run.container, hasCls('ds-notice')).length, 0);
    assert.match(textOf(run.container), /m0[\s\S]*m2/, 'the transcript stays visible');
    assert.equal(findAll(run.container, (n) => n.tag === 'textarea')[0], field, 'the composer is kept');
    assert.equal(field.value, 'half a thought', 'the draft is kept');
    mode = 'error';
    await retries.fire(run.settle);
    assert.deepEqual(run.states(), ['unavailable'], 'a source error is one compact line too');
    assert.equal(findAll(run.container, hasCls('chat-state-compact')).length, 1);
    mode = 'ok';
    source.add(1);
    await retries.fire(run.settle);
    assert.deepEqual(run.states(), [], 'a later successful read clears the line');
    assert.match(textOf(run.container), /m3/);
    assert.equal(field.value, 'half a thought');
    assert.equal(retries.pending, 0);
  } finally { run.restore(); retries.restore(); }
});

test('TASK-CERCHAT-001: a stale cursor recovers from the snapshot with retries, and leaving cancels them', async () => {
  const retries = fakeRetries();
  let snapshots = 0;
  const run = await renderChat('nogg-orchestrator-x', (path) => {
    if (path.includes('/events?')) return chatError(400, 'bad_cursor');
    if (!path.startsWith('/api/v1/chat/')) return chatError(404, 'unknown');
    snapshots += 1;
    return snapshots === 1 ? chatOk(chatSnapshot) : snapshots === 2 ? chatError(503, 'source_error') : chatOk(chatSnapshot);
  });
  try {
    await run.tick();
    await run.settle();
    assert.deepEqual(run.states(), ['stale']);
    await retries.fire(run.settle);
    assert.equal(snapshots, 2, 'recovery re-reads the snapshot');
    assert.deepEqual(run.states(), ['unavailable'], 'a failed recovery stays visible and is retried');
    assert.equal(retries.pending, 1);
    await retries.fire(run.settle);
    assert.equal(snapshots, 3);
    assert.deepEqual(run.states(), []);
    await run.tick();
    await run.settle();
    assert.equal(retries.pending, 1);
    run.restore();
    assert.equal(retries.pending, 0, 'leaving the conversation cancels the pending retry');
  } finally { retries.restore(); }
});

test('TASK-CERCHAT-001: login, missing and enrolment refusals are never retried', async () => {
  for (const [answer, state] of [[chatError(401, 'login_required'), 'login'], [chatError(404, 'unknown_session'), 'none'], [chatError(403, 'owner_required'), 'enroll']]) {
    const retries = fakeRetries();
    const run = await renderChat('nogg-orchestrator-x', () => answer);
    try {
      assert.deepEqual(run.states(), [state]);
      assert.equal(retries.pending, 0, `${state} schedules no retry`);
    } finally { run.restore(); retries.restore(); }
  }
  const retries = fakeRetries();
  let mode = 'down';
  const run = await renderChat('nogg-orchestrator-x', (path) => {
    if (!path.includes('/events?')) return chatOk(chatSnapshot);
    if (mode === 'down') throw new Error('offline');
    return chatError(401, 'login_required');
  });
  try {
    await run.tick();
    await run.settle();
    assert.equal(retries.pending, 1);
    mode = 'login';
    await retries.fire(run.settle);
    assert.deepEqual(run.states(), ['login']);
    assert.equal(retries.pending, 0, 'an ended login stops the retries');
    assert.equal(globalThis.window.location.hash, '#/login');
  } finally { run.restore(); retries.restore(); }
});

test('TASK-CERCHAT-001: an unresolved gap keeps its line through unrelated polls and is retried until it closes', async () => {
  const retries = fakeRetries();
  const source = fakeTranscript(20);
  const first = source.snapshot();
  source.add(150);
  let pages = 'fail';
  const run = await renderChat('nogg-orchestrator-x', (path) => {
    if (path.includes('/history?')) return pages === 'fail' ? chatError(503, 'transcript_unavailable') : chatOk(source.page(Number(path.split('before=')[1])));
    if (path.includes('/events?')) return chatOk(source.events(Number(path.split('cursor=')[1])));
    return chatOk(first);
  });
  try {
    await run.tick();
    await run.settle();
    assert.deepEqual(run.states(), ['unavailable']);
    assert.equal(findAll(run.container, hasCls('chat-state-compact')).length, 1);
    await run.tick();
    await run.settle();
    assert.deepEqual(run.states(), ['unavailable'], 'an unrelated successful poll keeps the gap line');
    assert.ok(findAll(run.container, hasCls('chat-gap')).length > 0, 'the gap stays marked');
    pages = 'ok';
    while (retries.pending && run.states().length) await retries.fire(run.settle);
    assert.deepEqual(run.states(), []);
    assert.equal(findAll(run.container, hasCls('chat-gap')).length, 0);
  } finally { run.restore(); retries.restore(); }
});

test('TASK-CERCHAT-001: a compact notice is one status line with its retry; access states keep their full notice', async () => {
  const { chatStateNotice } = await import('../web/chat-access.js');
  let retried = 0;
  const line = chatStateNotice('offline', { compact: true, onRetry: () => { retried += 1; } });
  assert.equal(line.getAttribute('role'), 'status');
  assert.ok(String(line.className).includes('chat-state-compact'));
  await click(findAll(line, hasCls('chat-state-action'))[0]);
  assert.equal(retried, 1);
  const login = chatStateNotice('login', { compact: true });
  assert.ok(!String(login.className).includes('chat-state-compact'), 'a login refusal is never shrunk');
});

test('TASK-CX3-003: a runtime question renders its choices as a list, and its open line follows the answer', () => {
  const identity = { session: 's', agent: 'claude', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 10, isPhone: () => false });
  const question = { cursor: 10, sender: 'agent', kind: 'question', text: 'Pick?\n- <b>A</b> \u2014 first\n- B \u2014 second\n- C \u2014 third' };
  panel.apply({ identity, messages: [question], cursor: 10, floor: 10 });
  const node = findAll(panel.node, (n) => n.tag === 'li' && n.className.includes('chat-message-question'))[0];
  assert.ok(node, 'the question keeps its mark');
  assert.equal(findAll(node, (n) => n.tag === 'li' && n !== node).length, 3, 'its three choices are list items');
  assert.equal(findAll(node, (n) => n.tag === 'ul').length, 1);
  assert.match(textOf(node), /Frage/);
  assert.match(textOf(node), /<b>A<\/b>/);
  assert.equal(findAll(node, (n) => n.tag === 'b').length, 0, 'markup in a label stays inert');
  const waiting = { name: 's', status: 'needs_input' };
  assert.equal(openQuestion(panel.messages), true);
  const line = questionLine(panel.messages, waiting);
  assert.ok(line);
  assert.equal(findAll(line, (n) => n.tag === 'a')[0].attrs.href, '#/session/s');
  assert.equal(questionLine(panel.messages, { name: 's', status: 'working' }), null, 'only while the session waits for input');
  panel.apply({ identity, messages: [{ cursor: 20, sender: 'owner', kind: 'answer', text: 'Your questions have been answered: B' }], cursor: 20, floor: 10 });
  assert.equal(openQuestion(panel.messages), false, 'it clears once the answer is read');
  assert.equal(questionLine(panel.messages, waiting), null, 'absent for an answered question');
  assert.equal(openQuestion([{ cursor: 1, sender: 'agent', text: 'plain' }]), false);
});

test('TASK-CX3-003: the history keeps a question mark only on its own sender', () => {
  const panel = createChatPanel({ identity: { session: 's', agent: 'claude', conversation: 'c' } });
  panel.apply({ identity: { session: 's', agent: 'claude', conversation: 'c' }, cursor: 2, floor: 1, messages: [
    { cursor: 1, sender: 'owner', kind: 'question', text: 'forged' }, { cursor: 2, sender: 'agent', kind: 'answer', text: 'forged' }] });
  assert.deepEqual(panel.messages.map((m) => m.kind), [undefined, undefined]);
});

test('TASK-CX3-004: the unread read is authenticated, calls only nogg api chat-unread and shares the in-flight bound', async () => {
  const calls = [];
  const refused = await serverFor({ authorized: false, call: async () => { calls.push('unauthorized'); return {}; } });
  assert.equal((await send({ ...refused, path: '/api/v1/chat-unread' })).status, 401);
  assert.deepEqual(calls, []);
  const answer = { conversations: [{ identity: { session: 'nogg-orchestrator-claude', agent: 'claude', role: 'orchestrator', conversation: 'c' }, newest: 20, unknown: false }], limit: 12, left_out: 0 };
  const ok = await serverFor({ authorized: true, call: async (verb, args) => { calls.push([verb, args]); return answer; } });
  const read = await send({ ...ok, path: '/api/v1/chat-unread' });
  assert.equal(read.status, 200);
  assert.deepEqual(JSON.parse(read.body).data, answer);
  assert.deepEqual(calls, [['chat-unread', []]]);
  assert.equal(chatRoute.match('/api/v1/chat-unread'), null);

  const waiting = [];
  const busy = await serverFor({ authorized: true, call: (verb) => new Promise((resolve) => waiting.push(() => resolve(verb === 'chat-unread' ? answer : { messages: [] }))) });
  const held = [1, 2, 3, 4].map((n) => send({ ...busy, path: `/api/v1/chat/lead-${n}` }));
  while (waiting.length < 4) await new Promise((resolve) => setTimeout(resolve, 5));
  const over = await send({ ...busy, path: '/api/v1/chat-unread' });
  assert.equal(over.status, 429);
  waiting.forEach((release) => release());
  await Promise.all(held);
});

test('TASK-CX3-004: unread marks compare the newest agent cursor with this device\'s stored cursors', async () => {
  const { unreadConversations, createChatUnread, chatSeenKey } = await import('../web/chat-unread.js');
  const { createChatSwitcher } = await import('../web/chat-switcher.js');
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  const id = (session) => ({ session, agent: 'claude', role: 'lead', conversation: 'conv-' + session });
  const lead = id('lead-a');
  const fresh = id('lead-new');
  const lost = id('lead-unknown');
  writeChatCursor(storage, lead, 100);
  const conversations = [{ identity: lead, newest: 150, unknown: false }, { identity: fresh, newest: 900, unknown: false },
    { identity: lost, newest: null, unknown: true }];

  // A stored cursor below the newest agent message marks; a first sighting stores a baseline and marks nothing.
  assert.deepEqual([...unreadConversations(conversations, storage)], ['lead-a']);
  assert.equal(values.get(chatSeenKey(fresh)), '900');
  // An unknown conversation is neither marked nor taken as read.
  assert.equal(readChatCursor(storage, lost), null);
  assert.equal(values.has(chatSeenKey(lost)), false);
  // Only later messages of a first-seen conversation count.
  assert.deepEqual([...unreadConversations([{ identity: fresh, newest: 950, unknown: false }], storage)], ['lead-new']);

  const reads = [];
  const marks = createChatUnread({ read: async () => { reads.push(1); return { body: { data: { conversations } } }; },
    storage: () => storage, isVisible: () => true, timers: { setTimeout: () => 1, clearTimeout: () => {} } });
  await marks.refresh();
  assert.equal(reads.length, 1);
  assert.equal(marks.count(), 1, 'the Chat destination counts the marked conversations');
  assert.equal(marks.isUnread('lead-a'), true);

  const switcher = createChatSwitcher({ current: 'lead-new', unread: marks, navigate: () => {},
    sessions: async () => ({ groups: { execution: [
      { name: 'lead-a', role: 'lead', harness: 'claude', state: 'running', conversation_ready: true, claude_session_id: 'x' },
      { name: 'lead-new', role: 'lead', harness: 'claude', state: 'running', conversation_ready: true, claude_session_id: 'y' }] } }) });
  await switcher.ready;
  const label = (name) => textOf(findAll(switcher.node, (n) => n.getAttribute?.('data-href') === '#/chat/' + name)[0] ?? {});
  assert.equal(switcher.choices.length, 2);
  assert.match(label('lead-a'), /neu/);
  assert.doesNotMatch(label('lead-new'), /neu/);

  // Reading to the end clears the mark at once, without asking the Console again.
  writeChatCursor(storage, lead, 150);
  assert.equal(marks.count(), 0);
  assert.equal(marks.isUnread('lead-a'), false);
  assert.equal(reads.length, 1);
  assert.doesNotMatch(label('lead-a'), /neu/);
  switcher.stop();
  marks.stop();
});

test('TASK-CX4-002: the first message shows folded above Load older while older messages are not loaded', async () => {
  const source = fakeTranscript(150);
  source.all[0].text = '<img src=x onerror=alert(1)> **hello** first line\nsecond line';
  const reads = [];
  const panel = createChatPanel({ identity: source.identity, readCursor: source.all.at(-1).cursor, clock,
    onRead: (cursor) => reads.push(cursor), loadPage: async (before) => source.page(before) });
  panel.apply(source.snapshot());
  const items = panel.pane.children[0].children;
  assert.ok(items[0].className.includes('chat-first-message'), 'the first row comes first');
  // TASK-CS2-009: no load-older control before a failed automatic load.
  assert.equal(findAll(panel.node, hasCls('chat-history-older')).length, 0, 'no load-older control yet');
  const row = items[0];
  assert.equal(row.getAttribute('data-message-cursor'), null, 'no message cursor: never unread, never seen');
  assert.equal(textOf(findAll(row, hasCls('chat-message-sender'))[0]), 'Claude');
  assert.equal(findAll(row, (n) => n.tag === 'time').length, 1, 'its time is shown');
  assert.equal(textOf(findAll(row, hasCls('chat-first-label'))[0]), 'Erste Nachricht');
  assert.match(textOf(findAll(row, hasCls('chat-first-summary'))[0]), /first line$/);
  assert.ok(findAll(row, hasCls('chat-first-body'))[0].hasAttribute('hidden'), 'folded to its first line');
  assert.equal(findAll(row, (n) => n.tag === 'img').length, 0, 'markup stays inert');
  assert.equal(findAll(panel.node, hasCls('chat-unread-marker')).length, 0, 'not counted as unread');
  const cursorBefore = panel.cursor;
  await click(findAll(row, hasCls('chat-first-toggle'))[0]);
  const open = panel.pane.children[0].children[0];
  assert.ok(!findAll(open, hasCls('chat-first-body'))[0].hasAttribute('hidden'), 'it expands on tap');
  assert.equal(panel.cursor, cursorBefore, 'the read cursor stays');
  while (panel.older !== null) await panel.loadOlder();
  assert.equal(findAll(panel.node, hasCls('chat-first-message')).length, 0, 'once paged in, it shows in its place only');
  const all = panel.pane.children[0].children;
  assert.ok(all[0].className.includes('chat-history-start'));
  assert.equal(bubbles(panel.pane).filter((n) => n.getAttribute('data-message-cursor') === String(source.all[0].cursor)).length, 1);
  assert.equal(panel.cursor, cursorBefore);
});

test('TASK-CX4-002: a conversation that loads completely shows no extra row', () => {
  const source = fakeTranscript(20);
  const panel = createChatPanel({ identity: source.identity, readCursor: null, clock });
  panel.apply(source.snapshot());
  assert.equal(findAll(panel.node, hasCls('chat-first-message')).length, 0);
  assert.equal(findAll(panel.node, hasCls('chat-history-start')).length, 1);
});

// --- TASK-CX4-004: the working line ---------------------------------------------------------------

test('TASK-CX4-004: createWorkingLine shows one line only while working and announces it once', () => {
  const line = createWorkingLine();
  line.update({ name: 's', status: 'working' }, 'Pi');
  const first = findAll(line.node, hasCls('chat-working-line'));
  assert.equal(first.length, 1);
  assert.equal(first[0].getAttribute('role'), 'status');
  assert.match(textOf(line.node), /Pi arbeitet …/);
  line.update({ name: 's', status: 'working' }, 'Pi');
  assert.equal(findAll(line.node, hasCls('chat-working-line'))[0], first[0], 'an unchanged status keeps the same node: no new announcement');
  for (const status of ['idle', 'done', 'stopped', 'unknown', undefined]) {
    line.update({ name: 's', status: 'working' }, 'Pi');
    line.update(status ? { name: 's', status } : null, 'Pi');
    assert.equal(findAll(line.node, hasCls('chat-working-line')).length, 0, String(status) + ' shows no line');
  }
  assert.equal(message('chat.working', { agent: 'Codex' }, 'en'), 'Codex is working …');
  assert.equal(message('chat.working', { agent: 'Codex' }, 'de'), 'Codex arbeitet …');
});

test('TASK-CX5-002: the status line names a usage limit and a terminal dialog, once each, never beside an open question', () => {
  const line = createWorkingLine();
  const lines = () => findAll(line.node, hasCls('chat-working-line'));
  line.update({ name: 's', status: 'limit' }, 'Claude');
  assert.equal(lines().length, 1);
  assert.equal(lines()[0].getAttribute('role'), 'status');
  assert.match(textOf(line.node), /Claude hat ein Nutzungslimit erreicht/);
  const limit = lines()[0];
  line.update({ name: 's', status: 'limit' }, 'Claude');
  assert.equal(lines()[0], limit, 'an unchanged status is not announced again');
  line.update({ name: 's', status: 'needs_input' }, 'Claude');
  assert.notEqual(lines()[0], limit, 'a changed status replaces the line');
  assert.match(textOf(line.node), /Claude wartet am Terminal auf eine Bestätigung/);
  assert.equal(findAll(line.node, (n) => n.tag === 'a')[0].attrs.href, '#/session/s');
  line.update({ name: 's', status: 'needs_input' }, 'Claude', { questionOpen: true });
  assert.equal(lines().length, 0, 'an open question keeps only its own line');
  line.update({ name: 's', status: 'limit' }, 'Claude');
  line.update({ name: 's', status: 'working' }, 'Claude');
  assert.match(textOf(line.node), /Claude arbeitet …/);
  assert.equal(lines().length, 1);
  for (const status of ['idle', 'unknown', undefined]) {
    line.update({ name: 's', status: 'limit' }, 'Claude');
    line.update(status ? { name: 's', status } : null, 'Claude');
    assert.equal(lines().length, 0, String(status) + ' removes the line');
  }
  assert.equal(message('chat.limit', { agent: 'Codex' }, 'en'), 'Codex has reached a usage limit');
  assert.equal(message('chat.terminalWait', { agent: 'Codex' }, 'en'), 'Codex waits for a confirmation at the terminal');
});

test('TASK-CX5-002: a runtime error renders as a notice of the runtime and counts as unread', () => {
  const identity = { session: 's', agent: 'claude', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 5, isPhone: () => false });
  panel.apply({ identity, cursor: 20, floor: 0, messages: [{ cursor: 10, sender: 'agent', text: 'reply' },
    { cursor: 20, sender: 'agent', kind: 'runtime', text: 'Login reached its time limit · Please run /login' }] });
  const node = findAll(panel.node, (n) => n.tag === 'li' && n.className.includes('chat-message-runtime'))[0];
  assert.ok(node, 'drawn as a runtime notice');
  assert.equal(textOf(findAll(node, hasCls('chat-runtime-mark'))[0]), 'Claude-Laufzeit');
  assert.ok(node.className.includes('is-unread'), 'still unread');
  const reply = findAll(panel.node, (n) => n.tag === 'li' && n.getAttribute?.('data-message-cursor') === '10')[0];
  assert.ok(!reply.className.includes('chat-message-runtime'), 'an ordinary reply is no runtime notice');
  assert.equal(message('chat.runtime', { runtime: 'Claude' }, 'en'), 'Claude runtime');
});

test('TASK-CX4-004: the conversation shows the working line from live updates, outside the message list, without extra reads', async () => {
  const name = 'lead-w';
  const identity = { session: name, agent: 'pi', conversation: 'c-w', role: 'lead' };
  const snapshot = { identity, first: 10, latest: 10, messages: [{ cursor: 10, sender: 'agent', text: 'hallo', time: null }], cursor: 10, floor: 0, truncated: false };
  const requests = [];
  const sources = [];
  class FakeSource {
    constructor(url) { this.url = url; this.listeners = {}; sources.push(this); }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    close() { this.closed = true; }
    emit(status) {
      this.listeners.snapshot({ data: JSON.stringify({ data: { groups: { lead: [{ name, agent: 'pi', role: 'lead', status }] }, unmanaged: [] } }) });
    }
  }
  const ticks = [];
  const old = { window: globalThis.window, fetch: globalThis.fetch, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval,
    EventSource: globalThis.EventSource, add: document.addEventListener, remove: document.removeEventListener };
  document.addEventListener = () => {};
  document.removeEventListener = () => {};
  globalThis.setInterval = (fn) => { ticks.push(fn); return { unref() {} }; };
  globalThis.clearInterval = () => {};
  globalThis.EventSource = FakeSource;
  globalThis.window = { location: { protocol: 'http:', hostname: '127.0.0.1', hash: '' }, localStorage: { getItem: () => null, setItem: () => {} },
    matchMedia: () => ({ matches: false }), sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } };
  globalThis.fetch = async (path) => {
    requests.push(String(path));
    const data = String(path).startsWith('/api/v1/sessions') ? { groups: { lead: [{ name, agent: 'pi', role: 'lead', status: 'idle' }] }, unmanaged: [] }
      : String(path).includes('/events') ? { messages: [], cursor: 10, reset: false }
        : String(path) === '/api/v1/chat/' + name ? snapshot : null;
    return { ok: Boolean(data), status: data ? 200 : 404, headers: { get: () => null }, json: async () => (data ? { data } : {}) };
  };
  const view = getView('chat');
  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 2)); };
  const lines = (container) => findAll(container, hasCls('chat-working-line'));
  const poll = async () => { ticks.at(-1)(); await settle(); };
  try {
    const container = new FakeNode('main');
    view.render(container, { name });
    await settle();
    assert.equal(lines(container).length, 0, 'idle shows nothing');
    const unreadBefore = chatUnread.isUnread(name);
    sources[0].emit('working');
    assert.equal(lines(container).length, 0, 'the line waits for the conversation refresh');
    await poll();
    assert.equal(lines(container).length, 1);
    assert.match(textOf(lines(container)[0]), /Pi arbeitet …/);
    const panel = findAll(container, hasCls('chat-messages'))[0];
    assert.ok(panel, 'the message list is drawn');
    assert.equal(findAll(panel, hasCls('chat-working-line')).length, 0, 'not inside the message list');
    assert.equal(chatUnread.isUnread(name), unreadBefore, 'the unread mark does not change');
    const node = lines(container)[0];
    await poll();
    assert.equal(lines(container)[0], node, 'an unchanged status is not announced again');
    sources[0].emit('needs_input'); await poll();
    assert.match(textOf(lines(container)[0]), /Pi wartet am Terminal auf eine Bestätigung/, 'TASK-CX5-002: a dialog without a question shows the terminal line');
    for (const status of ['idle', 'unknown', 'done']) {
      sources[0].emit('working'); await poll();
      sources[0].emit(status); await poll();
      assert.equal(lines(container).length, 0, status + ' removes the line');
    }
    assert.equal(requests.filter((path) => path === '/api/v1/chat/' + name).length, 1, 'no extra transcript read');
    view.leave();
    assert.ok(sources[0].closed, 'leaving closes the live stream');
  } finally {
    view.leave();
    if (old.window === undefined) delete globalThis.window; else globalThis.window = old.window;
    if (old.EventSource === undefined) delete globalThis.EventSource; else globalThis.EventSource = old.EventSource;
    Object.assign(globalThis, { fetch: old.fetch, setInterval: old.setInterval, clearInterval: old.clearInterval });
    document.addEventListener = old.add;
    document.removeEventListener = old.remove;
  }
});

test('TASK-CX5-004: image rows show their count and a cut text ends with its note, both inert', () => {
  const identity = { session: 's', agent: 'claude', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 0, isPhone: () => false });
  panel.apply({ identity, cursor: 40, floor: 0, messages: [
    { cursor: 10, sender: 'owner', text: 'look', images: 1 },
    { cursor: 20, sender: 'owner', text: '', images: 3, data: 'iVBORw0KGgo' },
    { cursor: 30, sender: 'agent', text: 'long <img src=x onerror=alert(1)>', cut: true },
    { cursor: 40, sender: 'agent', text: 'plain', images: -2, cut: 'yes' }] });
  const item = (cursor) => findAll(panel.node, (n) => n.tag === 'li' && n.getAttribute?.('data-message-cursor') === String(cursor))[0];
  const notes = (cursor, cls) => findAll(item(cursor), hasCls(cls)).map(textOf);
  assert.deepEqual(notes(10, 'chat-image-note'), ['1 Bild']);
  assert.deepEqual(notes(20, 'chat-image-note'), ['3 Bilder'], 'an image-only row shows the note alone');
  assert.deepEqual(notes(30, 'chat-cut-note'), ['gekürzt']);
  assert.deepEqual(notes(40, 'chat-image-note'), []);
  assert.deepEqual(notes(40, 'chat-cut-note'), [], 'only a true cut flag marks a text');
  assert.equal(findAll(panel.node, (n) => n.tag === 'img').length, 0, 'no image is drawn');
  assert.ok(!JSON.stringify(textOf(panel.node)).includes('iVBORw0KGgo'));
  const children = item(30).children ?? [];
  assert.ok(children.at(-1)?.className?.includes('chat-cut-note'), 'the note ends the cut text');
});

test('TASK-HS4-003: a shortened row reads its whole text once, in place, and moves no cursor', async () => {
  const identity = { session: 's', agent: 'claude', conversation: 'c' };
  const asked = [];
  let answer = () => { throw new Error('server detail must not show'); };
  const reads = [];
  const panel = createChatPanel({ identity, readCursor: 10, onRead: (at) => reads.push(at),
    loadMessage: async (at) => { asked.push(at); return answer(at); } });
  const snapshot = { identity, cursor: 40, floor: 0, messages: [
    { cursor: 10, sender: 'agent', text: 'short' },
    { cursor: 30, sender: 'agent', text: 'cut start', cut: true },
    { cursor: 40, sender: 'agent', text: 'also cut', cut: true }] };
  panel.apply(snapshot);
  const item = (at) => findAll(panel.node, (n) => n.tag === 'li' && n.getAttribute?.('data-message-cursor') === String(at))[0];
  const readButton = (at) => findAll(item(at), hasCls('chat-read-whole'))[0];
  const before = { cursor: panel.cursor, unread: textOf(panel.readStatus), reads: reads.length };
  assert.equal(textOf(readButton(30)), 'Ganzen Text lesen');
  assert.equal(findAll(item(10), hasCls('chat-read-whole')).length, 0, 'an uncut row has no button');
  // failure: the cut text stays, a fixed German line and a retry, no server text
  await click(readButton(30));
  assert.deepEqual(asked, [30]);
  assert.ok(textOf(item(30)).includes('cut start'));
  assert.ok(textOf(item(30)).includes('Der ganze Text konnte nicht gelesen werden.'));
  assert.ok(!textOf(panel.node).includes('server detail'));
  assert.equal(textOf(readButton(30)), 'Erneut versuchen');
  // retry succeeds: the whole text replaces the row's text, the note and button go away
  answer = () => ({ identity, message: { cursor: 30, sender: 'agent', text: 'cut start and the **whole** rest' } });
  await click(readButton(30));
  assert.deepEqual(asked, [30, 30]);
  assert.ok(textOf(item(30)).includes('the whole rest'));
  assert.equal(findAll(item(30), hasCls('chat-cut-note')).length, 0);
  // a repaint keeps it
  panel.apply({ ...snapshot });
  assert.ok(textOf(item(30)).includes('the whole rest'), 'a repaint keeps the whole text');
  // beyond the bound the row keeps its note but offers no second read
  answer = () => ({ identity, message: { cursor: 40, sender: 'agent', text: 'still long', cut: true } });
  await click(readButton(40));
  assert.ok(textOf(item(40)).includes('still long'));
  assert.deepEqual(findAll(item(40), hasCls('chat-cut-note')).map(textOf), ['gekürzt']);
  assert.equal(findAll(item(40), hasCls('chat-read-whole')).length, 0);
  // expanding is not reading
  assert.equal(panel.cursor, before.cursor);
  assert.equal(textOf(panel.readStatus), before.unread);
  assert.equal(reads.length, before.reads, 'no read cursor is written');
});

test('TASK-CXH-004: matched (owner) and unmatched (input) user rows leave the unread count and newest-agent cursor alone', async () => {
  const { unreadConversations } = await import('../web/chat-unread.js');
  const identity = { session: 'sf-lead-a', agent: 'pi', role: 'lead', conversation: 'p-1' };
  const shape = (user) => [
    { cursor: 10, sender: 'agent', text: 'a1' }, { cursor: 20, sender: user, text: 'ask' },
    { cursor: 30, sender: 'agent', text: 'a2' }, { cursor: 40, sender: 'agent', text: 'a3' },
    { cursor: 50, sender: user, text: 'later' }];
  const results = ['owner', 'input'].map((user) => {
    const values = new Map();
    const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
    writeChatCursor(storage, identity, 10);
    const messages = shape(user);
    const panel = createChatPanel({ identity, readCursor: 10, onRead: (cursor) => writeChatCursor(storage, identity, cursor) });
    panel.apply({ cursor: 50, first: messages[0], latest: messages[4], messages });
    const unread = findAll(panel.node, (node) => hasClassName(node, 'is-unread')).length;
    const marked = [...unreadConversations([{ identity, newest: 40, unknown: false }], storage)];
    panel.markRead();
    return { unread, marked, read: readChatCursor(storage, identity) };
  });
  assert.deepEqual(results[0], results[1]);
  assert.equal(results[0].unread, 4, 'every non-system row past the read cursor counts, whatever its sender');
  assert.equal(results[0].read, 50);
  assert.deepEqual(results[0].marked, ['sf-lead-a']);
});

test('TASK-CCA-004: one frozen sender table drives the history sender check and kind pairing', () => {
  assert.ok(Object.isFrozen(SENDERS));
  assert.deepEqual(Object.keys(SENDERS), ['owner', 'input', 'agent', 'system']);
  for (const entry of Object.values(SENDERS)) assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.kinds));
  assert.equal(SENDERS.input.label, 'chat.input');
  assert.equal(SENDERS.system.folds, true);
  assert.equal(SENDERS.system.unread, false);
  assert.equal(SENDERS.system.sharesByline, false);
  assert.equal(SENDERS.owner.settlesPending, true);
  assert.equal(SENDERS.input.settlesPending, false);
  const history = createChatHistory();
  const kinds = ['runtime', 'question', 'answer'];
  const messages = [];
  let cursor = 0;
  for (const sender of ['owner', 'input', 'agent', 'system']) for (const kind of kinds) messages.push({ cursor: ++cursor, sender, kind, text: 'x' });
  messages.push({ cursor: ++cursor, sender: 'robot', text: 'x' }, { cursor: ++cursor, sender: '__proto__', text: 'x' }, { cursor: ++cursor, sender: 'toString', text: 'x' }, { cursor: ++cursor, sender: 'constructor', text: 'x' }, { cursor: ++cursor, sender: 'hasOwnProperty', text: 'x' }, { cursor: ++cursor, sender: 'valueOf', text: 'x' });
  history.snapshot({ messages, cursor, older: null });
  assert.deepEqual(history.messages.filter((m) => m.kind).map((m) => m.sender + ':' + m.kind), ['owner:answer', 'agent:runtime', 'agent:question']);
  assert.equal(history.messages.length, 12, 'unknown senders are dropped');
  for (const name of ['constructor', 'hasOwnProperty', 'valueOf', '__proto__', 'toString', 'robot']) assert.equal(senderOf(name), null);
  assert.equal(chatSharesByline({ sender: 'constructor', time: 't' }, { sender: 'constructor', time: 't' }), false);
});

test('TASK-CWA-001: chat.js reads the sender table only through the guarded lookup', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../web/chat.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /SENDERS\s*\[/);
});

test('TASK-CCA-004: a pending send settles on an owner row and not on an input row', () => {
  const panel = createChatPanel({ identity: { session: 's', agent: 'codex', conversation: 'c' }, readCursor: 0 });
  panel.apply({ messages: [], cursor: 0 });
  panel.showPending({ text: 'hallo', result: 'started' });
  panel.apply({ messages: [{ cursor: 1, sender: 'input', text: 'hallo' }], cursor: 1 });
  assert.equal(findAll(panel.node, hasCls('chat-message-pending')).length, 1);
  panel.apply({ messages: [{ cursor: 1, sender: 'input', text: 'hallo' }, { cursor: 2, sender: 'owner', text: 'hallo' }], cursor: 2 });
  assert.equal(findAll(panel.node, hasCls('chat-message-pending')).length, 0);
});

test('TASK-CWA-002: one read-state module keeps keys, parser, write and listeners', async () => {
  const rs = await import('../web/chat-read-state.js');
  const viaChat = await import('../web/chat.js');
  assert.equal(viaChat.readChatCursor, rs.readChatCursor);
  assert.equal(viaChat.writeChatCursor, rs.writeChatCursor);
  const id = { session: 'nogg orch/1', agent: 'claude', conversation: 'c:1' };
  assert.equal(rs.chatCursorKey(id), 'nogging-console-chat:v1:nogg%20orch%2F1:claude:c%3A1');
  assert.equal(rs.chatSeenKey(id), 'nogging-console-chat-seen:v1:nogg%20orch%2F1:claude:c%3A1');
  const values = new Map([[rs.chatCursorKey(id), '42'], [rs.chatSeenKey(id), '7']]);
  const storage = { getItem: (k) => values.has(k) ? values.get(k) : null, setItem: (k, v) => values.set(k, v) };
  assert.equal(rs.readChatCursor(storage, id), 42);
  assert.equal(rs.readChatSeen(storage, id), 7);
  for (const bad of ['x', '-1', '01', '12345678901234567', '9999999999999999', '1.5', '']) {
    values.set(rs.chatCursorKey(id), bad); values.set(rs.chatSeenKey(id), bad);
    assert.equal(rs.readChatCursor(storage, id), null, bad);
    assert.equal(rs.readChatSeen(storage, id), null, bad);
  }
  const calls = [];
  const offA = rs.onChatRead(() => { calls.push('a'); throw new Error('boom'); });
  const offB = rs.onChatRead((who) => calls.push(who.session));
  assert.equal(rs.writeChatCursor(storage, id, 5), true);
  assert.deepEqual(calls, ['a', 'nogg orch/1']);
  assert.equal(values.get(rs.chatCursorKey(id)), '5');
  offA(); offB();
  const broken = { getItem() { throw new Error('r'); }, setItem() { throw new Error('w'); } };
  assert.equal(rs.readChatCursor(broken, id), null);
  assert.equal(rs.readChatSeen(broken, id), null);
  assert.equal(rs.writeChatCursor(broken, id, 1), false);
  assert.equal(calls.length, 2);
  const { readFileSync } = await import('node:fs');
  const unreadSource = readFileSync(new URL('../web/chat-unread.js', import.meta.url), 'utf8');
  assert.doesNotMatch(unreadSource, /from '\.\/chat\.js'/);
});

// TASK-CWA-003: the alignment module with fake frames and a controllable font promise.
async function alignmentRig({ fonts = 'pending', supported = true } = {}) {
  const { createChatAlignment } = await import('../web/chat-alignment.js');
  let next = 1;
  const queue = new Map();
  const cancelled = [];
  let settle;
  let fail;
  const ready = fonts === 'none' ? null : new Promise((resolve, reject) => { settle = resolve; fail = reject; });
  let disposed = false;
  const aligned = [];
  const alignment = createChatAlignment({
    align: () => aligned.push(true),
    disposed: () => disposed,
    frames: { request: (cb) => { const id = next++; queue.set(id, cb); return id; }, cancel: (id) => { cancelled.push(id); queue.delete(id); }, supported: () => supported },
    fonts: () => ready,
  });
  const flush = () => { const run = [...queue.values()]; queue.clear(); for (const cb of run) cb(); };
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  return { alignment, queue, cancelled, aligned, flush, tick, settle: () => settle(), fail: () => fail(new Error('x')), dispose: () => { disposed = true; } };
}

test('TASK-CWA-003: aligns after two frames, stays pending until fonts settle, then aligns once more', async () => {
  const rig = await alignmentRig();
  rig.alignment.start();
  rig.flush();
  assert.equal(rig.aligned.length, 0);
  rig.flush();
  assert.equal(rig.aligned.length, 1);
  assert.equal(rig.alignment.pending, true);
  rig.settle(); await rig.tick();
  rig.flush(); rig.flush();
  assert.equal(rig.aligned.length, 2);
  assert.equal(rig.alignment.pending, false);
});

test('TASK-CWA-003: a rejected font wait ends pending without a second alignment', async () => {
  const rig = await alignmentRig();
  rig.alignment.start();
  rig.flush(); rig.flush();
  rig.fail(); await rig.tick();
  assert.equal(rig.alignment.pending, false);
  assert.equal(rig.queue.size, 0);
  assert.equal(rig.aligned.length, 1);
});

test('TASK-CWA-003: without fonts the pair alone ends pending; without frame support nothing is scheduled', async () => {
  const rig = await alignmentRig({ fonts: 'none' });
  rig.alignment.start();
  rig.flush(); rig.flush();
  assert.equal(rig.aligned.length, 1);
  assert.equal(rig.alignment.pending, false);
  const none = await alignmentRig({ supported: false });
  none.alignment.start();
  assert.equal(none.queue.size, 0);
  assert.equal(none.alignment.pending, false);
});

test('TASK-CWA-003: a second start makes the first one\'s frames and font wait do nothing', async () => {
  const rig = await alignmentRig();
  rig.alignment.start();
  const stale = [...rig.queue.values()];
  rig.alignment.start();
  rig.queue.clear();
  for (const cb of stale) cb();
  assert.equal(rig.queue.size, 0);
  rig.settle(); await rig.tick();
  assert.equal(rig.queue.size, 0);
  assert.equal(rig.aligned.length, 0);
});

test('TASK-CWA-003: cancel and dispose clear scheduled frames and stop a later font settle', async () => {
  const rig = await alignmentRig();
  rig.alignment.start();
  rig.flush();
  const ids = [...rig.queue.keys()];
  rig.alignment.cancel();
  assert.deepEqual(rig.cancelled, ids);
  assert.equal(rig.alignment.pending, false);
  rig.settle(); await rig.tick();
  assert.equal(rig.queue.size, 0);
  const other = await alignmentRig();
  other.alignment.start();
  other.flush(); other.flush();
  other.dispose();
  other.settle(); await other.tick();
  assert.equal(other.queue.size, 0);
  assert.equal(other.aligned.length, 1);
});

test('TASK-CWA-003: a scroll intent cancels only when the reader is off the end', async () => {
  const rig = await alignmentRig();
  rig.alignment.start();
  rig.alignment.markIntent();
  rig.alignment.scrolled(true);
  assert.equal(rig.alignment.pending, true);
  rig.alignment.scrolled(false);
  assert.equal(rig.alignment.pending, true, 'the intent is spent by the earlier scroll');
  rig.alignment.markIntent();
  rig.alignment.scrolled(false);
  assert.equal(rig.alignment.pending, false);
  rig.alignment.markIntent();
  rig.alignment.scrolled(false);
  assert.equal(rig.alignment.pending, false);
});

// --- TASK-COS-001: optimistic send, quiet ambiguity, self-clearing definite failures, one-to-one settlement ---

function cosDeps() {
  const posts = [];
  const events = [];
  const timers = [];
  let answer = null;
  let token = 'ok';
  const gates = [];
  const deps = {
    confirm: () => true, randomUUID: () => 'A1B2C3D4-0000-4000-8000-000000000001',
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); },
    onPending: (sent) => { events.push({ show: sent.text, state: sent.result }); },
    onPendingSettle: (id, result) => events.push({ settle: id, result }),
    onPendingDrop: (id) => events.push({ drop: id }),
    fetch: async (path, init) => {
      if (path === '/api/v1/csrf') {
        if (token === 'offline') throw new Error('offline');
        return { status: 200, json: async () => ({ token: 't' }) };
      }
      posts.push(JSON.parse(init.body));
      await new Promise((resolve) => gates.push(resolve));
      if (answer === 'lost') throw new Error('connection reset');
      if (typeof answer === 'number') return { status: answer, json: async () => ({ error: { code: 'upstream', message: 'gateway' } }) };
      if (answer === 'noresult') return { status: 200, json: async () => ({}) };
      if (answer === 'http') return { status: 500, json: async () => { throw new Error('not json'); } };
      if (answer === 'gone') return { status: 404, json: async () => ({ error: { code: 'session_gone', message: 'the session ended' } }) };
      if (answer === 'refused') return { status: 409, json: async () => ({ error: { code: 'not_ready', message: 'busy' } }) };
      return { status: 200, json: async () => ({ result: answer }) };
    },
  };
  const until = async (check) => { for (let i = 0; i < 50 && !check(); i += 1) await new Promise((r) => setImmediate(r)); };
  return { deps, posts, events, timers, gates, until, answer: (value) => { answer = value; }, token: (value) => { token = value; } };
}

const cosField = (flow) => findAll(flow.node, (n) => n.tag === 'textarea')[0];
const cosType = (flow, value) => { const field = cosField(flow); field.value = value; for (const l of field.listeners.input ?? []) l({}); };
const cosTap = (flow) => { const [send] = findAll(flow.node, hasCls('chat-reply-send')); const done = []; for (const l of send.listeners.click ?? []) done.push(l({})); return Promise.all(done); };

test('TASK-COS-001: a valid tap shows the message at once, before any answer; the field stays editable and blurred; a double tap posts nothing more', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const proto = FakeNode.prototype;
  const blurred = [];
  const saved = proto.blur;
  proto.blur = function blur() { blurred.push(this); };
  try {
    const run = cosDeps();
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps: run.deps });
    cosType(flow, 'Sofort sichtbar');
    const tap = cosTap(flow);
    assert.deepEqual(run.events, [{ show: 'Sofort sichtbar', state: 'sending' }], 'shown before the token or send request answers');
    assert.equal(cosField(flow).value, '', 'only the sent draft is cleared');
    assert.ok(blurred.includes(cosField(flow)), 'the keyboard closes');
    assert.equal(cosField(flow).getAttribute('disabled'), null, 'the field stays editable');
    await run.until(() => run.posts.length === 1);
    cosType(flow, 'später');
    await cosTap(flow);
    assert.equal(run.posts.length, 1, 'a second tap while one is in flight posts nothing');
    assert.equal(run.events.length, 1, 'and shows nothing more');
    run.answer('started');
    run.gates.shift()();
    await tap;
    assert.equal(cosField(flow).value, 'später', 'an edit made during the flight survives the answer');
    assert.equal(flow.draft, 'später');
    assert.deepEqual(run.events.slice(1), [{ settle: 'attempt-1', result: 'started' }]);
    assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0, 'no sent notice');
  } finally { proto.blur = saved; }
});

test('TASK-COS-001: accepted-unconfirmed, a lost response, a 5xx and a reply without a result stay quiet and are never resent', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  // Security review: a 5xx (a gateway may answer after delivery) or a reply without a result is ambiguous too.
  for (const outcome of ['unverified', 'lost', 'http', 502, 503, 504, 'noresult']) {
    const run = cosDeps();
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps: run.deps });
    run.answer(outcome);
    cosType(flow, 'vielleicht');
    const tap = cosTap(flow);
    await run.until(() => run.gates.length === 1);
    run.gates.shift()();
    await tap;
    assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0, `${outcome}: no warning`);
    assert.equal(findAll(flow.node, hasCls('chat-reply-restore')).length, 0, `${outcome}: no resend offer`);
    assert.deepEqual(run.events.at(-1), { settle: 'attempt-1', result: 'unverified' });
    assert.equal(cosField(flow).value, '');
    await new Promise((r) => setImmediate(r));
    assert.equal(run.posts.length, 1, `${outcome}: posted exactly once`);
    assert.equal(run.timers.length, 0, `${outcome}: nothing scheduled, so no automatic retry`);
  }
});

test('TASK-COS-001: a 4xx refusal, gone session and a pre-post failure drop the entry, keep the text and clear a compact notice', async () => {
  const { createReplyFlow, NOTICE_CLEAR_MS } = await import('../web/chat-reply.js');
  for (const outcome of ['refused', 'gone', 'offline']) {
    const run = cosDeps();
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps: run.deps });
    if (outcome === 'offline') run.token('offline'); else run.answer(outcome);
    cosType(flow, 'Text ' + outcome);
    const tap = cosTap(flow);
    if (outcome !== 'offline') { await run.until(() => run.gates.length === 1); run.gates.shift()(); }
    await tap;
    assert.deepEqual(run.events.at(-1), { drop: 'attempt-1' }, `${outcome}: the display-only entry goes`);
    assert.equal(cosField(flow).value, 'Text ' + outcome, `${outcome}: the text is back in the empty field`);
    const notices = findAll(flow.node, hasCls('chat-reply-result'));
    assert.equal(notices.length, 1, `${outcome}: one compact notice`);
    assert.equal(run.timers.length, 1);
    assert.equal(run.timers[0].ms, NOTICE_CLEAR_MS);
    run.timers[0].fn();
    assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0, `${outcome}: the notice clears itself`);
    assert.equal(cosField(flow).value, 'Text ' + outcome, `${outcome}: the text stays`);
    assert.equal(run.posts.length, outcome === 'offline' ? 0 : 1, `${outcome}: never resent`);
  }
});

test('TASK-COS-001: a stale notice timer never removes a newer notice', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const run = cosDeps();
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps: run.deps });
  run.token('offline');
  await cosTap((cosType(flow, 'eins'), flow));
  await cosTap(flow);
  assert.equal(run.timers.length, 2);
  run.timers[0].fn();
  assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 1, 'the newer notice stays until its own timer');
  run.timers[1].fn();
  assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 0);
});

test('TASK-COS-001: new owner rows settle display-only entries one to one; old, agent and input rows never do', () => {
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 3 });
  panel.apply({ ...cclSnapshot, messages: [...cclSnapshot.messages, { cursor: 4, sender: 'owner', text: 'gleich' }], cursor: 4 });
  const a = panel.showPending({ text: 'gleich', result: 'sending' });
  const b = panel.showPending({ text: 'gleich', result: 'sending' });
  assert.notEqual(a, b, 'each attempt has its own identity');
  panel.apply({ messages: [{ cursor: 4, sender: 'owner', text: 'gleich' }], cursor: 4 });
  assert.equal(panel.pending.length, 2, 'a row known before the tap confirms nothing');
  panel.apply({ messages: [{ cursor: 5, sender: 'agent', text: 'gleich' }, { cursor: 6, sender: 'input', text: 'gleich' }], cursor: 6 });
  assert.equal(panel.pending.length, 2, 'agent and input rows confirm nothing');
  const input = panel.messages.find((m) => m.cursor === 6);
  assert.equal(input.sender, 'input', 'and keep their sender');
  panel.apply({ messages: [{ cursor: 7, sender: 'owner', text: 'gleich' }], cursor: 7 });
  assert.deepEqual(panel.pending.map((p) => p.id), [b], 'one new owner row settles exactly one entry, the oldest');
  assert.equal(findAll(panel.node, hasCls('chat-message-pending')).length, 1, 'no duplicate is displayed');
  panel.settleAttempt(a, 'started');
  assert.deepEqual(panel.pending.map((p) => p.id), [b], 'a late answer for a settled entry brings nothing back');
  panel.settleAttempt(b, 'unverified');
  assert.equal(panel.pending[0].state, 'unconfirmed');
  panel.dropAttempt(b);
  assert.equal(panel.pending.length, 0);
  assert.equal(findAll(panel.node, hasCls('chat-message-pending')).length, 0);
});

test('TASK-COS-001: a disposed panel drops and refuses entries, and the Chat page binds each send to its own panel', async () => {
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 3 });
  panel.apply(cclSnapshot);
  const id = panel.showPending({ text: 'weg', result: 'sending' });
  panel.dispose();
  assert.equal(panel.pending.length, 0);
  assert.equal(panel.showPending({ text: 'später', result: 'sending' }), null);
  panel.settleAttempt(id, 'started');
  assert.equal(panel.pending.length, 0);
  const view = (await import('node:fs')).readFileSync(new URL('../web/views/chat.js', import.meta.url), 'utf8');
  assert.match(view, /const own = panel;/);
  assert.match(view, /onPending: \(sent\) => own\.showPending\(sent\)/);
  assert.doesNotMatch(view, /panel\?\.showPending/);
});

test('TASK-COS-001: an answered entry fades its mark after a bounded time and keeps its bubble', async () => {
  const { PENDING_MARK_MS } = await import('../web/chat.js');
  const timers = [];
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 3, later: (fn, ms) => timers.push({ fn, ms }) });
  panel.apply(cclSnapshot);
  const id = panel.showPending({ text: 'ruhig', result: 'sending' });
  panel.settleAttempt(id, 'unverified');
  assert.ok(hasCls('is-unconfirmed')(findAll(panel.node, hasCls('chat-message-pending'))[0]));
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, PENDING_MARK_MS);
  timers[0].fn();
  const [bubble] = findAll(panel.node, hasCls('chat-message-pending'));
  assert.ok(bubble, 'the bubble stays');
  assert.ok(!hasCls('is-unconfirmed')(bubble), 'the mark is gone');
  assert.equal(findAll(bubble, hasCls('chat-message-state')).length, 0);
  assert.match(textOf(bubble), /ruhig/);
  panel.apply({ messages: [{ cursor: 9, sender: 'owner', text: 'ruhig' }], cursor: 9 });
  assert.equal(findAll(panel.node, hasCls('chat-message-pending')).length, 0, 'the transcript row still replaces it');
});

// TASK-AIY-001: the time presentation lives in chat-time.js; chat.js re-exports the same functions.
test('chat time module: same exports, missing times, zone boundaries, grouping and served asset', async () => {
  const time = await import('../web/chat-time.js');
  const panel = await import('../web/chat.js');
  for (const name of ['formatChatTime', 'formatChatShortTime', 'chatDayLabel', 'chatSharesByline']) {
    assert.equal(panel[name], time[name], `${name} is re-exported unchanged`);
  }
  assert.equal(time.formatChatTime(undefined), null);
  assert.equal(time.formatChatShortTime(''), null);
  assert.equal(time.chatDayLabel(null), null);
  const now = Date.parse('2026-03-29T10:00:00Z');
  const days = time.todayKeys(now, 'Europe/Berlin');
  assert.deepEqual(days, { today: '2026-03-29', yesterday: '2026-03-28' }, 'yesterday survives a daylight-saving change');
  assert.equal(time.dayKey(Date.parse('2026-03-28T23:30:00Z'), 'Europe/Berlin'), '2026-03-29');
  assert.equal(time.dayKey(Date.parse('2026-03-28T23:30:00Z'), 'UTC'), '2026-03-28');
  assert.equal(time.formatChatShortTime('2026-03-29T10:05:00Z', { locale: 'de', timeZone: 'Europe/Berlin' }), '12:05');
  assert.equal(time.dayLabel(Date.parse('2025-01-02T10:00:00Z'), '2025-01-02', days, 'en', 'UTC'), 'Jan 2, 2025');
  const a = { sender: 'assistant', time: '2026-03-29T10:00:00Z' };
  assert.equal(time.chatSharesByline(a, { sender: 'assistant', time: '2026-03-29T10:04:59Z' }), senderOf('assistant')?.sharesByline === true);
  assert.equal(time.chatSharesByline(a, { sender: 'assistant', time: '2026-03-29T10:05:00Z' }), false);
  assert.equal(time.chatSharesByline(a, { sender: 'assistant' }), false);
  assert.ok(assets.has('/chat-time.js'), 'the Console serves chat-time.js');
});

// TASK-AIZ-001: row presentation lives in chat-rows.js; chat.js keeps its exports and the panel's behavior.
test('chat rows module: labels, untrusted text, folding, first-message callback and unchanged read state', async () => {
  const rows = await import('../web/chat-rows.js');
  const panelModule = await import('../web/chat.js');
  for (const name of ['MAX_CHAT_TEXT_BYTES', 'safeChatText', 'agentName']) assert.equal(panelModule[name], rows[name], `${name} is re-exported unchanged`);
  assert.ok(assets.has('/chat-rows.js'), 'the Console serves chat-rows.js');
  const hostile = 'Hi \u202Eevil <img src=x onerror=alert(1)> [x](javascript:alert(1))';
  const regular = rows.messageNode({ cursor: 4, sender: 'agent', text: hostile }, 'pi', true, {});
  assert.equal(regular.getAttribute('data-message-cursor'), '4');
  assert.ok(hasCls('is-unread')(regular));
  assert.equal(textOf(findAll(regular, hasCls('chat-message-sender'))[0]), 'Pi');
  assert.equal(findAll(regular, (n) => n.tag === 'img' || n.tag === 'script').length, 0, 'untrusted markup stays text');
  assert.equal(findAll(regular, (n) => /javascript:/i.test(String(n.getAttribute?.('href') ?? ''))).length, 0);
  assert.equal(findAll(regular, hasCls('chat-message-time'))[0].className.includes('is-unavailable'), true, 'a missing time says so');
  assert.equal(rows.messageNode({ cursor: 5, sender: 'agent', text: 'x' }, 'pi', false, {}, true)
    .children.some((n) => hasCls('chat-message-meta')(n)), false, 'a grouped row drops its byline');
  const toggled = [];
  const closed = rows.systemNode({ cursor: 7, sender: 'system', text: '[nogg wake]\nbody' }, false, (c) => toggled.push(c));
  const button = findAll(closed, hasCls('chat-system-toggle'))[0];
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(findAll(closed, hasCls('chat-system-body'))[0].getAttribute('hidden'), '');
  assert.match(textOf(button), /\[nogg wake\]/);
  for (const listener of button.listeners.click ?? []) listener({});
  assert.deepEqual(toggled, [7], 'the system toggle reports its cursor');
  let firstToggles = 0;
  const first = rows.firstNode({ cursor: 0, sender: 'owner', text: 'Start' }, 'claude', {}, true, () => { firstToggles += 1; });
  assert.equal(first.getAttribute('data-message-cursor'), null, 'the first message carries no message cursor');
  assert.equal(first.getAttribute('data-first-cursor'), '0');
  const firstButton = findAll(first, hasCls('chat-first-toggle'))[0];
  assert.equal(firstButton.getAttribute('aria-expanded'), 'true');
  for (const listener of firstButton.listeners.click ?? []) listener({});
  assert.equal(firstToggles, 1);
  const reads = [];
  const panel = createChatPanel({ identity: { session: 's', agent: 'pi', conversation: 'c' }, readCursor: 3, onRead: (c) => reads.push(c) });
  panel.apply({ messages: [{ cursor: 3, sender: 'owner', text: 'a' }, { cursor: 4, sender: 'agent', text: hostile }], cursor: 4,
    first: { cursor: 0, sender: 'owner', text: 'Start' } });
  assert.equal(findAll(panel.node, hasCls('is-unread')).length, 1, 'read state is unchanged by the move');
  assert.ok(reads.every((c) => c <= 3), 'the read cursor does not pass the unread row');
});

// TASK-AJA-001: session-status and question presentation live in chat-status.js; chat.js re-exports them.
test('chat status module: same exports, transitions, repeats, questions, encoded links, missing session, served asset', async () => {
  const status = await import('../web/chat-status.js');
  const panelModule = await import('../web/chat.js');
  for (const name of ['openQuestion', 'questionLine', 'findSession', 'createWorkingLine']) {
    assert.equal(panelModule[name], status[name], `${name} is re-exported unchanged`);
  }
  assert.ok(assets.has('/chat-status.js'), 'the Console serves chat-status.js');
  const asked = [{ cursor: 1, kind: 'question' }];
  const answered = [...asked, { cursor: 2, kind: 'answer' }];
  assert.equal(status.openQuestion(asked), true);
  assert.equal(status.openQuestion(answered), false);
  assert.equal(status.openQuestion(undefined), false);
  const name = 'lead a/b?#x';
  const line = status.questionLine(asked, { name, status: 'needs_input' });
  assert.equal(line.getAttribute('role'), 'status');
  assert.equal(findAll(line, (n) => n.tag === 'a')[0].getAttribute('href'), '#/session/' + encodeURIComponent(name));
  assert.equal(status.questionLine(answered, { name, status: 'needs_input' }), null, 'answered: no line');
  assert.equal(status.questionLine(asked, null), null, 'missing session: no line');
  assert.equal(status.findSession({ groups: { execution: [{ name }] } }, name).name, name);
  assert.equal(status.findSession(null, name), null);
  const working = status.createWorkingLine();
  working.update({ name, status: 'working' }, 'Pi');
  const first = working.node.children[0];
  working.update({ name, status: 'working' }, 'Pi');
  assert.equal(working.node.children[0], first, 'a repeated status is not announced again');
  working.update({ name, status: 'needs_input' }, 'Pi');
  assert.equal(working.state, 'needs_input');
  assert.notEqual(working.node.children[0], first, 'a changed status gets a fresh live region');
  assert.equal(findAll(working.node, (n) => n.tag === 'a')[0].getAttribute('href'), '#/session/' + encodeURIComponent(name));
  working.update({ name, status: 'needs_input' }, 'Pi', { questionOpen: true });
  assert.equal(working.state, null, 'an open question keeps its own line');
  working.update(null, 'Pi');
  assert.equal(working.node.children.length, 0, 'a missing session shows nothing');
});

// console-chat-first-stage-1 TASK-CFS-001: Chat is the first destination; its two addresses land on
// the orchestrator conversation, and that conversation offers its composer.
test('#/ and #/chat open the orchestrator conversation with its composer', async () => {
  for (const hash of ['#/', '#/chat']) {
    assert.deepEqual(parseRoute(hash), { view: 'chat', params: { default: '1' } }, hash);
    const landing = await renderChat(null, (path) => (path === '/api/v1/sessions'
      ? chatOk({ groups: { orchestrator: [{ name: 'nogg-orchestrator-x', role: 'orchestrator', started_at: '2026-12-18T08:00:00Z' }] } })
      : chatOk(chatSnapshot)), { location: { protocol: 'http:', hostname: '127.0.0.1', hash } });
    try {
      assert.equal(globalThis.window.location.hash, '#/chat/nogg-orchestrator-x', `${hash} opens the orchestrator conversation`);
    } finally {
      landing.restore();
    }
  }
  const run = await renderChat('nogg-orchestrator-x', () => chatOk(chatSnapshot));
  try {
    assert.equal(findAll(run.container, (n) => n.tag === 'textarea').length, 1, 'the conversation shows its composer');
  } finally {
    run.restore();
  }
});

// ---- pinned cards (console-chat-first-stage-2 TASK-CST-001) ---------------------------------------

test('an answerable Lead\'s conversation pins the card above the composer, and a terminal dialog keeps its line', async () => {
  const { pinnedCards } = await import('../web/views/chat.js');
  const { createSearchFeed } = await import('../web/pi-search-approvals.js');
  const { createDraftStore, createQuestionSlots } = await import('../web/question-card.js');
  const { createAttentionFeed } = await import('../web/attention-feed.js');
  const name = 'sf-lead-spec-a-20261211t090000-aa11';
  const blocked = { kind: 'session-blocked', level: 'act', group: 'decision', ref: name, since: '2026-12-11T09:00:00Z', title: 'blocked (SPEC-a)',
    target: { kind: 'console', href: `#/session/${name}` }, observation: 'x', affected: [{ label: 'SPEC-a' }] };
  let items = [blocked];
  const attention = createAttentionFeed({ read: async () => ({ body: { data: { items, sections: {} } } }), timers: { setTimeout: () => 1, clearTimeout: () => {} }, isVisible: () => true });
  let answerable = true;
  const slots = createQuestionSlots({ drafts: createDraftStore(), run: async () => ({ state: 'cancelled' }), randomUUID: () => 'k',
    read: async (session) => ({ data: { session, instance: 'i', bead: 'SPEC-a', task: 'T', answerable,
      reason: answerable ? null : 'dialog_question', question: { observation: 'o', text: 'Which API shape?', options: ['REST'] } } }) });
  const feed = createSearchFeed({ fetch: async () => ({ status: 200, json: async () => ({ requests: [
    { id: 'c'.repeat(32), session: name, query: 'mine' }, { id: 'd'.repeat(32), session: 'sf-other', query: 'not mine' }] }) }),
  setInterval: () => 1, clearInterval: () => {} });
  const states = [];
  await attention.refresh();
  const pinned = pinnedCards(name, { feed, attention, slots, onQuestion: (on) => states.push(on) });
  await new Promise((resolve) => setImmediate(resolve));
  await feed.read();
  assert.match(textOf(pinned.node), /Which API shape\?/, 'the question card is pinned');
  assert.deepEqual(states, [true], 'it stands in place of the question line');
  assert.match(textOf(pinned.node), /mine/);
  assert.doesNotMatch(textOf(pinned.node), /not mine/, 'only this session\'s search request');
  // A terminal dialog: the read is not answerable, the card leaves, and the question line is back.
  answerable = false;
  items = [{ ...blocked, since: '2026-12-11T09:05:00Z' }];
  await attention.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(states, [true, false]);
  assert.doesNotMatch(textOf(pinned.node), /Which API shape\?/);
  const line = questionLine([{ kind: 'question', text: 'Allow?' }], { name, status: 'needs_input' });
  assert.match(textOf(line), /Terminal/);
  pinned.stop();
});

// --- TASK-CST-002: a one-shot prefill for the orchestrator's composer --------------------------

const memoryStore = () => {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
};

test('TASK-CST-002: Orchestrator fragen prefills the composer as text and posts nothing', async () => {
  const { leavePrefill, takePrefill, mergeSuggestion, PREFILL_KEY } = await import('../web/chat-prefill.js');
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const storage = memoryStore();
  const line = mergeSuggestion(77, 'SPEC-t1');
  assert.equal(line, 'Bitte PR #77 (Ticket SPEC-t1) zusammenführen, wenn alles grün ist.');
  assert.equal(leavePrefill(line, { storage, now: () => 1000 }), line);
  const requests = [];
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps: {
    confirm: () => { throw new Error('no confirmation'); }, randomUUID: () => { throw new Error('no key'); },
    fetch: async (path) => { requests.push(path); return { status: 500, json: async () => ({}) }; },
    prefill: takePrefill({ storage, now: () => 2000 }),
  } });
  const text = findAll(flow.node, (n) => n.tag === 'textarea')[0];
  assert.equal(text.value, line, 'the prefill is the field\'s value');
  assert.equal(flow.draft, line);
  assert.equal(storage.map.has(PREFILL_KEY), false, 'taken once and removed');
  assert.equal(takePrefill({ storage, now: () => 2000 }), '', 'a second mount finds nothing');
  assert.deepEqual(requests, [], 'a prefill posts nothing');
});

test('TASK-CST-002: a prefill with markup stays text, a stale one is dropped, typed text is kept', async () => {
  const { leavePrefill, takePrefill, PREFILL_TTL_MS } = await import('../web/chat-prefill.js');
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const storage = memoryStore();
  leavePrefill('<img src=x onerror=alert(1)>\u202Eneu\u0007\nzwei', { storage, now: () => 0 });
  const markup = takePrefill({ storage, now: () => 10 });
  assert.equal(markup, '<img src=x onerror=alert(1)>neu\nzwei', 'format and control characters go, line breaks stay');
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps: {
    confirm: () => false, randomUUID: () => 'x', fetch: async () => ({ status: 500, json: async () => ({}) }), prefill: markup } });
  assert.equal(findAll(flow.node, (n) => n.tag === 'img').length, 0, 'never markup');
  assert.equal(findAll(flow.node, (n) => n.tag === 'textarea')[0].value, markup);
  leavePrefill('x'.repeat(3000), { storage, now: () => 0 });
  assert.equal([...takePrefill({ storage, now: () => 0 })].length, 2000, 'at most 2000 characters');
  leavePrefill('alt', { storage, now: () => 0 });
  assert.equal(takePrefill({ storage, now: () => PREFILL_TTL_MS + 1 }), '', 'a stale prefill is dropped');
  storage.setItem('nogg.chat.prefill', '{not json');
  assert.equal(takePrefill({ storage, now: () => 0 }), '');
  // Typed text is never replaced: the suggestion waits behind one tap.
  const typed = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps: {
    confirm: () => false, randomUUID: () => 'x', fetch: async () => ({ status: 500, json: async () => ({}) }) } });
  const field = findAll(typed.node, (n) => n.tag === 'textarea')[0];
  field.value = 'Mein Text';
  for (const listener of field.listeners.input ?? []) listener({});
  typed.offer('Vorschlag');
  assert.equal(findAll(typed.node, (n) => n.tag === 'textarea')[0].value, 'Mein Text', 'typed text is kept');
  const insert = findAll(typed.node, hasCls('chat-reply-suggestion'))[0];
  assert.equal(textOf(insert), 'Vorschlag einfügen');
  await click(insert);
  assert.equal(findAll(typed.node, (n) => n.tag === 'textarea')[0].value, 'Mein Text\nVorschlag');
  assert.equal(findAll(typed.node, hasCls('chat-reply-suggestion')).length, 0);
});

test('TASK-CST-002: a non-orchestrator or role-less conversation never receives the prefill, and its mount clears it', async () => {
  const { leavePrefill, prefillFor, PREFILL_KEY } = await import('../web/chat-prefill.js');
  const storage = memoryStore();
  const cases = [
    [{ agent: 'pi', role: 'lead', conversation: 'p' }, 'sf-lead-spec-a-1'],
    [{ agent: 'claude', role: 'planning', conversation: 'p' }, 'sf-plan-x'],
    [{ agent: 'claude', conversation: 'c' }, 'sf-lead-spec-b-1'],
    [null, 'sf-lead-spec-c-1'],
  ];
  for (const [identity, name] of cases) {
    leavePrefill('Bitte PR #1 zusammenführen', { storage, now: () => 0 });
    assert.equal(prefillFor(identity, name, { storage, now: () => 0 }), '', name);
    assert.equal(storage.map.has(PREFILL_KEY), false, `${name} clears the prefill`);
  }
  leavePrefill('Bitte PR #1 zusammenführen', { storage, now: () => 0 });
  assert.equal(prefillFor({ agent: 'claude', role: 'orchestrator', conversation: 'c' }, 'x', { storage, now: () => 0 }), 'Bitte PR #1 zusammenführen');
  leavePrefill('wieder', { storage, now: () => 0 });
  assert.equal(prefillFor({ agent: 'claude', conversation: 'c' }, 'nogg-orchestrator-x', { storage, now: () => 0 }), 'wieder', 'the orchestrator session name');
});

// --- TASK-CFT-003: the named target and the not-running fallback --------------------------------
const cftLead = { session: 'sf-lead-x', agent: 'pi', role: 'lead', conversation: 'p-1' };
const cftSnapshot = { identity: cftLead, first: null, latest: null, messages: [], cursor: 5, floor: 0, truncated: false };
const cftSessions = (lead) => ({ groups: { orchestrator: [{ name: 'nogg-orchestrator-x', role: 'orchestrator', harness: 'claude', state: 'running' }],
  execution: lead ? [lead] : [] } });
const cftRunning = { name: 'sf-lead-x', role: 'lead', harness: 'pi', state: 'running', bead_id: 'SPEC-a1', conversation_ready: true };

/** Render `sf-lead-x` with `sessions` as the sessions read; every later request lands in `requests`. */
async function renderLead(sessions) {
  const run = await renderChat('sf-lead-x', (path) => (path === '/api/v1/sessions' ? chatOk(sessions) : chatOk(cftSnapshot)));
  await run.settle();
  const requests = [];
  globalThis.fetch = async (path, init = {}) => {
    requests.push({ path: String(path), method: init.method ?? 'GET', headers: init.headers, body: init.body });
    if (String(path) === '/api/v1/csrf') return { ok: true, status: 200, json: async () => ({ token: 't' }) };
    if (String(path).startsWith('/api/v1/planner/chat-send/')) return { ok: true, status: 200, json: async () => ({ result: 'started' }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { ...run, requests, posts: () => requests.filter((r) => r.method === 'POST') };
}

test('TASK-CFT-003: the target label is always rendered as text, also with markup in a name', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const label = 'an Lead · <img src=x onerror=alert(1)>';
  const flow = createReplyFlow({ target: 'sf-lead-x', identity: cftLead, targetLabel: label,
    deps: { fetch: async () => ({ status: 404, json: async () => ({}) }), confirm: () => false, randomUUID: () => 'x' } });
  const node = findAll(flow.node, hasCls('chat-reply-target'))[0];
  assert.equal(node.children.length, 1);
  assert.equal(node.children[0].tag, '#text', 'one text node, never markup');
  assert.equal(textOf(node), label);
  assert.equal(findAll(flow.node, (n) => n.tag === 'img').length, 0);
  flow.setTarget('an Planer · <b>x</b>');
  assert.equal(findAll(flow.node, hasCls('chat-reply-target'))[0].children[0].tag, '#text');
  assert.equal(findAll(flow.node, (n) => n.tag === 'b').length, 0);
  // In the view: role and the session's Bead beside the send icon.
  const run = await renderLead(cftSessions(cftRunning));
  try {
    const row = findAll(run.container, hasCls('chat-reply-row'))[0];
    const target = findAll(row, hasCls('chat-reply-target'))[0];
    assert.equal(textOf(target), 'an Lead · SPEC-a1');
    assert.equal(row.children[row.children.indexOf(target) + 1].className.includes('chat-reply-send'), true, 'directly beside the send icon');
  } finally { run.restore(); }
});

for (const [why, lead] of [['ended', { ...cftRunning, state: 'ended', ended_at: '2026-12-19T00:00:00Z' }], ['absent', null]]) {
  test(`TASK-CFT-003: an ${why} target's composer is disabled and no chat-send request is made`, async () => {
    const run = await renderLead(cftSessions(lead));
    try {
      const dock = findAll(run.container, hasCls('chat-dock'))[0];
      assert.equal(findAll(dock, hasCls('chat-reply')).length, 0, 'no live composer');
      assert.match(textOf(findAll(dock, hasCls('chat-reply-not-running'))[0]), /Agent läuft nicht/);
      assert.ok(findAll(dock, hasCls('chat-reply-text'))[0].hasAttribute('disabled'), 'the field is inactive');
      assert.ok(findAll(dock, hasCls('chat-reply-send-inactive'))[0].hasAttribute('disabled'), 'the send icon is inactive');
      for (const node of findAll(dock, (n) => n.tag === 'button' && !hasCls('chat-reply-fallback')(n) && !hasCls('agent-strip')(n))) await click(node);
      assert.deepEqual(run.posts(), [], 'no chat-send request');
    } finally { run.restore(); }
  });
}

test('TASK-CFT-003: the fallback sets the orchestrator composer\'s value and posts nothing until send', async () => {
  // The prefill module reads this browser's sessionStorage; here one map stands for it across both views.
  const store = new Map();
  globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  try {
    const run = await renderLead(cftSessions({ ...cftRunning, state: 'ended', ended_at: '2026-12-19T00:00:00Z' }));
    try {
      await click(findAll(run.container, hasCls('chat-reply-fallback'))[0]);
      assert.equal(globalThis.window.location.hash, '#/chat', 'the orchestrator conversation opens');
      assert.deepEqual(run.posts(), [], 'the tap posts nothing');
      assert.equal(JSON.parse(store.get('nogg.chat.prefill')).text, 'Zu Lead sf-lead-x (Ticket SPEC-a1): ');
    } finally { run.restore(); }
    const orchestrator = await renderChat('nogg-orchestrator-x', (path) => (path === '/api/v1/sessions' ? chatOk(cftSessions(null)) : chatOk(chatSnapshot)));
    try {
      await orchestrator.settle();
      const text = findAll(orchestrator.container, (n) => n.tag === 'textarea' && hasCls('chat-reply-text')(n) && !n.hasAttribute('disabled'))[0];
      assert.equal(text.value, 'Zu Lead sf-lead-x (Ticket SPEC-a1): ', 'the reference is the composer\'s value');
      assert.equal(store.has('nogg.chat.prefill'), false, 'taken once');
      assert.deepEqual(orchestrator.calls.filter((path) => path.includes('chat-send') || path === '/api/v1/csrf'), [], 'nothing is sent until the owner taps send');
    } finally { orchestrator.restore(); }
  } finally { delete globalThis.sessionStorage; }
});

// --- TASK-HS3-007: a failed first read keeps an inactive composer with the state's reason ----------
for (const [state, answer, reason] of [
  ['none', () => chatError(404, 'unknown_session'), 'chat.noneTitle'],
  ['unavailable', () => chatError(500, 'internal'), 'chat.unavailable'],
  ['offline', () => { throw new Error('network'); }, 'chat.offlineTitle'],
]) {
  test(`TASK-HS3-007: a ${state} read keeps the composer inactive with its reason; the fallback only prefills`, async () => {
    const store = new Map();
    globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
    const run = await renderChat('sf-lead-x', (path) => (path === '/api/v1/sessions' ? chatOk(cftSessions(cftRunning)) : answer()));
    try {
      await run.settle();
      const dock = findAll(run.container, hasCls('chat-dock'))[0];
      assert.equal(findAll(dock, hasCls('chat-reply')).length, 0, 'no live composer');
      assert.equal(textOf(findAll(dock, hasCls('chat-reply-not-running'))[0]), message(reason));
      assert.ok(findAll(dock, hasCls('chat-reply-text'))[0].hasAttribute('disabled'), 'the field is inactive');
      assert.ok(findAll(dock, hasCls('chat-reply-send-inactive'))[0].hasAttribute('disabled'), 'the send icon is inactive');
      const before = run.calls.length;
      await click(findAll(dock, hasCls('chat-reply-fallback'))[0]);
      assert.equal(globalThis.window.location.hash, '#/chat', 'the orchestrator conversation opens');
      assert.match(JSON.parse(store.get('nogg.chat.prefill')).text, /sf-lead-x/);
      assert.deepEqual(run.calls.slice(before).filter((path) => path.includes('chat-send') || path === '/api/v1/csrf'), [], 'nothing is sent');
    } finally { run.restore(); delete globalThis.sessionStorage; }
  });
}

test('TASK-HS3-007: the orchestrator\'s own failed read offers no fallback to itself', async () => {
  const run = await renderChat('nogg-orchestrator-x', () => chatError(500, 'internal'));
  try {
    const dock = findAll(run.container, hasCls('chat-dock'))[0];
    assert.equal(textOf(findAll(dock, hasCls('chat-reply-not-running'))[0]), message('chat.unavailable'));
    assert.equal(findAll(dock, hasCls('chat-reply-fallback')).length, 0);
  } finally { run.restore(); }
});

test('TASK-CFT-003: a running target\'s send request equals the former one byte for byte', async () => {
  const run = await renderLead(cftSessions(cftRunning));
  try {
    const text = findAll(run.container, (n) => n.tag === 'textarea' && hasCls('chat-reply-text')(n))[0];
    text.value = 'Bitte weiter mit Schritt 2.';
    for (const listener of text.listeners.input ?? []) listener({});
    await click(findAll(run.container, hasCls('chat-reply-send'))[0]);
    for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
    const [post] = run.posts();
    assert.equal(post.path, '/api/v1/planner/chat-send/sf-lead-x');
    assert.deepEqual(post.headers, { 'Content-Type': 'application/json', 'X-Nogg-Csrf': 't' });
    const key = JSON.parse(post.body).idempotency_key;
    assert.match(key, /^[0-9a-f-]{36}$/);
    assert.equal(post.body, JSON.stringify({ idempotency_key: key, text: 'Bitte weiter mit Schritt 2.', confirmed: true, agent: 'pi', conversation: 'p-1' }),
      'no target label, role or title enters the request');
  } finally { run.restore(); }
});

test('TASK-CFT-003: `#/` and `#/chat` still open the orchestrator conversation with its composer', async () => {
  const { parseRoute } = await import('../web/router.js');
  for (const hash of ['#/', '#/chat']) assert.deepEqual(parseRoute(hash), { view: 'chat', params: { default: '1' } }, hash);
  const landing = await renderChat(null, (path) => (path === '/api/v1/sessions' ? chatOk(cftSessions(null)) : chatOk(chatSnapshot)));
  try {
    await landing.settle();
    assert.equal(globalThis.window.location.hash, '#/chat/nogg-orchestrator-x');
  } finally { landing.restore(); }
  // The orchestrator is never disabled by the rule, also when the sessions read shows it ended.
  const ended = { groups: { orchestrator: [{ name: 'nogg-orchestrator-x', role: 'orchestrator', harness: 'claude', state: 'ended' }] } };
  const run = await renderChat('nogg-orchestrator-x', (path) => (path === '/api/v1/sessions' ? chatOk(ended) : chatOk(chatSnapshot)));
  try {
    await run.settle();
    assert.equal(findAll(run.container, hasCls('chat-reply')).length, 1, 'the orchestrator\'s composer');
    assert.equal(findAll(run.container, hasCls('chat-reply-not-running')).length, 0);
  } finally { run.restore(); }
});

// ---- TASK-CFT-006 (Decision 8): the desktop panel beside the conversation -------------------------

const deskAttention = (items) => {
  const listeners = new Set();
  return {
    subscribe(listener) { listeners.add(listener); listener({ reply: { data: { items } } }); return () => listeners.delete(listener); },
    count: () => listeners.size,
  };
};
const deskItems = [
  { kind: 'session-blocked', ref: 'sf-lead-x', level: 'act', group: 'decision', title: 'Lead <b>fragt</b>', since: '2026-12-19T10:00:00Z' },
  { kind: 'pr-review', ref: '42/x', level: 'act', group: 'review', title: 'PR #42', since: '2026-12-19T11:00:00Z' },
];

test('TASK-CFT-006: the panel holds links only and posts nothing', async () => {
  const { chatDeskPanel, waitingRows } = await import('../web/chat-desk-panel.js');
  const now = Date.parse('2026-12-19T12:00:00Z');
  const rows = waitingRows({ data: { items: deskItems } }, now);
  assert.deepEqual(rows.map((row) => row.href), ['#/inbox/session-blocked/sf-lead-x', '#/inbox/pr-review/42%2Fx'], 'Wartet rows open #/cockpit with the row open');
  assert.ok(rows.every((row) => row.kind && row.age), 'each row has its kind and age');
  const attention = deskAttention(deskItems);
  const old = globalThis.fetch;
  const posted = [];
  globalThis.fetch = async (...args) => { posted.push(args); return { ok: false, status: 500, json: async () => ({}) }; };
  try {
    const desk = chatDeskPanel({ attention, nowMs: () => now });
    desk.update(cftSessions(cftRunning));
    assert.equal(desk.node.tag, 'aside');
    assert.equal(findAll(desk.node, (n) => n.tag === 'button' || n.tag === 'form' || n.tag === 'input' || n.tag === 'textarea').length, 0, 'no action');
    const links = findAll(desk.node, (n) => n.tag === 'a').map((n) => n.getAttribute('href'));
    assert.ok(links.includes('#/inbox/session-blocked/sf-lead-x'));
    assert.ok(links.includes('#/cockpit') && links.includes('#/agents'));
    assert.ok(links.includes('#/chat/sf-lead-x') && links.includes('#/session/sf-lead-x'), 'the agent rows of TASK-CFT-002');
    assert.equal(findAll(desk.node, (n) => n.tag === 'b').length, 0, 'a title is text, never markup');
    assert.match(textOf(desk.node), /Lead <b>fragt<\/b>/);
    assert.deepEqual(posted, [], 'the panel reads and posts nothing itself');
    desk.stop();
    assert.equal(attention.count(), 0, 'leaving unsubscribes');
  } finally { globalThis.fetch = old; }
});

test('TASK-CFT-006: `#/` and `#/chat` still open the orchestrator conversation with its composer, and the panel joins it', async () => {
  for (const hash of ['#/', '#/chat']) assert.deepEqual(parseRoute(hash), { view: 'chat', params: { default: '1' } }, hash);
  const run = await renderChat('nogg-orchestrator-x', (path) => (path === '/api/v1/sessions' ? chatOk(cftSessions(cftRunning)) : chatOk(chatSnapshot)));
  try {
    await run.settle();
    assert.equal(findAll(run.container, hasCls('chat-reply')).length, 1, 'the composer');
    const [desk] = findAll(run.container, hasCls('chat-desk'));
    assert.ok(desk, 'the panel is in the conversation');
    assert.ok(findAll(desk, (n) => n.tag === 'a').some((n) => n.getAttribute('href') === '#/chat/sf-lead-x'), 'fed by the one sessions read');
    assert.equal(run.calls.filter((path) => path === '/api/v1/sessions').length, 1, 'no extra sessions read');
  } finally { run.restore(); }
});

// --- TASK-CIM-002: images in the orchestrator composer ----------------------------------------

const fakeBlob = (type, size = 10) => ({ type, size, arrayBuffer: async () => new Uint8Array(size).buffer });
/** An injected canvas: decode reports the file's own size; encode records the size and type asked for. */
function imageTools(encoded = []) {
  return {
    decode: async (file) => { if (file.broken) throw new Error('cannot decode'); return { width: file.width, height: file.height, source: { file }, alpha: file.alpha }; },
    encode: async (source, size, type, quality) => { encoded.push({ ...size, type, quality }); return fakeBlob(type); },
  };
}
const change = async (node, files) => { node.files = files; for (const listener of node.listeners.change ?? []) await listener({}); };

test('TASK-CIM-002: the browser scales a 4000 px image to 2048 px and re-encodes it, and an undecodable file is refused in place', async () => {
  const { prepareImage, scaledSize } = await import('../web/chat-image-prepare.js');
  const encoded = [];
  const photo = await prepareImage({ width: 4000, height: 3000 }, imageTools(encoded));
  assert.equal(photo.ok, true);
  assert.deepEqual(encoded[0], { width: 2048, height: 1536, type: 'image/jpeg', quality: 0.85 });
  assert.equal(photo.type, 'image/jpeg');
  const shot = await prepareImage({ width: 1170, height: 2532, alpha: true }, imageTools(encoded));
  assert.deepEqual([shot.type, shot.width, shot.height], ['image/png', 946, 2048], 'a transparent screenshot stays PNG');
  assert.deepEqual(scaledSize(800, 600), { width: 800, height: 600 }, 'a small image is never enlarged');
  assert.equal((await prepareImage({ broken: true }, imageTools())).ok, false);

  const { createReplyFlow } = await import('../web/chat-reply.js');
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, attach: true, deps: {
    randomUUID: () => 'x', fetch: async () => assert.fail('nothing is uploaded before Send'),
    images: { tools: imageTools(), base64: async () => 'AAAA', thumb: () => 'blob:t' } } });
  await change(findAll(flow.node, hasCls('chat-reply-picker'))[0], [{ broken: true }]);
  assert.equal(findAll(flow.node, hasCls('chat-reply-thumb')).length, 0, 'nothing is attached');
  assert.match(textOf(findAll(flow.node, hasCls('ds-problem'))[0]), new RegExp(message('reply.imageUnreadable').slice(0, 20)));
});

test('TASK-CIM-002: Send uploads then sends once, and a failed upload sends nothing and keeps draft and thumbnails', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const posts = [];
  let uploadOk = false;
  let refuseSend = false;
  let next = 0;
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, attach: true, deps: {
    randomUUID: () => '0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D', setTimeout: () => {},
    fetch: async (path, init) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posts.push({ path, body: JSON.parse(init.body) });
      if (path === '/api/v1/planner/chat-images') {
        if (!uploadOk) return { status: 503, json: async () => ({ error: { code: 'images_unavailable', message: 'nope' } }) };
        next += 1;
        return { status: 201, json: async () => ({ id: String(next).repeat(32) }) };
      }
      if (refuseSend) return { status: 409, json: async () => ({ error: { code: 'not_ready', message: 'not running' } }) };
      return { status: 200, json: async () => ({ result: 'started' }) };
    },
    images: { tools: imageTools(), base64: async (blob) => `data-${blob.type}`, thumb: () => 'blob:t' } } });
  const picker = findAll(flow.node, hasCls('chat-reply-picker'))[0];
  assert.equal(picker.getAttribute('accept'), 'image/*');
  await change(picker, [{ width: 4000, height: 3000 }, { width: 500, height: 900, alpha: true }]);
  assert.equal(findAll(flow.node, hasCls('chat-reply-thumb')).length, 2, 'two thumbnails');
  findAll(flow.node, (n) => n.tag === 'textarea')[0].value = 'Schau mal';
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.deepEqual(posts.map((p) => p.path), ['/api/v1/planner/chat-images'], 'the first upload failed: nothing was sent');
  assert.equal(flow.draft, 'Schau mal', 'the draft stays');
  assert.equal(findAll(flow.node, hasCls('chat-reply-thumb')).length, 2, 'the thumbnails stay');
  assert.equal(findAll(flow.node, hasCls('chat-reply-result')).length, 1, 'a compact notice says why');

  // Remove one, then send: one upload per image, then one message carrying the ids in order.
  posts.length = 0;
  uploadOk = true;
  await click(findAll(flow.node, hasCls('chat-reply-thumb-remove'))[1]);
  assert.equal(findAll(flow.node, hasCls('chat-reply-thumb')).length, 1);
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.deepEqual(posts.map((p) => p.path), ['/api/v1/planner/chat-images', '/api/v1/planner/chat-send/nogg-orchestrator-x']);
  assert.deepEqual(posts[0].body, { type: 'image/jpeg', data: 'data-image/jpeg' });
  assert.deepEqual(posts[1].body.images, ['1'.repeat(32)]);
  assert.equal(posts[1].body.text, 'Schau mal');
  assert.equal(findAll(flow.node, hasCls('chat-reply-thumb')).length, 0, 'sent images leave the composer');
  assert.equal(flow.draft, '');
  // A send refused after its upload keeps the image, and the retry reuses its id without uploading again.
  posts.length = 0;
  await change(findAll(flow.node, hasCls('chat-reply-picker'))[0], [{ width: 10, height: 10 }]);
  findAll(flow.node, (n) => n.tag === 'textarea')[0].value = '   ';
  refuseSend = true;
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.equal(posts[1].body.text, '', 'a blank text beside an image is sent as empty');
  assert.equal(findAll(flow.node, hasCls('chat-reply-thumb')).length, 1, 'the image comes back');
  refuseSend = false;
  posts.length = 0;
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.deepEqual(posts.map((p) => p.path), ['/api/v1/planner/chat-send/nogg-orchestrator-x'], 'no second upload');
  assert.deepEqual(posts[0].body.images, ['2'.repeat(32)]);
});

test('PR #1168 follow-up: a send answered unknown_image forgets the image id, so the retry uploads it afresh', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const posts = [];
  let next = 0;
  let unknown = true;
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, attach: true, deps: {
    randomUUID: () => '0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D', setTimeout: () => {},
    fetch: async (path, init) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posts.push({ path, body: JSON.parse(init.body) });
      if (path === '/api/v1/planner/chat-images') { next += 1; return { status: 201, json: async () => ({ id: String(next).repeat(32) }) }; }
      if (unknown) return { status: 409, json: async () => ({ error: { code: 'unknown_image', message: 'gone' } }) };
      return { status: 200, json: async () => ({ result: 'started' }) };
    },
    images: { tools: imageTools(), base64: async () => 'AAAA', thumb: () => 'blob:t' } } });
  await change(findAll(flow.node, hasCls('chat-reply-picker'))[0], [{ width: 10, height: 10 }]);
  findAll(flow.node, (n) => n.tag === 'textarea')[0].value = 'Hier';
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.equal(findAll(flow.node, hasCls('chat-reply-thumb')).length, 1, 'the image comes back');
  unknown = false;
  posts.length = 0;
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.deepEqual(posts.map((p) => p.path), ['/api/v1/planner/chat-images', '/api/v1/planner/chat-send/nogg-orchestrator-x'], 'uploaded again');
  assert.deepEqual(posts[1].body.images, ['2'.repeat(32)]);
});

test('TASK-CIM-002: a Lead conversation\'s composer has no attach control', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const deps = { randomUUID: () => 'x', fetch: async () => ({ status: 200, json: async () => ({}) }),
    images: { tools: imageTools(), base64: async () => '', thumb: () => '' } };
  const lead = createReplyFlow({ target: 'sf-lead-x', identity: { agent: 'pi', role: 'lead', conversation: 'p' }, deps });
  assert.equal(findAll(lead.node, hasCls('chat-reply-attach')).length, 0);
  assert.equal(findAll(lead.node, hasCls('chat-reply-picker')).length, 0);
  const orchestrator = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, attach: true, deps });
  assert.equal(findAll(orchestrator.node, hasCls('chat-reply-attach')).length, 1);
});

test('TASK-CAI-001: a running Planner\'s or Lead\'s composer has the attach control, an ended one and a specialist\'s have none', async () => {
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
  try {
    for (const role of ['lead', 'planning']) {
      const running = { ...cftRunning, role };
      const run = await renderChat('sf-lead-x', (path) => (path === '/api/v1/sessions' ? chatOk(cftSessions(running))
        : chatOk({ ...cftSnapshot, identity: { ...cftLead, role } })));
      try {
        await run.settle();
        assert.equal(findAll(run.container, hasCls('chat-reply-attach')).length, 1, `${role}: attach is offered`);
      } finally { run.restore(); }
    }
    const specialist = { ...cftRunning, role: 'specialist:test-runner' };
    const spec = await renderChat('sf-lead-x', (path) => (path === '/api/v1/sessions' ? chatOk(cftSessions(specialist))
      : chatOk({ ...cftSnapshot, identity: { ...cftLead, role: 'specialist:test-runner' } })));
    try {
      await spec.settle();
      assert.equal(findAll(spec.container, hasCls('chat-reply-attach')).length, 0, 'a specialist has no image tool');
      assert.equal(findAll(spec.container, hasCls('chat-reply-picker')).length, 0);
    } finally { spec.restore(); }
    const ended = await renderLead(cftSessions({ ...cftRunning, state: 'ended', ended_at: '2026-12-19T00:00:00Z' }));
    try {
      assert.equal(findAll(ended.container, hasCls('chat-reply-attach')).length, 0, 'an ended Lead has none');
    } finally { ended.restore(); }
  } finally { delete globalThis.createImageBitmap; }
});

// --- TASK-CIM-004: the orchestrator's model in the ⋯ menu ----------------------------------------

test('TASK-CIM-004: the model entry shows the current model and the choices only for the orchestrator, and a choice posts once after confirmation', async () => {
  const { createModelMenu, MODEL_PATH } = await import('../web/orchestrator-model.js');
  const doc = { current: 'default', model: 'claude-sonnet-5-5', effort: 'high', choices: [
    { choice: 'default', tier: null, model: null, effort: null },
    { choice: 'complex', tier: 'complex', model: 'claude-opus-5-5', effort: 'high' }] };
  const calls = [];
  const fetch = async (path, init = {}) => {
    calls.push({ path, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
    if (init.method === 'POST') return { status: 200, json: async () => ({ result: { outcome: 'applied' } }) };
    return { status: 200, json: async () => ({ model: doc }) };
  };
  const other = createModelMenu({ fetch, randomUUID: () => 'k' });
  other.update(false);
  await other.refresh();
  assert.equal(other.node.getAttribute('hidden'), '', 'another conversation shows no entry');
  assert.equal(calls.length, 0, 'and reads nothing');

  const done = [];
  const menu = createModelMenu({ fetch, randomUUID: () => '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', onDone: (o) => done.push(o) });
  menu.update(true);
  assert.equal(calls.length, 0, 'nothing is read before the menu opens');
  await menu.refresh();
  assert.equal(menu.node.getAttribute('hidden'), null);
  const entry = findAll(menu.node, hasCls('chat-model-entry'))[0];
  assert.equal(textOf(entry), message('chat.model.entry', { model: 'claude-sonnet-5-5 · high' }));
  await click(entry);
  const choices = findAll(menu.sheet, hasCls('chat-model-choice'));
  assert.deepEqual(choices.map((node) => node.getAttribute('data-choice')), ['default', 'complex']);
  assert.equal(choices[0].getAttribute('aria-current'), 'true');
  assert.match(textOf(choices[1]), /claude-opus-5-5 · high/);
  await click(choices[1]);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 0, 'picking only asks for the confirmation');
  assert.match(textOf(menu.sheet), new RegExp(message('chat.model.choice.complex')));
  const apply = findAll(menu.sheet, hasCls('chat-model-apply'))[0];
  await click(apply);
  const posts = calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, MODEL_PATH);
  assert.deepEqual(posts[0].body, { idempotency_key: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', choice: 'complex', confirmed: true });
  assert.deepEqual(done, ['applied']);
  assert.equal(menu.sheet.getAttribute('hidden'), '', 'the sheet closes');
});

test('TASK-CIM-004: a refused switch shows a compact notice with the reason', async () => {
  const { createModelMenu } = await import('../web/orchestrator-model.js');
  const fetch = async (path, init = {}) => {
    if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
    if (init.method === 'POST') return { status: 409, json: async () => ({ error: { code: 'model_refused', message: 'x', reason: 'turn' } }) };
    return { status: 200, json: async () => ({ model: { current: 'default', choices: [{ choice: 'default' }, { choice: 'routine', model: 'm' }] } }) };
  };
  const menu = createModelMenu({ fetch, randomUUID: () => 'k' });
  menu.update(true);
  await click(findAll(menu.node, hasCls('chat-model-entry'))[0]);
  await click(findAll(menu.sheet, hasCls('chat-model-choice'))[1]);
  await click(findAll(menu.sheet, hasCls('chat-model-apply'))[0]);
  assert.equal(textOf(findAll(menu.node, hasCls('chat-model-notice'))[0]),
    message('chat.model.failed', { reason: message('chat.model.reason.turn') }));
});

test('TASK-CIM-004: a switch that leaves the orchestrator stopped warns and names the start command', async () => {
  const { createModelMenu, START_COMMAND } = await import('../web/orchestrator-model.js');
  const fetch = async (path, init = {}) => {
    if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
    if (init.method === 'POST') return { status: 200, json: async () => ({ result: { outcome: 'recorded_not_running' } }) };
    return { status: 200, json: async () => ({ model: { current: 'default', choices: [{ choice: 'default' }, { choice: 'routine', model: 'm' }] } }) };
  };
  const menu = createModelMenu({ fetch, randomUUID: () => 'k' });
  menu.update(true);
  await click(findAll(menu.node, hasCls('chat-model-entry'))[0]);
  await click(findAll(menu.sheet, hasCls('chat-model-choice'))[1]);
  await click(findAll(menu.sheet, hasCls('chat-model-apply'))[0]);
  const notice = findAll(menu.node, hasCls('chat-model-notice'))[0];
  assert.equal(START_COMMAND, './scripts/nogg orchestrator run');
  assert.match(textOf(notice), new RegExp(message('chat.model.notRunning')));
  assert.match(textOf(notice), /\.\/scripts\/nogg orchestrator run/);
});

// TASK-CIM-005 (console-chat-images-and-model-switch Decision 3): the ⋯ menu offers Sitzung beenden
// only for a Planner session the Console started; never for the orchestrator or a Lead.
test('Sitzung beenden appears only for a Console-started session', async () => {
  const { consoleStarted, stopSessionButton, STOP_PATH } = await import('../web/chat-session-stop.js');
  const row = { name: 'nogg-planning-console-0a1b2c3d', role: 'planning', planning_id: 'console-0a1b2c3d', state: 'running',
    started_at: '2026-12-20T11:59:00Z' };
  assert.equal(consoleStarted(row), true);
  for (const other of [null, { ...row, role: 'orchestrator' }, { ...row, role: 'lead', bead_id: 'SPEC-a' },
    { ...row, planning_id: 'my-plan' }, { ...row, planning_id: 'console-0A1B2C3D' }, { ...row, planning_id: 'console-0a1b2c3' },
    { ...row, state: 'ended' }, { ...row, started_at: undefined }]) {
    assert.equal(consoleStarted(other), false, JSON.stringify(other));
    assert.equal(stopSessionButton({ name: row.name, row: other, run: async () => assert.fail('never'), onOutcome: () => {} }), null);
  }
  const runs = [];
  const said = [];
  const button = stopSessionButton({ name: row.name, row, onOutcome: (text) => said.push(text),
    run: async (request) => { runs.push(request); return { state: 'refused', code: 'stale', message: 'the session was restarted' }; } });
  assert.equal(textOf(button), 'Sitzung beenden');
  for (const listener of button.listeners.click ?? []) await listener({});
  assert.equal(runs.length, 1);
  assert.equal(runs[0].name, 'session.stop');
  assert.equal(runs[0].path, STOP_PATH);
  assert.equal(runs[0].confirm, true);
  assert.deepEqual(runs[0].fields, { session: row.name, instance: row.started_at, confirmed: true });
  assert.deepEqual(said, ['Die Sitzung wurde nicht beendet: the session was restarted']);
  const { parseActionBody } = await import('../server/actions.js');
  assert.equal(parseActionBody(JSON.stringify({ ...runs[0].fields, idempotency_key: '0123abcd-0123-4abc-8def-0123456789ab' }), 'session.stop').ok, true);
});

// --- TASK-CAI-002: the PO's own sent images, shown again ---------------------------------------

test('an owner image line becomes a chip carrying its id, never its path', async () => {
  const { splitImageLines, imageChips } = await import('../web/chat-markdown.js');
  const id = 'a'.repeat(32);
  const own = splitImageLines(`Schau\n[Bild vom Product Owner: /x/wt/chat-images/${id}.png]`);
  assert.deepEqual([own.text, own.images, own.ids], ['Schau', 1, [id]]);
  const chips = imageChips(own.images, own.ids);
  const chip = findAll(chips, (n) => n.getAttribute('class') === 'chat-image-chip')[0];
  assert.equal(chip.getAttribute('data-image-id'), id);
  assert.ok(!JSON.stringify(chips, (k, v) => (k === 'listeners' ? undefined : v)).includes('/x/'));
});

function imageViewRig({ enrolled = true, answer = () => ({ status: 200, type: 'image/png' }) } = {}) {
  const calls = [];
  const gates = [];
  const made = [];
  const revoked = [];
  let inFlight = 0;
  let most = 0;
  const fetch = async (url, init = {}) => {
    if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 'tok' }) };
    calls.push({ url, csrf: init.headers?.['X-Nogg-Csrf'] });
    inFlight += 1; most = Math.max(most, inFlight);
    await new Promise((resolve) => gates.push(resolve));
    inFlight -= 1;
    const a = answer(url);
    return { status: a.status, headers: { get: () => a.type }, blob: async () => ({ size: 3 }) };
  };
  const open = async () => { while (gates.length) { gates.shift()(); await new Promise((r) => setTimeout(r, 0)); } };
  return { calls, made, revoked, open, most: () => most,
    deps: { fetch, enrolled: async () => enrolled, createObjectURL: () => { made.push(`blob:${made.length}`); return made.at(-1); }, revokeObjectURL: (u) => revoked.push(u) } };
}
const chipList = async (ids) => (await import('../web/chat-markdown.js')).imageChips(ids.length, ids);
const settle = () => new Promise((r) => setTimeout(r, 0));

test('on an enrolled device each chip becomes a thumbnail that opens larger and closes again', async () => {
  const { createChatImageView } = await import('../web/chat-image-view.js');
  const rig = imageViewRig();
  const view = createChatImageView(rig.deps);
  const id = 'b'.repeat(32);
  const root = await chipList([id]);
  const done = view.scan(root);
  await settle(); await rig.open(); await done;
  assert.deepEqual(rig.calls, [{ url: `/api/v1/planner/chat-images/${id}`, csrf: 'tok' }]);
  const img = findAll(root, (n) => n.tag === 'img')[0];
  assert.equal(img.getAttribute('src'), 'blob:0');
  const button = findAll(root, (n) => n.tag === 'button')[0];
  button.listeners.click[0]();
  assert.match(img.className, /chat-image-full/);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  button.listeners.click[0]();
  assert.doesNotMatch(img.className, /chat-image-full/);
  // A second scan of the same chips reads nothing again.
  await view.scan(root);
  assert.equal(rig.calls.length, 1);
  view.dispose();
  assert.deepEqual(rig.revoked, ['blob:0'], 'object URLs are revoked when the conversation closes');
});

test('a refusal keeps the chip, a device that is not enrolled reads nothing, and at most four reads run at once', async () => {
  const { createChatImageView } = await import('../web/chat-image-view.js');
  const refused = imageViewRig({ answer: () => ({ status: 404, type: 'application/json' }) });
  const root = await chipList(['c'.repeat(32)]);
  const done = createChatImageView(refused.deps).scan(root);
  await settle(); await refused.open(); await done;
  assert.equal(findAll(root, (n) => n.tag === 'img').length, 0);
  assert.equal(textOf(root), message('chat.imageAttached'));
  const stranger = imageViewRig({ enrolled: false });
  await createChatImageView(stranger.deps).scan(await chipList(['d'.repeat(32)]));
  assert.equal(stranger.calls.length, 0);
  const many = imageViewRig();
  const ids = Array.from({ length: 7 }, (_, i) => String(i).repeat(32));
  const scanned = createChatImageView(many.deps).scan(await chipList(ids));
  for (let i = 0; i < 5; i += 1) await settle();
  assert.equal(many.calls.length, 4, 'four reads start, the rest wait');
  await many.open(); await scanned;
  assert.equal(many.calls.length, 7);
  assert.equal(many.most(), 4);
});

test('a read refused for a stale CSRF token retries once with a fresh one', async () => {
  const { createChatImageView } = await import('../web/chat-image-view.js');
  let tokens = 0;
  const seen = [];
  const fetch = async (url, init = {}) => {
    if (url === '/api/v1/csrf') { tokens += 1; return { status: 200, json: async () => ({ token: `t${tokens}` }) }; }
    seen.push(init.headers['X-Nogg-Csrf']);
    return init.headers['X-Nogg-Csrf'] === 't1' ? { status: 403, headers: { get: () => 'application/json' } }
      : { status: 200, headers: { get: () => 'image/png' }, blob: async () => ({}) };
  };
  const view = createChatImageView({ fetch, enrolled: async () => true, createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
  const root = await chipList(['e'.repeat(32)]);
  await view.scan(root);
  assert.deepEqual(seen, ['t1', 't2']);
  assert.equal(findAll(root, (n) => n.tag === 'img').length, 1);
});

test('TASK-CHF-007: a received and a sent message are followed at once under reduced motion, smoothly otherwise', () => {
  const saved = globalThis.window;
  try {
    for (const reduce of [false, true]) {
      globalThis.window = { ...(saved ?? {}), matchMedia: (q) => ({ matches: reduce && q === '(prefers-reduced-motion: reduce)' }) };
      const behavior = reduce ? 'instant' : 'smooth';
      const panel = createChatPanel({ identity: { session: 's', agent: 'codex', conversation: 'c' }, readCursor: 10, isPhone: () => true });
      panel.apply({ messages: [{ cursor: 10, sender: 'owner', text: 'one' }], first: { cursor: 10, sender: 'owner', text: 'one' }, cursor: 10 });
      panel.pane.clientHeight = 100;
      panel.pane.scrollHeight = 600;
      panel.pane.scrollTop = 500;
      const scrolls = [];
      panel.pane.scrollTo = (value) => scrolls.push(value.behavior);
      panel.apply({ messages: [{ cursor: 20, sender: 'agent', text: 'two' }], cursor: 20 });
      assert.deepEqual(scrolls, [behavior], `received, reduce=${reduce}`);
      scrolls.length = 0;
      panel.showPending({ text: 'drei', result: 'sending' });
      assert.deepEqual(scrolls, [behavior], `sent, reduce=${reduce}`);
    }
  } finally { globalThis.window = saved; }
});

// --- TASK-HS3-003: a young session waits for its transcript instead of failing ------------------

test('TASK-HS3-003: a young open session only counts as starting for a missing transcript or identity', async () => {
  const { sessionStarting, STARTING_WINDOW_MS } = await import('../web/chat-access.js');
  const now = Date.parse('2026-12-20T12:00:00Z');
  const young = { name: 's', state: 'running', started_at: new Date(now - 60000).toISOString() };
  for (const code of ['transcript_missing', 'transcript_unavailable', 'pi_identity_unverified']) assert.equal(sessionStarting(code, young, now), true, code);
  assert.equal(sessionStarting('source_error', young, now), false);
  assert.equal(sessionStarting('transcript_missing', { ...young, started_at: new Date(now - STARTING_WINDOW_MS).toISOString() }, now), false, 'at 10 minutes');
  assert.equal(sessionStarting('transcript_missing', { ...young, state: 'ended' }, now), false);
  assert.equal(sessionStarting('transcript_missing', { name: 's', state: 'running' }, now), false, 'no start time');
  assert.equal(sessionStarting('transcript_missing', null, now), false);
});

const leadName = 'nogg-lead-spec-x';
const leadList = (startedAt) => ({ status: 200, body: { data: { groups: { execution: [{ name: leadName, role: 'lead', agent: 'claude', state: 'running', started_at: startedAt }] } } } });
const leadSnapshot = { ...chatSnapshot, identity: { session: leadName, agent: 'claude', role: 'lead', conversation: 'c-2' } };

test('TASK-HS3-003: a Claude session with no transcript yet shows "Sitzung startet", retries and opens its composer', async () => {
  const retries = fakeRetries();
  let reads = 0;
  const run = await renderChat(leadName, (path) => {
    if (path === '/api/v1/sessions') return leadList(new Date(Date.now() - 30000).toISOString());
    if (!path.startsWith('/api/v1/chat/')) return chatError(404, 'unknown');
    reads += 1;
    return reads <= 2 ? chatError(503, 'transcript_missing') : chatOk(leadSnapshot);
  });
  try {
    assert.deepEqual(run.states(), ['starting']);
    assert.match(textOf(run.container), /Sitzung startet …/);
    assert.equal(findAll(run.container, hasCls('chat-reply-not-running')).length, 1, 'the composer is inactive with the reason');
    await retries.fire(run.settle);
    assert.deepEqual(run.states(), ['starting'], 'still starting, no error notice');
    await retries.fire(run.settle);
    assert.deepEqual(run.states(), [], 'the first good read clears the line');
    assert.doesNotMatch(textOf(run.container), /Sitzung startet/);
    assert.equal(findAll(run.container, hasCls('chat-reply-not-running')).length, 0);
    assert.ok(findAll(run.container, (n) => hasCls('chat-reply-text')(n) && !n.hasAttribute('disabled')).length > 0, 'the composer opens');
    assert.equal(run.calls.filter((p) => p === '/api/v1/sessions').length, 1, 'one list read decides the age');
  } finally { run.restore(); retries.restore(); }
});

test('TASK-HS3-003: a Pi session whose header is unfinished waits as well', async () => {
  const retries = fakeRetries();
  const run = await renderChat(leadName, (path) => (path === '/api/v1/sessions'
    ? leadList(new Date(Date.now() - 5000).toISOString()) : chatError(503, 'pi_identity_unverified')));
  try {
    assert.deepEqual(run.states(), ['starting']);
    assert.equal(retries.pending, 1);
  } finally { run.restore(); retries.restore(); }
});

test('TASK-HS3-003: at 10 minutes the old notice applies', async () => {
  const retries = fakeRetries();
  const run = await renderChat(leadName, (path) => (path === '/api/v1/sessions'
    ? leadList(new Date(Date.now() - 10 * 60 * 1000).toISOString()) : chatError(503, 'transcript_missing')));
  try {
    assert.deepEqual(run.states(), ['none']);
    assert.doesNotMatch(textOf(run.container), /Sitzung startet/);
  } finally { run.restore(); retries.restore(); }
});

test('TASK-HS3-008: a session started here is unread from its first reply; others keep the first-seen rule', async () => {
  const { unreadConversations } = await import('../web/chat-unread.js');
  const { chatSeenKey, rememberStartedHere, readStartedHere, STARTED_CAP } = await import('../web/chat-read-state.js');
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  const id = (session) => ({ session, agent: 'pi', role: 'planning', conversation: 'conv-' + session });
  const mine = id('nogg-planning-console-1');
  const foreign = id('nogg-planning-console-2');
  assert.equal(rememberStartedHere(storage, mine.session), true);

  // The reply is already there when the unread read first lists the session: it marks.
  assert.deepEqual([...unreadConversations([{ identity: mine, newest: 0, unknown: false }], storage)], [],
    'no agent message yet, nothing to mark');
  assert.deepEqual([...unreadConversations([{ identity: mine, newest: 420, unknown: false },
    { identity: foreign, newest: 700, unknown: false }], storage)], [mine.session]);
  assert.equal(values.has(chatSeenKey(mine)), false, 'no baseline swallows the first reply');
  assert.equal(values.get(chatSeenKey(foreign)), '700', 'a foreign session keeps the first-seen baseline');
  // Once read, the stored cursor rules as for any other conversation.
  writeChatCursor(storage, mine, 420);
  assert.deepEqual([...unreadConversations([{ identity: mine, newest: 420, unknown: false }], storage)], []);

  // Storage off: nothing remembered, nothing thrown, and the first-seen rule is the fallback.
  const off = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(rememberStartedHere(off, 'x'), false);
  assert.equal(rememberStartedHere(null, 'x'), false);
  assert.deepEqual(readStartedHere(off), []);
  assert.deepEqual([...unreadConversations([{ identity: mine, newest: 420, unknown: false }], off)], []);

  // At most 20 names, newest last; a repeat moves to the end; only names are stored.
  for (let n = 0; n < 25; n += 1) rememberStartedHere(storage, 's' + n);
  rememberStartedHere(storage, 's10');
  const kept = readStartedHere(storage);
  assert.equal(STARTED_CAP, 20);
  assert.equal(kept.length, 20);
  assert.equal(kept.at(-1), 's10');
  assert.equal(kept.includes(mine.session), false, 'the oldest name drops out');
  assert.ok(kept.every((name) => /^s\d+$/.test(name)));
});

test('TASK-HS3-010: an unverified send hands a resend that posts once with the first attempt\'s key', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const posts = [];
  let keys = 0;
  let resend = null;
  let answer = 'unverified';
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c-1' }, deps: {
    randomUUID: () => `0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4${++keys}`,
    fetch: async (path, init) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posts.push(JSON.parse(init.body));
      return { status: 200, json: async () => ({ result: answer }) };
    },
    onPending: () => 'p1',
    onPendingSettle: (id, result, given) => { resend = given; },
  } });
  findAll(flow.node, (n) => n.tag === 'textarea')[0].value = 'Noch da?';
  await click(findAll(flow.node, hasCls('chat-reply-send'))[0]);
  assert.equal(posts.length, 1);
  assert.equal(typeof resend, 'function', 'the unverified entry keeps a resend');
  answer = 'queued';
  assert.equal(await resend(), 'queued');
  assert.equal(posts.length, 2, 'one tap, one post; nothing automatic');
  assert.deepEqual(posts[1], posts[0], 'the same body, the first attempt\'s idempotency key included');
  assert.equal(keys, 1, 'no new key is minted');
});

test('TASK-HS4-004: the open conversation title shows how many others hold unread agent messages', async () => {
  const { createChatUnread } = await import('../web/chat-unread.js');
  const { attachOthersUnread } = await import('../web/views/chat.js');
  const { el } = await import('../web/dom.js');
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  const id = (session, role) => ({ session, agent: 'claude', role, conversation: 'conv-' + session });
  const orch = id('nogg-orchestrator-x', 'orchestrator');
  const lead = id('lead-a', 'lead');
  writeChatCursor(storage, orch, 10);
  writeChatCursor(storage, lead, 20);
  let conversations = [{ identity: orch, newest: 12, unknown: false }, { identity: lead, newest: 20, unknown: false }];
  const marks = createChatUnread({ read: async () => ({ body: { data: { conversations } } }),
    storage: () => storage, isVisible: () => true, timers: { setTimeout: () => 1, clearTimeout: () => {} } });
  await marks.refresh();
  const button = el('button', { type: 'button', class: 'chat-title', 'aria-label': 'Gespräch wechseln: Orchestrator' },
    el('span', { class: 'chat-agent-name' }, 'Orchestrator'));
  const mark = attachOthersUnread(button, marks, 'nogg-orchestrator-x');
  const badge = () => findAll(button, (n) => String(n.className) === 'chat-title-others')[0];
  // Only the open conversation is unread: it never counts itself, and nothing shows.
  assert.equal(marks.count(), 1);
  assert.equal(mark.count(), 0);
  assert.equal(badge().getAttribute('hidden'), '');
  assert.equal(button.getAttribute('aria-label'), 'Gespräch wechseln: Orchestrator');
  // A Lead writes: the mark shows 1 and the accessible name says it.
  conversations = [{ identity: orch, newest: 12, unknown: false }, { identity: lead, newest: 25, unknown: false }];
  await marks.refresh();
  assert.equal(mark.count(), 1);
  assert.equal(badge().getAttribute('hidden'), null);
  assert.equal(textOf(badge()), '1');
  assert.equal(button.getAttribute('aria-label'), 'Gespräch wechseln: Orchestrator, 1 weitere ungelesen');
  mark.setLabel('Gespräch wechseln: Orchestrator · Claude');
  assert.equal(button.getAttribute('aria-label'), 'Gespräch wechseln: Orchestrator · Claude, 1 weitere ungelesen');
  // Reading the Lead conversation to its end clears it at once.
  writeChatCursor(storage, lead, 25);
  assert.equal(mark.count(), 0);
  assert.equal(badge().getAttribute('hidden'), '');
  assert.equal(button.getAttribute('aria-label'), 'Gespräch wechseln: Orchestrator · Claude');
  mark.stop();
  marks.stop();
});

// --- TASK-HS5-001: the newest message stays reachable however far the reader paged ---------------

/** The cursors between the older boundary and the newest known one that are neither loaded nor inside a gap. */
function unaccounted(panel, newest) {
  const loaded = new Set(panel.messages.map((m) => m.cursor));
  const holes = [];
  for (let at = (panel.older ?? 0) + 10; at <= newest; at += 10) {
    if (!loaded.has(at) && !panel.gaps.some((gap) => gap.after < at && at <= gap.before)) holes.push(at);
  }
  return holes;
}

test('TASK-HS5-001: paging far up then a live message leaves one missing range to the newest, filled without a hole', async () => {
  const source = fakeTranscript(3000);
  const panel = createChatPanel({ identity: source.identity, readCursor: null, loadPage: async (before) => source.page(before) });
  panel.apply(source.snapshot());
  for (let i = 0; i < 20; i += 1) assert.equal(await panel.loadOlder(), true);
  const before = source.all.at(-1).cursor;
  source.add(1);
  panel.apply(source.events(panel.requestCursor));
  const gaps = panel.gaps;
  assert.equal(gaps.length, 1, 'one missing range');
  assert.equal(gaps[0].after, panel.messages.filter((m) => m.cursor < gaps[0].before).at(-1).cursor);
  assert.equal(gaps[0].before, before, 'it runs to the newest message before the live one');
  assert.equal(findAll(panel.node, hasCls('chat-gap')).length, 1);
  assert.deepEqual(unaccounted(panel, source.all.at(-1).cursor), []);
  while (panel.gaps.length) {
    assert.equal(await panel.fillGap(panel.gaps[0]), true);
    assert.deepEqual(unaccounted(panel, source.all.at(-1).cursor), [], 'every fill leaves no position unaccounted for');
  }
  assert.equal(panel.messages.at(-1).cursor, source.all.at(-1).cursor);
});

test('TASK-HS5-001: Zur neuesten Nachricht after deep paging reads the latest snapshot; the read cursor stays', async () => {
  const source = fakeTranscript(3000);
  const latestReads = [];
  const reads = [];
  const panel = createChatPanel({ identity: source.identity, readCursor: 15000, onRead: (cursor) => reads.push(cursor),
    loadPage: async (before) => source.page(before), loadLatest: async () => { latestReads.push(1); return source.snapshot(); } });
  panel.apply(source.snapshot());
  for (let i = 0; i < 20; i += 1) await panel.loadOlder();
  const cursor = panel.cursor;
  const lastLoaded = panel.messages.at(-1).cursor;
  assert.ok(lastLoaded < source.all.at(-1).cursor);
  assert.equal(await panel.jumpLatest(), true);
  assert.equal(latestReads.length, 1);
  assert.equal(panel.messages.at(-1).cursor, source.all.at(-1).cursor, 'the newest message is shown at the end');
  assert.equal(panel.cursor, cursor, 'the read cursor is unchanged');
  assert.equal(reads.at(-1) ?? cursor, cursor);
  assert.deepEqual(unaccounted(panel, source.all.at(-1).cursor), [], 'the range between stays marked missing');
  assert.ok(panel.gaps.some((gap) => gap.after === lastLoaded || gap.after < lastLoaded + 10));
});

test('TASK-HS5-001: a failed latest read keeps the loaded messages and shows the history error with its retry', async () => {
  const source = fakeTranscript(3000);
  const panel = createChatPanel({ identity: source.identity, readCursor: null, loadPage: async (before) => source.page(before),
    loadLatest: async () => { throw new Error('cannot read'); } });
  panel.apply(source.snapshot());
  for (let i = 0; i < 20; i += 1) await panel.loadOlder();
  const kept = panel.messages.map((m) => m.cursor);
  const gaps = panel.gaps;
  assert.equal(await panel.jumpLatest(), false);
  assert.deepEqual(panel.messages.map((m) => m.cursor), kept);
  assert.deepEqual(panel.gaps, gaps);
  assert.ok(textOf(panel.node).includes('cannot read'), 'the history error is shown');
  assert.equal(findAll(panel.node, hasCls('chat-gap')).length, 1, 'its retry stays');
});

test('TASK-HS5-001: in a short conversation Zur neuesten Nachricht moves to the end and reads nothing', async () => {
  const source = fakeTranscript(30);
  let latestReads = 0;
  const panel = createChatPanel({ identity: source.identity, readCursor: null, loadPage: async (before) => source.page(before),
    loadLatest: async () => { latestReads += 1; return source.snapshot(); } });
  panel.apply(source.snapshot());
  assert.equal(await panel.jumpLatest(), true);
  assert.equal(latestReads, 0);
  assert.equal(panel.messages.at(-1).cursor, source.all.at(-1).cursor);
});

// --- TASK-HS6-005: a stalled read ends instead of freezing the chat ---------------------------

/** Fake timers: `fire()` runs every pending timeout once, as if 25 s had passed. */
function fakeTimers() {
  const pending = new Map();
  let next = 0;
  return { pending,
    setTimeout: (fn, ms) => { next += 1; pending.set(next, { fn, ms }); return next; },
    clearTimeout: (id) => { pending.delete(id); },
    fire: () => { for (const [id, { fn }] of [...pending]) { pending.delete(id); fn(); } } };
}

test('TASK-HS6-005: a hung chat read ends after 25 s with an abort, and a later read answers', async () => {
  const { getJson } = await import('../web/views/chat.js');
  const timers = fakeTimers();
  const old = globalThis.fetch;
  let signal = null;
  let hang = true;
  globalThis.fetch = async (path, init) => {
    signal = init.signal;
    if (hang) return new Promise(() => {});
    return { ok: true, status: 200, json: async () => ({ data: { cursor: 1 } }) };
  };
  try {
    const read = getJson('/api/v1/chat/x', { timers });
    assert.deepEqual([...timers.pending.values()].map((t) => t.ms), [25_000]);
    timers.fire();
    await assert.rejects(read, /timeout/, 'the caller sees an offline read and releases its lock');
    assert.equal(signal.aborted, true, 'the request itself is aborted');
    hang = false;
    assert.deepEqual(await getJson('/api/v1/chat/x', { timers }), { data: { cursor: 1 } });
    assert.equal(timers.pending.size, 0, 'an answered read leaves no timer behind');
  } finally { globalThis.fetch = old; }
});

test('TASK-HS6-005: a Lead chat polls and gets its composer while the sessions read hangs', async () => {
  const lead = { session: 'sf-lead-a', agent: 'pi', role: 'lead', conversation: 'p-1' };
  const run = await renderChat('sf-lead-a', (path) => {
    if (path === '/api/v1/sessions') return new Promise(() => {});
    if (path.includes('/events?')) return chatOk({ reset: false, identity: lead, messages: [], cursor: 5, floor: 0 });
    return chatOk({ ...chatSnapshot, identity: lead });
  });
  try {
    assert.equal(findAll(run.container, hasCls('chat-reply-send')).length, 1, 'the composer is drawn without the sessions list');
    run.visible();
    await run.settle();
    assert.ok(run.calls.some((path) => path.includes('/events?cursor=5')), 'polling started without the sessions list');
  } finally { run.restore(); }
});

// --- TASK-HS6-006: a recovery beyond the retention bound keeps the dropped range -----------------

test('TASK-HS6-006: a 22000-unit gap recovered past the bound keeps the dropped range; nothing unseen is marked read', async () => {
  const source = fakeTranscript(30);
  const reads = [];
  const panel = createChatPanel({ identity: source.identity, readCursor: null, isPhone: () => true,
    onRead: (cursor) => reads.push(cursor), loadPage: async (before) => source.page(before) });
  panel.apply(source.snapshot());
  const seen = panel.requestCursor;
  source.add(2200);
  panel.apply(source.events(seen));
  assert.equal(panel.gaps[0].after, seen);
  assert.ok(panel.gaps[0].before - seen >= 20000, 'a gap of about 22000 cursor units');
  for (let round = 0; round < 4; round += 1) {
    assert.equal(await panel.recover(), false, 'the rest stays a marked gap');
    assert.ok(panel.messages.length <= 1000, 'memory stays bounded');
    assert.ok(panel.gaps.some((gap) => gap.after <= seen && gap.before > seen), 'the dropped oldest range stays a gap');
    panel.markRead();
    assert.equal(panel.cursor, seen, 'the read cursor never passes the start of the dropped range');
  }
  assert.ok(reads.every((cursor) => cursor <= seen), 'no unseen message is marked read');
});

test('TASK-HS6-006: the bound drops the oldest messages into a gap that holds the read limit', () => {
  const history = createChatHistory({ max: 3 });
  history.snapshot({ messages: [{ cursor: 10, sender: 'agent', text: 'a' }], cursor: 10, older: null });
  history.resume({ gap: true, older: 60, messages: [{ cursor: 70, sender: 'agent', text: 'g' }], cursor: 70 });
  history.page(history.gaps[0], { page: true, older: 20, messages: [30, 40, 50, 60].map((cursor) => ({ cursor, sender: 'agent', text: String(cursor) })) });
  assert.deepEqual(history.messages.map((m) => m.cursor), [50, 60, 70]);
  assert.deepEqual(history.gaps, [{ after: 10, before: 40 }], 'the unseen 20..40 range is still missing');
  assert.equal(history.readLimit(10), 10);
  assert.equal(history.older, 40);
  assert.equal(history.readLimit(45), Infinity, 'a reader past the dropped range is not held');
});

// --- TASK-HS6-007: a read keeps the top visible message at its offset ------------------------------

/** The first message the fake layout shows in the pane and its offset from the pane's top. */
function topVisible(panel) {
  for (const item of panel.pane.children[0].children) {
    if (item.getAttribute('data-message-cursor') === null) continue;
    const r = item.getBoundingClientRect();
    if (r.bottom > 1) return { at: Number(item.getAttribute('data-message-cursor')), offset: r.top };
  }
  return null;
}

test('TASK-HS6-007: an older read with a live message arriving meanwhile keeps the top visible message at its offset', async () => {
  const source = fakeTranscript(300);
  let release;
  const panel = createChatPanel({ identity: source.identity, readCursor: null, isPhone: () => false,
    loadPage: (before) => new Promise((resolve) => { release = () => resolve(source.page(before)); }) });
  panel.apply(source.snapshot());
  const restore = cpxLayout(panel);
  try {
    readerScroll(panel.pane, 1530);
    const anchor = topVisible(panel);
    const older = panel.loadOlder();
    source.add(1);
    panel.apply(source.events(panel.requestCursor));
    release();
    await older;
    assert.equal(panel.pinned, false);
    assert.deepEqual(topVisible(panel), anchor);
  } finally { restore(); }
});

test('TASK-HS6-007: a gap read above the reader keeps the top visible message at its offset', async () => {
  const source = fakeTranscript(3000);
  const panel = createChatPanel({ identity: source.identity, readCursor: null, isPhone: () => false,
    loadPage: async (before) => source.page(before) });
  panel.apply(source.snapshot());
  for (let i = 0; i < 20; i += 1) await panel.loadOlder();
  source.add(3);
  panel.apply(source.events(panel.requestCursor));
  const restore = cpxLayout(panel);
  try {
    readerScroll(panel.pane, panel.pane.scrollHeight - 400 - 230);
    const anchor = topVisible(panel);
    assert.equal(await panel.fillGap(panel.gaps[0]), true);
    assert.deepEqual(topVisible(panel), anchor);
  } finally { restore(); }
});

test('TASK-HS6-007: past 1000 held messages an older read keeps the top visible message at its offset', async () => {
  const source = fakeTranscript(3000);
  const panel = createChatPanel({ identity: source.identity, readCursor: null, isPhone: () => false,
    loadPage: async (before) => source.page(before) });
  panel.apply(source.snapshot());
  for (let i = 0; i < 18; i += 1) await panel.loadOlder();
  const restore = cpxLayout(panel);
  try {
    readerScroll(panel.pane, 5050);
    const anchor = topVisible(panel);
    assert.equal(await panel.loadOlder(), true);
    assert.equal(await panel.loadOlder(), true);
    assert.ok(panel.messages.length <= 1000);
    assert.deepEqual(topVisible(panel), anchor);
  } finally { restore(); }
});

test('TASK-HS6-007: a pinned reader stays pinned at the end through an older read', async () => {
  const source = fakeTranscript(300);
  const panel = createChatPanel({ identity: source.identity, readCursor: null, isPhone: () => false,
    loadPage: async (before) => source.page(before) });
  panel.apply(source.snapshot());
  const restore = cpxLayout(panel);
  try {
    panel.pane.scrollTop = panel.pane.scrollHeight - 400;
    assert.equal(await panel.loadOlder(), true);
    assert.equal(panel.pinned, true);
    assert.equal(panel.pane.scrollTop, panel.pane.scrollHeight - 400);
  } finally { restore(); }
});

// TASK-HS6-008 (console-chat-hub-stage-6 Decision 8): the first open starts from the baseline, and the
// switcher re-reads the session list itself after 15 s and on retry.
test('TASK-HS6-008: a never-opened conversation opens at its first-seen baseline', async () => {
  const { openingReadCursor, chatSeenKey, STARTED_KEY } = await import('../web/chat-read-state.js');
  const memory = () => { const map = new Map(); return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) }; };
  const identity = { session: 'lead-a', agent: 'claude', conversation: 'c1' };
  const seenOnly = memory();
  seenOnly.setItem(chatSeenKey(identity), '30');
  assert.equal(openingReadCursor(seenOnly, identity), 30, 'baseline 30: messages up to 80 lie below the divider');
  const panel = createChatPanel({ identity, readCursor: openingReadCursor(seenOnly, identity) });
  assert.ok(panel, 'the panel takes the baseline as its read cursor');
  assert.equal(openingReadCursor(memory(), identity), null, 'no baseline: nothing assumed');
  const started = memory();
  started.setItem(STARTED_KEY, JSON.stringify(['lead-a']));
  assert.equal(openingReadCursor(started, identity), 0, 'started here: from 0');
  started.setItem(chatCursorKey(identity), '55');
  assert.equal(openingReadCursor(started, identity), 55, 'a stored cursor wins');
});

test('TASK-HS6-008: the switcher re-reads the sessions after 16 s and on retry, not the page read', async () => {
  const { createChatSwitcher, switcherSessions } = await import('../web/chat-switcher.js');
  let shared = 0; let fresh = 0; let clock = 0;
  const reader = switcherSessions(() => { shared += 1; return Promise.resolve({ groups: {} }); },
    () => { fresh += 1; return Promise.resolve({ groups: {} }); });
  const switcher = createChatSwitcher({ current: 'x', sessions: reader, navigate: () => {}, now: () => clock });
  await switcher.ready;
  assert.deepEqual([shared, fresh], [1, 0]);
  clock = 5000; await switcher.show();
  assert.deepEqual([shared, fresh], [1, 0], 'young list: no read');
  clock = 21000; await switcher.show();
  assert.deepEqual([shared, fresh], [1, 1], 'after 16 s: its own read');
  await switcher.retry();
  assert.deepEqual([shared, fresh], [1, 2], 'Erneut versuchen reads again');
});

test('TASK-HS6-009: three grouped unread agent rows each carry the named unread mark', () => {
  const identity = { session: 's', agent: 'pi', conversation: 'c' };
  const panel = createChatPanel({ identity, readCursor: 5, clock });
  const messages = [10, 20, 30].map((cursor) => ({ cursor, sender: 'agent', text: 'm' + cursor, time: STAMP }));
  panel.apply({ identity, first: messages[0], latest: messages[2], messages, cursor: 30, floor: 10 });
  const items = bubbles(panel.pane);
  assert.deepEqual(items.map((n) => n.className.includes('is-grouped')), [false, true, true], 'the burst is grouped');
  for (const item of items) {
    assert.ok(item.className.includes('is-unread'));
    const marks = findAll(item, hasCls('chat-unread-dot'));
    assert.equal(marks.length, 1, 'each row has its own mark');
    assert.equal(marks[0].getAttribute('role'), 'img');
    assert.ok(marks[0].getAttribute('aria-label'), 'the mark has an accessible name');
  }
});

// TASK-SNC-005 (console-simple-new-chat Decision 4): a pending start is the first entry of the list at once.
const snc5Store = () => {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
};
function snc5Starts(store = snc5Store()) {
  const box = { release: null, runs: 0 };
  let n = 0;
  return { box, make: async () => {
    const { createChatStarts } = await import('../web/chat-starts.js');
    box.starts = createChatStarts({ storage: () => store, randomUUID: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
      run: () => { box.runs += 1; return new Promise((r) => { box.release = r; }); } });
    return box;
  } };
}

test('TASK-SNC-005: a pending start is the first entry at once, marked "wird gestartet"', async () => {
  const { createChatSwitcher } = await import('../web/chat-switcher.js');
  const box = await snc5Starts().make();
  const switcher = createChatSwitcher({ current: 'plan-a', sessions: async () => ({ groups: ccuGroups }), navigate: () => {}, pending: box.starts });
  await switcher.ready;
  const started = box.starts.submit({ agent: 'claude', tier: 'standard', text: 'Wie bauen wir den Export?\nmit CSV' });
  const entries = sheetEntries(switcher.node);
  assert.deepEqual(entries.chats[0], ['', 'Wie bauen wir den Export? · wird gestartet'], 'the new chat leads, before the start returns');
  box.release({ state: 'refused', code: 'cap_reached' });
  await started;
  assert.deepEqual(sheetEntries(switcher.node).chats[0], ['', 'Wie bauen wir den Export? · nicht gestartet'], 'the refusal mark');
});

test('TASK-SNC-005: the listed session replaces the pending entry, matched by the returned name', async () => {
  const { createChatSwitcher } = await import('../web/chat-switcher.js');
  const box = await snc5Starts().make();
  let groups = { orchestrator: [], execution: [] };
  const switcher = createChatSwitcher({ current: 'x', sessions: async () => ({ groups }), navigate: () => {}, pending: box.starts });
  await switcher.ready;
  const started = box.starts.submit({ agent: 'pi', tier: 'standard', text: 'Ein Thema' });
  box.release({ state: 'done', result: { session: 'plan-a' } });
  await started;
  assert.deepEqual(sheetEntries(switcher.node).chats, [['#/chat/plan-a', 'Ein Thema · wird gestartet'], ['#/chat/x', 'x · Sitzung · Claude']], 'started, not listed yet');
  groups = ccuGroups;
  await switcher.retry();
  const entries = sheetEntries(switcher.node);
  assert.ok(!entries.chats.some(([, label]) => label.endsWith('wird gestartet')), 'the pending entry is gone');
  assert.deepEqual(Object.values(entries).flat().filter(([href]) => href === '#/chat/plan-a').length, 1, 'one entry shows it');
  assert.deepEqual(box.starts.list(), [], 'the start is done once listed');
});

test('TASK-SNC-005: a start of another tab is not shown', async () => {
  const { createChatSwitcher } = await import('../web/chat-switcher.js');
  const one = await snc5Starts().make();
  const other = await snc5Starts().make();
  one.starts.submit({ agent: 'claude', tier: 'standard', text: 'Nur hier' });
  const switcher = createChatSwitcher({ current: 'plan-a', sessions: async () => ({ groups: ccuGroups }), navigate: () => {}, pending: other.starts });
  await switcher.ready;
  assert.ok(!sheetEntries(switcher.node).chats.some(([href]) => href === ''));
  assert.doesNotMatch(textOf(switcher.node), /Nur hier/);
});

// --- TASK-CS2-008: a failed first read shows one notice; a missing transcript links back to the list --
test('TASK-CS2-008: a failed first read shows one notice, and a missing transcript offers the way back', async () => {
  const broken = await renderChat('nogg-orchestrator-x', () => chatError(500, 'internal'));
  try {
    await broken.settle();
    assert.deepEqual(broken.states(), ['unavailable']);
    assert.equal(textOf(broken.container).split(message('chat.unavailable')).length - 1, 2, 'the notice title and the composer reason, no second card');
    assert.equal(findAll(broken.container, (n) => n.attributes?.href === '#/chat' && hasCls('chat-state-list')(n)).length, 0);
  } finally { broken.restore(); }
  const missing = await renderChat('nogg-orchestrator-x', () => chatError(404, 'unknown_session'));
  try {
    await missing.settle();
    assert.deepEqual(missing.states(), ['none']);
    const back = findAll(missing.container, hasCls('chat-state-list'));
    assert.equal(back.length, 1, 'one way back to the list');
    assert.equal(back[0].getAttribute?.('href') ?? back[0].attributes?.href, '#/chat');
    assert.doesNotMatch(textOf(missing.container), /startet keine Sitzung/);
  } finally { missing.restore(); }
});

test('TASK-CS2-009: a wide pane marks the newest seen message read with no tap', () => {
  const reads = [];
  const panel = createChatPanel({ identity: chatIdentity, readCursor: 2, isPhone: () => false, onRead: (c) => reads.push(c) });
  const restore = cpxLayout(panel);
  try {
    panel.apply({ identity: chatIdentity, first: ccl(1, 'm1'), latest: ccl(3, 'm3'), messages: cpxMessages(1, 3), cursor: 3, floor: 1, truncated: false });
    cpxScroll(panel, panel.pane.scrollTop);
    assert.equal(panel.cursor, 3, 'the newest message is read once seen');
    assert.equal(reads.at(-1), 3, 'reported read without a tap');
  } finally { restore(); }
});

test('TASK-CS2-009: Ctrl or Cmd plus Enter sends once with the Senden body and key; Enter alone sends nothing', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const press = (flow, event) => {
    const field = findAll(flow.node, (n) => n.tag === 'textarea')[0];
    for (const l of field.listeners.keydown ?? []) l({ preventDefault() {}, ...event });
  };
  const typed = (flow, value) => {
    const field = findAll(flow.node, (n) => n.tag === 'textarea')[0];
    field.value = value;
    for (const l of field.listeners.input ?? []) l({});
  };
  const viaKey = ccu6Deps();
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'codex', conversation: 'c' }, deps: { ...viaKey.deps, hoverPointer: () => true } });
  typed(flow, 'Hallo');
  press(flow, { key: 'Enter' });
  press(flow, { key: 'Enter', shiftKey: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(viaKey.posts.length, 0, 'Enter is a new line');
  press(flow, { key: 'Enter', ctrlKey: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(viaKey.posts.length, 1, 'one send');
  const viaTap = ccu6Deps();
  const tap = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'codex', conversation: 'c' }, deps: { ...viaTap.deps, hoverPointer: () => true } });
  typed(tap, 'Hallo');
  await click(findAll(tap.node, hasCls('chat-reply-send'))[0]);
  assert.deepEqual(viaKey.posts, viaTap.posts, 'same body and key as Senden');
  const mac = ccu6Deps();
  const cmd = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'codex', conversation: 'c' }, deps: { ...mac.deps, hoverPointer: () => true } });
  typed(cmd, 'Hallo');
  press(cmd, { key: 'Enter', metaKey: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(mac.posts.length, 1, 'Cmd+Enter sends too');
});

test('TASK-CS2-009: without a hover pointer Ctrl+Enter sends nothing', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const { posts, deps } = ccu6Deps();
  const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'codex', conversation: 'c' }, deps: { ...deps, hoverPointer: () => false } });
  const field = findAll(flow.node, (n) => n.tag === 'textarea')[0];
  field.value = 'Hallo';
  for (const l of field.listeners.input ?? []) l({});
  for (const l of field.listeners.keydown ?? []) l({ key: 'Enter', ctrlKey: true, preventDefault() {} });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(posts.length, 0);
});

test('TASK-CS2-009: "Ältere Nachrichten laden" shows only after a failed automatic load', async () => {
  const source = fakeTranscript(150);
  let fail = true;
  const panel = createChatPanel({ identity: source.identity, readCursor: null,
    loadPage: async (before) => { if (fail) throw new Error('offline'); return source.page(before); } });
  panel.apply(source.snapshot());
  assert.equal(findAll(panel.node, hasCls('chat-history-older')).length, 0, 'none before a failure');
  readerScroll(panel.pane, 500);
  readerScroll(panel.pane, 0);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(findAll(panel.node, hasCls('chat-history-older')).length, 1, 'the button after a failed automatic load');
  fail = false;
  assert.equal(await panel.loadOlder(), true);
  assert.equal(findAll(panel.node, hasCls('chat-history-older')).length, 0, 'gone again after a good read');
});

// TASK-CS2-010 (D9): a dictation is never lost.
test('TASK-CS2-010: Senden during a recording puts the words in the field and posts nothing; a refusal keeps the draft', async () => {
  const { createReplyFlow } = await import('../web/chat-reply.js');
  const media = { async start() { return { async stop() { return new Int16Array([1, 2]); }, cancel() {} }; } };
  const run = async (answer, typed) => {
    const posts = [];
    const deps = { confirm: () => true, randomUUID: () => 'x', media, fetch: async (path, init) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      if (path === '/api/v1/planner/chat-voice/status') return { status: 200, json: async () => ({ local: { available: true }, cloud: { available: false } }) };
      posts.push(path);
      return { status: answer[0], json: async () => answer[1] };
    } };
    const flow = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'c' }, deps });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const field = () => findAll(flow.node, hasCls('chat-reply-text'))[0];
    field().value = typed;
    for (const l of field().listeners.input ?? []) l({});
    await click(findAll(flow.node, hasCls('chat-voice-start'))[0]);
    const send = findAll(flow.node, hasCls('chat-reply-send'))[0];
    assert.equal(send.getAttribute('disabled'), null, 'Senden is tappable while recording, even with an empty field');
    await click(send);
    return { flow, posts, draft: () => field().value };
  };
  const ok = await run([200, { text: 'gesprochen' }], '');
  assert.equal(ok.draft(), 'gesprochen', 'the words are in the field');
  assert.deepEqual(ok.posts, ['/api/v1/planner/chat-voice/dictate'], 'nothing is sent from that tap');
  assert.equal(findAll(ok.flow.node, hasCls('chat-voice-start')).length, 1, 'the recording has stopped');
  const refused = await run([422, { error: { code: 'nothing_recognized' } }], 'Entwurf');
  assert.equal(refused.draft(), 'Entwurf', 'a refused recognition keeps the draft');
  assert.deepEqual(refused.posts, ['/api/v1/planner/chat-voice/dictate'], 'and sends nothing');
});
