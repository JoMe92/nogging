// Small: exercise the registered view with browser boundaries controlled by each test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeNode, find, textOf } from './helpers/fake-dom.js';
import { getView } from '../web/router.js';
import { message } from '../web/messages.js';
import { POLL_MS, LOOPS_POLL_MS } from '../web/views/agents.js';

import { SILENCE_MS, BACKOFF_FIRST_MS } from '../web/live-state.js';

// The live view only needs to find its freshness line on a clock tick.
FakeNode.prototype.querySelector = function querySelector(selector) {
  assert.equal(selector, '[data-freshness]');
  return find(this, (node) => node.getAttribute('data-freshness') !== null);
};

const sessions = '/api/v1/sessions';
const loops = '/api/v1/loops';
const settle = () => new Promise((resolve) => setImmediate(resolve));

function list(name) {
  const lead = { name, role: 'lead', state: 'running', status: 'working', harness: 'pi' };
  return {
    groups: { execution: [lead], planning: [], orchestrator: [], loop: [] },
    unmanaged: [],
  };
}

function response(data, status = 200) {
  return {
    status,
    ok: status === 200,
    json: async () => ({ data, stale: false, fetched_at: new Date().toISOString() }),
  };
}

async function render(t, first = response(list('lead-first'))) {
  const view = getView('agents');
  const root = new FakeNode('main');
  const reads = [];
  const replies = new Map([
    [sessions, first],
    [loops, response({ loops: [{ name: 'nightly-check', enabled: true }] })],
  ]);
  t.mock.method(globalThis, 'fetch', async (path) => {
    reads.push(path);
    return replies.get(path);
  });
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.now() });
  const visibility = new EventTarget();
  const doc = globalThis.document;
  globalThis.document = {
    ...doc,
    hidden: false,
    addEventListener: visibility.addEventListener.bind(visibility),
    removeEventListener: visibility.removeEventListener.bind(visibility),
  };
  const original = globalThis.EventSource;
  const sources = [];
  globalThis.EventSource = class extends EventTarget {
    constructor(url) {
      super();
      this.url = url;
      this.closed = false;
      sources.push(this);
    }

    snapshot(name) {
      const data = JSON.stringify({ data: list(name) });
      this.dispatchEvent(new MessageEvent('snapshot', { data }));
    }

    disconnect() {
      this.readyState = 2;
      this.dispatchEvent(new Event('error'));
    }

    close() { this.closed = true; }
  };
  t.after(() => {
    view.leave();
    globalThis.document = doc;
    if (original === undefined) delete globalThis.EventSource;
    else globalThis.EventSource = original;
  });
  view.render(root);
  await settle();
  return {
    reads, replies, sources, root,
    async showTab() {
      visibility.dispatchEvent(new Event('visibilitychange'));
      await settle();
    },
    text: () => textOf(root),
    async advance(ms) {
      t.mock.timers.tick(ms);
      await settle();
    },
  };
}

test('a 401 directs the operator to log in again', async (t) => {
  const page = await render(t, response(null, 401));
  assert.ok(page.text().includes(message('agents.loginEnded')));
  assert.ok(find(page.root, (node) => node.getAttribute('href') === '#/login'));
});

test('a failed first sessions read reports that the Console did not answer', async (t) => {
  const page = await render(t, response(null, 503));
  assert.ok(page.text().includes(message('agents.noAnswer')));
  assert.ok(!page.text().includes(message('agents.stale')));
});

test('a failed sessions refresh marks the existing list stale until recovery', async (t) => {
  const page = await render(t);
  assert.match(page.text(), /lead-first/);
  assert.ok(!page.text().includes(message('agents.stale')));
  page.replies.set(sessions, response(null, 503));
  await page.advance(POLL_MS);
  assert.match(page.text(), /lead-first/);
  assert.ok(page.text().includes(message('agents.stale')));

  page.replies.set(sessions, response(list('lead-next')));
  await page.advance(POLL_MS);
  assert.match(page.text(), /lead-next/);
  assert.doesNotMatch(page.text(), /lead-first/);
  assert.ok(!page.text().includes(message('agents.stale')));
});

test('a failed loops refresh preserves the schedule across a sessions repaint', async (t) => {
  const page = await render(t);
  assert.match(page.text(), /nightly-check/);
  page.replies.set(loops, response(null, 503));
  page.replies.set(sessions, response(list('lead-new')));
  await page.advance(LOOPS_POLL_MS);
  assert.equal(page.reads.filter((path) => path === loops).length, 2);
  assert.match(page.text(), /lead-new/);
  assert.match(page.text(), /nightly-check/);
});

test('a flowing stream replaces the session list and suppresses only sessions reads', async (t) => {
  const page = await render(t);
  const [stream] = page.sources;
  assert.equal(stream.url, '/api/v1/events');
  stream.snapshot('lead-live');
  assert.match(page.text(), /lead-live/);
  assert.doesNotMatch(page.text(), /lead-first/);

  await page.advance(POLL_MS);
  assert.deepEqual(page.reads, [sessions, loops]);
  await page.showTab();
  assert.deepEqual(page.reads, [sessions, loops, loops]);
  assert.match(page.text(), /lead-live/);
  assert.match(page.text(), /nightly-check/);
});

test('sessions polling resumes when the stream goes silent', async (t) => {
  const page = await render(t);
  page.sources[0].snapshot('lead-streamed');
  page.replies.set(sessions, response(list('lead-polled')));
  await page.advance(SILENCE_MS + 1000);
  assert.match(page.text(), /lead-polled/);
  assert.doesNotMatch(page.text(), /lead-streamed/);

  page.replies.set(sessions, response(list('lead-followup')));
  await page.advance(POLL_MS);
  assert.match(page.text(), /lead-followup/);
});

test('leave stops both pollers, visibility reads and the open event stream', async (t) => {
  const page = await render(t);
  const [stream] = page.sources;
  assert.equal(stream.closed, false);
  assert.deepEqual(page.reads, [sessions, loops]);
  await page.showTab();
  assert.deepEqual(page.reads, [sessions, loops, sessions, loops]);
  const before = page.text();
  const reads = [...page.reads];

  getView('agents').leave();
  assert.equal(stream.closed, true);
  stream.snapshot('late-update');
  await page.showTab();
  await page.advance(2 * LOOPS_POLL_MS);
  assert.deepEqual(page.reads, reads);
  assert.equal(page.sources.length, 1);
  assert.equal(page.text(), before);
});

test('a session read already in flight cannot overwrite a newer snapshot', async (t) => {
  const page = await render(t);
  const pending = Promise.withResolvers();
  page.replies.set(sessions, pending.promise);
  await page.advance(POLL_MS);
  assert.deepEqual(page.reads, [sessions, loops, sessions]);
  page.sources[0].snapshot('lead-current');
  pending.resolve(response(list('lead-outdated')));
  await settle();
  assert.match(page.text(), /lead-current/);
  assert.doesNotMatch(page.text(), /lead-outdated/);
});

test('leave cancels a pending event stream reconnect', async (t) => {
  const page = await render(t);
  page.sources[0].disconnect();
  assert.equal(page.sources[0].closed, true);
  await page.advance(BACKOFF_FIRST_MS);
  assert.equal(page.sources.length, 2);

  page.sources[1].disconnect();
  getView('agents').leave();
  await page.advance(LOOPS_POLL_MS);
  assert.equal(page.sources.length, 2);
  assert.deepEqual(page.reads, [sessions, loops]);
});
