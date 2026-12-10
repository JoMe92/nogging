// TASK-TKT-003: the pieces under the action frame, small and pure: the CSRF token, the request
// policy for an action POST, and the grant files the Console writes for `nogg ticket`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { csrfMatches, csrfToken } from '../server/csrf.js';
import { checkMethod } from '../server/policy.js';
import { grantsDir, removeGrant, sweepGrants, writeGrant } from '../server/grants.js';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const cleanups = [];
after(() => {
  for (const fn of cleanups) fn();
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'nogg-grants-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the CSRF token is the HMAC of the session id and is compared exactly', () => {
  const secret = Buffer.alloc(32, 7);
  const token = csrfToken(secret, 'session-a');
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(token, csrfToken(secret, 'session-a'));
  assert.ok(csrfMatches(secret, 'session-a', token));
  assert.ok(!csrfMatches(secret, 'session-b', token), 'another session');
  assert.ok(!csrfMatches(Buffer.alloc(32, 8), 'session-a', token), 'another secret');
  for (const given of [undefined, '', `${token}x`, token.slice(1), ['x'], token.toUpperCase()]) {
    assert.ok(!csrfMatches(secret, 'session-a', given), String(given));
  }
  assert.ok(!csrfMatches(null, 'session-a', token), 'no secret');
});

test('POST is accepted only on the login and named action paths, with an Origin and JSON', () => {
  const json = { origin: 'http://127.0.0.1:1', 'content-type': 'application/json' };
  assert.deepEqual(checkMethod('POST', '/api/v1/actions/ticket.plan', json), { ok: true });
  assert.equal(checkMethod('POST', '/api/v1/actions/ticket.plan', { 'content-type': 'application/json' }).status, 403);
  assert.equal(checkMethod('POST', '/api/v1/actions/ticket.plan', { origin: json.origin, 'content-type': 'text/plain' }).status, 415);
  for (const path of ['/api/v1/sessions', '/api/v1/actions', '/api/v1/actions/run', '/api/v1/actions/ticket.plan/x',
    '/api/v1/actions/Ticket.plan', '/api/v1/csrf']) {
    assert.equal(checkMethod('POST', path, json).status, 405, path);
  }
  assert.equal(checkMethod('DELETE', '/api/v1/actions/ticket.plan', json).status, 405);
});

test('a grant is a private file that expires and is swept', () => {
  const stateDir = tempDir();
  let now = NOW;
  const id = writeGrant(stateDir, { action: 'ticket.plan', ticket: 'SPEC-ab12', actionId: 'a', sessionHash: 'h' }, { now: () => now });
  assert.match(id, /^[0-9a-f]{32}$/);
  const path = join(grantsDir(stateDir), `${id}.json`);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(statSync(grantsDir(stateDir)).mode & 0o777, 0o700);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { action: 'ticket.plan', ticket: 'SPEC-ab12',
    created_at: '2026-12-10T12:00:00.000Z', expires_at: '2026-12-10T12:02:00.000Z', action_id: 'a', session_hash: 'h' });
  assert.equal(sweepGrants(stateDir, { now: () => now + 60_000 }), 0, 'a live grant stays');
  writeFileSync(join(grantsDir(stateDir), 'junk.json'), '{');
  now += 121_000;
  utimesSync(join(grantsDir(stateDir), 'junk.json'), (now - 200_000) / 1000, (now - 200_000) / 1000);
  assert.equal(sweepGrants(stateDir, { now: () => now }), 2);
  assert.deepEqual(readdirSync(grantsDir(stateDir)), []);
  removeGrant(stateDir, '../secret');
});
