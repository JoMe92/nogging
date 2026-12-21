// TASK-CERCHAT-002: a restarted Console never leaves an open or reloaded page on an older build.
// Small: the worker answers shell files from the server first and from its one build's cache only
// offline; a page stamped by a new build loads its scripts under that build's prefix, which no
// older worker ever listed. Medium: two real servers, one per build, and a controlled worker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { CONSOLE_DIR, send } from './helpers/root.js';
import { loadAssets } from '../server/assets.js';
import { stampBuild } from '../server/build-info.js';
import { assetPath, scopedPath, shellList } from '../server/offline-shell.js';
import { createConsoleServer } from '../server/server.js';

const ORIGIN = 'http://127.0.0.1:8080';
/** A second build: the same files, one script changed. */
function builds() {
  const one = loadAssets(join(CONSOLE_DIR, 'web'));
  const two = loadAssets(join(CONSOLE_DIR, 'web'));
  const app = two.get('/app.js');
  two.set('/app.js', { ...app, body: Buffer.concat([app.body, Buffer.from('\n// build two\n')]) });
  return { one, two, a: stampBuild(one).id, b: stampBuild(two).id };
}

/** The scripts and styles a served page loads. */
const pageRefs = (assets) => [...assets.get('/index.html').body.toString('utf8')
  .matchAll(/<(?:script type="module" src|link rel="stylesheet" href)="([^"]+)"/g)].map((m) => m[1]);

/**
 * A stamped worker in a sandbox. `network(url)` answers a fetch or throws offline; `legacy` runs
 * the worker as it shipped before this task: shell files cache-first.
 */
function worker(assets, network, { legacy = false } = {}) {
  let source = assets.get('/sw.js').body.toString('utf8');
  if (legacy) {
    source = source.replace(/event\.respondWith\(fetch\(request, \{ cache: 'no-cache' \}\)[\s\S]*?\)\)\)\);/,
      "event.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then((hit) => hit || fetch(request)));");
    assert.ok(source.includes('hit || fetch(request)'), 'the legacy worker is cache-first');
  }
  const store = new Map();
  const caches = {
    open: async (name) => {
      if (!store.has(name)) store.set(name, new Map());
      const cache = store.get(name);
      return { addAll: async (urls) => { for (const url of urls) cache.set(url, `${name} ${url}`); } };
    },
    keys: async () => [...store.keys()],
    delete: async (name) => store.delete(name),
    match: async (url, { cacheName }) => store.get(cacheName)?.get(url),
  };
  const listeners = {};
  const fetched = [];
  const self = { location: { origin: ORIGIN }, addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: async () => {}, clients: { claim: async () => {} } };
  runInNewContext(source, { self, caches, URL, Promise, TypeError,
    fetch: async (request, init) => { fetched.push([request.url ?? request, init]); return network(request.url ?? request); } });
  const fire = async (type, extra = {}) => {
    let waited = null;
    let answered;
    listeners[type]({ ...extra, waitUntil: (p) => { waited = p; }, respondWith: (p) => { answered = p; } });
    await waited;
    return answered === undefined ? 'passed' : answered;
  };
  const get = (path, mode = 'cors') => fire('fetch', { request: { method: 'GET', mode, url: `${ORIGIN}${path}` } });
  return { store, fire, get, fetched };
}

const offline = async () => { throw new TypeError('offline'); };

test('a stamped page loads its scripts and styles under its build prefix, and only that build is served there', () => {
  const { one, two, a, b } = builds();
  assert.notEqual(a, b);
  const refs = pageRefs(two);
  assert.ok(refs.length > 10 && refs.every((url) => url.startsWith(`/b/${b}/`)), 'every script and style is scoped');
  assert.ok(refs.includes(scopedPath(b, '/app.js')) && refs.includes(scopedPath(b, '/css/shell.css')));
  assert.equal(assetPath(`/b/${b}/app.js`, two), '/app.js');
  assert.equal(assetPath(`/b/${a}/app.js`, two), null, 'an earlier build prefix is never answered with the current file');
  assert.equal(assetPath(`/b/${b}/index.html`, two), null, 'only scripts and styles are scoped');
  assert.equal(assetPath(`/b/${b}/sw.js`, two), null);
  assert.equal(assetPath(`/b/${b}/missing.js`, two), null);
  assert.equal(assetPath('/', two), '/index.html');
  assert.equal(assetPath('/app.js', one), '/app.js');
  assert.equal(assetPath('/api/v1/build', one), null);
  const list = shellList(two);
  assert.ok(list.includes(scopedPath(b, '/app.js')), 'the offline shell holds what the page loads');
  for (const url of list) assert.ok(!url.includes('/api') && !/login/i.test(url) && !url.endsWith('/sw.js'), url);
});

test('red first: a cache-first worker of the old build never sees the new page\'s scripts, so it cannot answer them', async () => {
  const { one, two, a, b } = builds();
  const old = worker(one, async (url) => `network ${url}`, { legacy: true });
  await old.fire('install');
  // A cache-first worker answers the paths of its own build from its cache.
  assert.match(await old.get(scopedPath(a, '/app.js')), new RegExp(`^nogging-shell-\\w+ /b/${a}/app\\.js$`));
  for (const url of pageRefs(two)) assert.equal(await old.get(url), 'passed', `${url} goes to the network`);
  assert.equal(await old.get('/', 'navigate'), `network ${ORIGIN}/`, 'the page itself is read from the server');
  assert.ok(!shellList(one).some((url) => url.startsWith(`/b/${b}/`)));
});

test('the worker\'s activate still deletes only its own shell caches', async () => {
  const { one, two, a } = builds();
  const older = worker(two, offline);
  await older.fire('install');
  const current = worker(one, offline);
  for (const [name, cache] of older.store) current.store.set(name, cache);
  current.store.set('nogging-pending', new Map([['/__nogging-pending', 'entry']]));
  current.store.set('someone-else', new Map());
  await current.fire('install');
  await current.fire('activate');
  assert.deepEqual([...current.store.keys()].sort(), ['nogging-pending', `nogging-shell-${a}`, 'someone-else'],
    'the earlier build goes; the pending target and foreign caches stay');
});

test('online, the worker answers a shell file from the server and past the HTTP cache', async () => {
  const { one, a } = builds();
  const current = worker(one, async (url) => `server ${url}`);
  await current.fire('install');
  assert.equal(await current.get(scopedPath(a, '/app.js')), `server ${ORIGIN}${scopedPath(a, '/app.js')}`);
  assert.equal(await current.get('/index.html'), `server ${ORIGIN}/index.html`, 'never this worker\'s older copy');
  assert.equal(current.fetched.at(-1)[1].cache, 'no-cache');
});

test('offline, the worker answers only from its own build, and stores no API, login or answer', async () => {
  const { one, a } = builds();
  const current = worker(one, offline);
  await current.fire('install');
  await current.fire('activate');
  const cache = `nogging-shell-${a}`;
  assert.deepEqual([...current.store.keys()], [cache]);
  assert.equal(await current.get('/', 'navigate'), `${cache} /index.html`);
  assert.equal(await current.get(scopedPath(a, '/app.js')), `${cache} ${scopedPath(a, '/app.js')}`);
  assert.equal(await current.get('/api/v1/build'), 'passed');
  assert.equal(await current.get('/api/v1/planner/chat/x'), 'passed');
  assert.equal(await current.get('/login.js'), 'passed');
  for (const url of current.store.get(cache).keys()) assert.ok(!url.startsWith('/api') && !/login/i.test(url), url);
  assert.equal(await current.get('/b/000000000000/app.js'), 'passed', 'another build\'s file is never answered from this cache');
});

test('medium: after a restart on a new build, the page an old worker passes through is consistently new', async () => {
  const { one, two, a, b } = builds();
  const session = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
  const first = createConsoleServer({ address: '127.0.0.1', port: 0, assets: one, sessionCheck: session });
  const bound = await first.listen();
  const read = async (port, path) => {
    const answer = await send({ port, path, headers: { host: `127.0.0.1:${port}` } });
    if (answer.status !== 200) throw new Error(`${path}: ${answer.status}`);
    return answer.body;
  };
  // The installed worker of build one, cache-first as it shipped, filled from the first server.
  let port = bound.port;
  const old = worker(one, async (url) => read(port, new URL(url).pathname), { legacy: true });
  await old.fire('install');
  await first.close();
  const second = createConsoleServer({ address: '127.0.0.1', port: 0, assets: two, sessionCheck: session });
  port = (await second.listen()).port;
  try {
    const page = await old.get('/', 'navigate');
    assert.match(page, new RegExp(`content="${b}"`), 'the page comes from the restarted server');
    const refs = [...page.matchAll(/src="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(refs.length > 10);
    for (const url of refs) {
      assert.equal(await old.get(url), 'passed', `${url}: the old worker does not answer it`);
      assert.equal(await read(port, url), two.get(url.slice(`/b/${b}`.length)).body.toString('utf8'), `${url} is build two`);
    }
    assert.match(await read(port, scopedPath(b, '/app.js')), /build two/);
    const stale = await send({ port, path: scopedPath(a, '/app.js'), headers: { host: `127.0.0.1:${port}` } });
    assert.equal(stale.status, 404, 'the earlier build is not served under its prefix');
    // The new worker, installed from the new server, answers from the server while it is up.
    const fresh = worker(two, async (url) => read(port, new URL(url).pathname));
    await fresh.fire('install');
    await fresh.fire('activate');
    assert.match(await fresh.get(scopedPath(b, '/app.js')), /build two/);
  } finally {
    await second.close();
  }
});

// ---- The open page: one safe tap to the new build -------------------------------------------------

import { findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { createBuildWatch, holdReload, reloadBlocked, serviceBuildOf } from '../web/build-refresh.js';
import { createReplyFlow } from '../web/chat-reply.js';
import { message } from '../web/messages.js';

const PAGE = 'aaaaaaaaaaaa';
const NEW = 'bbbbbbbbbbbb';
const noFields = { querySelectorAll: () => [] };

function watchWith(answers, { pageId = PAGE } = {}) {
  let reloads = 0;
  const watch = createBuildWatch({ pageId, read: async () => { const next = answers.shift(); if (next instanceof Error) throw next; return next; },
    blocked: () => reloadBlocked(noFields), reload: () => { reloads += 1; } });
  const button = findAll(watch.node, (node) => hasClass(node, 'build-refresh-action'))[0];
  return { watch, button, reloads: () => reloads };
}

test('an unchanged build, an unreadable build and a page without a build id show nothing', async () => {
  const run = watchWith([PAGE, null, new TypeError('offline')]);
  for (let i = 0; i < 3; i += 1) assert.equal(await run.watch.check(), 'current');
  assert.equal(run.watch.node.getAttribute('hidden'), '');
  assert.equal(run.watch.tap(), false);
  assert.equal(run.reloads(), 0);
  const unknown = watchWith([NEW], { pageId: null });
  assert.equal(await unknown.watch.check(), 'current', 'a page that names no build never claims an update');
  assert.equal(serviceBuildOf({ data: { service: { build_id: NEW } } }), NEW);
  assert.equal(serviceBuildOf({ data: { service: { build_id: 'nope' } } }), null);
});

test('a new build shows a compact notice; with an empty composer and nothing in flight one tap reloads', async () => {
  const run = watchWith([NEW, null]);
  assert.equal(await run.watch.check(), 'update');
  assert.equal(run.watch.node.getAttribute('hidden'), null);
  assert.equal(run.watch.node.getAttribute('role'), 'status');
  assert.match(textOf(run.watch.node), new RegExp(message('refresh.available')));
  assert.equal(await run.watch.check(), 'update', 'an unreadable build later neither confirms nor withdraws it');
  for (const listener of run.button.listeners.click) listener({});
  assert.equal(run.reloads(), 1);
});

test('a draft or an action in flight keeps the page; the update stays until the reload is safe', async () => {
  let busy = true;
  const release = holdReload(() => busy);
  try {
    const run = watchWith([NEW]);
    await run.watch.check();
    assert.equal(run.watch.tap(), false);
    assert.equal(run.reloads(), 0, 'the draft and the action are untouched');
    assert.equal(run.watch.state, 'held');
    assert.match(textOf(run.watch.node), new RegExp(message('refresh.held').slice(0, 20)));
    busy = false;
    assert.equal(run.watch.tap(), true);
    assert.equal(run.reloads(), 1);
  } finally {
    release();
  }
  assert.equal(reloadBlocked(noFields), false, 'a released hold no longer counts');
  assert.equal(reloadBlocked({ querySelectorAll: () => [{ value: '  Notiz ' }] }), true, 'any composer with text counts as a draft');
  assert.equal(reloadBlocked({ querySelectorAll: () => [{ value: '  ' }] }), false);
  const failing = holdReload(() => { throw new Error('unknown'); });
  assert.equal(reloadBlocked(noFields), true, 'an unknown state counts as busy');
  failing();
});

test('the chat composer is busy with a draft or a send in flight, and idle when empty', async () => {
  let answer;
  const deps = {
    confirm: () => true, randomUUID: () => '0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D',
    fetch: async (path) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      await new Promise((resolve) => { answer = resolve; });
      return { status: 200, json: async () => ({ result: 'started' }) };
    },
  };
  const flow = createReplyFlow({ target: 'nogg-x', identity: { agent: 'codex', conversation: 'c' }, deps });
  const field = () => findAll(flow.node, (node) => hasClass(node, 'chat-reply-text'))[0];
  assert.equal(flow.busy, false, 'empty composer, nothing in flight');
  field().value = 'Entwurf';
  for (const listener of field().listeners.input) listener({});
  assert.equal(flow.busy, true, 'a draft holds the reload');
  const send = findAll(flow.node, (node) => hasClass(node, 'chat-reply-send'))[0];
  const tapped = send.listeners.click[0]({});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(flow.busy, true, 'a send in flight holds the reload');
  answer();
  await tapped;
  assert.equal(flow.draft, '');
  assert.equal(flow.busy, false, 'after the send the update may reload');
});

// console-chat-hub-stage-3 TASK-HS3-009: the offline watch uses the same hold as the build refresh.
test('a held send keeps the page through offline and online', async () => {
  const { bindConnection } = await import('../web/offline.js');
  const { el } = await import('../web/dom.js');
  const root = el('div', null, el('p', null, 'Antwort läuft'));
  const on = {};
  let reloads = 0;
  let sending = true;
  const release = holdReload(() => sending);
  try {
    bindConnection({ root, env: { online: () => true, on: (type, fn) => { on[type] = fn; }, reload: () => { reloads += 1; } } });
    on.offline();
    assert.match(root.textContent, /Antwort läuft/);
    on.online();
    assert.equal(reloads, 0, 'a send in flight is never reloaded away');
  } finally { release(); }
});

// console-simplify-stage-2 TASK-CS2-017: a new build loads itself only when the tab is hidden and clean.
import { startBuildWatch } from '../web/build-refresh.js';

/** startBuildWatch on a fake page: `hide(bool)` fires visibilitychange. */
function pageWith(serviceId) {
  const on = {};
  let reloads = 0;
  const doc = { hidden: false, body: { appendChild: () => {} }, querySelectorAll: () => [],
    addEventListener: (type, fn) => { on[type] = fn; } };
  const win = { addEventListener: () => {}, setInterval: () => 1, clearInterval: () => {},
    location: { reload: () => { reloads += 1; } } };
  const fetch = async () => ({ status: 200, json: async () => ({ data: { service: { build_id: serviceId } } }) });
  const run = startBuildWatch({ doc, win, nav: null, pageId: PAGE, fetch });
  const hide = async (hidden) => { doc.hidden = hidden; on.visibilitychange(); await new Promise((r) => setImmediate(r)); };
  return { run, doc, hide, reloads: () => reloads };
}

test('red first: a new build reloads once when the tab is hidden and nothing is open', async () => {
  const page = pageWith(NEW);
  await page.run.watch.check();
  assert.equal(page.run.watch.state, 'update');
  assert.equal(page.reloads(), 0, 'a visible tab never reloads by itself');
  await page.hide(true);
  assert.equal(page.reloads(), 1);
  await page.hide(true);
  assert.equal(page.reloads(), 1, 'reloads only once');
  page.run.stop();
});

test('a draft or a running send keeps a hidden tab; an unchanged build never reloads', async () => {
  let busy = true;
  const release = holdReload(() => busy);
  try {
    const page = pageWith(NEW);
    await page.run.watch.check();
    await page.hide(true);
    assert.equal(page.reloads(), 0, 'a draft or send is never reloaded away');
    assert.equal(page.run.watch.node.getAttribute('hidden'), null, 'the banner still offers the update');
    page.run.stop();
  } finally { release(); }
  const same = pageWith(PAGE);
  await same.run.watch.check();
  await same.hide(true);
  assert.equal(same.reloads(), 0);
  same.run.stop();
});
