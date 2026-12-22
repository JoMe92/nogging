// Small: exercise the registered readers, including navigation while a read is outstanding.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeNode, find, textOf } from './helpers/fake-dom.js';
import { getView } from '../web/router.js';
import { message } from '../web/messages.js';
import '../web/views/plan.js';
import '../web/views/changes.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));
const plan = '/api/v1/plans/example-change';
const diff = '/api/v1/diffs/SPEC-one';
const ticket = '/api/v1/tickets/SPEC-two';
const params = { change: 'example-change', bead: 'SPEC-one', id: 'SPEC-two' };
const detail = 'Repository read interrupted';

function reply(status, data = null) {
  const error = status === 200 ? null : { message: detail };
  return { status, ok: status === 200, json: async () => ({ data, error }) };
}

function mount(t, name, replies) {
  const view = getView(name);
  const root = new FakeNode('main');
  const reads = [];
  t.mock.method(globalThis, 'fetch', async (path) => {
    reads.push(path);
    return replies.get(path);
  });
  view.render(root, params);
  t.after(() => view.leave());
  return { root, view, reads };
}

const pages = [
  {
    name: 'plan', path: plan, paths: [plan],
    missing: 'plan.unknown', back: '#/roadmap',
  },
  {
    name: 'changes', path: diff, paths: [diff, ticket],
    missing: 'changes.noWork', back: '#/ticket/SPEC-two',
  },
];

for (const { name, path, paths, missing, back } of pages) {
  for (const status of [404, 503]) {
    test(`${name}: ${status} explains the failure and offers a way back`, async (t) => {
      const replies = new Map([[path, reply(status)], [ticket, reply(200, {})]]);
      const { root, reads } = mount(t, name, replies);
      await settle();
      assert.deepEqual(reads, paths);
      const text = textOf(root);
      assert.equal(text.includes(message(missing)), status === 404);
      assert.equal(text.includes(detail), status === 503);
      const link = find(root, (node) => node.tag === 'a' && node.getAttribute('href') === back);
      assert.ok(link);
      assert.equal(textOf(link), message(`${name}.back`));
    });
  }

  test(`${name}: leaving before the response leaves the loading state untouched`, async (t) => {
    const pending = Promise.withResolvers();
    const replies = new Map([[path, pending.promise], [ticket, reply(200, {})]]);
    const { view, root, reads } = mount(t, name, replies);
    const loading = textOf(root);
    assert.ok(loading.includes(message(`${name}.loading`)));
    assert.deepEqual(reads, paths);
    view.leave();
    pending.resolve(reply(404));
    await settle();
    assert.equal(textOf(root), loading);
  });
}

for (const [status, reason, key] of [
  [503, 'ticketFailed', 'comments.unavailableTicket'],
  [200, 'noPlan', 'comments.unavailablePlan'],
]) {
  test(`changes: waits for the ticket and explains ${reason} beside the diff`, async (t) => {
    const pending = Promise.withResolvers();
    const replies = new Map([
      [diff, reply(200, { bead: params.bead, files: [] })],
      [ticket, pending.promise],
    ]);
    const { root, reads } = mount(t, 'changes', replies);
    assert.deepEqual(reads, [diff, ticket]);
    await settle();
    assert.ok(textOf(root).includes(message('changes.loading')));

    pending.resolve(reply(status, { plan: { integration: {} } }));
    await settle();
    const hint = find(root, (node) => node.getAttribute('data-comments-unavailable') === reason);
    assert.ok(hint);
    assert.equal(textOf(hint), message(key));
    assert.ok(textOf(root).includes(message('changes.none')));
    assert.ok(textOf(root).includes(params.bead));
    assert.ok(!textOf(root).includes(message('changes.loading')));
  });
}
