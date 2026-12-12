// TASK-NCW-007: owners, paired devices and private drafts. Small: ownership, the state version,
// malformed ids and redaction, against the stores directly. Medium: the routes on a real server
// on 127.0.0.1 port 0, with a fixed login and the real CSRF check; nothing sleeps.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlannerUnavailable, STATE_VERSION, openPlannerState, projectIdOf } from '../server/planner/store.js';
import { DraftRefused, TITLE_MAX, cleanTitle, createDrafts } from '../server/planner/drafts.js';
import {
  MAX_ACTIVE_DEVICES, OwnerRefused, PAIR_TTL_MS, cleanLabel, createOwners, normalizeCode,
} from '../server/planner/owner.js';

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

test('an enrolled owner sees only its own drafts; a second owner starts empty', () => {
  const where = project();
  const { owners, drafts } = stores(where);
  const a = owners.enrol('Laptop');
  const b = owners.enrol('Phone');
  assert.notEqual(a.owner, b.owner);
  assert.deepEqual(owners.identify(a.key), { owner: a.owner, device: a.device });
  const mine = drafts.create(a.owner, { title: 'Mine' });
  assert.deepEqual(drafts.list(b.owner).drafts, [], 'enrolling never adopts another history');
  assert.throws(() => drafts.get(b.owner, mine.id), (e) => e.code === 'unknown_draft');
});

test('malformed keys, codes and device ids never reach the file system', () => {
  const { owners } = stores(project());
  const { owner } = owners.enrol();
  for (const key of ['', 'x', '../../secret', 'a'.repeat(44), null, {}, `${'a'.repeat(42)}/`]) {
    assert.equal(owners.identify(key), null, String(key));
  }
  for (const code of ['', 'ABCDE', 'ABCDE-FGHIL', '0123456789A', 'abcde fghjk!', null, 'x'.repeat(64)]) {
    assert.equal(normalizeCode(code), null, String(code));
  }
  assert.equal(normalizeCode('abcde-fghjk'), 'ABCDEFGHJK');
  for (const id of ['../x', 'A'.repeat(32)]) {
    assert.throws(() => owners.revoke({ owner, device: 'x' }, id), (e) => e.code === 'bad_device');
  }
});

test('a device lookup that is a link is refused; a key of another project matches nothing', () => {
  const { state, owners } = stores(project());
  const a = owners.enrol();
  assert.equal(stores(project()).owners.identify(a.key), null);
  const [name] = readdirSync(state.path('devices'));
  rmSync(state.path('devices', name));
  symlinkSync('/etc/passwd', state.path('devices', name));
  assert.throws(() => owners.identify(a.key), (e) => e.code === 'state_unsafe');
});

test('pairing: a single-use, short-lived code; revocation ends a key at once', () => {
  let now = NOW;
  const { state, owners } = stores(project(), () => now);
  const first = owners.enrol('Laptop');
  const { code } = owners.createPairCode(first);
  const second = owners.redeemPairCode(code.toLowerCase(), 'Phone');
  assert.equal(second.owner, first.owner);
  assert.throws(() => owners.redeemPairCode(code, 'Again'), (e) => e instanceof OwnerRefused && e.code === 'bad_code', 'single use');
  const late = owners.createPairCode(first).code;
  now += PAIR_TTL_MS;
  assert.throws(() => owners.redeemPairCode(late), (e) => e.code === 'bad_code', 'expired');
  assert.throws(() => owners.redeemPairCode(late), (e) => e.code === 'bad_code', 'an expired code is gone too');
  const older = owners.createPairCode(first).code;
  const newer = owners.createPairCode(first).code;
  assert.throws(() => owners.redeemPairCode(older), (e) => e.code === 'bad_code', 'a new code supersedes the earlier one');
  owners.redeemPairCode(newer, 'Tablet');
  assert.equal(owners.devices(first).filter((d) => !d.revoked_at).length, 3);
  owners.revoke(first, second.device);
  assert.equal(owners.identify(second.key), null);
  assert.ok(owners.identify(first.key));
  // A code made by a device that is revoked before it is used does not pair.
  const orphan = owners.createPairCode(owners.identify(first.key)).code;
  owners.revoke(first, first.device);
  assert.throws(() => owners.redeemPairCode(orphan), (e) => e.code === 'bad_code');
  assert.equal(readdirSync(state.path('pairing')).length, 0);
});

test('limits: active devices per owner and label text', () => {
  const { owners } = stores(project());
  const first = owners.enrol();
  for (let i = 1; i < MAX_ACTIVE_DEVICES; i += 1) owners.redeemPairCode(owners.createPairCode(first).code);
  assert.throws(() => owners.createPairCode(first), (e) => e.code === 'device_limit');
  assert.equal(cleanLabel('\u0000Phone\u2028 of mine '), 'Phone of mine');
  assert.equal(cleanLabel(''), 'Device');
  assert.equal(cleanLabel('x'.repeat(200)).length, 60);
});

test('redaction: no key, code, label or title is in the audit or the device list', () => {
  const { state, owners, drafts } = stores(project());
  const first = owners.enrol('Secret laptop name');
  const { code } = owners.createPairCode(first);
  const second = owners.redeemPairCode(code, 'Phone');
  drafts.create(first.owner, { title: 'private roadmap thoughts' });
  owners.revoke(first, second.device);
  assert.throws(() => owners.redeemPairCode('ZZZZZ-ZZZZZ'));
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
