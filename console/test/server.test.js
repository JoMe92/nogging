// Medium tests: the real server on 127.0.0.1 port 0, driven over HTTP with forged headers,
// and the real entry point against a stub `scripts/nogg`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { connect } from 'node:net';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { loadAssets } from '../server/assets.js';
import { assetDigest, createBuildDiagnosis, stampBuild } from '../server/build-info.js';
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
  for (const path of ['/api/v1/sessions', '/api/v1/events', '/api/v1/routing', '/api/v1/sessions/a', '/api/v1/sessions/a/output']) {
    const answer = await send({ port: refusing.port, path, headers: { host: refusing.host } });
    assert.equal(answer.status, 401, path);
    assert.deepEqual(Object.keys(JSON.parse(answer.body)), ['error'], path);
    policyHeaders(answer.headers);
  }
});

test('the session check is pluggable: a fixed session reaches a data route', async () => {
  // This server has no live source, so the event stream answers "unavailable", not 401.
  const answer = await send({ port: open.port, path: '/api/v1/events', headers: { host: open.host } });
  assert.equal(answer.status, 503);
  assert.equal(JSON.parse(answer.body).error.code, 'unavailable');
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

test('an address outside the private list is refused before anything is asked or bound', async () => {
  const made = makeRoot({});
  try {
    for (const bind of ['0.0.0.0', '8.8.8.8', '::', 'localhost']) {
      const run = io(made.root);
      assert.equal(await main(['--bind', bind, '--port', '0'], run), 1, bind);
      assert.deepEqual(run.lines.out, []);
    }
    assert.deepEqual(made.calls(), []);
  } finally {
    made.remove();
  }
});

test('a usage error exits 2', async () => {
  const made = makeRoot({});
  try {
    const run = io(made.root);
    assert.equal(await main(['--nonsense'], run), 2);
    assert.match(run.lines.err.join('\n'), /usage: nogg console/);
    assert.deepEqual(made.calls(), []);
  } finally {
    made.remove();
  }
});

// ---- Which Console is running (workspace-delivery-trust TASK-WDT-003) ----

const copyAssets = () => new Map([...assets].map(([url, asset]) => [url, { ...asset }]));
const versionAnswer = (nogging_version) => async () => ({ supported: [1], nogging_version, root: '/home/someone/repo', console_state_dir: '/home/someone/repo/.nogging/state/console' });

test('an equal version with different assets gives a different build digest', () => {
  const one = copyAssets();
  const two = copyAssets();
  assert.equal(assetDigest(one), assetDigest(two), 'the digest is deterministic');
  assert.match(assetDigest(one), /^[0-9a-f]{12}$/);
  two.set('/app.js', { ...two.get('/app.js'), body: Buffer.concat([two.get('/app.js').body, Buffer.from('\n// changed')]) });
  assert.notEqual(assetDigest(one), assetDigest(two));
  const extra = copyAssets();
  extra.set('/extra.txt', { body: Buffer.from('x'), type: 'text/plain' });
  assert.notEqual(assetDigest(one), assetDigest(extra), 'a added file changes the build');
});

test('the served page names the build it belongs to, taken from the files as shipped', async () => {
  const set = copyAssets();
  const before = assetDigest(set);
  const identity = stampBuild(set);
  assert.equal(identity.id, before);
  assert.equal(identity.files, set.size);
  const page = set.get('/index.html').body.toString('utf8');
  assert.match(page, new RegExp(`<meta name="nogging-console-build" content="${before}">`));
  assert.equal(page.match(/nogging-console-build/g).length, 1);
  const made = await start({ assets: set, sessionCheck: fixedSession });
  try {
    const answer = await send({ port: made.port, path: '/', headers: { host: made.host } });
    assert.equal(answer.status, 200);
    assert.ok(answer.body.includes(`content="${before}"`));
    assert.equal(answer.headers['cache-control'], 'no-cache');
  } finally {
    await made.close();
  }
});

test('the diagnosis names versions and builds, never a path, and cleans what it is given', async () => {
  const identity = stampBuild(copyAssets());
  let reads = 0;
  let clock = 1_000;
  const diagnosis = createBuildDiagnosis({
    identity, startedVersion: '3.6.0', now: () => clock,
    readVersion: async () => { reads += 1; return versionAnswer('3.7.0')(); },
    readAssets: () => copyAssets(),
  });
  const data = await diagnosis.current();
  assert.deepEqual(data.service, { build_id: identity.id, files: identity.files, started_at: '1970-01-01T00:00:01.000Z', version: '3.6.0' });
  assert.deepEqual(data.cli, { version: '3.7.0', state: 'known' });
  assert.equal(data.installed_files.state, 'known');
  assert.deepEqual(data.release, { state: 'unknown', latest: null, source: null, checked_at: null });
  assert.doesNotMatch(JSON.stringify(data), /\/home|\.nogging|\/repo/);
  await diagnosis.current();
  assert.equal(reads, 1, 'browsers share one read inside the window');
  clock += 20_000;
  await diagnosis.current();
  assert.equal(reads, 2);
});

test('a missing, hostile or unreadable version is unknown, not a guess', async () => {
  const identity = stampBuild(copyAssets());
  const cases = [
    ['unknown', { state: 'unknown', version: null }],
    ['/home/someone/secret path', { state: 'unknown', version: null }],
    ['3.7.0\nAuthorization: x', { state: 'unknown', version: null }],
    ['x'.repeat(200), { state: 'unknown', version: null }],
  ];
  for (const [given, expected] of cases) {
    const data = await createBuildDiagnosis({ identity, startedVersion: given, readVersion: versionAnswer(given) }).current();
    assert.deepEqual(data.cli, expected, given);
    assert.equal(data.service.version, null, given);
    assert.equal(data.installed_files.state, 'unavailable', 'no readable files is said, not guessed');
  }
  const failing = await createBuildDiagnosis({ identity, startedVersion: '3.6.0', readVersion: async () => { throw new Error('/home/x/nogg: boom'); } }).current();
  assert.deepEqual(failing.cli, { version: null, state: 'unavailable' });
  assert.doesNotMatch(JSON.stringify(failing), /boom|home/);
});

test('a packed install without Git metadata is identified from its files alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nogg-packed-'));
  try {
    cpSync(join(CONSOLE_DIR, 'web'), dir, { recursive: true });
    const packed = loadAssets(dir);
    const identity = stampBuild(packed);
    const diagnosis = createBuildDiagnosis({ identity, startedVersion: '3.6.0', readVersion: versionAnswer('3.6.0'), readAssets: () => loadAssets(dir) });
    const same = await diagnosis.current();
    assert.equal(same.installed_files.build_id, identity.id, 'files unchanged on disk');
    // The same version string, but a file replaced on disk since the service started.
    writeFileSync(join(dir, 'app.js'), `${packed.get('/app.js').body}\n// replaced`);
    const later = await createBuildDiagnosis({ identity, startedVersion: '3.6.0', readVersion: versionAnswer('3.6.0'), readAssets: () => loadAssets(dir) }).current();
    assert.equal(later.cli.version, later.service.version);
    assert.notEqual(later.installed_files.build_id, later.service.build_id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('/api/v1/build needs a login, answers a signed-in browser and is read-only', async () => {
  const identity = stampBuild(copyAssets());
  const build = createBuildDiagnosis({ identity, startedVersion: '3.6.0', readVersion: versionAnswer('3.6.0') });
  const made = await start({ sessionCheck: fixedSession, deps: { build } });
  const bare = await start({ sessionCheck: fixedSession });
  try {
    const refused = await send({ port: refusing.port, path: '/api/v1/build', headers: { host: refusing.host } });
    assert.equal(refused.status, 401);
    assert.deepEqual(Object.keys(JSON.parse(refused.body)), ['error']);
    const answer = await send({ port: made.port, path: '/api/v1/build', headers: { host: made.host } });
    assert.equal(answer.status, 200);
    policyHeaders(answer.headers);
    const doc = JSON.parse(answer.body);
    assert.equal(doc.data.service.build_id, identity.id);
    assert.equal(doc.data.cli.version, '3.6.0');
    const head = await send({ port: made.port, method: 'HEAD', path: '/api/v1/build', headers: { host: made.host } });
    assert.equal(head.status, 200);
    const post = await send({ port: made.port, method: 'POST', path: '/api/v1/build', headers: { host: made.host, 'content-length': '0' } });
    assert.ok([404, 405].includes(post.status), `POST: ${post.status}`);
    const none = await send({ port: bare.port, path: '/api/v1/build', headers: { host: bare.host } });
    assert.equal(none.status, 503);
    assert.equal(JSON.parse(none.body).error.code, 'unavailable');
  } finally {
    await made.close();
    await bare.close();
  }
});

// ---- The installable Console (console-agentic-ux TASK-CAX-007) ----

test('the server serves the manifest and worker with their types and the policy carries exactly the two added sources', async () => {
  const set = copyAssets();
  const { id } = stampBuild(set);
  const made = await start({ assets: set });
  try {
    const manifest = await send({ port: made.port, path: '/manifest.webmanifest', headers: { host: made.host } });
    assert.equal(manifest.status, 200);
    assert.equal(manifest.headers['content-type'], 'application/manifest+json');
    policyHeaders(manifest.headers);
    assert.equal(JSON.parse(manifest.body).start_url, '/#/');
    const worker = await send({ port: made.port, path: '/sw.js', headers: { host: made.host } });
    assert.equal(worker.status, 200);
    assert.equal(worker.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.equal(worker.headers['cache-control'], 'no-cache');
    assert.ok(worker.body.includes(`'${id}'`));
    const sources = worker.headers['content-security-policy'].split('; ');
    const before = ["default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' blob:", "font-src 'self'",
      "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "require-trusted-types-for 'script'"];
    assert.deepEqual(sources.filter((part) => !before.includes(part)), ["manifest-src 'self'", "worker-src 'self'"]);
    assert.equal(sources.length, before.length + 2);
    const page = await send({ port: made.port, path: '/', headers: { host: made.host } });
    assert.ok(page.body.includes('<link rel="manifest" href="/manifest.webmanifest">'));
  } finally {
    await made.close();
  }
});
