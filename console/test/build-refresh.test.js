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
  const { one, two, b } = builds();
  const old = worker(one, async (url) => `network ${url}`, { legacy: true });
  await old.fire('install');
  // Before this task an old worker answered the plain path from its build: a mixed page.
  assert.match(await old.get('/app.js'), /^nogging-shell-\w+ \/app\.js$/);
  for (const url of pageRefs(two)) assert.equal(await old.get(url), 'passed', `${url} goes to the network`);
  assert.equal(await old.get('/', 'navigate'), `network ${ORIGIN}/`, 'the page itself is read from the server');
  assert.ok(!shellList(one).some((url) => url.startsWith(`/b/${b}/`)));
});

test('online, the worker answers a shell file from the server and past the HTTP cache', async () => {
  const { one, a } = builds();
  const current = worker(one, async (url) => `server ${url}`);
  await current.fire('install');
  assert.equal(await current.get(scopedPath(a, '/app.js')), `server ${ORIGIN}${scopedPath(a, '/app.js')}`);
  assert.equal(await current.get('/app.js'), `server ${ORIGIN}/app.js`, 'never this worker\'s older copy');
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
    assert.match(await fresh.get('/app.js'), /build two/);
  } finally {
    await second.close();
  }
});
