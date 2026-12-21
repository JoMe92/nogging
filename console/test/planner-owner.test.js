// TASK-NCW-007: owners, paired devices and private drafts. Small: ownership, the state version,
// malformed ids and redaction, against the stores directly. Medium: the routes on a real server
// on 127.0.0.1 port 0, with a fixed login and the real CSRF check; nothing sleeps.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PlannerUnavailable, STATE_VERSION, createDoc, lockIdentity, openPlannerState, projectIdOf, takeOver, withFileLock, writeDoc,
} from '../server/planner/store.js';
import { spawnSync } from 'node:child_process';
import { DraftRefused, TITLE_MAX, cleanTitle, createDrafts } from '../server/planner/drafts.js';
import {
  MAX_ACTIVE_DEVICES, MAX_OWNERS, MAX_OWNER_DIRS, OWNER_GRACE_MS, OwnerRefused, PAIR_TTL_MS, cleanLabel, createOwners, normalizeCode,
} from '../server/planner/owner.js';
import { createConsoleServer } from '../server/server.js';
import { csrfToken } from '../server/csrf.js';
import { checkMethod } from '../server/policy.js';
import plannerRoute, { ownerCookieHeader, plannerRoute as routeOf } from '../server/routes/planner.js';
import { FakeNode, find, findAll, textOf } from './helpers/fake-dom.js';
import { getView } from '../web/router.js';
import '../web/views/planner.js';

const NOW = Date.parse('2026-12-12T12:00:00Z');
const OWNER = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const cleanups = [];
after(() => {
  for (const fn of cleanups.splice(0)) fn();
});

function tempDir(prefix = 'nogg-planner-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function project() {
  const root = tempDir('nogg-planner-root-');
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  return { root, stateDir };
}

function stores(where, now = () => NOW) {
  const state = openPlannerState(where);
  return { state, owners: createOwners(state, { now }), drafts: createDrafts(state, { now }) };
}

test('drafts are reachable only through their owner', () => {
  const { drafts } = stores(project());
  const mine = drafts.create(OWNER, { title: 'Search for plans' });
  assert.deepEqual(drafts.list(OTHER).drafts, []);
  assert.throws(() => drafts.get(OTHER, mine.id), (e) => e instanceof DraftRefused && e.code === 'unknown_draft');
  assert.throws(() => drafts.rename(OTHER, mine.id, { title: 'x', version: 1 }), (e) => e.code === 'unknown_draft');
  assert.equal(drafts.list(OWNER).drafts.length, 1);
});

test('drafts: new, rename with a version, search, archive and restore', () => {
  let now = NOW;
  const { drafts } = stores(project(), () => now);
  const owner = OWNER;
  const one = drafts.create(owner, {});
  assert.equal(one.title, 'Untitled draft');
  now += 1000;
  const two = drafts.create(owner, { title: '  Queue\tpriorities\n ' });
  assert.equal(two.title, 'Queue priorities');
  now += 1000;
  const renamed = drafts.rename(owner, one.id, { title: 'Pairing flow', version: 1 });
  assert.equal(renamed.version, 2);
  assert.throws(() => drafts.rename(owner, one.id, { title: 'Old tab', version: 1 }),
    (e) => e.code === 'stale_version' && e.status === 409 && e.extra.draft.title === 'Pairing flow');
  assert.deepEqual(drafts.list(owner).drafts.map((d) => d.id), [one.id, two.id], 'newest change first');
  assert.deepEqual(drafts.list(owner, { q: 'PAIR' }).drafts.map((d) => d.id), [one.id]);
  const archived = drafts.setArchived(owner, two.id, { archived: true, version: 1 });
  assert.equal(archived.archived, true);
  assert.deepEqual(drafts.list(owner).drafts.map((d) => d.id), [one.id]);
  assert.deepEqual(drafts.list(owner, { archived: true }).drafts.map((d) => d.id), [two.id]);
  assert.equal(drafts.setArchived(owner, two.id, { archived: false, version: 2 }).archived, false);
  assert.throws(() => drafts.setArchived(owner, two.id, { archived: 'yes', version: 3 }), (e) => e.code === 'bad_request');
  for (const title of ['', '   ', 7, null]) {
    assert.throws(() => drafts.rename(owner, one.id, { title, version: 2 }), (e) => e.code === 'bad_title', String(title));
  }
  assert.equal(cleanTitle('x'.repeat(500)).length, TITLE_MAX);
});

test('malformed draft ids never reach the file system', () => {
  const { drafts } = stores(project());
  for (const id of ['../owner', '..', 'ABCDEF0123456789ABCDEF0123456789', 'a'.repeat(31), `${'a'.repeat(32)}/x`, '', null, 7]) {
    assert.throws(() => drafts.get(OWNER, id), (e) => e.code === 'bad_draft', String(id));
  }
});

test('the state carries its version: a newer one fails closed, an unsafe one is refused', () => {
  const { state, drafts } = stores(project());
  const draft = drafts.create(OWNER, { title: 'One' });
  const path = state.path('owners', OWNER, 'drafts', `${draft.id}.json`);
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(doc.v, STATE_VERSION);
  writeFileSync(path, JSON.stringify({ ...doc, v: STATE_VERSION + 1 }));
  assert.throws(() => drafts.get(OWNER, draft.id), (e) => e instanceof PlannerUnavailable && e.code === 'state_too_new');
  assert.throws(() => drafts.list(OWNER), (e) => e.code === 'state_too_new', 'a list never hides newer data');
  writeFileSync(path, JSON.stringify(doc));
  chmodSync(path, 0o644);
  assert.throws(() => drafts.get(OWNER, draft.id), (e) => e.code === 'state_unsafe');
  rmSync(path);
  symlinkSync('/etc/passwd', path);
  assert.throws(() => drafts.get(OWNER, draft.id), (e) => e.code === 'state_unsafe', 'a link is never followed');
  assert.equal(statSync(state.dir).mode & 0o777, 0o700);
});

test('state of another project is refused', () => {
  const one = project();
  const two = project();
  stores(one);
  assert.throws(() => openPlannerState({ stateDir: one.stateDir, root: two.root }),
    (e) => e instanceof PlannerUnavailable && e.code === 'project_mismatch');
  assert.notEqual(projectIdOf(one.root), projectIdOf(two.root));
  assert.throws(() => openPlannerState({ stateDir: one.stateDir, root: '' }), (e) => e.code === 'planner_unavailable');
});

test('an enrolled owner sees only its own drafts; a second owner starts empty', async () => {
  const where = project();
  const { owners, drafts } = stores(where);
  const a = await owners.enrol('Laptop');
  const b = await owners.enrol('Phone');
  assert.notEqual(a.owner, b.owner);
  assert.deepEqual(owners.identify(a.key), { owner: a.owner, device: a.device });
  const mine = drafts.create(a.owner, { title: 'Mine' });
  assert.deepEqual(drafts.list(b.owner).drafts, [], 'enrolling never adopts another history');
  assert.throws(() => drafts.get(b.owner, mine.id), (e) => e.code === 'unknown_draft');
});

test('malformed keys, codes and device ids never reach the file system', async () => {
  const { owners } = stores(project());
  const { owner } = await owners.enrol();
  for (const key of ['', 'x', '../../secret', 'a'.repeat(44), null, {}, `${'a'.repeat(42)}/`]) {
    assert.equal(owners.identify(key), null, String(key));
  }
  for (const code of ['', 'ABCDE', 'ABCDE-FGHIL', '0123456789A', 'abcde fghjk!', null, 'x'.repeat(64)]) {
    assert.equal(normalizeCode(code), null, String(code));
  }
  assert.equal(normalizeCode('abcde-fghjk'), 'ABCDEFGHJK');
  for (const id of ['../x', 'A'.repeat(32)]) {
    await assert.rejects(() => owners.revoke({ owner, device: 'x' }, id), (e) => e.code === 'bad_device');
  }
});

test('a device lookup that is a link is refused; a key of another project matches nothing', async () => {
  const { state, owners } = stores(project());
  const a = await owners.enrol();
  assert.equal(stores(project()).owners.identify(a.key), null);
  const [name] = readdirSync(state.path('devices'));
  rmSync(state.path('devices', name));
  symlinkSync('/etc/passwd', state.path('devices', name));
  assert.throws(() => owners.identify(a.key), (e) => e.code === 'state_unsafe');
});

test('pairing: a single-use, short-lived code; revocation ends a key at once', async () => {
  let now = NOW;
  const { state, owners } = stores(project(), () => now);
  const first = await owners.enrol('Laptop');
  const { code } = owners.createPairCode(first);
  const second = await owners.redeemPairCode(code.toLowerCase(), 'Phone');
  assert.equal(second.owner, first.owner);
  await assert.rejects(() => owners.redeemPairCode(code, 'Again'), (e) => e instanceof OwnerRefused && e.code === 'bad_code', 'single use');
  const late = owners.createPairCode(first).code;
  now += PAIR_TTL_MS;
  await assert.rejects(() => owners.redeemPairCode(late), (e) => e.code === 'bad_code', 'expired');
  await assert.rejects(() => owners.redeemPairCode(late), (e) => e.code === 'bad_code', 'an expired code is gone too');
  const older = owners.createPairCode(first).code;
  const newer = owners.createPairCode(first).code;
  await assert.rejects(() => owners.redeemPairCode(older), (e) => e.code === 'bad_code', 'a new code supersedes the earlier one');
  await owners.redeemPairCode(newer, 'Tablet');
  assert.equal(owners.devices(first).filter((d) => !d.revoked_at).length, 3);
  await owners.revoke(first, second.device);
  assert.equal(owners.identify(second.key), null);
  assert.ok(owners.identify(first.key));
  // A code made by a device that is revoked before it is used does not pair.
  const orphan = owners.createPairCode(owners.identify(first.key)).code;
  await owners.revoke(first, first.device);
  await assert.rejects(() => owners.redeemPairCode(orphan), (e) => e.code === 'bad_code');
  assert.equal(readdirSync(state.path('pairing')).length, 0);
});

test('limits: active devices per owner and label text', async () => {
  const { owners } = stores(project());
  const first = await owners.enrol();
  for (let i = 1; i < MAX_ACTIVE_DEVICES; i += 1) await owners.redeemPairCode(owners.createPairCode(first).code);
  assert.throws(() => owners.createPairCode(first), (e) => e.code === 'device_limit');
  assert.equal(cleanLabel('\u0000Phone\u2028 of mine '), 'Phone of mine');
  assert.equal(cleanLabel(''), 'Device');
  assert.equal(cleanLabel('x'.repeat(200)).length, 60);
});

test('redaction: no key, code, label or title is in the audit or the device list', async () => {
  const { state, owners, drafts } = stores(project());
  const first = await owners.enrol('Secret laptop name');
  const { code } = owners.createPairCode(first);
  const second = await owners.redeemPairCode(code, 'Phone');
  drafts.create(first.owner, { title: 'private roadmap thoughts' });
  await owners.revoke(first, second.device);
  await assert.rejects(() => owners.redeemPairCode('ZZZZZ-ZZZZZ'));
  const audit = readFileSync(state.path('audit.jsonl'), 'utf8');
  const acts = audit.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(acts.map((a) => a.act), ['enrol', 'pair-code', 'pair', 'revoke', 'pair-refused']);
  for (const line of acts) assert.deepEqual(Object.keys(line).sort(), ['act', 'at', 'device', 'owner', 'target']);
  for (const secret of [first.key, second.key, code, 'Secret laptop', 'private roadmap', first.owner]) {
    assert.ok(!audit.includes(secret), `the audit holds ${secret.slice(0, 6)}…`);
  }
  const listed = JSON.stringify(owners.devices(first));
  assert.ok(!listed.includes('lookup') && !listed.includes(first.key));
  assert.equal(statSync(state.path('audit.jsonl')).mode & 0o777, 0o600);
  // Nothing on disk holds a key or a code in plain form.
  const all = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const at = join(dir, name.name);
      if (name.isDirectory()) walk(at); else all.push(name.name, readFileSync(at, 'utf8'));
    }
  };
  walk(state.dir);
  for (const secret of [first.key, second.key, code]) assert.ok(!all.join('\n').includes(secret));
});

test('policy: planner POSTs need an Origin and JSON; the cookie is HttpOnly, Strict and path-scoped', () => {
  const json = { origin: 'http://127.0.0.1:1', 'content-type': 'application/json' };
  assert.deepEqual(checkMethod('POST', '/api/v1/planner/drafts', json), { ok: true });
  assert.equal(checkMethod('POST', '/api/v1/planner/drafts', { 'content-type': 'application/json' }).status, 403);
  assert.equal(checkMethod('POST', '/api/v1/planner/drafts', { origin: json.origin }).status, 415);
  assert.equal(checkMethod('POST', '/api/v1/planner/Drafts', json).status, 405);
  assert.equal(routeOf('/api/v1/planner/drafts/../owner'), null);
  assert.equal(routeOf('/api/v1/planner/drafts/ABC'), null);
  assert.equal(routeOf('/api/v1/planner/owner/devices/x/revoke'), null);
  assert.deepEqual(routeOf(`/api/v1/planner/drafts/${'a'.repeat(32)}/rename`), { kind: 'rename', id: 'a'.repeat(32) });
  const header = ownerCookieHeader(7480, 'k'.repeat(43));
  assert.match(ownerCookieHeader(7480, 'k'.repeat(43), true), /; Secure$/);
  assert.match(header, /^nogg-owner-7480=k{43}; Max-Age=\d+; Path=\/api\/v1\/planner; HttpOnly; SameSite=Strict$/);
  assert.match(ownerCookieHeader(7480, null), /^nogg-owner-7480=; Max-Age=0;/);
});

test('an owner cannot revoke another owner\'s device; the owner limit counts active owners only', async () => {
  const { owners } = stores(project());
  const a = await owners.enrol();
  const b = await owners.enrol();
  await assert.rejects(() => owners.revoke(a, b.device), (e) => e.code === 'unknown_device' && e.status === 404);
  assert.ok(owners.identify(b.key));
  for (let i = 2; i < MAX_OWNERS; i += 1) await owners.enrol();
  await assert.rejects(() => owners.enrol(), (e) => e.code === 'owner_limit');
  // An owner whose last device is revoked holds no slot.
  await owners.revoke(b, b.device);
  assert.ok(await owners.enrol());
});

test('a linked directory on the way to a draft is refused, not followed', () => {
  const { state, drafts } = stores(project());
  drafts.create(OWNER, { title: 'Real' });
  const elsewhere = tempDir('nogg-planner-elsewhere-');
  const draftsDir = state.path('owners', OWNER, 'drafts');
  rmSync(draftsDir, { recursive: true });
  symlinkSync(elsewhere, draftsDir);
  assert.throws(() => drafts.list(OWNER), (e) => e.code === 'state_unsafe');
  assert.throws(() => drafts.get(OWNER, 'c'.repeat(32)), (e) => e.code === 'state_unsafe');
  rmSync(draftsDir);
  rmSync(state.path('owners', OWNER), { recursive: true });
  symlinkSync(elsewhere, state.path('owners', OWNER));
  assert.throws(() => drafts.get(OWNER, 'c'.repeat(32)), (e) => e.code === 'state_unsafe');
});

test('a create with a request id is made once; a repeat returns the same draft', async () => {
  const { drafts } = stores(project());
  const id = '0f0e0d0c-0b0a-4908-8706-050403020100';
  const first = drafts.create(OWNER, { title: 'Once', requestId: id });
  assert.deepEqual(drafts.byRequest(OWNER, id), first);
  assert.deepEqual(drafts.create(OWNER, { title: 'Once', requestId: id }), first);
  assert.equal(drafts.list(OWNER).total, 1);
  assert.throws(() => drafts.create(OWNER, { title: 'Other', requestId: id }), (e) => e.code === 'request_mismatch');
  assert.equal(drafts.byRequest(OTHER, id), null, 'a request id is per owner');
  for (const bad of ['../x', 'ABC', 7]) assert.throws(() => drafts.create(OWNER, { requestId: bad }), (e) => e.code === 'bad_request');
});

// --- medium: the routes on a real server -------------------------------------------------------

const SECRET = Buffer.alloc(32, 9);

async function startServer(where, { now = () => NOW } = {}) {
  // The login is fixed per request: the `x-test-session` header picks the session id, so each
  // simulated device has its own login and CSRF token; no header means no login.
  const sessionCheck = {
    check: (req) => (req.headers['x-test-session']
      ? { ok: true, session: { id: String(req.headers['x-test-session']) } }
      : { ok: false, status: 401, code: 'login_required', message: 'log in' }),
  };
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck, routes: [plannerRoute],
    deps: { stateDir: where.stateDir, root: where.root, secrets: { current: () => SECRET }, now },
  });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  return { server, port };
}

function device(port, session) {
  let cookie = null;
  const origin = `http://127.0.0.1:${port}`;
  const call = async (method, path, body) => {
    const headers = { 'x-test-session': session };
    if (cookie) headers.cookie = cookie;
    if (method === 'POST') {
      Object.assign(headers, { origin, 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, session) });
    }
    const answer = await fetch(`${origin}${path}`, { method, headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined });
    const set = answer.headers.get('set-cookie');
    if (set) {
      const [pair] = set.split(';');
      cookie = pair.endsWith('=') ? null : pair;
    }
    return { status: answer.status, body: await answer.json() };
  };
  return {
    get: (path) => call('GET', path),
    post: (path, body) => call('POST', path, body),
    get cookie() { return cookie; },
    set cookie(value) { cookie = value; },
  };
}

test('routes: a second device without a pairing grant cannot enumerate chats; a paired one resumes the draft', async () => {
  const where = project();
  const { port } = await startServer(where);
  const laptop = device(port, 'session-laptop');
  const phone = device(port, 'session-phone');
  assert.deepEqual((await laptop.get('/api/v1/planner/owner')).body, { enrolled: false });
  assert.equal((await laptop.get('/api/v1/planner/drafts')).status, 403, 'a login alone reads no draft');
  const enrolled = await laptop.post('/api/v1/planner/owner/enrol', { label: 'Laptop' });
  assert.equal(enrolled.status, 201);
  assert.ok(laptop.cookie);
  assert.equal((await laptop.post('/api/v1/planner/owner/enrol', {})).body.error.code, 'already_enrolled');
  const created = await laptop.post('/api/v1/planner/drafts', { title: 'Phone planning' });
  assert.equal(created.status, 201);
  const { id } = created.body.draft;

  // Signed in, not paired: nothing to enumerate, no draft by id.
  const listed = await phone.get('/api/v1/planner/drafts');
  assert.equal(listed.status, 403);
  assert.equal(listed.body.error.code, 'owner_required');
  assert.equal((await phone.get(`/api/v1/planner/drafts/${id}`)).status, 403);
  // Another owner of its own sees an empty history.
  const stranger = device(port, 'session-stranger');
  await stranger.post('/api/v1/planner/owner/enrol', {});
  assert.deepEqual((await stranger.get('/api/v1/planner/drafts')).body.drafts, []);
  assert.equal((await stranger.get(`/api/v1/planner/drafts/${id}`)).status, 404);

  const pairing = await laptop.post('/api/v1/planner/owner/pair-code', {});
  assert.equal(pairing.status, 201);
  assert.match(pairing.body.code, /^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
  const paired = await phone.post('/api/v1/planner/owner/pair', { code: pairing.body.code, label: 'Phone' });
  assert.equal(paired.status, 201);
  const resumed = await phone.get(`/api/v1/planner/drafts/${id}`);
  assert.equal(resumed.body.draft.title, 'Phone planning');
  const renamed = await phone.post(`/api/v1/planner/drafts/${id}/rename`, { title: 'Planned on the phone', version: 1 });
  assert.equal(renamed.body.draft.version, 2);
  const stale = await laptop.post(`/api/v1/planner/drafts/${id}/rename`, { title: 'Old tab', version: 1 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.draft.title, 'Planned on the phone');
  assert.equal((await laptop.get('/api/v1/planner/drafts?q=phone')).body.drafts.length, 1);
  assert.equal((await laptop.post(`/api/v1/planner/drafts/${id}/archive`, { archived: true, version: 2 })).status, 200);
  assert.equal((await laptop.get('/api/v1/planner/drafts')).body.drafts.length, 0);
  assert.equal((await laptop.get('/api/v1/planner/drafts?archived=1')).body.drafts.length, 1);
  assert.equal((await laptop.get('/api/v1/planner/drafts?archived=yes')).status, 400);
});

test('routes: CSRF, login and replay refusals; revoking a device ends its access', async () => {
  const where = project();
  const { port } = await startServer(where);
  const laptop = device(port, 'session-laptop');
  await laptop.post('/api/v1/planner/owner/enrol', {});
  const origin = `http://127.0.0.1:${port}`;
  const noCsrf = await fetch(`${origin}/api/v1/planner/drafts`, {
    method: 'POST', headers: { 'x-test-session': 'session-laptop', origin, 'content-type': 'application/json', cookie: laptop.cookie },
    body: '{}',
  });
  assert.equal(noCsrf.status, 403);
  assert.equal((await noCsrf.json()).error.code, 'csrf_required');
  const noLogin = await fetch(`${origin}/api/v1/planner/drafts`, { headers: { cookie: laptop.cookie } });
  assert.equal(noLogin.status, 401, 'an owner key without a login reads nothing');

  const { body: { code } } = await laptop.post('/api/v1/planner/owner/pair-code', {});
  const phone = device(port, 'session-phone');
  assert.equal((await phone.post('/api/v1/planner/owner/pair', { code })).status, 201);
  const thief = device(port, 'session-thief');
  const replay = await thief.post('/api/v1/planner/owner/pair', { code });
  assert.equal(replay.status, 401);
  assert.equal(replay.body.error.code, 'bad_code');
  assert.ok(!JSON.stringify(replay.body).includes(code.replace('-', '')), 'the refusal does not echo the code');

  const devices = (await laptop.get('/api/v1/planner/owner/devices')).body.devices;
  assert.equal(devices.length, 2);
  const phoneId = devices.find((d) => !d.current).id;
  const phoneCookie = phone.cookie;
  assert.equal((await laptop.post(`/api/v1/planner/owner/devices/${phoneId}/revoke`, {})).status, 200);
  phone.cookie = phoneCookie;
  assert.equal((await phone.get('/api/v1/planner/drafts')).status, 403, 'a revoked key is refused');
  // Revoking the calling device clears its cookie.
  const self = (await laptop.get('/api/v1/planner/owner/devices')).body.devices.find((d) => d.current).id;
  await laptop.post(`/api/v1/planner/owner/devices/${self}/revoke`, {});
  assert.equal(laptop.cookie, null);
});

test('two paired devices of one owner see the same dismissal and another owner does not', async () => {
  const where = project();
  const { port } = await startServer(where);
  const laptop = device(port, 'session-laptop');
  const phone = device(port, 'session-phone');
  const stranger = device(port, 'session-stranger');
  await laptop.post('/api/v1/planner/owner/enrol', {});
  const { body: { code } } = await laptop.post('/api/v1/planner/owner/pair-code', {});
  assert.equal((await phone.post('/api/v1/planner/owner/pair', { code })).status, 201);
  await stranger.post('/api/v1/planner/owner/enrol', {});

  const dismissed = await laptop.post('/api/v1/planner/owner/waiting/dismiss', { key: 'bead:SPEC-abc', revision: 'r1' });
  assert.equal(dismissed.status, 200);
  const deferred = await laptop.post('/api/v1/planner/owner/waiting/dismiss', { key: 'ticket:42', revision: 'review', until: '2026-12-13T08:00:00Z' });
  assert.equal(deferred.body.entries.length, 2);
  const seen = (await phone.get('/api/v1/planner/owner/waiting')).body.entries;
  assert.deepEqual(seen.map((e) => [e.key, e.revision, e.until]), [
    ['bead:SPEC-abc', 'r1', null], ['ticket:42', 'review', '2026-12-13T08:00:00.000Z'],
  ]);
  assert.deepEqual((await stranger.get('/api/v1/planner/owner/waiting')).body.entries, []);
  // A restore on the phone shows the row again on the laptop.
  assert.equal((await phone.post('/api/v1/planner/owner/waiting/restore', { key: 'bead:SPEC-abc' })).status, 200);
  assert.deepEqual((await laptop.get('/api/v1/planner/owner/waiting')).body.entries.map((e) => e.key), ['ticket:42']);
});

test('a dismissal without owner cookie, with a foreign Origin, without CSRF token or over the bound is refused and stores nothing', async () => {
  const where = project();
  const { port } = await startServer(where);
  const laptop = device(port, 'session-laptop');
  const unenrolled = device(port, 'session-other');
  await laptop.post('/api/v1/planner/owner/enrol', {});
  const origin = `http://127.0.0.1:${port}`;
  const entry = { key: 'bead:SPEC-abc', revision: 'r1' };
  const raw = (headers) => fetch(`${origin}/api/v1/planner/owner/waiting/dismiss`, {
    method: 'POST', body: JSON.stringify(entry),
    headers: { 'x-test-session': 'session-laptop', 'content-type': 'application/json', cookie: laptop.cookie, ...headers },
  });

  const noOwner = await unenrolled.post('/api/v1/planner/owner/waiting/dismiss', entry);
  assert.equal(noOwner.status, 403);
  assert.equal(noOwner.body.error.code, 'owner_required');
  assert.equal((await unenrolled.get('/api/v1/planner/owner/waiting')).body.error.code, 'owner_required');
  const foreign = await raw({ origin: 'https://evil.example', 'x-nogg-csrf': csrfToken(SECRET, 'session-laptop') });
  assert.equal(foreign.status, 403);
  const noCsrf = await raw({ origin });
  assert.equal(noCsrf.status, 403);
  assert.equal((await noCsrf.json()).error.code, 'csrf_required');
  const tooLarge = await laptop.post('/api/v1/planner/owner/waiting/dismiss', { key: 'bead:SPEC-abc', revision: 'x'.repeat(5000) });
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.body.error.code, 'too_large');
  const badKey = await laptop.post('/api/v1/planner/owner/waiting/dismiss', { key: '../etc', revision: 'r1' });
  assert.equal(badKey.status, 400);
  assert.equal(badKey.body.error.code, 'bad_request');
  const badTime = await laptop.post('/api/v1/planner/owner/waiting/dismiss', { key: 'bead:x', revision: 'r1', until: 'soon' });
  assert.equal(badTime.status, 400);
  assert.deepEqual((await laptop.get('/api/v1/planner/owner/waiting')).body, { entries: [] });
});

test('routes: too many failed pairing codes are refused for a while', async () => {
  const where = project();
  let now = NOW;
  const { port } = await startServer(where, { now: () => now });
  const guesser = device(port, 'session-guess');
  for (let i = 0; i < 5; i += 1) assert.equal((await guesser.post('/api/v1/planner/owner/pair', { code: 'ZZZZZ-ZZZZ0' })).status, 401);
  const limited = await guesser.post('/api/v1/planner/owner/pair', { code: 'ZZZZZ-ZZZZ0' });
  assert.equal(limited.status, 429);
  now += 61_000;
  assert.equal((await guesser.post('/api/v1/planner/owner/pair', { code: 'ZZZZZ-ZZZZ0' })).status, 401);
});

test('routes: keys of two owners are refused; a key under another port\'s name is read and handed back', async () => {
  const where = project();
  const { port } = await startServer(where);
  const a = device(port, 'session-a');
  const b = device(port, 'session-b');
  await a.post('/api/v1/planner/owner/enrol', {});
  await b.post('/api/v1/planner/owner/enrol', {});
  const both = device(port, 'session-both');
  both.cookie = `${a.cookie}; ${b.cookie.replace(`nogg-owner-${port}`, 'nogg-owner-1')}`;
  const ambiguous = await both.get('/api/v1/planner/drafts');
  assert.equal(ambiguous.status, 409);
  assert.equal(ambiguous.body.error.code, 'owner_ambiguous');

  const created = await a.post('/api/v1/planner/drafts', { title: 'Before the move' });
  const moved = device(port, 'session-a');
  moved.cookie = a.cookie.replace(`nogg-owner-${port}=`, 'nogg-owner-7480=');
  const origin = `http://127.0.0.1:${port}`;
  const answer = await fetch(`${origin}/api/v1/planner/drafts`, { headers: { 'x-test-session': 'session-a', cookie: moved.cookie } });
  assert.equal(answer.status, 200, 'a key of the old port still opens the drafts');
  assert.equal((await answer.json()).drafts[0].id, created.body.draft.id);
  const set = answer.headers.getSetCookie();
  assert.ok(set.some((line) => line.startsWith(`nogg-owner-${port}=${a.cookie.split('=')[1]};`)), 'handed back under this port');
  assert.ok(set.some((line) => line.startsWith('nogg-owner-7480=; Max-Age=0;')), 'the old name is forgotten');
});

test('routes: a repeated create is answered once; enrolment is limited per login', async () => {
  const where = project();
  const { port } = await startServer(where);
  const laptop = device(port, 'session-laptop');
  await laptop.post('/api/v1/planner/owner/enrol', {});
  const requestId = '11111111-2222-4333-8444-555555555555';
  const first = await laptop.post('/api/v1/planner/drafts', { title: 'Once', request_id: requestId });
  const again = await laptop.post('/api/v1/planner/drafts', { title: 'Once', request_id: requestId });
  assert.deepEqual([first.status, again.status], [201, 200]);
  assert.equal(again.body.draft.id, first.body.draft.id);
  // One login enrols at most three owners an hour, however its cookies are cleared in between.
  const greedy = device(port, 'session-greedy');
  for (let i = 0; i < 3; i += 1) {
    greedy.cookie = null;
    assert.equal((await greedy.post('/api/v1/planner/owner/enrol', {})).status, 201);
  }
  greedy.cookie = null;
  const stopped = await greedy.post('/api/v1/planner/owner/enrol', {});
  assert.equal(stopped.status, 429);
  assert.equal(stopped.body.error.code, 'too_many_attempts');
});

// --- small: the browser client and the Planner page builders -------------------------------------

test('the browser client sends a change with the CSRF token and a JSON body, and names a refusal', async () => {
  const { plannerClient, REFUSAL_TEXT } = await import('../web/planner-client.js');
  const calls = [];
  const replies = [
    { status: 200, body: { token: 't'.repeat(43) } },
    { status: 409, body: { error: { code: 'stale_version', message: 'raw server text' }, draft: { id: 'x', version: 3 } } },
    { status: 200, body: { drafts: [], total: 0, truncated: false } },
  ];
  const client = plannerClient(async (url, init = {}) => {
    calls.push({ url, init });
    const reply = replies.shift();
    return { status: reply.status, json: async () => reply.body };
  });
  const renamed = await client.rename('a'.repeat(32), 'New title', 2);
  assert.equal(calls[0].url, '/api/v1/csrf');
  assert.equal(calls[1].url, `/api/v1/planner/drafts/${'a'.repeat(32)}/rename`);
  assert.equal(calls[1].init.method, 'POST');
  assert.equal(calls[1].init.headers['X-Nogg-Csrf'], 't'.repeat(43));
  assert.equal(calls[1].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[1].init.body), { title: 'New title', version: 2 });
  assert.equal(renamed.ok, false);
  assert.equal(renamed.text, REFUSAL_TEXT.stale_version, 'the owner sees a sentence, not the raw message');
  assert.equal(renamed.body.draft.version, 3);
  await client.list({ q: 'phone plan', archived: true });
  assert.equal(calls[2].url, '/api/v1/planner/drafts?q=phone+plan&archived=1');
  const down = await plannerClient(async () => { throw new Error('offline'); }).owner();
  assert.equal(down.code, 'unreachable');
});

test('the Planner page: a device that is not enrolled sees how to enrol or pair, never a list', async () => {
  const { find, findAll, textOf } = await import('./helpers/fake-dom.js');
  const { enrolNodes, listNodes, devicesPanel, draftNodes } = await import('../web/views/planner.js');
  const seen = [];
  const page = { tag: 'div', children: enrolNodes({ onEnrol: () => seen.push('enrol'), onPair: (code) => seen.push(code) }).filter(Boolean) };
  const text = page.children.map(textOf).join(' ');
  assert.match(text, /Eine Anmeldung zeigt keine fremden Gespräche/);
  const buttons = findAll(page, (n) => n.tag === 'button').map(textOf);
  assert.deepEqual(buttons, ['Dieses Gerät registrieren', 'Dieses Gerät koppeln']);
  find(page, (n) => n.tag === 'button' && textOf(n) === 'Dieses Gerät registrieren').listeners.click[0]();
  const form = find(page, (n) => n.tag === 'form');
  find(form, (n) => n.tag === 'input').value = 'abcde-fghjk';
  form.listeners.submit[0]({ preventDefault() {} });
  assert.deepEqual(seen, ['enrol', 'abcde-fghjk']);
  assert.equal(findAll(page, (n) => n.tag === 'a' && String(n.getAttribute('href')).startsWith('#/planner/')).length, 0);

  const on = { search() {}, create() {}, archive() {}, pairCode() {}, revoke() {} };
  const draft = { id: 'c'.repeat(32), title: 'Phone planning', version: 2, archived: false,
    created_at: '2026-12-12T11:00:00Z', updated_at: '2026-12-12T11:30:00Z' };
  const devices = [
    { id: 'd'.repeat(32), label: 'Laptop', current: true, created_at: '2026-12-12T10:00:00Z', revoked_at: null },
    { id: 'e'.repeat(32), label: 'Old phone', current: false, created_at: '2026-12-12T10:00:00Z', revoked_at: '2026-12-12T10:30:00Z' },
  ];
  const listPage = { tag: 'div', children: listNodes({ list: { drafts: [draft], total: 1 }, nowMs: NOW }, on).filter(Boolean) };
  const link = find(listPage, (n) => n.tag === 'a' && n.getAttribute('href') === `#/planner/${draft.id}`);
  assert.equal(textOf(link), 'Phone planning');
  const listText = listPage.children.map(textOf).join(' ');
  assert.match(listText, /Sie erstellen kein Ticket und belegen keine Planungssperre/);
  assert.doesNotMatch(listText, /Laptop|Pair another device/, 'device management is not part of Planner');
  assert.deepEqual(findAll(listPage, (n) => n.tag === 'button').map(textOf), ['Suchen', 'Archivieren'], 'the idea form is the one creator (TASK-CS2-011)');
  const devicePage = { tag: 'div', children: [devicesPanel({ devices,
    pairing: { code: 'ABCDE-FGHJK', expires_at: '2026-12-12T12:05:00Z' }, nowMs: NOW }, on)] };
  const deviceText = devicePage.children.map(textOf).join(' ');
  assert.match(deviceText, /ABCDE-FGHJK/);
  assert.match(deviceText, /Laptop \(dieses Gerät\)/);
  assert.doesNotMatch(deviceText, /Old phone/, 'a revoked device is not offered again');
  assert.deepEqual(findAll(devicePage, (n) => n.tag === 'button').map(textOf), ['Weiteres Gerät koppeln', 'Dieses Gerät widerrufen']);
  const empty = { tag: 'div', children: listNodes({ list: { drafts: [] }, archived: true, nowMs: NOW }, on).filter(Boolean) };
  assert.match(empty.children.map(textOf).join(' '), /Keine archivierten Entwürfe/);

  const detail = { tag: 'div', children: draftNodes({ draft: { ...draft, archived: true }, problem: 'changed elsewhere', nowMs: NOW }, on).filter(Boolean) };
  // TASK-CFT-005: Restore moved under the heading's ⋯, above the rename form; both are still there.
  assert.deepEqual(findAll(detail, (n) => n.tag === 'button').map(textOf).sort(), ['Umbenennen', 'Wiederherstellen']);
  assert.match(detail.children.map(textOf).join(' '), /changed elsewhere/);
});

test('Devices reads the enrolled owner device list and omits revoked devices', async () => {
  const oldWindow = globalThis.window;
  const calls = [];
  const requests = [];
  globalThis.window = { confirm: () => true, fetch: async (path, init = {}) => {
    calls.push(path);
    requests.push({ path, init });
    const body = path === '/api/v1/csrf' ? { token: 'fixture-csrf' }
      : path === '/api/v1/planner/owner' ? { enrolled: true }
        : path.endsWith('/pair-code') ? { code: 'ABCDE-FGHJK', expires_at: '2026-12-12T12:05:00Z' }
          : path.includes('/revoke') ? {}
            : { devices: [
        { id: 'a'.repeat(32), label: 'This phone', current: true, created_at: '2026-12-12T10:00:00Z' },
        { id: 'b'.repeat(32), label: 'Revoked tablet', current: false, created_at: '2026-12-12T10:00:00Z', revoked_at: '2026-12-12T11:00:00Z' },
      ] };
    return { status: 200, json: async () => body };
  } };
  const container = new FakeNode('main');
  try {
    getView('devices').render(container, {});
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, ['/api/v1/planner/owner', '/api/v1/planner/owner/devices']);
    assert.match(textOf(container), /This phone \(dieses Gerät\)/);
    assert.doesNotMatch(textOf(container), /Revoked tablet/);
    assert.deepEqual(findAll(container, (node) => node.tag === 'button').map(textOf), ['Weiteres Gerät koppeln', 'Dieses Gerät widerrufen']);
    await findAll(container, (node) => node.tag === 'button')[0].listeners.click[0]();
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(textOf(container), /ABCDE-FGHJK/);
    const revoke = findAll(container, (node) => node.tag === 'button').find((node) => textOf(node) === 'Dieses Gerät widerrufen');
    await revoke.listeners.click[0]();
    assert.ok(calls.includes('/api/v1/planner/owner/pair-code'));
    assert.ok(calls.includes(`/api/v1/planner/owner/devices/${'a'.repeat(32)}/revoke`));
    for (const request of requests.filter((item) => item.init.method === 'POST')) {
      assert.equal(request.init.headers['X-Nogg-Csrf'], 'fixture-csrf');
    }
  } finally {
    globalThis.window = oldWindow;
  }
});

test('Devices checks enrollment before any device-list read', async () => {
  const oldWindow = globalThis.window;
  const calls = [];
  globalThis.window = { fetch: async (path) => {
    calls.push(path);
    return { status: 200, json: async () => ({ enrolled: false }) };
  } };
  const container = new FakeNode('main');
  try {
    getView('devices').render(container, {});
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, ['/api/v1/planner/owner'], 'unverified browsers never enumerate devices');
    assert.match(textOf(container), /Dieses Gerät ist nicht registriert/);
    assert.deepEqual(findAll(container, (node) => node.tag === 'button').map(textOf), ['Dieses Gerät registrieren', 'Dieses Gerät koppeln']);
  } finally {
    globalThis.window = oldWindow;
  }
});

test('after an enrolment or a pairing Geräte offers Zurück to the page the owner came from (TASK-CS2-016)', async () => {
  const { noteRoute } = await import('../web/router.js');
  const oldWindow = globalThis.window;
  for (const [act, from] of [['Dieses Gerät registrieren', '#/chat/abc'], ['Dieses Gerät koppeln', '#/cockpit']]) {
    noteRoute(from);
    noteRoute('#/devices');
    let enrolled = false;
    const posts = [];
    globalThis.window = { navigator: { userAgent: 'test' }, fetch: async (path, init = {}) => {
      if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 'fixture-csrf' }) };
      if (init.method === 'POST') { posts.push(path); enrolled = true; return { status: 200, json: async () => ({ enrolled: true }) }; }
      if (path.endsWith('/owner/devices')) return { status: 200, json: async () => ({ devices: [] }) };
      return { status: 200, json: async () => ({ enrolled }) };
    } };
    const container = new FakeNode('main');
    try {
      getView('devices').render(container, {});
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(find(container, (n) => n.tag === 'a' && textOf(n) === 'Zurück'), null, 'no way back before the act');
      const button = find(container, (n) => n.tag === 'button' && textOf(n) === act);
      if (button.listeners.click) await button.listeners.click[0]();
      else await find(container, (n) => n.tag === 'form').listeners.submit[0]({ preventDefault() {} });
      for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
      assert.equal(posts.length, 1, act);
      const back = find(container, (n) => n.tag === 'a' && textOf(n) === 'Zurück');
      assert.equal(back?.getAttribute('href'), from, `${act} leads back to ${from}`);
    } finally {
      globalThis.window = oldWindow;
    }
  }
});

test('the router knows the Planner, its archived filter and a draft, and nothing malformed', async () => {
  const { parseRoute, sectionOf } = await import('../web/router.js');
  assert.deepEqual(parseRoute('#/planner'), { view: 'planner', params: { archived: '0' } });
  assert.deepEqual(parseRoute('#/planner?archived=1'), { view: 'planner', params: { archived: '1' } });
  assert.deepEqual(parseRoute(`#/planner/${'f'.repeat(32)}`), { view: 'planner', params: { id: 'f'.repeat(32), archived: '0' } });
  assert.deepEqual(parseRoute('#/devices'), { view: 'devices', params: {} });
  for (const hash of ['#/planner/../secret', '#/planner/ABC', `#/planner/${'f'.repeat(32)}/x`]) {
    assert.equal(parseRoute(hash).view, 'not-found', hash);
  }
  assert.equal(sectionOf(parseRoute(`#/planner/${'f'.repeat(32)}`)), 'work');
});

// --- the contract: schemas/console-api/v1/planner.schema.json ---------------------------------

/** The subset of JSON Schema the planner contract uses, enough to hold the routes to it. */
function conforms(schema, value, defs, where = '$') {
  if (schema.$ref) return conforms(defs[schema.$ref.replace('#/$defs/', '')], value, defs, where);
  if (schema.oneOf) {
    const fits = schema.oneOf.filter((option) => { try { conforms(option, value, defs, where); return true; } catch { return false; } });
    assert.equal(fits.length, 1, `${where} fits ${fits.length} of the oneOf options`);
    return true;
  }
  if (schema.enum) assert.ok(schema.enum.includes(value), `${where}: ${value} is not in the enum`);
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value;
  if (schema.type) assert.ok(schema.type === type || (schema.type === 'number' && type === 'integer'), `${where} is ${type}, not ${schema.type}`);
  if (schema.pattern) assert.match(value, new RegExp(schema.pattern), where);
  if (schema.format === 'date-time') assert.ok(Number.isFinite(Date.parse(value)), `${where} is a time`);
  if (schema.maxLength) assert.ok([...value].length <= schema.maxLength, where);
  if (type === 'object') {
    for (const key of schema.required ?? []) assert.ok(key in value, `${where}.${key} is required`);
    for (const [key, item] of Object.entries(value)) {
      if (schema.properties?.[key]) conforms(schema.properties[key], item, defs, `${where}.${key}`);
      else assert.notEqual(schema.additionalProperties, false, `${where}.${key} is not in the contract`);
    }
  }
  if (type === 'array' && schema.items) value.forEach((item, i) => conforms(schema.items, item, defs, `${where}[${i}]`));
  return true;
}

test('the planner contract: the examples and the real answers conform to the schema', async () => {
  const schemaDir = new URL('../../schemas/console-api/v1/', import.meta.url);
  const schema = JSON.parse(readFileSync(new URL('planner.schema.json', schemaDir), 'utf8'));
  const answers = ['owner', 'devices', 'pair_code', 'revoked', 'draft_list', 'one_draft', 'waiting_list', 'error'];
  for (const name of answers) {
    const examples = schema.$defs[name].examples ?? [];
    assert.ok(examples.length > 0, `${name} has an example`);
    for (const value of examples) {
      conforms(schema.$defs[name], value, schema.$defs, name);
      conforms(schema, value, schema.$defs, `${name} (oneOf)`);
    }
  }
  // What the stores give the routes is held to the same contract.
  const { owners, drafts } = stores(project());
  const first = await owners.enrol('Laptop');
  await owners.redeemPairCode(owners.createPairCode(first).code, 'Phone');
  const draft = drafts.create(first.owner, { title: 'Contract' });
  conforms(schema.$defs.one_draft, { draft }, schema.$defs, 'draft');
  conforms(schema.$defs.draft_list, drafts.list(first.owner), schema.$defs, 'list');
  conforms(schema.$defs.devices, { devices: owners.devices(first) }, schema.$defs, 'devices');
  const { displayCode } = await import('../server/planner/owner.js');
  conforms(schema.$defs.pair_code.properties.code, displayCode(owners.createPairCode(first).code), schema.$defs, 'code');
});

// TASK-SRF-004: the bounded lock, pruning of empty owners and whole creates.
test('a stale lock is taken over by exactly one of two contenders', async () => {
  const { stateDir } = project();
  const lock = join(stateDir, 'x.lock');
  const dead = spawnSync(process.execPath, ['-e', '']).pid; // a pid that has exited
  writeDoc(lock, { pid: dead, at: new Date(NOW).toISOString() });
  let inside = 0;
  let most = 0;
  const run = () => withFileLock(lock, async () => {
    inside += 1;
    most = Math.max(most, inside);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    inside -= 1;
    return true;
  });
  assert.deepEqual(await Promise.all([run(), run()]), [true, true]);
  assert.equal(most, 1, 'never two holders at once');
  assert.ok(!existsSync(lock) && !existsSync(`${lock}.taking`), 'nothing left behind');
});

test('a takeover claimed by another process is waited for, and the wait is bounded', async () => {
  const { stateDir } = project();
  const lock = join(stateDir, 'y.lock');
  writeDoc(lock, { pid: spawnSync(process.execPath, ['-e', '']).pid, at: new Date(NOW).toISOString() });
  writeDoc(`${lock}.taking`, { pid: process.pid, at: new Date().toISOString() });
  const started = Date.now();
  await assert.rejects(withFileLock(lock, () => true, { waitMs: 60 }), (e) => e instanceof PlannerUnavailable && e.code === 'busy');
  assert.ok(Date.now() - started < 1000);
  assert.ok(existsSync(lock), 'the lock is not removed without the claim');
});

test('a failed create leaves no file under its name', () => {
  const { stateDir } = project();
  const path = join(stateDir, 'doc.json');
  assert.throws(() => createDoc(path, { a: 1 }, { write: () => { throw new Error('disk full'); } }), /disk full/);
  assert.deepEqual(readdirSync(stateDir), []);
  assert.equal(createDoc(path, { a: 1 }), true);
  assert.equal(createDoc(path, { a: 2 }), false);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).a, 1);
});

/** Fill the owner folders up to MAX_OWNER_DIRS with owners that have no active device. */
function fillWithEmptyOwners(state, createdAt) {
  state.ensure('owners');
  const names = [];
  for (let i = 0; i < MAX_OWNER_DIRS; i += 1) {
    const owner = `e${i.toString(16).padStart(31, '0')}`;
    state.ensure('owners', owner);
    writeDoc(state.path('owners', owner, 'owner.json'), {
      owner, project: state.project, created_at: createdAt, devices: [{ id: 'd'.repeat(32), revoked_at: createdAt }],
    });
    names.push(owner);
  }
  return names;
}

test('empty owners are pruned at the folder limit only after the grace period, never one with a draft', async () => {
  let now = NOW;
  const { state, owners, drafts } = stores(project(), () => now);
  const names = fillWithEmptyOwners(state, new Date(NOW).toISOString());
  drafts.create(names[0], { title: 'Kept' });
  await assert.rejects(() => owners.enrol(), (e) => e.code === 'owner_limit', 'within the grace period');
  now = NOW + OWNER_GRACE_MS + 1;
  const made = await owners.enrol();
  assert.ok(made.key);
  const left = readdirSync(state.path('owners')).filter((n) => /^[0-9a-f]{32}$/.test(n));
  assert.deepEqual(left.sort(), [names[0], made.owner].sort(), 'only the owner with a draft and the new one');
});

// Security review of PR #671.
test('a takeover never removes a newer lock that reuses the judged inode', () => {
  const { stateDir } = project();
  const lock = join(stateDir, 'z.lock');
  writeDoc(lock, { pid: process.pid, at: new Date().toISOString(), nonce: 'newer' });
  const now = lockIdentity(lock);
  // A contender judged an older lock with the same inode and mtime but another nonce.
  assert.equal(takeOver(lock, { ...now, held: { ...now.held, nonce: 'older' } }), false);
  assert.equal(takeOver(lock, { ...now, mtimeMs: now.mtimeMs - 1 }), false);
  assert.ok(existsSync(lock), 'the newer lock stays');
  assert.ok(!existsSync(`${lock}.taking`));
  assert.equal(takeOver(lock, now), true, 'the very lock judged stale goes');
});

test('a holder whose lock was taken over does not remove the new holder\'s lock', async () => {
  const { stateDir } = project();
  const lock = join(stateDir, 'w.lock');
  await withFileLock(lock, () => {
    // Taken over meanwhile: the lock is now another process's.
    writeDoc(lock, { pid: process.pid, at: new Date().toISOString(), nonce: 'someone-else' });
  });
  assert.equal(lockIdentity(lock).held.nonce, 'someone-else');
});

test('a pairing code refused as busy stays usable', async () => {
  const where = project();
  const state = openPlannerState(where);
  const owners = createOwners(state, { now: () => NOW, lockWaitMs: 30 });
  const first = await owners.enrol('Laptop');
  const { code } = owners.createPairCode(first);
  const lock = state.path('owners', `${first.owner}.lock`);
  writeDoc(lock, { pid: process.pid, at: new Date().toISOString(), nonce: 'held' });
  await assert.rejects(() => owners.redeemPairCode(code, 'Phone'), (e) => e instanceof OwnerRefused && e.code === 'busy');
  rmSync(lock);
  assert.ok((await owners.redeemPairCode(code, 'Phone')).key, 'the code still works once');
  await assert.rejects(() => owners.redeemPairCode(code, 'Again'), (e) => e.code === 'bad_code');
});

test('an owner record with an unreadable date is never pruned', async () => {
  const { state, owners } = stores(project(), () => NOW + 10 * OWNER_GRACE_MS);
  const names = fillWithEmptyOwners(state, new Date(NOW).toISOString());
  for (const owner of names) {
    writeDoc(state.path('owners', owner, 'owner.json'), { owner, project: state.project, created_at: 'not a date', devices: [] });
  }
  await assert.rejects(() => owners.enrol(), (e) => e.code === 'owner_limit');
  assert.equal(readdirSync(state.path('owners')).filter((n) => /^[0-9a-f]{32}$/.test(n)).length, MAX_OWNER_DIRS);
});

// --- the "Neue Idee" form and its prefill link (TASK-CAX-002) ---------------------------------

test('a prefill is cut at 2,000 characters and loses control and format characters', async () => {
  const { parseRoute } = await import('../web/router.js');
  const { cleanPrefill, PREFILL_MAX } = await import('../web/new-idea.js');
  assert.equal(PREFILL_MAX, 2000);
  const hostile = 'A\u0000B\u0007C\u001bD\u007fE\u0085F\u200bG\u202eH\u2066I\ufeffJ\u00adK\u2028L\r\nM';
  assert.equal(cleanPrefill(hostile), 'ABCDEFGHIJKL\nM', 'control and format characters go, a line break stays');
  const long = `${'ä'.repeat(1999)}😀😀x`;
  assert.equal([...cleanPrefill(long)].length, 2000, 'cut by characters, not bytes or UTF-16 units');
  assert.equal(cleanPrefill(long).at(-1), '\ude00', 'the cut keeps the whole last character');
  assert.equal(cleanPrefill(undefined), '');
  // Through the router: decoded once, so an encoded percent stays literal text.
  const route = parseRoute(`#/planner/new?q=${encodeURIComponent('Idee %41 <b>fett</b>\u202e')}`);
  assert.deepEqual(route, { view: 'planner', params: { new: '1', archived: '0', q: 'Idee %41 <b>fett</b>' } });
  assert.equal(parseRoute('#/planner/new?q=%25252541').params.q, '%252541', 'decoded once, never twice');
  assert.equal(parseRoute('#/planner/new?q=%E0%A4%A').params.q.includes('\u0000'), false);
  assert.equal(parseRoute(`#/planner/new?q=${'x'.repeat(5000)}`).params.q.length, 2000);
  assert.deepEqual(parseRoute('#/planner/new'), { view: 'planner', params: { new: '1', archived: '0', q: '' } });
  assert.equal(parseRoute('#/planner/new/x').view, 'not-found');
});

test('an idea gives a one-line draft title of at most 120 characters and a ticket prefill', async () => {
  const { ideaTitle, ticketPrefill, ideaRequests } = await import('../web/new-idea.js');
  assert.equal(ideaTitle('\n  Dark mode für die Konsole  \nmit Details'), 'Dark mode für die Konsole');
  assert.equal([...ideaTitle('t'.repeat(300))].length, 120);
  assert.deepEqual(ticketPrefill(' Titel\nBeschreibung '), { title: 'Titel', description: 'Titel\nBeschreibung' });
  let n = 0;
  const ids = ideaRequests(() => `ID-${(n += 1)}`);
  assert.equal(ids.idFor('a'), 'id-1');
  assert.equal(ids.idFor(' a '), 'id-1', 'the same idea keeps its request id');
  assert.equal(ids.idFor('b'), 'id-2', 'a changed idea is a new request');
});

/** A fake browser for the Ideen view: a recorded fetch, a session store and a location. */
function ideasWindow({ enrolled = () => true } = {}) {
  const calls = [];
  const store = new Map();
  const drafts = new Map(); // request_id -> draft, as the draft route answers a repeat
  const win = {
    location: { hash: '' },
    crypto: { randomUUID: () => `${'0'.repeat(28)}${String(calls.length).padStart(4, '0')}-uuid` },
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    fetch: async (path, init = {}) => {
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ path, method: init.method ?? 'GET', body });
      let answer = {};
      if (path === '/api/v1/csrf') answer = { token: 'fixture-csrf' };
      else if (path === '/api/v1/planner/owner') answer = { enrolled: enrolled() };
      else if (path.startsWith('/api/v1/planner/drafts') && init.method !== 'POST') answer = { drafts: [], total: 0 };
      else if (path === '/api/v1/planner/drafts') {
        if (!drafts.has(body.request_id)) drafts.set(body.request_id, { id: (drafts.size + 1).toString(16).padStart(32, 'a'), title: body.title, version: 1 });
        return { status: 201, json: async () => ({ draft: drafts.get(body.request_id) }) };
      } else if (path.endsWith('/retention')) answer = { retention: { days: 0 } };
      else if (path.endsWith('/enrol') || path.endsWith('/pair')) answer = {};
      return { status: 200, json: async () => answer };
    },
  };
  return { win, calls, store, drafts };
}
const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const ideaField = (root) => findAll(root, (n) => n.tag === 'textarea' && n.getAttribute('name') === 'idea')[0];
const buttonNamed = (root, label) => findAll(root, (n) => n.tag === 'button').find((n) => textOf(n) === label);

async function withIdeas(fake, run) {
  const old = globalThis.window;
  globalThis.window = fake.win;
  try { await run(); } finally { globalThis.window = old; getView('planner').leave(); }
}

test('a prefill creates no draft, no ticket and no chat turn', async () => {
  const { parseRoute } = await import('../web/router.js');
  const fake = ideasWindow();
  await withIdeas(fake, async () => {
    const container = new FakeNode('main');
    getView('planner').render(container, parseRoute(`#/planner/new?q=${encodeURIComponent('Baue\u202e einen Export')}`).params);
    await settle();
    assert.equal(ideaField(container).value, 'Baue einen Export', 'the field shows the cleaned text');
    assert.deepEqual(fake.calls.filter((c) => c.method !== 'GET'), [], 'nothing is posted: no draft, no ticket, no turn');
    assert.ok(fake.calls.every((c) => !/turn|actions/.test(c.path)));
    assert.equal(fake.store.size, 0, 'no hand-over to the ticket form');
    assert.equal(fake.win.location.hash, '', 'the page stays where it is');
  });
});

test('an enrolled owner\'s idea becomes one draft with the idea unsent in the composer, and a repeated press reuses it', async () => {
  const fake = ideasWindow();
  await withIdeas(fake, async () => {
    const container = new FakeNode('main');
    getView('planner').render(container, { archived: '0' });
    await settle();
    const field = ideaField(container);
    field.value = 'Exportiere Tickets als CSV\nmit allen Spalten';
    for (const listener of field.listeners.input) listener({ target: field });
    const plan = buttonNamed(container, 'Mit dem Planer ausarbeiten');
    await plan.listeners.click[0]();
    await plan.listeners.click[0]();
    const creates = fake.calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/planner/drafts');
    assert.equal(creates.length, 2);
    assert.equal(creates[0].body.title, 'Exportiere Tickets als CSV', 'titled from the first line');
    assert.equal(creates[0].body.request_id, creates[1].body.request_id, 'a repeat sends the same request id');
    assert.equal(fake.drafts.size, 1, 'one draft');
    const [draft] = fake.drafts.values();
    assert.equal(fake.win.location.hash, `#/planner/${draft.id}`);
    assert.equal(fake.store.get(`nogg-planner-unsent-${draft.id}`), 'Exportiere Tickets als CSV\nmit allen Spalten', 'the idea waits in the composer');
    assert.ok(fake.calls.every((c) => !/\/turn|\/chat\b|actions/.test(c.path)), 'no chat turn is sent');
  });
});

test('a device that is not enrolled enrols inside the form and keeps the idea', async () => {
  let enrolled = false;
  const fake = ideasWindow({ enrolled: () => enrolled });
  await withIdeas(fake, async () => {
    const container = new FakeNode('main');
    getView('planner').render(container, { archived: '0' });
    await settle();
    const form = findAll(container, (n) => (n.getAttribute('class') ?? '').includes('new-idea'))[0];
    assert.ok(form, 'the form is shown to a device that is not enrolled');
    assert.ok(buttonNamed(form, 'Dieses Gerät registrieren') && buttonNamed(form, 'Dieses Gerät koppeln'), 'enrol and pair sit inside the form');
    assert.ok(buttonNamed(form, 'Mit dem Planer ausarbeiten').disabled, 'the planner choice waits for enrolment');
    const field = ideaField(container);
    field.value = 'Eine Idee vor der Anmeldung';
    for (const listener of field.listeners.input) listener({ target: field });
    enrolled = true;
    await buttonNamed(form, 'Dieses Gerät registrieren').listeners.click[0]();
    await settle();
    assert.ok(fake.calls.some((c) => c.method === 'POST' && c.path === '/api/v1/planner/owner/enrol'));
    assert.equal(ideaField(container).value, 'Eine Idee vor der Anmeldung', 'the idea is still in the field');
    assert.equal(buttonNamed(container, 'Mit dem Planer ausarbeiten').disabled, false, 'either choice is open now');
    assert.equal(buttonNamed(container, 'Direkt als Ticket anlegen').disabled, false);
    assert.equal(buttonNamed(container, 'Dieses Gerät registrieren'), undefined);
  });
});

// TASK-CST-003 pins the request it reuses: plannerClient.create posts only {title, request_id} to the
// existing owner-gated draft route, with the form token.
test('TASK-CST-003 pin: plannerClient.create posts {title, request_id} to /api/v1/planner/drafts', async () => {
  const { plannerClient } = await import('../web/planner-client.js');
  const seen = [];
  const fetchFn = async (url, init = {}) => {
    seen.push({ url, init });
    if (url === '/api/v1/csrf') return { status: 200, ok: true, json: async () => ({ token: 't' }) };
    return { status: 201, ok: true, json: async () => ({ draft: { id: 'd1' } }) };
  };
  const r = await plannerClient(fetchFn).create('Titel', 'req-1');
  assert.equal(r.ok, true);
  const post = seen.find((s) => s.url === '/api/v1/planner/drafts');
  assert.equal(post.init.method, 'POST');
  assert.equal(post.init.headers['X-Nogg-Csrf'], 't');
  assert.deepEqual(JSON.parse(post.init.body), { title: 'Titel', request_id: 'req-1' });
});

// --- TASK-CFT-005: the chat-first planner draft ------------------------------------------------

const DRAFT_ID = 'f'.repeat(32);
function draftWindow() {
  const calls = [];
  const store = new Map();
  const draft = { id: DRAFT_ID, title: 'Phone planning', version: 2, archived: false,
    created_at: '2026-12-12T11:00:00Z', updated_at: '2026-12-12T11:30:00Z' };
  const win = {
    location: { hash: '' },
    crypto: { randomUUID: () => 'r'.repeat(32) },
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    fetch: async (path, init = {}) => {
      calls.push({ path, method: init.method ?? 'GET' });
      let answer = {};
      if (path === '/api/v1/csrf') answer = { token: 'fixture-csrf' };
      else if (path === '/api/v1/planner/owner') answer = { enrolled: true };
      else if (path === `/api/v1/planner/drafts/${DRAFT_ID}`) answer = { draft };
      else if (path.endsWith('/retention')) answer = { retention: { archived_days: null } };
      else return { status: 404, json: async () => ({ error: { code: 'not_found', message: 'fixture' } }) };
      return { status: 200, json: async () => answer };
    },
  };
  return { win, calls, store };
}
const byClass = (root, name) => findAll(root, (n) => (n.getAttribute('class') ?? '').split(/\s+/).includes(name))[0];
const sheetOf = (root, name) => findAll(root, (n) => n.getAttribute('id') === `planner-sheet-${name}`)[0];

async function openDraft(fake) {
  const container = new FakeNode('main');
  getView('planner').render(container, { id: DRAFT_ID });
  await settle();
  return container;
}

test('a draft opens on the chat with Plan and Quellen closed', async () => {
  const fake = draftWindow();
  await withIdeas(fake, async () => {
    const page = await openDraft(fake);
    assert.ok(findAll(page, (n) => n.tag === 'textarea' && n.getAttribute('name') === 'message')[0], 'the composer is shown');
    assert.equal(sheetOf(page, 'plan').hasAttribute('hidden'), true);
    assert.equal(sheetOf(page, 'sources').hasAttribute('hidden'), true);
    const row = byClass(page, 'planner-sheet-row');
    assert.deepEqual(findAll(row, (n) => n.tag === 'button').map(textOf), ['Plan', 'Quellen']);
    assert.equal(byClass(page, 'planner-more').hasAttribute('open'), false, 'the ⋯ menu starts closed');
    assert.ok(byClass(byClass(page, 'planner-chat-chips'), 'planner-interview'), 'the interview sits in the chat, above the composer');
  });
});

test('typing, opening Plan and closing it keeps the unsent text', async () => {
  const fake = draftWindow();
  await withIdeas(fake, async () => {
    const page = await openDraft(fake);
    const box = findAll(page, (n) => n.tag === 'textarea' && n.getAttribute('name') === 'message')[0];
    box.value = 'Noch nicht gesendet';
    for (const listener of box.listeners.input ?? []) listener({ target: box });
    buttonNamed(byClass(page, 'planner-sheet-row'), 'Plan').listeners.click[0]();
    assert.equal(sheetOf(page, 'plan').hasAttribute('hidden'), false);
    buttonNamed(sheetOf(page, 'plan'), 'Schließen').listeners.click[0]();
    assert.equal(sheetOf(page, 'plan').hasAttribute('hidden'), true);
    const again = findAll(page, (n) => n.tag === 'textarea' && n.getAttribute('name') === 'message')[0];
    assert.equal(again, box, 'the same composer node stays mounted');
    assert.equal(again.value, 'Noch nicht gesendet');
  });
});

test('every control of a fixture draft is found in the chat, a sheet or the ⋯ menu', async () => {
  const fake = draftWindow();
  await withIdeas(fake, async () => {
    const page = await openDraft(fake);
    let more = byClass(page, 'planner-more');
    more.open = true; more.listeners.toggle[0]();
    await settle();
    more = byClass(page, 'planner-more');
    const chat = findAll(page, (n) => n.getAttribute('id') === 'planner-pane-chat')[0];
    const places = { chat, plan: sheetOf(page, 'plan'), sources: sheetOf(page, 'sources'), more };
    const where = (match) => Object.entries(places).filter(([, root]) => findAll(root, match).length).map(([name]) => name);
    const control = (label) => (n) => (n.tag === 'button' || n.tag === 'a') && textOf(n) === label;
    // The controls of the former layout (heading, tabs, chat, interview, lifetime, retention).
    const former = {
      Archivieren: 'more', 'Als JSON exportieren': 'more', 'Dauerhaft löschen …': 'more', Speichern: 'more',
      Senden: 'chat', 'Stopp': 'chat',
    };
    for (const [label, expected] of Object.entries(former)) {
      assert.deepEqual(where(control(label)), [expected], `${label} is under ${expected}`);
    }
    assert.ok(findAll(more, (n) => n.tag === 'select' && n.getAttribute('name') === 'archived_days').length, 'retention is under ⋯');
    assert.ok(findAll(more, (n) => n.tag === 'time').length, 'the times are under ⋯');
    const rename = buttonNamed(page, 'Umbenennen');
    assert.ok(rename && !more.contains(rename), 'rename stays visible');
    assert.equal(byClass(page, 'planner-sheet-row').children.length, 2, 'Plan and Quellen still open their panes');
    assert.ok(byClass(page, 'planner-tabs') === undefined, 'the tab row is gone');
    assert.ok(fake.calls.every((c) => c.method === 'GET'), 'opening the draft posts nothing');
  });
});

test('opening a draft sends the requests it sent before; ⋯ reads retention only when opened', async () => {
  const fake = draftWindow();
  await withIdeas(fake, async () => {
    const page = await openDraft(fake);
    const opened = fake.calls.map((c) => `${c.method} ${c.path}`);
    assert.deepEqual(opened.slice(0, 2), ['GET /api/v1/planner/owner', `GET /api/v1/planner/drafts/${DRAFT_ID}`]);
    assert.ok(opened.every((c) => !c.endsWith('/retention')), 'no retention read on open');
    assert.ok(fake.calls.every((c) => c.method === 'GET'));
    const more = byClass(page, 'planner-more');
    more.open = true; more.listeners.toggle[0]();
    await settle();
    assert.equal(fake.calls.filter((c) => c.path.endsWith('/retention')).length, 1, 'one read when ⋯ opens');
    assert.equal(byClass(page, 'planner-more').hasAttribute('open'), true, 'the menu stays open after the read');
  });
});

test('a sheet takes the focus, Escape anywhere closes it and the focus returns to its opener', async () => {
  const { plannerPanes } = await import('../web/views/planner-panes.js');
  const keys = [];
  const doc = globalThis.document;
  const oldAdd = doc.addEventListener; const oldRemove = doc.removeEventListener;
  doc.addEventListener = (type, fn) => keys.push(fn);
  doc.removeEventListener = (type, fn) => keys.splice(keys.indexOf(fn), 1);
  try {
    const workspace = plannerPanes();
    const focused = [];
    const opener = buttonNamed(workspace.tabs, 'Plan');
    const closer = buttonNamed(workspace.sheets.plan, 'Schließen');
    opener.focus = () => focused.push('opener'); closer.focus = () => focused.push('close');
    opener.listeners.click[0]();
    assert.deepEqual(focused, ['close'], 'focus moves into the sheet');
    assert.equal(keys.length, 1, 'Escape is heard page-wide while open');
    keys[0]({ key: 'Escape' });
    assert.equal(workspace.sheets.plan.hasAttribute('hidden'), true);
    assert.deepEqual(focused, ['close', 'opener'], 'focus returns to the opener');
    assert.equal(keys.length, 0, 'the page-wide listener goes with the sheet');
  } finally { doc.addEventListener = oldAdd; doc.removeEventListener = oldRemove; }
});

test('the interview offers its prompts and suggested answers as chips', async () => {
  const { interviewNodes } = await import('../web/views/planner-interview-panel.js');
  const chips = (nodes) => findAll({ tag: 'div', children: nodes }, (n) => n.tag === 'button' && (n.getAttribute('class') ?? '').includes('planner-chip')).map(textOf);
  const on = new Proxy({}, { get: () => () => {} });
  const idle = interviewNodes({ interview: { mode: 'explore', language: 'en', questions: [], current: null } }, on);
  assert.equal(chips(idle).length, 4, 'each prompt is a chip');
  const q = { id: 'q1', text: 'Who?', status: 'open', suggestions: [{ id: 's1', label: 'Owners', tradeoffs: 'narrow' }] };
  const asking = interviewNodes({ interview: { mode: 'explore', language: 'en', questions: [q], current: 'q1' } }, on);
  assert.deepEqual(chips(asking), ['Owners'], 'a suggested answer is a chip');
});

// TASK-CS2-011: the Ideen page has one creator, and the retention keeps its explicit Save.
test('the draft list offers no second creator and retention waits for Save', async () => {
  const { find, textOf } = await import('./helpers/fake-dom.js');
  const { listNodes } = await import('../web/views/planner.js');
  const { retentionNodes } = await import('../web/views/planner-lifetime.js');
  const page = document.createElement('div');
  page.append(...listNodes({ list: { drafts: [] } }, { search() {}, archive() {} }).filter(Boolean));
  assert.equal(find(page, (n) => n.tag === 'button' && /Entwurf/.test(textOf(n))), null);
  assert.doesNotMatch(textOf(page), /Neuer Entwurf/);
  const saved = [];
  const form = retentionNodes({ retention: { archived_days: null } }, { retention: (days) => saved.push(days) });
  const select = find(form, (n) => n.tag === 'select');
  select.value = '30';
  (select.listeners?.change ?? []).forEach((fn) => fn({ target: select }));
  assert.deepEqual(saved, [], 'choosing a value saves nothing');
  find(form, (n) => n.tag === 'form').listeners.submit[0]({ preventDefault() {} });
  assert.deepEqual(saved, [30]);
});
