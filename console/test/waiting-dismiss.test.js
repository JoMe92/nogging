import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDismissals, OWNER_URL } from '../web/waiting-dismiss.js';

for (const [status, body] of [[503, { error: 'busy' }], [200, {}], [200, { token: '' }], [200, { token: 42 }]]) {
  test(`owner dismissal stops on CSRF ${status} ${JSON.stringify(body)}`, async () => {
    const calls = [];
    const store = createDismissals({
      storage: null,
      async fetch(url, options) {
        calls.push([options.method ?? 'GET', url]);
        if (url === OWNER_URL) return Response.json({ entries: [] });
        return Response.json(body, { status });
      },
    });
    await store.dismiss({ key: 'row', revision: 'one' });
    assert.deepEqual(calls, [['GET', OWNER_URL], ['GET', '/api/v1/csrf'], ['GET', OWNER_URL]]);
    assert.equal(store.failure(), status === 503 ? 'status 503' : 'no CSRF token');
    assert.equal(store.current().has('row'), false);
  });
}
