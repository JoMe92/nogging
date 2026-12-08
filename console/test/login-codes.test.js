// Small tests of the Console secret and the one-time login codes, in a temporary state
// directory, clock injected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CODES_DIR, CODE_TTL_MS, createLoginCode, hashCode, isCodeShaped, redeemLoginCode,
} from '../server/login-codes.js';
import { createSecretSource, readOrCreateSecret, rotateSecret, secretPath } from '../server/secret.js';

const T0 = Date.UTC(2026, 11, 8, 12, 0, 0);

function withState(body) {
  const base = mkdtempSync(join(tmpdir(), 'nogg-console-state-'));
  try {
    return body(join(base, 'state', 'console'));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

const mode = (path) => statSync(path).mode & 0o777;

test('the secret is 32 random bytes, 0600 in a 0700 directory, created once', () => withState((dir) => {
  const first = readOrCreateSecret(dir);
  assert.equal(first.length, 32);
  assert.equal(mode(dir), 0o700);
  assert.equal(mode(secretPath(dir)), 0o600);
  assert.deepEqual(readOrCreateSecret(dir), first, 'an existing secret is kept');
}));

test('a weakened or foreign secret file is refused, never used', () => withState((dir) => {
  readOrCreateSecret(dir);
  chmodSync(secretPath(dir), 0o644);
  assert.throws(() => readOrCreateSecret(dir), /readable by others/);
  assert.equal(createSecretSource(dir).current(), null);
  chmodSync(secretPath(dir), 0o600);
  writeFileSync(secretPath(dir), 'short');
  assert.throws(() => readOrCreateSecret(dir), /32-byte/);
}));

test('a secret that is a symbolic link is refused', () => withState((dir) => {
  readOrCreateSecret(dir);
  const elsewhere = join(dir, 'elsewhere');
  writeFileSync(elsewhere, Buffer.alloc(32), { mode: 0o600 });
  rmSync(secretPath(dir));
  symlinkSync(elsewhere, secretPath(dir));
  assert.throws(() => readOrCreateSecret(dir), /not a regular file/);
}));

test('a wide state directory is narrowed to 0700', () => withState((dir) => {
  readOrCreateSecret(dir);
  chmodSync(dir, 0o755);
  readOrCreateSecret(dir);
  assert.equal(mode(dir), 0o700);
}));

test('rotation replaces the secret, and a running source sees it at once', () => withState((dir) => {
  const before = readOrCreateSecret(dir);
  const source = createSecretSource(dir);
  assert.deepEqual(source.current(), before);
  const after = rotateSecret(dir);
  assert.notDeepEqual(after, before);
  assert.deepEqual(source.current(), after);
  assert.equal(mode(secretPath(dir)), 0o600);
  assert.deepEqual(readdirSync(dir).sort(), ['secret'], 'no temporary file is left');
  rmSync(secretPath(dir));
  assert.equal(source.current(), null, 'a missing secret refuses every session');
}));

test('a code is stored only as its hash, 0600 in a 0700 directory', () => withState((dir) => {
  const { code, expiresAt } = createLoginCode(dir, { now: () => T0 });
  assert.ok(isCodeShaped(code));
  assert.equal(Buffer.from(code, 'base64url').length, 32);
  assert.equal(expiresAt, T0 + CODE_TTL_MS);
  const codes = join(dir, CODES_DIR);
  assert.equal(mode(codes), 0o700);
  assert.deepEqual(readdirSync(codes), [hashCode(code)]);
  assert.equal(hashCode(code).length, 64);
  assert.equal(mode(join(codes, hashCode(code))), 0o600);
  assert.ok(!readFileSync(join(codes, hashCode(code)), 'utf8').includes(code), 'the plain code is not on disk');
}));

test('a code works once, and its file is deleted', () => withState((dir) => {
  const { code } = createLoginCode(dir, { now: () => T0 });
  assert.equal(redeemLoginCode(dir, code, { now: () => T0 + 1000 }), true);
  assert.deepEqual(readdirSync(join(dir, CODES_DIR)), []);
  assert.equal(redeemLoginCode(dir, code, { now: () => T0 + 2000 }), false);
}));

test('a code expires after 10 minutes, and redeeming it late deletes it', () => withState((dir) => {
  const early = createLoginCode(dir, { now: () => T0 }).code;
  assert.equal(redeemLoginCode(dir, early, { now: () => T0 + CODE_TTL_MS - 1 }), true);
  const late = createLoginCode(dir, { now: () => T0 }).code;
  assert.equal(redeemLoginCode(dir, late, { now: () => T0 + 11 * 60 * 1000 }), false);
  assert.deepEqual(readdirSync(join(dir, CODES_DIR)), []);
}));

test('an expired code file is pruned when the next code is made', () => withState((dir) => {
  const old = createLoginCode(dir, { now: () => T0 }).code;
  const fresh = createLoginCode(dir, { now: () => T0 + CODE_TTL_MS }).code;
  assert.deepEqual(readdirSync(join(dir, CODES_DIR)), [hashCode(fresh)]);
  assert.equal(redeemLoginCode(dir, old, { now: () => T0 }), false);
}));

test('anything not shaped like a code never reaches the file system', () => withState((dir) => {
  createLoginCode(dir, { now: () => T0 });
  for (const bad of ['', '../secret', '..', 'x'.repeat(42), 'x'.repeat(44), `${'x'.repeat(42)}/`, null, 42, {}, ['x']]) {
    assert.equal(isCodeShaped(bad), false, String(bad));
    assert.equal(redeemLoginCode(dir, bad, { now: () => T0 }), false);
  }
  assert.equal(readdirSync(join(dir, CODES_DIR)).length, 1, 'the issued code is untouched');
}));
