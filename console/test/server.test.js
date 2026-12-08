// Medium tests: the real server on 127.0.0.1 port 0, driven over HTTP with forged headers,
// and the real entry point against a stub `scripts/nogg`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { connect } from 'node:net';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { CSP, LIMITS } from '../server/policy.js';
import { main } from '../bin/nogg-console.js';
import { CONSOLE_DIR, makeRoot, send } from './helpers/root.js';

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };

async function start(options = {}) {
  const made = createConsoleServer({ address: '127.0.0.1', port: 0, assets, ...options });
  const bound = await made.listen();
  return { ...made, ...bound, host: `127.0.0.1:${bound.port}` };
}

let refusing;   // the default session check: the stub that refuses every data route
let open;       // a fixed test session in place of the login (login.test.js tests the real one)
before(async () => {
  refusing = await start();
  open = await start({ sessionCheck: fixedSession });
});
after(async () => {
  await refusing.close();
  await open.close();
});

function policyHeaders(headers) {
  assert.equal(headers['content-security-policy'], CSP);
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['referrer-policy'], 'no-referrer');
}

test('A default start binds loopback', () => {
  assert.equal(refusing.server.address().address, '127.0.0.1');
  assert.equal(refusing.server.address().family, 'IPv4');
});

test('the limits are applied to the started server', () => {
  const { server } = refusing;
  assert.equal(server.maxConnections, LIMITS.maxConnections);
  assert.equal(server.maxHeadersCount, LIMITS.maxHeaderCount);
  assert.equal(server.headersTimeout, LIMITS.headersTimeoutMs);
  assert.equal(server.requestTimeout, LIMITS.requestTimeoutMs);
  assert.equal(server.keepAliveTimeout, LIMITS.keepAliveTimeoutMs);
  assert.equal(server.maxHeaderSize ?? LIMITS.maxHeaderBytes, LIMITS.maxHeaderBytes);
});

/** Write raw bytes to the server and read everything it answers until it closes. */
function raw(port, text) {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => socket.end(text));
    const chunks = [];
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('end', () => resolve(Buffer.concat(chunks).toString('latin1')));
    socket.on('error', reject);
  });
}

test('the answers Node writes itself carry the policy too', async () => {
  const garbage = await raw(open.port, 'NOT A REQUEST\r\n\r\n');
  assert.match(garbage, /^HTTP\/1\.1 400 /);
  const huge = await raw(open.port, `GET / HTTP/1.1\r\nHost: ${open.host}\r\nX-Big: ${'a'.repeat(LIMITS.maxHeaderBytes + 100)}\r\n\r\n`);
  assert.match(huge, /^HTTP\/1\.1 431 /);
  for (const answer of [garbage, huge]) {
    assert.ok(answer.includes(`Content-Security-Policy: ${CSP}\r\n`), answer);
    assert.match(answer, /\r\nX-Content-Type-Options: nosniff\r\n/);
    assert.match(answer, /\r\nReferrer-Policy: no-referrer\r\n/);
  }
});

test('No cookie, no data', async () => {
  for (const path of ['/api/v1/sessions', '/api/v1/events', '/api/v1/routing', '/api/v1/session/a', '/api/v1/session/a/output']) {
    const answer = await send({ port: refusing.port, path, headers: { host: refusing.host } });
    assert.equal(answer.status, 401, path);
    assert.deepEqual(Object.keys(JSON.parse(answer.body)), ['error'], path);
    policyHeaders(answer.headers);
  }
});

test('the session check is pluggable: a fixed session reaches the unbuilt data routes', async () => {
  for (const path of ['/api/v1/sessions', '/api/v1/routing', '/api/v1/session/a']) {
    const answer = await send({ port: open.port, path, headers: { host: open.host } });
    assert.equal(answer.status, 501, path);
    assert.equal(JSON.parse(answer.body).error.code, 'not_implemented');
  }
});

test('A rebinding attack is refused', async () => {
  for (const host of [`evil.example:${open.port}`, `localhost:${open.port}`, '127.0.0.1', `127.0.0.1:${open.port + 1}`]) {
    for (const path of ['/', '/api/v1/sessions']) {
      const answer = await send({ port: open.port, path, headers: { host } });
      assert.ok([400, 421].includes(answer.status), `${host} ${path}: ${answer.status}`);
      assert.doesNotMatch(answer.body, /<html|Nogging Console/);
    }
  }
  const noHost = await send({ port: open.port, path: '/', headers: {} });
  assert.equal(noHost.status, 400);
});

test('a request from another origin is refused, from this one served', async () => {
  const answer = await send({ port: open.port, path: '/api/v1/sessions', headers: { host: open.host, origin: 'https://evil.example' } });
  assert.equal(answer.status, 403);
  const same = await send({ port: open.port, path: '/', headers: { host: open.host, origin: `http://${open.host}` } });
  assert.equal(same.status, 200);
});

test('Other methods are refused', async () => {
  for (const method of ['DELETE', 'PUT', 'PATCH', 'OPTIONS']) {
    const answer = await send({ port: open.port, method, path: '/api/v1/sessions', headers: { host: open.host } });
    assert.equal(answer.status, 405, method);
    assert.equal(answer.headers.allow, 'GET, HEAD');
  }
  const getLogin = await send({ port: open.port, path: '/api/v1/login', headers: { host: open.host } });
  assert.equal(getLogin.status, 405);
  assert.equal(getLogin.headers.allow, 'POST');
  const putLogin = await send({ port: open.port, method: 'PUT', path: '/api/v1/login', headers: { host: open.host } });
  assert.equal(putLogin.headers.allow, 'POST');
});

test('a cross-site or non-JSON login POST is refused before the login route', async () => {
  const post = (headers, body = '{"code":"x"}') =>
    send({ port: open.port, method: 'POST', path: '/api/v1/login', headers: { host: open.host, 'content-length': Buffer.byteLength(body), ...headers }, body });
  assert.equal((await post({ origin: 'https://evil.example', 'content-type': 'application/json' })).status, 403);
  assert.equal((await post({ 'content-type': 'application/json' })).status, 403);
  assert.equal((await post({ origin: `http://${open.host}`, 'content-type': 'text/plain' })).status, 415);
  // Past every request check: a server started without a login answers that it has none.
  assert.equal((await post({ origin: `http://${open.host}`, 'content-type': 'application/json' })).status, 503);
  const big = 'x'.repeat(64 * 1024);
  assert.equal((await post({ origin: `http://${open.host}`, 'content-type': 'application/json' }, big)).status, 413);
  // The same body without a declared length: the streaming bound refuses it.
  const chunked = await send({ port: open.port, method: 'POST', path: '/api/v1/login', body: big,
    headers: { host: open.host, origin: `http://${open.host}`, 'content-type': 'application/json', 'transfer-encoding': 'chunked' } });
  assert.equal(chunked.status, 413);
});

test('a GET with a body, a bad path or too many headers is refused', async () => {
  const withBody = await send({ port: open.port, path: '/', headers: { host: open.host, 'content-length': 2 }, body: '{}' });
  assert.equal(withBody.status, 400);
  const traversal = await send({ port: open.port, path: '/css/%2e%2e/%2e%2e/package.json', headers: { host: open.host } });
  assert.equal(traversal.status, 400);
  const headers = { host: open.host };
  for (let i = 0; i < 60; i += 1) headers[`x-h${i}`] = 'v';
  const crowded = await send({ port: open.port, path: '/', headers });
  assert.equal(crowded.status, 431);
});

test('The policy is sent', async () => {
  const page = await send({ port: open.port, path: '/', headers: { host: open.host } });
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /^text\/html/);
  assert.match(page.body, /<title>Nogging Console<\/title>/);
  policyHeaders(page.headers);
  const refs = [...page.body.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 10);
  for (const ref of refs) {
    const asset = await send({ port: open.port, path: ref, headers: { host: open.host } });
    assert.equal(asset.status, 200, ref);
    policyHeaders(asset.headers);
  }
  const api = await send({ port: open.port, path: '/api/v1/sessions', headers: { host: open.host } });
  policyHeaders(api.headers);
  assert.equal(api.headers['cache-control'], 'no-store');
  const missing = await send({ port: open.port, path: '/api/v1/nothing', headers: { host: open.host } });
  assert.equal(missing.status, 404);
  policyHeaders(missing.headers);
  assert.equal(missing.headers['cache-control'], 'no-store');
});

test('HEAD answers headers without a body', async () => {
  const answer = await send({ port: open.port, method: 'HEAD', path: '/', headers: { host: open.host } });
  assert.equal(answer.status, 200);
  assert.equal(answer.body, '');
});

test('only the shell is served: no file outside console/web', async () => {
  for (const path of ['/package.json', '/bin/nogg-console.js', '/server/auth.js', '/web/index.html']) {
    const answer = await send({ port: open.port, path, headers: { host: open.host } });
    assert.equal(answer.status, 404, path);
  }
});

function io(root) {
  const out = [];
  const err = [];
  let listening;
  const firstLine = new Promise((resolve) => { listening = resolve; });
  return {
    root,
    out: (line) => { out.push(line); listening(line); },
    err: (line) => err.push(line),
    signals: new EventEmitter(),
    lines: { out, err },
    firstLine,
  };
}

test('the entry point serves loopback on the given port and stops on SIGTERM', async () => {
  const made = makeRoot({});
  try {
    const run = io(made.root);
    const finished = main(['serve', '--port', '0'], run);
    const line = await run.firstLine;
    const found = /^Nogging Console listening on http:\/\/127\.0\.0\.1:(\d+)\/$/.exec(line);
    assert.ok(found, line);
    const page = await send({ port: Number(found[1]), path: '/', headers: { host: `127.0.0.1:${found[1]}` } });
    assert.equal(page.status, 200);
    run.signals.emit('SIGTERM');
    assert.equal(await finished, 0);
    assert.deepEqual(made.calls(), ['api version']);
  } finally {
    made.remove();
  }
});

test('A mismatched interface is refused, and nothing is served', async () => {
  const made = makeRoot({ version: { stdout: JSON.stringify({ api_version: 2, generated_at: 'x', data: { supported: [2] } }) } });
  try {
    const run = io(made.root);
    const status = await main(['serve', '--port', '0'], run);
    assert.notEqual(status, 0);
    assert.deepEqual(run.lines.out, []);
    assert.match(run.lines.err.join('\n'), /version 1\b.*version 2\b/);
  } finally {
    made.remove();
  }
});

test('a non-loopback bind is refused before anything is asked or bound', async () => {
  const made = makeRoot({});
  try {
    for (const bind of ['0.0.0.0', '8.8.8.8', '192.168.1.10', 'localhost']) {
      const run = io(made.root);
      assert.equal(await main(['--bind', bind, '--port', '0'], run), 1, bind);
      assert.deepEqual(run.lines.out, []);
    }
    assert.deepEqual(made.calls(), []);
  } finally {
    made.remove();
  }
});

test('verbs not built yet fail plainly; a usage error exits 2', async () => {
  const made = makeRoot({});
  try {
    for (const argv of [['login'], ['login', '--rotate'], ['service', 'enable'], ['service', 'disable'], ['service', 'status']]) {
      const run = io(made.root);
      assert.equal(await main(argv, run), 1, argv.join(' '));
      assert.match(run.lines.err.join('\n'), /not built yet/);
    }
    const run = io(made.root);
    assert.equal(await main(['--nonsense'], run), 2);
    assert.match(run.lines.err.join('\n'), /usage: nogg console/);
    assert.deepEqual(made.calls(), []);
  } finally {
    made.remove();
  }
});
