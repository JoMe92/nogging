// TASK-TKT-003: the browser side of an action, pure: it asks first, posts once with a fresh
// idempotency key and the CSRF token, and follows the action until it ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmationText, runAction } from '../web/actions.js';

function fakeBrowser({ confirmed = true, answers = [] } = {}) {
  const requests = [];
  const queue = [...answers];
  return {
    requests,
    deps: {
      confirm: (text) => {
        requests.push({ confirm: text });
        return confirmed;
      },
      randomUUID: () => 'AAAAAAAA-2222-4333-8444-555555555555',
      wait: async () => {},
      fetch: async (url, init = {}) => {
        requests.push({ url, ...init });
        const [status, body] = queue.shift();
        return { status, json: async () => body };
      },
    },
  };
}

const running = { id: 'a'.repeat(32), state: 'running' };

test('nothing is sent before the Product Owner confirms', async () => {
  const browser = fakeBrowser({ confirmed: false });
  const outcome = await runAction({ name: 'ticket.plan', ticket: 'SPEC-ab12', title: 'Hand to planner', lines: ['Role: planner'] }, browser.deps);
  assert.deepEqual(outcome, { state: 'cancelled' });
  assert.equal(browser.requests.length, 1);
  assert.match(browser.requests[0].confirm, /^Hand to planner\n\nRole: planner\n\nStart it now\?$/);
});

test('an action is posted once with the token and a fresh key, then followed to its end', async () => {
  const progress = [];
  const browser = fakeBrowser({ answers: [
    [200, { token: 't'.repeat(43) }],
    [202, { action: running }],
    [200, { action: running }],
    [200, { action: { ...running, state: 'done', launched: ['sf-plan-x'] } }],
  ] });
  const outcome = await runAction({ name: 'ticket.release', ticket: 'SPEC-ab12', planCommit: 'abc1234', title: 'Release', lines: [] },
    { ...browser.deps, onProgress: (a) => progress.push(a.state) });
  assert.equal(outcome.state, 'done');
  assert.deepEqual(progress, ['running', 'running', 'done']);
  const post = browser.requests.find((r) => r.method === 'POST');
  assert.equal(post.url, '/api/v1/actions/ticket.release');
  assert.equal(post.headers['X-Nogg-Csrf'], 't'.repeat(43));
  assert.deepEqual(JSON.parse(post.body), { ticket: 'SPEC-ab12', idempotency_key: 'aaaaaaaa-2222-4333-8444-555555555555', plan_commit: 'abc1234' });
  assert.equal(browser.requests.filter((r) => r.method === 'POST').length, 1);
});

test('a refusal is reported with its code', async () => {
  const browser = fakeBrowser({ answers: [[200, { token: 't'.repeat(43) }], [429, { error: { code: 'ticket_busy', message: 'busy' } }]] });
  assert.deepEqual(await runAction({ name: 'ticket.plan', ticket: 'SPEC-ab12', title: 'x', lines: [] }, browser.deps),
    { state: 'error', code: 'ticket_busy', message: 'busy' });
});

test('the confirmation skips empty lines', () => {
  assert.equal(confirmationText('T', ['a', '', null, 'b']), 'T\n\na\nb\n\nStart it now?');
});
