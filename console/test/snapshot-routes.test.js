// Small: exercise the registered routes with injected sources, without a server or a process.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ROUTES } from '../server/routes/index.js';

// Keep the public wording independent of the route declarations.
const cases = [
  ['attention', 'the list of what needs you is not available', 'nogg could not read what needs you'],
  ['capabilities', 'the agent capabilities are not available', 'nogg could not read the agent capabilities'],
  ['delivery', 'the delivery page is not available', 'nogg could not read the delivery state'],
  ['discoveries', 'the list of discoveries is not available', 'nogg could not read the discoveries'],
  ['graph', 'the graph is not available', 'nogg could not read the graph'],
  ['health', 'the health panel is not available', 'nogg could not read the health'],
  ['insights', 'the Dashboard is not available', 'nogg could not read the Dashboard'],
  ['loops', 'the list of loops is not available', 'nogg could not read the loops'],
  ['release', 'the release checklist is not available', 'nogg could not read the release checklist'],
  ['roadmap', 'the roadmap is not available', 'nogg could not read the roadmap'],
  ['tickets', 'the board is not available', 'nogg could not read the board'],
  ['usage', 'the usage page is not available', 'nogg could not read the usage'],
];

for (const [name, unavailable, fallback] of cases) {
  const route = ROUTES.find((entry) => entry.name === name);
  const path = `/api/v1/${name}`;

  async function request(method, source) {
    const replies = [];
    await route.handle({
      req: { method },
      deps: { [`${name}Source`]: source },
      sendJson(status, body) {
        replies.push({ status, body });
      },
    });
    assert.equal(replies.length, 1);
    return replies[0];
  }

  test(`${name}: authenticated reads at exactly ${path}`, () => {
    assert.equal(route.auth, true);
    assert.deepEqual(route.methods, ['GET', 'HEAD']);
    assert.deepEqual(route.match(path), {});
    assert.equal(route.match(`${path}/`), null);
    assert.equal(route.match(`/api/v2/${name}`), null);
    for (const [other] of cases) {
      if (other !== name) assert.equal(route.match(`/api/v1/${other}`), null);
    }
  });

  test(`${name}: missing source returns its unavailable sentence`, async () => {
    for (const method of route.methods) {
      assert.deepEqual(await request(method), {
        status: 503,
        body: { error: { code: 'unavailable', message: unavailable } },
      });
    }
  });

  test(`${name}: HEAD reads cached state without starting a refresh`, async () => {
    const reply = await request('HEAD', {
      snapshot: () => ({ at: 0, stale: true, data: 'cached' }),
      current: () => assert.fail('HEAD started a fresh read'),
    });
    assert.deepEqual(reply, {
      status: 200,
      body: {
        fetched_at: '1970-01-01T00:00:00.000Z',
        stale: true,
        error: null,
        data: 'cached',
      },
    });
  });

  test(`${name}: GET awaits the fresh result`, async () => {
    const reply = await request('GET', {
      snapshot: () => assert.fail('GET used the cached snapshot'),
      current: async () => ({ at: null, stale: false, data: 'fresh' }),
    });
    assert.deepEqual(reply, {
      status: 200,
      body: { fetched_at: null, stale: false, error: null, data: 'fresh' },
    });
  });

  test(`${name}: a read failure without known text uses its fallback`, async () => {
    const failure = { stale: false, error: { code: 'unknown_failure' } };
    const source = { snapshot: () => failure, current: async () => failure };
    for (const method of route.methods) {
      assert.deepEqual(await request(method, source), {
        status: 200,
        body: {
          fetched_at: null,
          stale: false,
          error: { code: 'unknown_failure', message: fallback },
          data: null,
        },
      });
    }
  });
}
