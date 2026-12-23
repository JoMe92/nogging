#!/usr/bin/env bash
# Three-way copying and installed-manifest integration (TASK-PVE-002).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
if ! command -v node >/dev/null 2>&1; then
  echo 'ok   - skipped (node not installed)'
  exit 0
fi

node - "$root" <<'NODE'
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = process.argv[2];
const store = require(path.join(root, 'bin/lib/manifest-store'));
const fsops = require(path.join(root, 'bin/lib/fsops'));
const install = require(path.join(root, 'bin/lib/install'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nogging-manifest-update-'));
let count = 0;

function check(name, fn) {
  fn();
  console.log(`ok   - ${name}`);
}

function fixture({ current, recorded, next = 'upstream\n', dryRun = false, force = false, mode } = {}) {
  const targetRoot = path.join(work, String(++count));
  fs.mkdirSync(targetRoot);
  const rel = 'scripts/tool';
  const dest = path.join(targetRoot, rel);
  const source = path.join(targetRoot, 'source');
  fs.writeFileSync(source, next);
  if (current != null) {
    fs.mkdirSync(path.dirname(dest));
    fs.writeFileSync(dest, current, { mode: 0o600 });
  }
  const installedManifest = {
    manifest_version: 1, nogging_version: 'old',
    files: recorded == null ? {} : { [rel]: store.sha256(recorded) },
  };
  const ctx = {
    targetRoot, dryRun, force, installedManifest, warnings: [], log: new fsops.ChangeLog(),
    nextInstalledManifest: { ...installedManifest, files: { ...installedManifest.files } },
  };
  return { ctx, dest, rel, run: () => fsops.copyFile(source, rel, ctx, { mode }) };
}

function snapshot(dir) {
  const files = {};
  function walk(abs, rel = '') {
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const child = path.join(abs, ent.name);
      const key = path.posix.join(rel, ent.name);
      if (ent.isDirectory()) walk(child, key);
      else files[key] = { bytes: fs.readFileSync(child).toString('hex'), mode: fs.statSync(child).mode };
    }
  }
  walk(dir);
  return files;
}

try {
  check('missing file is created and its upstream digest recorded', () => {
    const f = fixture({ mode: 0o755 });
    assert.strictEqual(f.run(), 'create');
    assert.strictEqual(fs.readFileSync(f.dest, 'utf8'), 'upstream\n');
    assert.strictEqual(fs.statSync(f.dest).mode & 0o777, 0o755);
    assert.strictEqual(f.ctx.nextInstalledManifest.files[f.rel], store.sha256('upstream\n'));
  });

  check('identical content stays untouched and becomes the accepted baseline', () => {
    const f = fixture({ current: 'upstream\n', recorded: 'older', mode: 0o755 });
    // Already executable, so no mode repair applies.
    fs.chmodSync(f.dest, 0o755);
    const before = fs.statSync(f.dest);
    assert.strictEqual(f.run(), 'unchanged');
    const after = fs.statSync(f.dest);
    assert.strictEqual(after.mtimeMs, before.mtimeMs);
    assert.strictEqual(after.ctimeMs, before.ctimeMs);
    assert.strictEqual(f.ctx.nextInstalledManifest.files[f.rel], store.sha256('upstream\n'));
  });

  check('clean upstream change updates the destination and baseline', () => {
    const f = fixture({ current: 'previous', recorded: 'previous' });
    assert.strictEqual(f.run(), 'update');
    assert.strictEqual(fs.readFileSync(f.dest, 'utf8'), 'upstream\n');
    assert.strictEqual(f.ctx.nextInstalledManifest.files[f.rel], store.sha256('upstream\n'));
    assert.deepStrictEqual(f.ctx.warnings, []);
  });

  check('local edit is preserved with a warning, sidecar, and old baseline', () => {
    const f = fixture({ current: 'local edit', recorded: 'previous', mode: 0o755 });
    const before = fs.statSync(f.dest);
    assert.strictEqual(f.run(), 'preserve');
    assert.strictEqual(fs.readFileSync(f.dest, 'utf8'), 'local edit');
    assert.strictEqual(fs.statSync(f.dest).ctimeMs, before.ctimeMs);
    assert.strictEqual(fs.readFileSync(`${f.dest}.nogging-new`, 'utf8'), 'upstream\n');
    assert.strictEqual(fs.statSync(`${f.dest}.nogging-new`).mode & 0o777, 0o755);
    assert.strictEqual(f.ctx.nextInstalledManifest.files[f.rel], store.sha256('previous'));
    assert.deepStrictEqual(f.ctx.review, [{ kind: 'preserve', path: f.rel }]);
    assert.deepStrictEqual(f.ctx.warnings, []);
    assert.match(f.ctx.log.render(), /preserve.*scripts\/tool.nogging-new/);
  });

  check('unknown baseline never records a local edit or pending upstream as accepted', () => {
    const f = fixture({ current: 'local edit' });
    assert.strictEqual(f.run(), 'preserve');
    assert.strictEqual(f.ctx.nextInstalledManifest.files[f.rel], undefined);
  });

  check('force saves local bytes as .orig before accepting the upstream replacement', () => {
    const f = fixture({ current: 'local edit', recorded: 'previous', force: true, mode: 0o755 });
    assert.strictEqual(f.run(), 'force-overwrite');
    assert.strictEqual(fs.readFileSync(`${f.dest}.orig`, 'utf8'), 'local edit');
    assert.strictEqual(fs.readFileSync(f.dest, 'utf8'), 'upstream\n');
    assert.strictEqual(f.ctx.nextInstalledManifest.files[f.rel], store.sha256('upstream\n'));
    assert.deepStrictEqual(f.ctx.review, [{ kind: 'force', path: f.rel }]);
    assert.deepStrictEqual(f.ctx.warnings, []);
    assert.match(f.ctx.log.render(), /force-overwrite.*backup: scripts\/tool.orig/);
  });

  check('a failed force backup leaves the local destination and baseline intact', () => {
    const f = fixture({ current: 'local edit', recorded: 'previous', force: true });
    fs.mkdirSync(`${f.dest}.orig`);
    assert.throws(f.run);
    assert.strictEqual(fs.readFileSync(f.dest, 'utf8'), 'local edit');
    assert.strictEqual(f.ctx.nextInstalledManifest.files[f.rel], store.sha256('previous'));
  });

  check('dry-run reports every state and leaves destinations and sidecars untouched', () => {
    for (const [current, recorded, expected, force, mode = 0o755] of [
      [undefined, undefined, 'create'], ['upstream\n', 'old', 'unchanged', false, null],
      ['upstream\n', 'old', 'update'], // matching content, executable bit missing: repair
      ['old', 'old', 'update'], ['local', 'old', 'preserve'],
      ['local', 'old', 'force-overwrite', true],
    ]) {
      const f = fixture({ current, recorded, force, dryRun: true, mode });
      fs.mkdirSync(path.dirname(f.dest), { recursive: true });
      fs.writeFileSync(`${f.dest}.nogging-new`, 'pending older upstream');
      fs.writeFileSync(`${f.dest}.orig`, 'existing backup');
      const before = snapshot(f.ctx.targetRoot);
      assert.strictEqual(f.run(), expected);
      assert.deepStrictEqual(snapshot(f.ctx.targetRoot), before);
      assert.match(f.ctx.log.render(), new RegExp(expected));
    }
  });

  const targetRoot = path.join(work, 'installed');
  fs.mkdirSync(path.join(targetRoot, '.git'), { recursive: true });
  function runInstall(opts = {}) {
    const ctx = install.makeContext({ targetRoot, ...opts });
    install.copyVerbatim(ctx);
    install.copyDocs(ctx);
    install.recordVersion(ctx);
    return ctx;
  }
  check('update rewrites an installed .agents/hooks.json guard to start Python isolated (TASK-AIN-003)', () => {
    const merge = require(path.join(root, 'bin/lib/merge'));
    const repo = path.join(work, 'agy-update');
    fs.mkdirSync(path.join(repo, '.agents'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.git'));
    const old = JSON.parse(fs.readFileSync(path.join(root, 'templates/antigravity/hooks.json'), 'utf8'));
    old['nogging-guard'].PreToolUse[0].hooks[0].command = 'python3 ../scripts/hooks/agy-guard';
    old.user = { keep: true };
    fs.writeFileSync(path.join(repo, '.agents/hooks.json'), JSON.stringify(old, null, 2) + '\n');
    merge.mergeAntigravity(install.makeContext({ targetRoot: repo }));
    const now = JSON.parse(fs.readFileSync(path.join(repo, '.agents/hooks.json'), 'utf8'));
    assert.strictEqual(now['nogging-guard'].PreToolUse[0].hooks[0].command, 'python3 -I -B ../scripts/hooks/agy-guard');
    assert.deepStrictEqual(now.user, { keep: true });
  });
  check('fresh install dry-run creates no directories, files, or manifest', () => {
    const before = snapshot(targetRoot);
    const ctx = runInstall({ dryRun: true });
    assert.deepStrictEqual(snapshot(targetRoot), before);
    assert.strictEqual(store.readManifest(targetRoot), null);
    assert.ok(ctx.log.entries.some(e => e.path === store.MANIFEST_REL_PATH && e.action === 'create'));
  });
  check('fresh installation records every verbatim, recursive, and documentation file', () => {
    runInstall();
    assert.deepStrictEqual(store.readManifest(targetRoot), store.computePackageManifest(root, install.packageVersion()));
  });
  check('recordVersion writes the manifest even when the configured version is current', () => {
    const config = path.join(targetRoot, '.nogging/config.json');
    const content = JSON.stringify({ name: 'custom project', nogging_version: install.packageVersion() }) + '\n';
    fs.writeFileSync(config, content);
    const before = fs.statSync(config);
    fs.unlinkSync(path.join(targetRoot, store.MANIFEST_REL_PATH));
    runInstall();
    assert.deepStrictEqual(store.readManifest(targetRoot), store.computePackageManifest(root, install.packageVersion()));
    assert.strictEqual(fs.readFileSync(config, 'utf8'), content);
    assert.strictEqual(fs.statSync(config).ctimeMs, before.ctimeMs);
  });
  check('idempotent re-install leaves all managed content and manifest identical', () => {
    const before = snapshot(targetRoot);
    const ctx = runInstall();
    assert.deepStrictEqual(snapshot(targetRoot), before);
    assert.strictEqual(ctx.log.touched().length, 0);
  });

  const modified = ['scripts/nogg', '.codex/rules/nogging.rules',
    '.nogging/launch-prompts/orchestrator.md', 'docs/nogging/operating-model.md'];
  const accepted = store.readManifest(targetRoot);
  for (const rel of modified) fs.appendFileSync(path.join(targetRoot, rel), '\nlocal customization\n');
  check('installer dry-run preserves the entire tree and manifest while reporting conflicts', () => {
    const before = snapshot(targetRoot);
    const ctx = runInstall({ dryRun: true });
    assert.deepStrictEqual(snapshot(targetRoot), before);
    assert.strictEqual(ctx.log.entries.filter(e => e.action === 'preserve').length, modified.length);
    assert.strictEqual(ctx.review.filter(r => r.kind === 'preserve').length, modified.length);
    assert.deepStrictEqual(ctx.warnings, []);
  });
  check('successive updates preserve edits across every managed file class', () => {
    for (let pass = 0; pass < 2; pass++) {
      const ctx = runInstall();
      assert.strictEqual(ctx.review.length, modified.length);
      for (const rel of modified) {
        assert.match(fs.readFileSync(path.join(targetRoot, rel), 'utf8'), /local customization/);
        assert.strictEqual(store.hashFile(path.join(targetRoot, `${rel}.nogging-new`)), accepted.files[rel]);
      }
      assert.deepStrictEqual(store.readManifest(targetRoot), accepted);
    }
  });
  check('installer force context backs up customized files across every managed file class', () => {
    const ctx = runInstall({ force: true });
    assert.strictEqual(ctx.review.length, modified.length);
    for (const rel of modified) {
      assert.match(fs.readFileSync(path.join(targetRoot, `${rel}.orig`), 'utf8'), /local customization/);
      assert.strictEqual(store.hashFile(path.join(targetRoot, rel)), accepted.files[rel]);
    }
    assert.deepStrictEqual(store.readManifest(targetRoot), accepted);
  });
  check('reverting to the accepted baseline permits a later clean upstream update', () => {
    const rel = '.codex/rules/nogging.rules';
    const dest = path.join(targetRoot, rel);
    fs.copyFileSync(`${dest}.nogging-new`, dest);
    const pkgRoot = path.join(work, 'package');
    const collected = store.collectPackageFiles(root);
    for (const source of Object.values(collected)) {
      const destSource = path.join(pkgRoot, path.relative(root, source));
      fs.mkdirSync(path.dirname(destSource), { recursive: true });
      fs.copyFileSync(source, destSource);
    }
    fs.appendFileSync(path.join(pkgRoot, rel), '\nupstream revision\n');
    const ctx = install.makeContext({ targetRoot });
    ctx.pkgRoot = pkgRoot;
    ctx.version = 'next';
    install.copyVerbatim(ctx);
    install.copyDocs(ctx);
    install.recordVersion(ctx);
    assert.strictEqual(ctx.log.entries.find(e => e.path === rel).action, 'update');
    assert.match(fs.readFileSync(dest, 'utf8'), /upstream revision/);
    assert.strictEqual(store.readManifest(targetRoot).files[rel], store.hashFile(dest));
    assert.strictEqual(store.readManifest(targetRoot).nogging_version, 'next');
  });

  // --- TASK-HRF-003: a retired shipped file and its settings entry --------
  const HOOK = 'scripts/hooks/pre-tool-use-lead-launch-guard';
  const HOOK_ENTRY = { matcher: 'Bash', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR"/' + HOOK }] };
  const GUARD_ENTRY = { matcher: 'Edit|Write', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR"/scripts/hooks/pre-tool-use-openspec-guard' }] };
  const merge = require(path.join(root, 'bin/lib/merge'));
  const removeLib = require(path.join(root, 'bin/lib/remove'));
  function retiredRepo({ content = 'old hook\n', recorded = 'old hook\n' } = {}) {
    const dir = path.join(work, `retired-${++count}`);
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    fs.mkdirSync(path.join(dir, path.dirname(HOOK)), { recursive: true });
    fs.mkdirSync(path.join(dir, '.nogging'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(dir, HOOK), content, { mode: 0o755 });
    const settings = { model: 'sonnet', hooks: { PreToolUse: [GUARD_ENTRY, HOOK_ENTRY], SessionStart: [{ matcher: '', hooks: [] }] } };
    fs.writeFileSync(path.join(dir, '.claude/settings.json'), JSON.stringify(settings, null, 2) + '\n');
    store.writeManifest(dir, { manifest_version: 1, nogging_version: 'old', files: { [HOOK]: store.sha256(recorded) } });
    return dir;
  }
  function updateRetired(dir) {
    const ctx = install.makeContext({ targetRoot: dir });
    install.retireFiles(ctx);
    merge.mergeClaudeSettings(ctx);
    install.recordVersion(ctx);
    return ctx;
  }
  check('An unmodified retired hook is removed', () => {
    const dir = retiredRepo();
    const ctx = updateRetired(dir);
    assert.ok(!fs.existsSync(path.join(dir, HOOK)));
    const s = JSON.parse(fs.readFileSync(path.join(dir, '.claude/settings.json'), 'utf8'));
    assert.deepStrictEqual(s.hooks.PreToolUse, [GUARD_ENTRY]);
    assert.strictEqual(s.model, 'sonnet');
    assert.deepStrictEqual(s.hooks.SessionStart, [{ matcher: '', hooks: [] }, merge.CLAUDE_BRIEF_ENTRY]);
    assert.ok(!(HOOK in store.readManifest(dir).files));
    assert.strictEqual(ctx.log.entries.find(e => e.path === HOOK).action, 'remove');
  });
  check('A modified retired hook is kept', () => {
    const dir = retiredRepo({ content: 'local edit\n' });
    const ctx = updateRetired(dir);
    assert.strictEqual(fs.readFileSync(path.join(dir, HOOK), 'utf8'), 'local edit\n');
    const s = JSON.parse(fs.readFileSync(path.join(dir, '.claude/settings.json'), 'utf8'));
    assert.deepStrictEqual(s.hooks.PreToolUse, [GUARD_ENTRY, HOOK_ENTRY]);
    assert.deepStrictEqual(ctx.review.filter(r => r.path === HOOK).map(r => r.kind), ['retired']);
  });
  check('A dry run reports the removal and writes nothing', () => {
    const dir = retiredRepo();
    const before = snapshot(dir);
    const ctx = install.makeContext({ targetRoot: dir, dryRun: true });
    install.retireFiles(ctx);
    merge.mergeClaudeSettings(ctx);
    install.recordVersion(ctx);
    assert.strictEqual(ctx.log.entries.find(e => e.path === HOOK).action, 'remove');
    assert.deepStrictEqual(snapshot(dir), before);
  });
  check('Only the retired hook leaves a shared entry, and a similarly named hook stays', () => {
    const dir = retiredRepo();
    const settingsPath = path.join(dir, '.claude/settings.json');
    const s = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    const mine = { type: 'command', command: '"$CLAUDE_PROJECT_DIR"/scripts/hooks/pre-tool-use-lead-launch-guard-custom' };
    s.hooks.PreToolUse[1].hooks.push(mine);
    fs.writeFileSync(settingsPath, JSON.stringify(s, null, 2) + '\n');
    updateRetired(dir);
    const after = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.deepStrictEqual(after.hooks.PreToolUse[1].hooks, [mine]);
  });
  check('Update stays idempotent', () => {
    const dir = retiredRepo();
    updateRetired(dir);
    const after = snapshot(dir);
    updateRetired(dir);
    assert.deepStrictEqual(snapshot(dir), after);
  });

  // --- TASK-TCO-001: the Claude deny rules in a target's settings --------
  function denyRepo(settings, raw) {
    const dir = path.join(work, `deny-${++count}`);
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.nogging'), { recursive: true });
    if (settings !== undefined || raw !== undefined) {
      fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.claude/settings.json'), raw !== undefined ? raw : JSON.stringify(settings, null, 2) + '\n');
    }
    return dir;
  }
  const settingsPath = (dir) => path.join(dir, '.claude/settings.json');
  const readSettings = (dir) => JSON.parse(fs.readFileSync(settingsPath(dir), 'utf8'));
  // What `init` and `update` do to the settings and the manifest, in their order.
  function mergeSettings(dir) {
    const ctx = install.makeContext({ targetRoot: dir });
    install.prepareInstalledManifest(ctx);
    merge.mergeClaudeSettings(ctx);
    install.recordVersion(ctx);
    return ctx;
  }
  const recordOf = (dir) => (store.readManifest(dir) || {}).claude_deny_rules;
  const removeAll = (dir) => {
    const ctx = install.makeContext({ targetRoot: dir });
    removeLib.removeInstallation(ctx);
    return ctx;
  };
  check('The Claude denies are added to an absent settings file and recorded', () => {
    const dir = denyRepo();
    mergeSettings(dir);
    assert.deepStrictEqual(readSettings(dir).permissions.deny, merge.CLAUDE_DENY_RULES);
    assert.deepStrictEqual(recordOf(dir), merge.CLAUDE_DENY_RULES);
  });
  check('The Claude denies join the target\'s own deny rule and keep its other settings', () => {
    const dir = denyRepo({ model: 'sonnet', permissions: { allow: ['Bash(npm test:*)'], deny: ['Bash(npm publish:*)'] } });
    mergeSettings(dir);
    const s = readSettings(dir);
    assert.deepStrictEqual(s.permissions.deny, ['Bash(npm publish:*)', ...merge.CLAUDE_DENY_RULES]);
    assert.deepStrictEqual(s.permissions.allow, ['Bash(npm test:*)']);
    assert.strictEqual(s.model, 'sonnet');
  });
  check('Running the merge twice changes nothing, and a rule the target had is never claimed', () => {
    const dir = denyRepo({ permissions: { deny: ['Bash(sudo:*)', 'Bash(npm publish:*)'] } });
    mergeSettings(dir);
    const once = snapshot(dir);
    mergeSettings(dir);
    assert.deepStrictEqual(snapshot(dir), once);
    const deny = readSettings(dir).permissions.deny;
    assert.strictEqual(new Set(deny).size, deny.length);
    assert.ok(!recordOf(dir).includes('Bash(sudo:*)'));
    assert.deepStrictEqual(recordOf(dir), merge.CLAUDE_DENY_RULES.filter((r) => r !== 'Bash(sudo:*)'));
  });
  check('No Claude deny covers T3 worktrees, and none is a rule Claude Code reports as dead', () => {
    for (const rule of merge.CLAUDE_DENY_RULES) {
      assert.ok(!rule.includes('.t3/worktrees'), rule);
      assert.ok(!/^(Write|MultiEdit)\(/.test(rule), rule);
      assert.ok(!/\*:\*\)$/.test(rule), rule);
    }
  });
  check('remove takes out only the rules the merge added, and the target\'s own identical rule stays', () => {
    const dir = denyRepo({ permissions: { deny: ['Bash(sudo:*)', 'Bash(npm publish:*)'] } });
    mergeSettings(dir);
    mergeSettings(dir);
    removeAll(dir);
    assert.deepStrictEqual(readSettings(dir).permissions.deny, ['Bash(sudo:*)', 'Bash(npm publish:*)']);
    const bare = denyRepo();
    mergeSettings(bare);
    removeAll(bare);
    assert.strictEqual(readSettings(bare).permissions, undefined);
  });
  check('remove without a record keeps the rules and says so', () => {
    const dir = denyRepo({ permissions: { deny: ['Bash(npm publish:*)', ...merge.CLAUDE_DENY_RULES] } });
    const before = fs.readFileSync(settingsPath(dir), 'utf8');
    const ctx = removeAll(dir);
    assert.strictEqual(fs.readFileSync(settingsPath(dir), 'utf8'), before);
    assert.ok(ctx.notes.concat(ctx.warnings).some((n) => /deny rules/.test(n) && /does not record/.test(n)), JSON.stringify(ctx.notes));
  });
  const WARN = /NOT installed/;
  function leftUnchanged(label, make) {
    check(`A settings file that ${label} is left unchanged with a warning`, () => {
      const { dir, bytes } = make();
      const ctx = mergeSettings(dir);
      assert.ok(ctx.warnings.some((w) => w.includes('.claude/settings.json') && WARN.test(w)), JSON.stringify(ctx.warnings));
      if (bytes !== undefined) assert.strictEqual(fs.readFileSync(settingsPath(dir), 'utf8'), bytes);
      assert.strictEqual(recordOf(dir), undefined);
    });
  }
  const rawRepo = (raw) => ({ dir: denyRepo(undefined, raw), bytes: raw });
  leftUnchanged('does not parse (a comment)', () => rawRepo('{\n  // mine\n  "model": "sonnet"\n}\n'));
  leftUnchanged('does not parse (a trailing comma)', () => rawRepo('{ "model": "sonnet", }\n'));
  leftUnchanged('is JSON null', () => rawRepo('null\n'));
  leftUnchanged('is a JSON array', () => rawRepo('[]\n'));
  leftUnchanged('has permissions that is no object', () => rawRepo('{ "permissions": "strict" }\n'));
  leftUnchanged('has a deny that is no array', () => rawRepo('{ "permissions": { "deny": "Bash(npm publish:*)" } }\n'));
  leftUnchanged('is a directory', () => {
    const dir = denyRepo();
    fs.mkdirSync(path.join(dir, '.claude/settings.json'), { recursive: true });
    return { dir };
  });
  leftUnchanged('is a symbolic link', () => {
    const dir = denyRepo({ model: 'sonnet' });
    const real = path.join(dir, 'shared-settings.json');
    fs.renameSync(settingsPath(dir), real);
    fs.symlinkSync(real, settingsPath(dir));
    return { dir, bytes: fs.readFileSync(real, 'utf8') };
  });
  if (process.getuid && process.getuid() !== 0) {
    leftUnchanged('cannot be read', () => {
      const dir = denyRepo({ model: 'sonnet' });
      fs.chmodSync(settingsPath(dir), 0o000);
      return { dir };
    });
  }
  check('A symlinked settings file is not written through', () => {
    const dir = denyRepo({ model: 'sonnet' });
    const real = path.join(dir, 'shared-settings.json');
    fs.renameSync(settingsPath(dir), real);
    fs.symlinkSync(real, settingsPath(dir));
    const before = fs.readFileSync(real, 'utf8');
    mergeSettings(dir);
    assert.strictEqual(fs.readFileSync(real, 'utf8'), before);
    assert.ok(fs.lstatSync(settingsPath(dir)).isSymbolicLink());
  });

  check('An unmodified retired directory is removed while local files are reported and kept', () => {
    const dir = path.join(work, `retired-tree-${++count}`);
    const tree = 'scripts/dashboard';
    fs.mkdirSync(path.join(dir, tree), { recursive: true });
    fs.mkdirSync(path.join(dir, '.nogging'), { recursive: true });
    const paths = [`${tree}/index.html`, `${tree}/app.js`];
    fs.writeFileSync(path.join(dir, paths[0]), 'old page\n');
    fs.writeFileSync(path.join(dir, paths[1]), 'consumer edit\n');
    fs.writeFileSync(path.join(dir, `${tree}/local.js`), 'consumer file\n');
    store.writeManifest(dir, { manifest_version: 1, nogging_version: 'old', files: {
      [paths[0]]: store.sha256('old page\n'), [paths[1]]: store.sha256('old app\n'),
    } });
    const manifest = require(path.join(root, 'bin/lib/manifest'));
    const old = manifest.retired;
    manifest.retired = [{ path: tree }];
    try {
      const installedManifest = store.readManifest(dir);
      const ctx = {
        targetRoot: dir, dryRun: false, force: false, installedManifest,
        warnings: [], log: new fsops.ChangeLog(),
        nextInstalledManifest: { ...installedManifest, files: { ...installedManifest.files } },
      };
      install.retireFiles(ctx);
      assert.ok(!fs.existsSync(path.join(dir, paths[0])));
      assert.strictEqual(fs.readFileSync(path.join(dir, paths[1]), 'utf8'), 'consumer edit\n');
      assert.strictEqual(fs.readFileSync(path.join(dir, `${tree}/local.js`), 'utf8'), 'consumer file\n');
      assert.deepStrictEqual(ctx.review, [{ kind: 'retired', path: paths[1], reason: 'modified' }]);
      assert.deepStrictEqual(Object.keys(ctx.nextInstalledManifest.files), [paths[1]]);
    } finally {
      manifest.retired = old;
    }
  });

  // --- TASK-LIS-004: update retires the skills Nogging no longer ships ----------------------
  // `update` (cli.js cmdUpdate order: copyVerbatim, retireFiles, ... recordVersion) of a fixture
  // install whose manifest records the retired skills.
  const PROPOSE = '.agents/skills/openspec-propose/SKILL.md';
  const EXPLORE = '.agents/skills/openspec-explore/SKILL.md';
  const BEADS = '.agents/skills/beads/SKILL.md';
  const BEADS_YAML = '.agents/skills/beads/agents/openai.yaml';
  const HANDOFF = '.claude/skills/planner-handoff/SKILL.md';
  function skillRepo(files, recorded = files) {
    const dir = path.join(work, `skills-${++count}`);
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.nogging'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.nogging/config.json'), '{"name":"consumer"}\n');
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    }
    const digests = {};
    for (const [rel, text] of Object.entries(recorded)) digests[rel] = store.sha256(text);
    store.writeManifest(dir, { manifest_version: 1, nogging_version: '3.0.0', files: digests });
    return dir;
  }
  function updateSkills(dir, opts = {}) {
    const ctx = install.makeContext({ targetRoot: dir, ...opts });
    install.copyVerbatim(ctx);
    install.retireFiles(ctx);
    install.recordVersion(ctx);
    return ctx;
  }
  const exists = (dir, rel) => { try { fs.lstatSync(path.join(dir, rel)); return true; } catch (_) { return false; } };
  const reviewed = (ctx) => (ctx.review || []).filter(r => r.kind === 'retired').map(r => r.path);
  const removed = (ctx) => ctx.log.entries.filter(e => e.action === 'remove').map(e => e.path);

  check('An unmodified retired skill is removed', () => {
    const dir = skillRepo({ [PROPOSE]: 'propose\n', [BEADS]: 'beads\n', [BEADS_YAML]: 'yaml\n', [HANDOFF]: 'handoff\n' });
    const ctx = updateSkills(dir);
    for (const rel of [PROPOSE, BEADS, BEADS_YAML, HANDOFF]) assert.ok(!exists(dir, rel), rel);
    for (const d of ['.agents/skills/openspec-propose', '.agents/skills/beads', '.claude/skills/planner-handoff']) {
      assert.ok(!exists(dir, d), `${d} is left empty and goes`);
    }
    assert.ok(fs.statSync(path.join(dir, '.agents/skills')).isDirectory(), 'the skill root stays');
    const files = store.readManifest(dir).files;
    for (const rel of [PROPOSE, BEADS, BEADS_YAML, HANDOFF]) assert.ok(!(rel in files), `${rel} leaves the manifest`);
    assert.deepStrictEqual(reviewed(ctx), []);
  });

  // t3-remove-console TASK-T3R-009: the read API, the ticket and planner modules and the Console
  // readers leave an installed repository through the same rule (design Decision 2).
  const GONE_MODULES = ['scripts/lib/api_cli.py', 'scripts/lib/console_api.py', 'scripts/lib/console_sources_cli.py',
    'scripts/lib/ticket_cli.py', 'scripts/lib/planner_web_search.py', 'scripts/lib/dashboard_model.py',
    'schemas/console-api/v1/version.schema.json', '.pi/nogging/extensions/web-fetch/search-tool.ts',
    // TASK-T3R-010: the Console and dashboard reference docs a 3.x install copied.
    'docs/nogging/console.md', 'docs/nogging/console-api.md', 'docs/nogging/console-design-system.md', 'docs/nogging/dashboard.md'];
  check('An unmodified read API module of a 3.x install is removed and an edited one is kept and named', () => {
    const recorded = Object.fromEntries(GONE_MODULES.map(rel => [rel, `old ${rel}\n`]));
    const edited = GONE_MODULES[1];
    const dir = skillRepo({ ...recorded, [edited]: 'my edit\n' }, recorded);
    const ctx = updateSkills(dir);
    for (const rel of GONE_MODULES.filter(rel => rel !== edited)) assert.ok(!exists(dir, rel), `${rel} goes`);
    assert.strictEqual(fs.readFileSync(path.join(dir, edited), 'utf8'), 'my edit\n');
    assert.deepStrictEqual(reviewed(ctx), [edited]);
    assert.strictEqual(ctx.review.find(r => r.path === edited).reason, 'modified');
    assert.ok(!exists(dir, 'schemas/console-api'), 'the emptied schema directory goes');
    assert.ok(edited in store.readManifest(dir).files, 'the kept copy keeps its baseline');
  });
  check('No path the manifest retires is still shipped', () => {
    const manifest = require(path.join(root, 'bin/lib/manifest'));
    const shipped = new Set(manifest.verbatim);
    for (const entry of manifest.retired) assert.ok(!shipped.has(entry.path), entry.path);
    for (const rel of GONE_MODULES) assert.ok(manifest.retired.some(r => r.path === rel || (r.path.endsWith('/') && rel.startsWith(r.path))), rel);
  });

  check('An edited retired skill is kept', () => {
    const dir = skillRepo({ [BEADS]: 'my beads notes\n', [BEADS_YAML]: 'yaml\n' }, { [BEADS]: 'beads\n', [BEADS_YAML]: 'yaml\n' });
    const ctx = updateSkills(dir);
    assert.strictEqual(fs.readFileSync(path.join(dir, BEADS), 'utf8'), 'my beads notes\n');
    assert.ok(!exists(dir, BEADS_YAML), 'the unmodified sibling goes');
    assert.ok(!exists(dir, '.agents/skills/beads/agents'), 'its emptied directory goes');
    assert.deepStrictEqual(reviewed(ctx), [BEADS]);
    assert.deepStrictEqual(ctx.review.find(r => r.path === BEADS).reason, 'modified');
    assert.match(require(path.join(root, 'bin/lib/report')).render(ctx), /beads\/SKILL\.md — retired upstream; kept because it is locally modified/);
    assert.ok(BEADS in store.readManifest(dir).files, 'the kept copy keeps its baseline');
  });

  check('A file Nogging did not install is left alone', () => {
    const dir = skillRepo({ [EXPLORE]: 'from openspec init\n', [PROPOSE]: 'propose\n' }, { [PROPOSE]: 'propose\n' });
    const ctx = updateSkills(dir);
    assert.strictEqual(fs.readFileSync(path.join(dir, EXPLORE), 'utf8'), 'from openspec init\n');
    assert.ok(!removed(ctx).includes(EXPLORE) && !reviewed(ctx).includes(EXPLORE));
    assert.ok(!ctx.log.entries.some(e => e.path === EXPLORE), 'it is not named at all');
    assert.ok(!exists(dir, PROPOSE));
  });

  check('A retired skill that is a link is kept and its target is never read or touched', () => {
    const outside = path.join(work, `outside-${++count}`);
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'SKILL.md'), 'propose\n');
    const dir = skillRepo({}, { [PROPOSE]: 'propose\n', [HANDOFF]: 'handoff\n' });
    fs.mkdirSync(path.join(dir, path.dirname(PROPOSE)), { recursive: true });
    fs.symlinkSync(path.join(outside, 'SKILL.md'), path.join(dir, PROPOSE));
    // A linked skill directory: the file under it is outside the repository.
    fs.mkdirSync(path.join(dir, '.claude/skills'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'handoff.md'), 'handoff\n');
    fs.mkdirSync(path.join(outside, 'handoff'));
    fs.writeFileSync(path.join(outside, 'handoff/SKILL.md'), 'handoff\n');
    fs.symlinkSync(path.join(outside, 'handoff'), path.join(dir, '.claude/skills/planner-handoff'));
    const ctx = updateSkills(dir);
    assert.ok(fs.lstatSync(path.join(dir, PROPOSE)).isSymbolicLink(), 'the link stays');
    assert.strictEqual(fs.readFileSync(path.join(outside, 'SKILL.md'), 'utf8'), 'propose\n');
    assert.strictEqual(fs.readFileSync(path.join(outside, 'handoff/SKILL.md'), 'utf8'), 'handoff\n');
    assert.ok(fs.lstatSync(path.join(dir, '.claude/skills/planner-handoff')).isSymbolicLink());
    assert.deepStrictEqual(reviewed(ctx).sort(), [HANDOFF, PROPOSE].sort());
    assert.ok(ctx.review.every(r => r.kind !== 'retired' || r.reason === 'link'));
  });

  check('A retired skill path that is a directory or unreadable is kept and reported', () => {
    const dir = skillRepo({ [BEADS]: 'beads\n' }, { [BEADS]: 'beads\n', [PROPOSE]: 'propose\n' });
    fs.mkdirSync(path.join(dir, PROPOSE), { recursive: true });
    fs.chmodSync(path.join(dir, BEADS), 0o000);
    const unreadable = (() => { try { fs.readFileSync(path.join(dir, BEADS)); return false; } catch (_) { return true; } })();
    const ctx = updateSkills(dir);
    assert.ok(fs.statSync(path.join(dir, PROPOSE)).isDirectory(), 'a directory at a file path stays');
    assert.strictEqual(ctx.review.find(r => r.path === PROPOSE).reason, 'not-a-file');
    assert.ok(exists(dir, BEADS), 'the unreadable file stays');
    fs.chmodSync(path.join(dir, BEADS), 0o644);
    // Run as root the mode does not stop the read, and the unmodified file would go; elsewhere it stays.
    assert.deepStrictEqual(reviewed(ctx).sort(), (unreadable ? [BEADS, PROPOSE] : [PROPOSE]).sort());
  });

  check('A manifest entry that climbs out of the repository is never read or removed', () => {
    const outside = path.join(work, `victim-${++count}`);
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'known bytes\n');
    const dir = skillRepo({ [BEADS]: 'beads\n' });
    const climb = `.agents/skills/beads/../../../../${path.basename(outside)}/secret.txt`;
    const m = store.readManifest(dir);
    m.files[climb] = store.sha256('known bytes\n');
    m.files['.agents/skills/beads//x'] = store.sha256('x');
    store.writeManifest(dir, m);
    const ctx = updateSkills(dir);
    assert.strictEqual(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), 'known bytes\n');
    assert.ok(fs.statSync(outside).isDirectory());
    assert.ok(!removed(ctx).includes(climb));
    assert.ok(!exists(dir, BEADS), 'the recorded skill inside the repository still goes');
  });

  check('A dry run names the retired skills it would remove and changes nothing', () => {
    const dir = skillRepo({ [PROPOSE]: 'propose\n', [HANDOFF]: 'handoff\n' });
    const ctx = install.makeContext({ targetRoot: dir, dryRun: true });
    const before = snapshot(dir);
    install.retireFiles(ctx);
    assert.deepStrictEqual(removed(ctx).sort(), [HANDOFF, PROPOSE].sort());
    assert.deepStrictEqual(snapshot(dir), before);
  });

  check('A second update after the retirement changes nothing', () => {
    const dir = skillRepo({ [PROPOSE]: 'propose\n', [BEADS]: 'edited\n' }, { [PROPOSE]: 'propose\n', [BEADS]: 'beads\n' });
    updateSkills(dir);
    const after = snapshot(dir);
    const ctx = updateSkills(dir);
    assert.deepStrictEqual(snapshot(dir), after);
    assert.deepStrictEqual(removed(ctx), []);
  });

  // --- TASK-LIS-008: update retires the specialist definitions Nogging no longer ships -------
  const AGENT = (type) => `.claude/agents/${type}.md`;
  const REVIEWER = AGENT('code-reviewer');
  const shippedReviewer = fs.readFileSync(path.join(root, REVIEWER), 'utf8');

  check('An unmodified removed specialist is retired', () => {
    const dir = skillRepo({ [AGENT('backend-engineer')]: 'backend engineer\n', [REVIEWER]: 'an older reviewer\n' });
    const ctx = updateSkills(dir);
    assert.ok(!exists(dir, AGENT('backend-engineer')), 'the file is gone');
    const files = store.readManifest(dir).files;
    assert.ok(!(AGENT('backend-engineer') in files), 'the manifest no longer lists it');
    assert.strictEqual(fs.readFileSync(path.join(dir, REVIEWER), 'utf8'), shippedReviewer, 'code-reviewer.md is refreshed');
    assert.strictEqual(files[REVIEWER], store.sha256(shippedReviewer));
    assert.ok(removed(ctx).includes(AGENT('backend-engineer')));
    assert.deepStrictEqual(reviewed(ctx), []);
  });

  check('An edited removed specialist is kept', () => {
    const dir = skillRepo({ [AGENT('architect')]: 'my own architect\n' }, { [AGENT('architect')]: 'architect\n' });
    const ctx = updateSkills(dir);
    assert.strictEqual(fs.readFileSync(path.join(dir, AGENT('architect')), 'utf8'), 'my own architect\n');
    assert.deepStrictEqual(reviewed(ctx), [AGENT('architect')]);
    assert.match(require(path.join(root, 'bin/lib/report')).render(ctx),
      /\.claude\/agents\/architect\.md — retired upstream; kept because it is locally modified/);
  });

  check('A removed specialist Nogging did not install is left alone', () => {
    const dir = skillRepo({ [AGENT('test-runner')]: 'a runner of the owner\n' }, {});
    const ctx = updateSkills(dir);
    assert.strictEqual(fs.readFileSync(path.join(dir, AGENT('test-runner')), 'utf8'), 'a runner of the owner\n');
    assert.ok(!ctx.log.entries.some(e => e.path === AGENT('test-runner')), 'it is not named at all');
  });

  check('A fresh install has one specialist', () => {
    const dir = path.join(work, `fresh-agents-${++count}`);
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    const ctx = install.makeContext({ targetRoot: dir });
    install.copyVerbatim(ctx);
    install.retireFiles(ctx);
    install.recordVersion(ctx);
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, '.claude/agents')), ['code-reviewer.md']);
  });

  check('Persona entries of an install stay', () => {
    const config = '{"name":"consumer","personas":{"backend-engineer":{"name":"Nogging Backend Engineer","email":"backend@nogging.bot"}}}\n';
    const dir = skillRepo({ [AGENT('backend-engineer')]: 'backend engineer\n' });
    fs.writeFileSync(path.join(dir, '.nogging/config.json'), config);
    const ctx = install.makeContext({ targetRoot: dir });
    install.copyVerbatim(ctx);
    install.retireFiles(ctx);
    install.writeScaffold(ctx, { updating: true });
    install.recordVersion(ctx);
    assert.ok(!exists(dir, AGENT('backend-engineer')));
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, '.nogging/config.json'), 'utf8')).personas,
      JSON.parse(config).personas, 'the entry is unchanged');
  });

  check('A 3.x install updated to this tree loses an unmodified Console file and keeps and reports a changed one', () => {
    const dir = path.join(work, `retired-console-${++count}`);
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.nogging'), { recursive: true });
    const old = {
      'console/server/server.js': 'old server\n', 'console/server/routes/session-control.js': 'old route\n',
      'console/web/app.js': 'old app\n', 'console/web/fonts/Poppins-400.woff2': 'old font\n',
      'console/bin/nogg-console.js': 'old bin\n', 'console/package.json': '{}\n',
    };
    const recorded = {};
    for (const [rel, text] of Object.entries(old)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
      recorded[rel] = store.sha256(text);
    }
    fs.writeFileSync(path.join(dir, 'console/web/app.js'), 'operator edit\n');
    fs.writeFileSync(path.join(dir, 'console/web/notes.txt'), 'not installed by Nogging\n');
    store.writeManifest(dir, { manifest_version: 1, nogging_version: '3.69.0', files: recorded });
    const ctx = updateRetired(dir);
    for (const rel of Object.keys(old).filter(rel => rel !== 'console/web/app.js')) {
      assert.ok(!fs.existsSync(path.join(dir, rel)), `${rel} is gone`);
      assert.strictEqual(ctx.log.entries.find(e => e.path === rel).action, 'remove');
    }
    assert.strictEqual(fs.readFileSync(path.join(dir, 'console/web/app.js'), 'utf8'), 'operator edit\n');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'console/web/notes.txt'), 'utf8'), 'not installed by Nogging\n');
    assert.deepStrictEqual(ctx.review.filter(r => r.kind === 'retired'), [{ kind: 'retired', path: 'console/web/app.js', reason: 'modified' }]);
    assert.strictEqual(ctx.log.entries.find(e => e.path === 'console/web/app.js').action, 'keep');
    assert.deepStrictEqual(Object.keys(store.readManifest(dir).files), ['console/web/app.js']);
  });

  check('Update and remove put an unfinished service retirement and the Tailscale step first', () => {
    const nextsteps = require(path.join(root, 'bin/lib/nextsteps'));
    const retirement = { lines: [], failures: ['systemctl --user disable --now nogg-console-consumer.service'],
      operatorSteps: ['tailscale serve --https=8443 --set-path=/ off'], checkSteps: ['check the moved checkout'] };
    const ctx = { slug: 'consumer', units: [], version: 'next', review: [], nightlyWorktree: null, retirement };
    for (const command of ['update', 'remove']) {
      const items = nextsteps.nextStepItems(ctx, command, [], process.env);
      assert.match(items[0].text, /run `systemctl --user disable --now nogg-console-consumer\.service` yourself, then run `/);
      assert.ok(items[0].text.includes(`\`${command}\` again`));
      assert.strictEqual(items[1].text, 'check the moved checkout');
      assert.match(items[2].text, /never runs tailscale\): `tailscale serve --https=8443 --set-path=\/ off`/);
      assert.doesNotMatch(items.map((i) => i.text).join('\n'), /dashboard service disable/);
    }
  });

  check('Update and remove name no service step when nothing was retired', () => {
    const nextsteps = require(path.join(root, 'bin/lib/nextsteps'));
    const ctx = { slug: 'consumer', units: [], version: 'next', review: [], nightlyWorktree: null,
      retirement: { lines: [], failures: [], operatorSteps: [] } };
    for (const command of ['update', 'remove']) {
      const text = nextsteps.nextStepItems(ctx, command, [], process.env).map((i) => i.text).join('\n');
      assert.doesNotMatch(text, /retired|tailscale|dashboard/i);
    }
  });

  check('Init next steps name the install writer for the first scaffold commit, update and remove do not', () => {
    const nextsteps = require(path.join(root, 'bin/lib/nextsteps'));
    const ctx = { slug: 'consumer', units: [], version: 'next', review: [], nightlyWorktree: null };
    const text = (command) => nextsteps.nextStepItems(ctx, command, [], process.env).map((i) => i.text).join('\n');
    assert.match(text('init'), /NOGGING_WRITER=install git commit[^\n]*Nogging-Writer: install/);
    for (const command of ['update', 'remove']) assert.doesNotMatch(text(command), /NOGGING_WRITER=install/);
  });

  check('Init next steps list the scaffold commit, then the install Bead and the payload commit with its token', () => {
    const nextsteps = require(path.join(root, 'bin/lib/nextsteps'));
    const ctx = { slug: 'consumer', units: [], version: 'next', review: [], nightlyWorktree: null };
    const items = (command) => nextsteps.nextStepItems(ctx, command, [], process.env).map((i) => i.text);
    const init = items('init');
    const scaffold = init.findIndex((t) => /NOGGING_WRITER=install git commit/.test(t));
    assert(scaffold >= 0);
    assert.match(init[scaffold + 1], /bd create "Install Nogging"[^\n]*git commit -m "[^"]*\[<bead-id>\]"/);
    assert.match(init[scaffold + 1], /never `--no-verify`/);
    assert.doesNotMatch(init[scaffold + 1], /git commit[^\n]*--no-verify/);
    for (const command of ['update', 'remove']) assert.doesNotMatch(items(command).join('\n'), /bd create/);
  });

  check('Init next steps name the one-time T3 import and the by-hand setup only when t3.json is present', () => {
    const nextsteps = require(path.join(root, 'bin/lib/nextsteps'));
    const target = path.join(work, `t3-${++count}`);
    fs.mkdirSync(target);
    const ctx = { slug: 'consumer', units: [], version: 'next', review: [], nightlyWorktree: null, targetRoot: target };
    const text = (command) => nextsteps.nextStepItems(ctx, command, [], process.env).map((i) => i.text).join('\n');
    assert.doesNotMatch(text('init'), /Import from t3\.json/);
    fs.writeFileSync(path.join(target, 't3.json'), '{}');
    assert.match(text('init'), /"Import from t3\.json" in the project settings once[^\n]*\.\/scripts\/nogg t3 setup`? by hand/);
    for (const command of ['update', 'remove']) assert.doesNotMatch(text(command), /Import from t3\.json/);
  });
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
console.log('Nogging: all manifest-update checks passed');
NODE
