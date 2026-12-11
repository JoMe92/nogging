// Small tests of the audit file of gated Console acts and of class-aware login codes (design
// Decision 12, TASK-CON-011), in a temporary state directory, clock injected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AUDIT_FILE, appendAudit, auditTail, AuditRefused } from '../server/audit.js';
import {
  CODE_TTL_MS, codeTtl, createLoginCode, hashCode, ORCHESTRATOR_CODE_TTL_MS, redeemLoginCode,
} from '../server/login-codes.js';

const T0 = Date.UTC(2026, 11, 10, 12, 0, 0);
const MINUTE = 60 * 1000;
const ORCH_NAME = 'nogg-orchestrator-repo';

function withState(body) {
  const base = mkdtempSync(join(tmpdir(), 'nogg-console-audit-'));
  try {
    return body(join(base, 'state', 'console'));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

const auditLines = (stateDir) => (existsSync(join(stateDir, AUDIT_FILE))
  ? readFileSync(join(stateDir, AUDIT_FILE), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);

// --- small: the audit file ------------------------------------------------------------------

test('an audit line names time, act, class, session, address and port, in a 0600 file', () => withState((dir) => {
  appendAudit(dir, { act: 'service-enable', class: 'orchestrator', session: ORCH_NAME, address: '100.101.102.103', port: 7480 }, { now: () => T0 });
  appendAudit(dir, { act: 'rotate', class: 'operator' }, { now: () => T0 + 1000 });
  assert.equal(statSync(join(dir, AUDIT_FILE)).mode & 0o777, 0o600);
  assert.deepEqual(auditLines(dir), [
    { at: new Date(T0).toISOString(), act: 'service-enable', class: 'orchestrator', session: ORCH_NAME, address: '100.101.102.103', port: 7480 },
    { at: new Date(T0 + 1000).toISOString(), act: 'rotate', class: 'operator', session: null, address: null, port: null },
  ]);
}));

test('the audit file takes only the allow-listed fields, acts and gated classes', () => withState((dir) => {
  const line = appendAudit(dir, { act: 'login-code', class: 'orchestrator', session: ORCH_NAME, code: 'x'.repeat(43), link: 'http://a/#login=x' }, { now: () => T0 });
  assert.deepEqual(Object.keys(line), ['at', 'act', 'class', 'session', 'address', 'port']);
  assert.doesNotMatch(readFileSync(join(dir, AUDIT_FILE), 'utf8'), /login=|xxxx/);
  assert.throws(() => appendAudit(dir, { act: 'serve', class: 'operator' }), AuditRefused);
  for (const cls of ['session', 'unknown', undefined]) {
    assert.throws(() => appendAudit(dir, { act: 'bind', class: cls }), AuditRefused, String(cls));
  }
  assert.equal(auditLines(dir).length, 1);
}));

test('an audit file that is a link, or readable by others, is refused', () => withState((dir) => {
  appendAudit(dir, { act: 'rotate', class: 'operator' });
  chmodSync(join(dir, AUDIT_FILE), 0o644);
  assert.throws(() => appendAudit(dir, { act: 'rotate', class: 'operator' }), /readable or writable by others/);
  rmSync(join(dir, AUDIT_FILE));
  writeFileSync(join(dir, 'elsewhere'), '', { mode: 0o600 });
  symlinkSync(join(dir, 'elsewhere'), join(dir, AUDIT_FILE));
  assert.throws(() => appendAudit(dir, { act: 'rotate', class: 'operator' }), AuditRefused);
  assert.equal(readFileSync(join(dir, 'elsewhere'), 'utf8'), '', 'nothing is written through the link');
}));

test('the audit tail is the last five lines, as plain text', () => withState((dir) => {
  assert.deepEqual(auditTail(dir), []);
  for (let i = 0; i < 7; i += 1) appendAudit(dir, { act: 'login-code', class: 'operator', address: '127.0.0.1', port: 7480 + i }, { now: () => T0 + i });
  writeFileSync(join(dir, AUDIT_FILE), `${readFileSync(join(dir, AUDIT_FILE), 'utf8')}{"at":"x","act":"bind\\u001b[31m","class":"operator"}\nnot json\n`);
  const tail = auditTail(dir);
  assert.equal(tail.length, 5);
  assert.match(tail[0], /^2026-12-10T12:00:00\.004Z login-code class operator address 127\.0\.0\.1 port 7484$/);
  assert.equal(tail[3], 'x bind [31m class operator');
  assert.equal(tail[4], '(an unreadable line)');
}));

// --- small: login codes by class ------------------------------------------------------------

test('an orchestrator code lives 5 minutes, an operator code 10', () => withState((dir) => {
  assert.equal(codeTtl('orchestrator'), ORCHESTRATOR_CODE_TTL_MS);
  assert.equal(codeTtl('operator'), CODE_TTL_MS);
  const orch = createLoginCode(dir, { now: () => T0, creator: 'orchestrator' });
  assert.equal(orch.expiresAt, T0 + 5 * MINUTE);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'login-codes', hashCode(orch.code)), 'utf8')), { expires_at: T0 + 5 * MINUTE, creator: 'orchestrator' });
  assert.equal(redeemLoginCode(dir, orch.code, { now: () => T0 + 6 * MINUTE }), false, 'refused 6 minutes later');
  const op = createLoginCode(dir, { now: () => T0 });
  assert.equal(op.expiresAt, T0 + 10 * MINUTE);
  assert.equal(redeemLoginCode(dir, op.code, { now: () => T0 + 6 * MINUTE }), true);
  assert.throws(() => createLoginCode(dir, { creator: 'session' }), /caller class session/);
}));

test('a second orchestrator code kills the first, and leaves operator codes alone', () => withState((dir) => {
  const op = createLoginCode(dir, { now: () => T0 });
  const first = createLoginCode(dir, { now: () => T0, creator: 'orchestrator' });
  const second = createLoginCode(dir, { now: () => T0 + MINUTE, creator: 'orchestrator' });
  assert.equal(readdirSync(join(dir, 'login-codes')).length, 2);
  assert.equal(redeemLoginCode(dir, first.code, { now: () => T0 + MINUTE }), false);
  assert.equal(redeemLoginCode(dir, second.code, { now: () => T0 + MINUTE }), true);
  assert.equal(redeemLoginCode(dir, op.code, { now: () => T0 + MINUTE }), true);
}));
