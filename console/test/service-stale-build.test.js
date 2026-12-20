// SPEC-0smcb: the always-on Console reads console/web once at start. After a merge it keeps serving
// the old build; `nogg console service status` must say so (STALE) instead of looking healthy, and
// must say "unknown" whenever the record does not belong to the running service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadAssets } from '../server/assets.js';
import {
  SERVED_BUILD_FILE, buildFreshness, readServedBuild, recordServedBuild, stampBuild, writeServedBuild,
} from '../server/build-info.js';
import { status } from '../server/service.js';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'stale-build-'));
  const web = join(dir, 'web');
  const state = join(dir, 'state');
  mkdirSync(web);
  mkdirSync(state, { mode: 0o700 });
  writeFileSync(join(web, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  writeFileSync(join(web, 'app.js'), 'export const v = 1;\n');
  return { dir, web, state, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

const ctxOf = (f, out, { alive = true, active = 'active' } = {}) => ({
  root: f.dir, stateDir: f.state, env: {}, out: (line) => out.push(line), isTTY: false, now: () => 0,
  pidAlive: () => alive,
  systemctl: async (args) => ({ status: 0, stdout: args[0] === 'is-enabled' ? 'enabled\n' : `${active}\n`, stderr: '' }),
});

const served = (f) => {
  const identity = stampBuild(loadAssets(f.web));
  writeServedBuild(f.state, identity, { webDir: f.web, now: () => 0, pid: 4242 });
  return identity;
};

const noPath = (f, lines) => {
  const text = lines.join('\n');
  assert.ok(!text.includes(f.dir) && !text.includes('/web'), `no path in: ${text}`);
  assert.ok(!/secret|token|cookie/i.test(text), `no secret in: ${text}`);
};

test('service status reports STALE when the served web dir changes under a running service', async () => {
  const f = fixture();
  try {
    const identity = served(f);
    assert.equal(readServedBuild(f.state).build_id, identity.id);
    const before = [];
    assert.equal((await status({}, ctxOf(f, before))).build.state, 'current');
    assert.match(before.join('\n'), new RegExp(`build ${identity.id}: current`));

    writeFileSync(join(f.web, 'app.js'), 'export const v = 2;\n');
    const after = [];
    assert.equal((await status({}, ctxOf(f, after))).build.state, 'stale');
    assert.match(after.join('\n'), /STALE/);
    assert.match(after.join('\n'), /systemctl --user restart/);
    noPath(f, [...before, ...after]);
  } finally {
    f.remove();
  }
});

for (const [name, setup, opts] of [
  ['a missing record while active', () => {}, {}],
  ['a dead pid', (f) => served(f), { alive: false }],
  ['a corrupt record', (f) => writeFileSync(join(f.state, SERVED_BUILD_FILE), '{not json', { mode: 0o600 }), {}],
  ['a missing served web dir', (f) => { served(f); rmSync(f.web, { recursive: true }); }, {}],
]) {
  test(`service status says unknown for ${name}`, async () => {
    const f = fixture();
    try {
      setup(f);
      const out = [];
      assert.equal((await status({}, ctxOf(f, out, opts))).build.state, 'unknown');
      assert.match(out.join('\n'), /Web build unknown/);
      noPath(f, out);
    } finally {
      f.remove();
    }
  });
}

test('the service run write path records the build, and a failed write leaves no record or temp file', () => {
  const f = fixture();
  try {
    const identity = stampBuild(loadAssets(f.web));
    const errors = [];
    assert.equal(recordServedBuild(f.state, identity, { webDir: f.web, now: () => 0, pid: 7, err: (l) => errors.push(l) }), true);
    assert.deepEqual(readServedBuild(f.state), { build_id: identity.id, pid: 7, web_dir: f.web, started_at: new Date(0).toISOString() });

    // A later start that cannot record (its web dir is gone) removes the old record.
    assert.equal(recordServedBuild(f.state, identity, { webDir: join(f.dir, 'gone'), now: () => 0, pid: 8, err: (l) => errors.push(l) }), false);
    assert.equal(existsSync(join(f.state, SERVED_BUILD_FILE)), false);
    assert.deepEqual(readdirSync(f.state), []);
    assert.equal(errors.length, 1);
    noPath(f, errors);
  } finally {
    f.remove();
  }
});

test('an unknown served build is never reported as current', () => {
  assert.equal(buildFreshness({ served: null, diskId: 'aaaaaaaaaaaa' }).state, 'unknown');
  assert.equal(buildFreshness({ served: { build_id: 'aaaaaaaaaaaa' }, diskId: null }).state, 'unknown');
  assert.equal(buildFreshness({ served: { build_id: 'aaaaaaaaaaaa' }, diskId: 'aaaaaaaaaaaa' }).state, 'current');
  assert.equal(buildFreshness({ served: { build_id: 'aaaaaaaaaaaa' }, diskId: 'bbbbbbbbbbbb' }).state, 'stale');
});
