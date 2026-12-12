// TASK-NCW-007: owners, paired devices and private drafts. Small: ownership, the state version,
// malformed ids and redaction, against the stores directly. Medium: the routes on a real server
// on 127.0.0.1 port 0, with a fixed login and the real CSRF check; nothing sleeps.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlannerUnavailable, STATE_VERSION, openPlannerState, projectIdOf } from '../server/planner/store.js';
import { DraftRefused, TITLE_MAX, cleanTitle, createDrafts } from '../server/planner/drafts.js';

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
  return { state, drafts: createDrafts(state, { now }) };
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
