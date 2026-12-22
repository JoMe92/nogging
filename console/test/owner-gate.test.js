import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CSRF_HEADER, csrfToken } from '../server/csrf.js';
import { ownerOf } from '../server/owner-gate.js';
import { createOwners } from '../server/planner/owner.js';
import { openPlannerState } from '../server/planner/store.js';

const policy = { need: 'a request', only: 'enrol first', unavailable: 'request_unavailable' };

function context(t) {
  const root = mkdtempSync(join(tmpdir(), 'owner-gate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const secret = randomBytes(32);
  const session = { id: 'login' };
  const headers = {
    host: 'localhost:8000', origin: 'http://localhost:8000',
    [CSRF_HEADER]: csrfToken(secret, session.id),
  };
  return {
    deps: { root, stateDir: root, secrets: { current: () => secret } },
    session, req: { method: 'POST', headers },
  };
}

function refused(ctx, ...expected) {
  const answers = [];
  const identity = ownerOf(ctx, (...args) => answers.push(args), policy);
  assert.equal(identity, null);
  assert.deepEqual(answers, [expected]);
}

test('missing and wrong CSRF tokens stop before origin lookup', (t) => {
  const ctx = context(t);
  const { headers } = ctx.req;
  Object.defineProperty(headers, 'origin', { get: () => assert.fail('read origin') });
  delete headers[CSRF_HEADER];
  refused(ctx, 403, 'csrf_required', "a request needs this session's X-Nogg-Csrf token");
  headers[CSRF_HEADER] = csrfToken(randomBytes(32), ctx.session.id);
  refused(ctx, 403, 'csrf_required', "a request needs this session's X-Nogg-Csrf token");
});

test('wrong host and insecure origin on a secure login stop before owner lookup', (t) => {
  const ctx = context(t);
  Object.defineProperty(ctx.deps, 'root', { get: () => assert.fail('opened state') });
  ctx.req.headers.origin = 'http://localhost:8001';
  refused(ctx, 403, 'wrong_origin', "a request needs a request from this Console's own origin");
  ctx.req.headers.origin = 'http://localhost:8000';
  ctx.secureCookie = true;
  refused(ctx, 403, 'wrong_origin', "a request needs a request from this Console's own origin");
});

test('only a single enrolled owner passes, without a response', async (t) => {
  const ctx = context(t);
  const owners = createOwners(openPlannerState(ctx.deps));
  const { owner, device, key } = await owners.enrol('phone');
  const other = await owners.enrol('tablet');
  const { headers } = ctx.req;
  refused(ctx, 403, 'owner_required', policy.only);
  headers.cookie = `nogg-owner-8000=${randomBytes(32).toString('base64url')}`;
  refused(ctx, 403, 'owner_required', policy.only);
  headers.cookie = `nogg-owner-8000=${key}; nogg-owner-8001=${other.key}`;
  refused(ctx, 403, 'owner_required', policy.only);
  headers.cookie = `nogg-owner-8000=${key}`;
  assert.deepEqual(ownerOf(ctx, assert.fail, policy), { owner, device });
});

test('planner failures retain their own code and explanation', (t) => {
  const ctx = context(t);
  ctx.deps.root = join(ctx.deps.root, 'missing');
  refused(ctx, 503, 'planner_unavailable', 'the project root cannot be resolved');
});
