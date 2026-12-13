// Test scaffolding: a temporary checkout root holding the stub `scripts/nogg`, and small
// HTTP helpers that set every header themselves (fetch would refuse a forged Host).
import { mkdtempSync, mkdirSync, copyFileSync, chmodSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CONSOLE_DIR = join(HERE, '..', '..');
export const REPO_DIR = join(CONSOLE_DIR, '..');

/** A temporary root with `scripts/nogg` stubbed; `stub` scripts verbs (see stub-nogg.cjs). */
export function makeRoot(stub = {}, { nested = false } = {}) {
  // `nested` puts the checkout at <tmp>/src/repo, so `base` has room beside its parent (the
  // Console unit refuses a checkout whose writable parent holds the config directory).
  const base = mkdtempSync(join(tmpdir(), 'nogg-console-test-'));
  const root = nested ? join(base, 'src', 'repo') : base;
  mkdirSync(join(root, 'scripts'), { recursive: true });
  copyFileSync(join(HERE, 'stub-nogg.cjs'), join(root, 'scripts', 'nogg'));
  chmodSync(join(root, 'scripts', 'nogg'), 0o755);
  writeFileSync(join(root, 'stub.json'), JSON.stringify(stub));
  return {
    root,
    base,
    calls: () => (existsSync(join(root, 'calls.log')) ? readFileSync(join(root, 'calls.log'), 'utf8').split('\n').filter(Boolean) : []),
    remove: () => rmSync(base, { recursive: true, force: true }),
  };
}

/** The environment a stub needs to find the shared examples. */
export function stubEnv() {
  return { ...process.env, CONSOLE_TEST_REPO: REPO_DIR };
}

/**
 * One HTTP request with exactly the given headers.
 * @returns {Promise<{status: number, headers: import('node:http').IncomingHttpHeaders, body: string}>}
 */
export function send({ port, method = 'GET', path = '/', headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers, setHost: false }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
