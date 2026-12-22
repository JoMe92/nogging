// Small: exercise the registered view with browser boundaries controlled by each test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeNode, find, textOf } from './helpers/fake-dom.js';
import { getView } from '../web/router.js';
import { message } from '../web/messages.js';
import { POLL_MS, LOOPS_POLL_MS } from '../web/views/agents.js';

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
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const original = globalThis.EventSource;
  const sources = [];
  globalThis.EventSource = class extends EventTarget {
    constructor(url) {
      super();
      this.url = url;
      this.closed = false;
      sources.push(this);
    }

    close() { this.closed = true; }
  };
  t.after(() => {
    view.leave();
    if (original === undefined) delete globalThis.EventSource;
    else globalThis.EventSource = original;
  });
  view.render(root);
  await settle();
  return {
    reads, replies, sources, root,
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
