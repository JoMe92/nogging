// TASK-TKT-006, server side. Small (pure): the magic-byte check, the type mapping and the name
// check. Medium (real server on 127.0.0.1 port 0, stub scripts/nogg counting its calls): a
// screenshot needs a login, and a logged-in browser gets it with a fixed type.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { checkedImage, evidenceOf, sniffImage } from '../server/routes/evidence.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, stubEnv } from './helpers/root.js';
import { request } from 'node:http';

const example = JSON.parse(readFileSync(join(REPO_DIR, 'schemas/console-api/v1/examples/evidence.json'), 'utf8'));
const PNG = Buffer.from(example.data.data, 'base64');
const SHA = example.data.sha256;

test('Magic bytes decide the type, never the name', () => {
  assert.equal(sniffImage(PNG), 'image/png');
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0])), 'image/jpeg');
  assert.equal(sniffImage(Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1')), 'image/webp');
  for (const other of ['<svg onload="x"/>', 'GIF89a....', '<html>', '']) {
    assert.equal(sniffImage(Buffer.from(other)), null, other);
  }
});

test('An answer is served only when its bytes are the type and size it states', () => {
  const data = example.data;
  assert.equal(checkedImage(data)?.type, 'image/png');
  assert.equal(checkedImage({ ...data, type: 'image/jpeg' }), null, 'a stated type the bytes are not');
  assert.equal(checkedImage({ ...data, size: data.size + 1 }), null, 'a size that does not match');
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.equal(checkedImage({ type: 'image/png', size: svg.length, data: svg.toString('base64') }), null);
  assert.equal(checkedImage({ ...data, data: `${data.data}<` }), null, 'not base64');
  assert.equal(checkedImage(null), null);
});

test('The name is checked before anything else', () => {
  assert.deepEqual(evidenceOf(`/api/v1/evidence/SPEC-e001/${SHA}`), { bead: 'SPEC-e001', sha: SHA });
  for (const path of [`/api/v1/evidence/..%2Fx/${SHA}`, `/api/v1/evidence/-rf/${SHA}`, '/api/v1/evidence/SPEC-e001/abc',
    `/api/v1/evidence/SPEC-e001/${SHA.toUpperCase()}`, `/api/v1/evidence/SPEC-e001/${SHA}%00`]) {
    assert.equal(evidenceOf(path), null, path);
  }
});

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const cleanups = [];
after(async () => {
  for (const cleanup of cleanups) await cleanup();
});

async function start(sessionCheck, stub = {}, limits = {}) {
  const made = makeRoot(stub);
  const nogg = createNoggClient({ root: made.root, env: stubEnv(), ...limits });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, deps: { nogg }, ...(sessionCheck ? { sessionCheck } : {}) });
  const bound = await server.listen();
  cleanups.push(async () => {
    await server.close();
    made.remove();
  });
  const get = (path) => new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: bound.port, path, headers: { Host: `127.0.0.1:${bound.port}` }, setHost: false }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
  return { get, calls: made.calls };
}

test('A screenshot needs a login', async () => {
  const { get, calls } = await start(null);
  const answer = await get(`/api/v1/evidence/SPEC-e001/${SHA}`);
  assert.equal(answer.status, 401);
  assert.equal(answer.body.includes(PNG.subarray(0, 8)), false, 'no image bytes');
  assert.deepEqual(calls(), [], 'a refused request starts no process');
});

test('A screenshot is served with a fixed type', async () => {
  const { get, calls } = await start({ check: () => ({ ok: true, session: { id: 'test-session' } }) });
  const answer = await get(`/api/v1/evidence/SPEC-e001/${SHA}`);
  assert.equal(answer.status, 200);
  assert.equal(answer.headers['content-type'], 'image/png');
  assert.equal(answer.headers['x-content-type-options'], 'nosniff');
  assert.match(answer.headers['content-security-policy'], /^sandbox(;|$)/);
  assert.match(answer.headers['content-security-policy'], /default-src 'none'/);
  assert.equal(answer.headers['cache-control'], 'no-store');
  assert.deepEqual(answer.body, PNG);
  assert.deepEqual(calls(), [`api evidence SPEC-e001 ${SHA}`]);
  // A malformed name starts no process at all: an option-like id or a short hash is unknown, and
  // an encoded traversal never even reaches the route.
  assert.equal((await get(`/api/v1/evidence/-rf/${SHA}`)).status, 404);
  assert.equal((await get('/api/v1/evidence/SPEC-e001/manifest.json')).status, 404);
  assert.equal((await get('/api/v1/evidence/..%2F..%2Fetc/passwd')).status, 400);
  assert.equal(calls().length, 1);
});

test('At most two screenshot reads run at once', async () => {
  const { get, calls } = await start({ check: () => ({ ok: true, session: { id: 'test-session' } }) },
    { evidence: { hang: true } }, { timeoutMs: 1500, killGraceMs: 100, drainMs: 100 });
  const path = `/api/v1/evidence/SPEC-e001/${SHA}`;
  const held = [get(path), get(path)];
  // Wait until both reads have started their process (each appends to calls.log first).
  for (let i = 0; i < 200 && calls().length < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls().length, 2);
  const third = await get(path);
  assert.equal(third.status, 429);
  assert.equal(third.headers['retry-after'], '1');
  assert.equal(calls().length, 2, 'the third read started no process');
  assert.deepEqual((await Promise.all(held)).map((answer) => answer.status), [502, 502]);
});
