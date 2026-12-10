// TASK-CON-006: the session detail route and view. Small (pure): name validation and the
// view's text model. Medium (the real server, a fixed login, a stub `scripts/nogg` that counts
// its calls): the detail and output answers, errors, and that nothing here can send input.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { createNoggClient } from '../server/nogg-client.js';
import { loadAssets } from '../server/assets.js';
import { ROUTES } from '../server/routes/index.js';
import sessionRoute from '../server/routes/session.js';
import { parseRoute } from '../web/router.js';
import { detailFields, outputBlock } from '../web/views/session.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

const EXAMPLES = join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples');
const example = (verb) => JSON.parse(readFileSync(join(EXAMPLES, `${verb}.json`), 'utf8'));
const NOW = Date.parse('2026-12-08T12:00:00Z');

// ---- small ----

test('name validation refuses ../x and an over-long name', () => {
  for (const path of ['/api/v1/sessions/../x', '/api/v1/sessions/..', '/api/v1/sessions/%2e%2e%2fx', '/api/v1/sessions/-x',
    '/api/v1/sessions/a b', '/api/v1/sessions/a/b', `/api/v1/sessions/${'x'.repeat(129)}`, `/api/v1/sessions/${'x'.repeat(129)}/output`,
    '/api/v1/sessions/a/output/x', '/api/v1/sessions/a/Output', '/api/v1/sessions/']) {
    assert.equal(sessionRoute.match(path), null, path);
  }
  assert.deepEqual(sessionRoute.match('/api/v1/sessions/sf-lead-a.1_x'), { name: 'sf-lead-a.1_x', output: false });
  assert.deepEqual(sessionRoute.match(`/api/v1/sessions/${'x'.repeat(128)}/output`), { name: 'x'.repeat(128), output: true });
  assert.equal(sessionRoute.match('/api/v1/sessions'), null, 'the list is another route');
});

test('the route reads only and sits behind the session check', () => {
  assert.equal(sessionRoute.auth, true);
  assert.deepEqual(sessionRoute.methods, ['GET', 'HEAD']);
});

test('the detail page is reachable by its own address', () => {
  assert.deepEqual(parseRoute('#/session/sf-lead-a'), { view: 'session', params: { name: 'sf-lead-a' } });
});

test('the detail lists the fields it has and skips the rest', () => {
  const session = example('session').data.session;
  const fields = Object.fromEntries(detailFields({ ...session, ended_at: null }, NOW).map((f) => [f.label, f.value]));
  assert.equal(fields.Role, 'lead');
  assert.equal(fields.Backend, 'tmux');
  assert.equal(fields.Work, 'SPEC-abc');
  assert.match(fields.Started, /^2026-12-08T10:00:00Z \(2 h ago\)$/);
  assert.ok(!('Ended' in fields) && !('Exit reason' in fields) && !('Specialist of' in fields));
});

test('output is one block of text, and an empty output says so', () => {
  assert.equal(outputBlock({ lines: ['a', '<b>x</b>'] }), 'a\n<b>x</b>');
  assert.equal(outputBlock({ lines: [] }), '(no output recorded)');
  assert.equal(outputBlock(null), '(no output recorded)');
});

test('the view builds no markup from agent text', () => {
  const source = readFileSync(join(CONSOLE_DIR, 'web', 'views', 'session.js'), 'utf8');
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('No input control: the view has no form, field or button but Refresh', () => {
  const source = readFileSync(join(CONSOLE_DIR, 'web', 'views', 'session.js'), 'utf8');
  assert.doesNotMatch(source, /'(input|textarea|select|form)'/);
  assert.deepEqual([...source.matchAll(/el\('button'/g)].length, 1);
  assert.doesNotMatch(source, /method:\s*'(POST|PUT|PATCH|DELETE)'/i);
});

// ---- medium ----

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => {
  for (const fn of cleanups) await fn();
});

async function startWith(stub = {}, clientOptions = {}) {
  const made = makeRoot(stub);
  const nogg = createNoggClient({ root: made.root, env: stubEnv(), ...clientOptions });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => {
    await server.close();
    made.remove();
  });
  const get = (path, method = 'GET') => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}` } });
  return { get, calls: () => made.calls() };
}

const doc = (data) => ({ stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-08T12:00:00Z', data }) });

test('The detail shows output', async () => {
  const output = { name: 'sf-lead-abc', lines: ['first line', 'last line <b>'], truncated: false };
  const { get, calls } = await startWith({ output: doc(output) });
  const detail = await get('/api/v1/sessions/sf-lead-abc');
  assert.equal(detail.status, 200);
  assert.equal(detail.headers['content-type'], 'application/json');
  const detailBody = JSON.parse(detail.body);
  assert.deepEqual(detailBody.data, example('session').data);
  assert.ok(Date.parse(detailBody.fetched_at) > 0);
  const text = await get('/api/v1/sessions/sf-lead-abc/output');
  assert.equal(text.status, 200);
  assert.deepEqual(JSON.parse(text.body).data, output);
  assert.deepEqual(calls(), ['api session sf-lead-abc', 'api output sf-lead-abc --lines 200']);
});

test('An unknown session is an error answer', async () => {
  const failure = { stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-08T12:00:00Z',
    error: { code: 'unknown_session', message: 'no managed session has that name /home/x' } }), status: 1 };
  const { get } = await startWith({ session: failure, output: failure });
  for (const path of ['/api/v1/sessions/sf-lead-nope', '/api/v1/sessions/sf-lead-nope/output']) {
    const answer = await get(path);
    assert.equal(answer.status, 404, path);
    assert.deepEqual(JSON.parse(answer.body), { error: { code: 'unknown_session', message: 'no managed session has that name' } });
  }
});

test('A failing source is an error answer that leaks no raw text', async () => {
  const failure = { stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-08T12:00:00Z',
    error: { code: 'source_error', message: 'secret path /home/x' } }), status: 1 };
  const { get } = await startWith({ session: failure, output: { stdout: 'not json' } });
  for (const path of ['/api/v1/sessions/a', '/api/v1/sessions/a/output']) {
    const answer = await get(path);
    assert.equal(answer.status, 502, path);
    assert.doesNotMatch(answer.body, /secret|\/home/);
  }
});

test('An invalid name starts no process', async () => {
  const { get, calls } = await startWith();
  for (const path of ['/api/v1/sessions/..%2fx', '/api/v1/sessions/%2e%2e', '/api/v1/sessions/-x', '/api/v1/sessions/a%20b',
    `/api/v1/sessions/${'x'.repeat(129)}`, `/api/v1/sessions/${'x'.repeat(129)}/output`, '/api/v1/sessions/a/b/output']) {
    const answer = await get(path);
    assert.ok([400, 404].includes(answer.status), `${path}: ${answer.status}`);
  }
  assert.deepEqual(calls(), []);
});

test('No input control: no non-GET session route exists', async () => {
  for (const route of ROUTES.filter((candidate) => candidate.name !== 'static')) {
    if (route.match('/api/v1/sessions/a') || route.match('/api/v1/sessions/a/output')) {
      assert.deepEqual(route.methods, ['GET', 'HEAD'], route.name);
    }
  }
  const { get, calls } = await startWith();
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const path of ['/api/v1/sessions/a', '/api/v1/sessions/a/output', '/api/v1/sessions/a/input', '/api/v1/sessions/a/send']) {
      const answer = await get(path, method);
      assert.ok([404, 405].includes(answer.status), `${method} ${path}: ${answer.status}`);
    }
  }
  assert.deepEqual(calls(), []);
});

test('Reads at once are bounded', async () => {
  const { get, calls } = await startWith({ session: { hang: true } }, { timeoutMs: 800, killGraceMs: 200 });
  const answers = await Promise.race([
    Promise.all(Array.from({ length: 8 }, () => get('/api/v1/sessions/a'))),
    new Promise((resolve) => setTimeout(() => resolve(null), 500)),
  ]);
  assert.equal(answers, null, 'the hanging reads are still waiting');
  assert.ok(calls().length <= 4, `${calls().length} processes for 8 requests`);
});
