// Small tests of the session cookie and the login failure limiter: pure, clock injected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SESSION_TTL_S, cookieName, cookieValues, createAuth, createSessionCheck, sessionCookieHeader, signCookie, verifyCookie,
} from '../server/auth.js';
import { createFailureLimiter, createLoginCode } from '../server/login-codes.js';

const secret = Buffer.alloc(32, 7);
const other = Buffer.alloc(32, 8);
const name = cookieName(7480);
const T0 = Date.UTC(2026, 11, 8, 12, 0, 0);

test('the cookie is named after the port, apart from the dashboard', () => {
  assert.equal(cookieName(7480), 'nogg-console-7480');
  assert.notEqual(cookieName(7480), cookieName(7481));
});

test('a signed cookie verifies, as <expiry>.<id>.<HMAC>, for 30 days', () => {
  const value = signCookie({ secret, name, nowMs: T0 });
  const [expiry, id, mac] = value.split('.');
  assert.equal(Number(expiry), T0 / 1000 + SESSION_TTL_S);
  assert.equal(Buffer.from(id, 'base64url').length, 16);
  assert.equal(Buffer.from(mac, 'base64url').length, 32);
  const verdict = verifyCookie(value, { secret, name, nowMs: T0 });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.id, id);
  assert.equal(verifyCookie(value, { secret, name, nowMs: T0 + (SESSION_TTL_S - 1) * 1000 }).ok, true);
  assert.notEqual(signCookie({ secret, name, nowMs: T0 }), value, 'every session has its own random id');
});

test('an expired cookie is refused', () => {
  const value = signCookie({ secret, name, nowMs: T0 });
  assert.deepEqual(verifyCookie(value, { secret, name, nowMs: T0 + SESSION_TTL_S * 1000 }), { ok: false, reason: 'expired' });
});

test('a tampered cookie is refused', () => {
  const value = signCookie({ secret, name, nowMs: T0, id: 'A'.repeat(22) });
  const [expiry, id, mac] = value.split('.');
  const flip = (text) => (text[0] === 'A' ? 'B' : 'A') + text.slice(1);
  for (const forged of [
    `${Number(expiry) + 1}.${id}.${mac}`,       // a later expiry
    `${expiry}.${flip(id)}.${mac}`,             // another id
    `${expiry}.${id}.${flip(mac)}`,             // another signature
    `${expiry}.${id}`,                          // no signature
    `${expiry}.${id}.${mac}.x`,
    '', 'garbage', `${expiry}.${id}.${mac.slice(1)}`,
  ]) {
    assert.equal(verifyCookie(forged, { secret, name, nowMs: T0 }).ok, false, forged);
  }
  assert.equal(verifyCookie(value, { secret: other, name, nowMs: T0 }).reason, 'bad_signature', 'another secret');
  assert.equal(verifyCookie(value, { secret, name: cookieName(7481), nowMs: T0 }).reason, 'bad_signature', 'another port');
  assert.equal(verifyCookie(undefined, { secret, name, nowMs: T0 }).ok, false);
});

test('a cookie claiming more than 30 days is refused even when signed', () => {
  const value = signCookie({ secret, name, nowMs: T0 + 2 * SESSION_TTL_S * 1000 });
  assert.deepEqual(verifyCookie(value, { secret, name, nowMs: T0 }), { ok: false, reason: 'too_long' });
});

test('Set-Cookie is HttpOnly, SameSite=Strict, Path=/ and 30 days', () => {
  const header = sessionCookieHeader(name, 'v');
  assert.equal(header, `nogg-console-7480=v; Max-Age=${30 * 24 * 3600}; Path=/; HttpOnly; SameSite=Strict`);
  assert.equal(sessionCookieHeader(name, 'v', true), `${header}; Secure`);
});

test('login cookies are Secure only when HTTPS Serve is configured', () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-auth-secure-'));
  try {
    const { code } = createLoginCode(stateDir, { now: () => T0 });
    const auth = createAuth({ stateDir, now: () => T0, secureCookie: true });
    const result = auth.login(code, { socket: { remoteAddress: '127.0.0.1', localPort: 7480 }, headers: {} });
    assert.equal(result.ok, true);
    assert.match(result.setCookie, /; Secure$/);
    assert.doesNotMatch(sessionCookieHeader(name, 'local'), /; Secure/);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('cookie values are read by exact name', () => {
  assert.deepEqual(cookieValues('a=1; nogg-console-7480=x; nogg-console-74800=y; nogg-console-7480=z', name), ['x', 'z']);
  assert.deepEqual(cookieValues(undefined, name), []);
  assert.deepEqual(cookieValues('nogg-console-7480', name), []);
  assert.equal(cookieValues(Array(20).fill(`${name}=v`).join('; '), name).length, 8, 'a bounded number is tried');
});

test('the check without a state directory refuses everything', () => {
  const verdict = createSessionCheck().check({ headers: {}, socket: { localPort: 7480 } });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.status, 401);
});

test('the limiter refuses an address after 5 failures in a minute, then lets it try again', () => {
  let now = T0;
  const limiter = createFailureLimiter({ now: () => now });
  for (let i = 0; i < 5; i += 1) {
    assert.equal(limiter.retryAfter('a'), 0);
    limiter.fail('a');
    now += 1000;
  }
  assert.equal(limiter.retryAfter('a'), 55_000, 'the oldest failure leaves the window at T0 + 60 s');
  assert.equal(limiter.retryAfter('b'), 0, 'another address is not refused');
  now = T0 + 60_000;
  assert.equal(limiter.retryAfter('a'), 0);
});

test('the limiter refuses every address after 20 failures in a minute', () => {
  let now = T0;
  const limiter = createFailureLimiter({ now: () => now });
  for (let i = 0; i < 20; i += 1) limiter.fail(`addr-${i}`);
  assert.ok(limiter.retryAfter('fresh') > 0);
  now += 60_000;
  assert.equal(limiter.retryAfter('fresh'), 0);
});
