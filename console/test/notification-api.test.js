// TASK-AKB-004: exercise the browser transport, not the opt-in control's fake API.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notificationApi } from '../web/notifications.js';

const base = '/api/v1/planner/owner/notifications';
const endpoint = 'https://push.example/device';
const subscription = { endpoint, kind: 'needs_you', replies: false };

test('each notification change reads a fresh session token before posting JSON', async () => {
  const requests = [];
  const tokens = ['first', 'second'];
  const api = notificationApi(async (url, options) => {
    requests.push({ url, options });
    if (url === '/api/v1/csrf') return Response.json({ token: tokens.shift() });
    return Response.json({ saved: true }, { status: 201 });
  });

  for (const [path, body, expectedToken] of [
    ['subscribe', subscription, 'first'],
    ['unsubscribe', { endpoint }, 'second'],
  ]) {
    const result = await api.post(path, body);
    assert.deepEqual(result, { status: 201, body: { saved: true } });
    assert.equal(requests.length, 2);
    const [read, write] = requests;
    assert.equal(read.url, '/api/v1/csrf');
    assert.equal(read.options.method ?? 'GET', 'GET');
    assert.equal(read.options.credentials, 'same-origin');
    assert.equal(read.options.cache, 'no-store');

    assert.equal(write.url, `${base}/${path}`);
    assert.equal(write.options.method, 'POST');
    assert.equal(write.options.credentials, 'same-origin');
    const headers = new Headers(write.options.headers);
    assert.equal(headers.get('X-Nogg-Csrf'), expectedToken);
    assert.equal(headers.get('Content-Type'), 'application/json');
    assert.deepEqual(JSON.parse(write.options.body), body);
    requests.length = 0;
  }
});

for (const [status, body] of [[503, { error: 'busy' }], [200, {}], [200, { token: '' }], [200, { token: 42 }]]) {
  test(`notification change stops on CSRF ${status} ${JSON.stringify(body)}`, async () => {
    const calls = [];
    const api = notificationApi(async (url) => {
      calls.push(url);
      return Response.json(body, { status });
    });
    const result = await api.post('subscribe', subscription);
    assert.deepEqual(calls, ['/api/v1/csrf']);
    assert.deepEqual(result, status === 503 ? { status, body } : null);
  });
}

test('a failed CSRF read stops the write', async () => {
  const calls = [];
  const offline = new TypeError('offline');
  const api = notificationApi(async (url) => {
    calls.push(url);
    throw offline;
  });

  await assert.rejects(api.post('subscribe', subscription), offline);
  assert.deepEqual(calls, ['/api/v1/csrf']);
});

test('an unreadable token response never sends the endpoint', async () => {
  const calls = [];
  const api = notificationApi(async (url) => {
    calls.push(url);
    return new Response('not JSON');
  });

  await assert.rejects(api.post('unsubscribe', { endpoint }), SyntaxError);
  assert.deepEqual(calls, ['/api/v1/csrf']);
});

test('status reads the current session without a CSRF round trip', async () => {
  const requests = [];
  const body = { subscribed: true, kind: 'needs_you' };
  const api = notificationApi(async (url, options) => {
    requests.push({ url, options });
    return Response.json(body);
  });

  assert.deepEqual(await api.status(), { status: 200, body });
  assert.equal(requests.length, 1);
  const [{ url, options }] = requests;
  assert.equal(url, base);
  assert.equal(options.method ?? 'GET', 'GET');
  assert.equal(options.credentials, 'same-origin');
  assert.equal(options.cache, 'no-store');
});

test('a status network failure has no HTTP answer', async () => {
  const api = notificationApi(async () => {
    throw new TypeError('offline');
  });
  assert.equal(await api.status(), null);
});

test('a non-JSON status response retains its HTTP error code', async () => {
  const api = notificationApi(async () => new Response('unavailable', { status: 503 }));
  assert.deepEqual(await api.status(), { status: 503, body: null });
});

test('an empty successful POST response retains its HTTP status', async () => {
  const api = notificationApi(async (url) => {
    if (url === '/api/v1/csrf') return Response.json({ token: 'fresh' });
    return new Response(null, { status: 204 });
  });
  const result = await api.post('unsubscribe', { endpoint });
  assert.deepEqual(result, { status: 204, body: null });
});
