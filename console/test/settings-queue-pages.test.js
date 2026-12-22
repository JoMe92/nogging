// Small: drive the registered pages through fetch, the poll clock and delegated pointer events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FakeNode, find, hasClass, textOf } from './helpers/fake-dom.js';
import { getView } from '../web/router.js';
import { message } from '../web/messages.js';
import { POLL_MS, CAPABILITIES_POLL_MS } from '../web/views/settings.js';
import { POLL_MS as QUEUE_MS } from '../web/views/queue.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));
const byClass = (root, name) => find(root, (node) => hasClass(node, name));
const failure = 'Snapshot temporarily unavailable';
const pages = {
  routing: { path: '/api/v1/routing', interval: POLL_MS },
  capabilities: { path: '/api/v1/capabilities', interval: CAPABILITIES_POLL_MS },
  queue: { path: '/api/v1/roadmap', interval: QUEUE_MS },
};

function dataFor(page) {
  if (page !== 'queue') {
    const url = new URL(`../../schemas/console-api/v1/examples/${page}.json`, import.meta.url);
    return JSON.parse(readFileSync(url, 'utf8')).data;
  }
  const items = ['alpha', 'beta'].map((change) => ({ change, step: 1, ready: 1, priority: 2 }));
  return { queue: { version: 4, groups: [{ group: 'eligible', items }] } };
}

function response(status, data = null) {
  const error = status === 200 ? null : { message: failure };
  return { status, ok: status === 200, json: async () => ({ data, error, fetched_at: new Date().toISOString(), stale: false }) };
}

function mount(t, page, first = response(200, dataFor(page))) {
  const view = getView(page === 'queue' ? 'queue' : 'settings');
  const root = new FakeNode('main');
  const { path, interval } = pages[page];
  const reads = [];
  const posts = [];
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init?.method === 'POST') {
      posts.push({ url, body: JSON.parse(init.body) });
      return response(409);
    }
    if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 'fixture' }) };
    if (url === '/api/v1/build') return response(503);
    reads.push(url);
    return reads.length === 1 ? first : response(503);
  });
  view.render(root, { page });
  t.after(() => view.leave());
  async function refresh() {
    t.mock.timers.tick(interval);
    await settle();
    assert.deepEqual(reads, [path, path]);
  }
  return { root, view, reads, posts, refresh };
}

test('Routing: a first 401 leads to login', async (t) => {
  const { root } = mount(t, 'routing', response(401));
  await settle();
  assert.ok(textOf(root).includes(message('state.loginTitle')));
  assert.ok(find(root, (node) => node.getAttribute('href') === '#/login'));
});

test('Routing: a first server failure offers a retry rather than login', async (t) => {
  const { root } = mount(t, 'routing', response(503));
  await settle();
  assert.ok(textOf(root).includes(failure));
  assert.ok(textOf(root).includes(message('settings.tryAgain')));
  assert.match(textOf(root), /nogg api routing/);
  assert.ok(!textOf(root).includes(message('state.loginTitle')));
});

test('Routing: a failed refresh marks the displayed routing stale', async (t) => {
  const { root, refresh } = mount(t, 'routing');
  await settle();
  assert.match(textOf(root), /herdr/i);
  assert.ok(!textOf(root).includes(message('settings.stale')));
  await refresh();
  assert.match(textOf(root), /herdr/i);
  assert.ok(textOf(root).includes(message('settings.stale')));
});

test('Capabilities: a failed refresh preserves the last good cards', async (t) => {
  const { root, refresh } = mount(t, 'capabilities');
  await settle();
  const cards = textOf(byClass(root, 'cards'));
  assert.match(cards, /claude/i);
  await refresh();
  assert.equal(textOf(byClass(root, 'cards')), cards);
});

for (const [page, { path, interval }] of Object.entries(pages)) {
  test(`${page}: leave ignores an outstanding answer and stops polling`, async (t) => {
    const pending = Promise.withResolvers();
    const { view, root, reads } = mount(t, page, pending.promise);
    await settle();
    assert.deepEqual(reads, [path]);
    const loading = textOf(root);
    view.leave();
    pending.resolve(response(200, dataFor(page)));
    await settle();
    t.mock.timers.tick(interval * 2);
    await settle();
    assert.deepEqual(reads, [path]);
    assert.equal(textOf(root), loading);
  });
}

test('Queue: first failure shows the unavailable state and roadmap command', async (t) => {
  const { root } = mount(t, 'queue', response(503));
  await settle();
  const body = textOf(byClass(root, 'queue'));
  assert.ok(body.includes(message('queue.unavailable')));
  assert.ok(body.includes(failure));
  assert.match(body, /nogg api roadmap/);
});

test('Queue: refresh failure appends the error without replacing the list', async (t) => {
  const { root, refresh } = mount(t, 'queue');
  await settle();
  const list = textOf(byClass(root, 'queue'));
  assert.match(list, /alpha/);
  assert.match(list, /beta/);
  await refresh();
  assert.equal(textOf(byClass(root, 'queue')), list);
  const status = textOf(byClass(root, 'freshness-stale'));
  assert.ok(status.endsWith(` · ${failure}`));
  assert.ok(status.length > failure.length + 3);
});

for (const cancel of [false, true]) {
  test(`Queue: drag alpha below beta ${cancel ? 'is cancelled' : 'posts one versioned move'}`, async (t) => {
    const { root, posts } = mount(t, 'queue');
    await settle();
    const body = byClass(root, 'queue');
    const item = (name) => find(body, (node) => hasClass(node, 'queue-item') && node.getAttribute('data-change') === name);
    const handle = byClass(item('alpha'), 'queue-handle');
    const target = item('beta');
    for (const node of [handle, target]) {
      node.closest = (selector) => hasClass(node, selector.slice(1)) ? node : null;
    }
    target.getBoundingClientRect = () => ({ top: 10, height: 40 });
    document.elementFromPoint = () => target;
    t.after(() => { delete document.elementFromPoint; });
    function fire(type, event = {}) {
      for (const listener of body.listeners[type]) listener(event);
    }
    fire('pointerdown', { target: handle, pointerType: 'mouse', button: 0, preventDefault() {} });
    if (cancel) fire('pointercancel');
    fire('pointerup', { clientX: 20, clientY: 45 });
    await settle();
    assert.equal(posts.length, cancel ? 0 : 1);
    if (!cancel) {
      assert.equal(posts[0].url, '/api/v1/actions/ticket.queue');
      const { idempotency_key, ...fields } = posts[0].body;
      assert.ok(idempotency_key);
      assert.deepEqual(fields, { op: 'move', change: 'alpha', position: 'after', other: 'beta', version: 4 });
    }
  });
}
