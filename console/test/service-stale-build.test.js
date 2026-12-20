// SPEC-0smcb: the always-on Console reads console/web once at start. After a merge it keeps serving
// the old build; `nogg console service status` must say so (STALE) instead of looking healthy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadAssets } from '../server/assets.js';
import { stampBuild, writeServedBuild, readServedBuild, buildFreshness } from '../server/build-info.js';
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

const ctxOf = (f, out) => ({
  root: f.dir, stateDir: f.state, webDir: f.web, env: {}, out: (line) => out.push(line), isTTY: false, now: () => 0,
  systemctl: async (args) => ({ status: 0, stdout: args[0] === 'is-enabled' ? 'enabled\n' : 'active\n', stderr: '' }),
});

test('service status reports STALE when the checkout web build differs from the served one', async () => {
  const f = fixture();
  try {
    const identity = stampBuild(loadAssets(f.web));
    writeServedBuild(f.state, identity, { now: () => 0 });
    assert.equal(readServedBuild(f.state).build_id, identity.id);

    const before = [];
    const fresh = await status({}, ctxOf(f, before));
    assert.equal(fresh.build.state, 'current');
    assert.match(before.join('\n'), new RegExp(`build ${identity.id}: current`));

    // A develop merge changes the files on disk; the running service still serves the old map.
    writeFileSync(join(f.web, 'app.js'), 'export const v = 2;\n');
    const after = [];
    const stale = await status({}, ctxOf(f, after));
    assert.equal(stale.build.state, 'stale');
    assert.match(after.join('\n'), /STALE/);
    assert.match(after.join('\n'), /systemctl --user restart/);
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
