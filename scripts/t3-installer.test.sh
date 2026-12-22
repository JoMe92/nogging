#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
node - "$root" <<'NODE'
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = process.argv[2];
const merge = require(path.join(root, 'bin/lib/merge'));
const remove = require(path.join(root, 'bin/lib/remove'));
const { ChangeLog } = require(path.join(root, 'bin/lib/fsops'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nogg-t3-install-'));
let n = 0;
function fixture(raw, dryRun = false) {
  const targetRoot = path.join(work, String(++n));
  fs.mkdirSync(targetRoot);
  const file = path.join(targetRoot, 't3.json');
  if (raw !== undefined) fs.writeFileSync(file, raw);
  return { file, ctx: { targetRoot, pkgRoot: root, dryRun, log: new ChangeLog(), warnings: [], notes: [], units: [] } };
}
function read(f) { return JSON.parse(fs.readFileSync(f.file, 'utf8')); }
try {
  const fresh = fixture();
  merge.mergeT3(fresh.ctx);
  const script = read(fresh).scripts[0];
  assert.deepStrictEqual(script, { name: 'Nogging worktree setup', command: './scripts/nogg t3 setup', runOnWorktreeCreate: true, async: false });
  const other = { name: 'build', command: 'make' };
  const f = fixture(JSON.stringify({ ignoreRepositories: ['vendor'], scripts: [other, { name: script.name, command: 'old' }, { name: script.name }] }));
  merge.mergeT3(f.ctx);
  const once = fs.readFileSync(f.file, 'utf8');
  assert.deepStrictEqual(read(f), { ignoreRepositories: ['vendor'], scripts: [other, script] });
  merge.mergeT3(f.ctx);
  assert.strictEqual(fs.readFileSync(f.file, 'utf8'), once);
  remove.removeT3(f.ctx);
  assert.deepStrictEqual(read(f), { ignoreRepositories: ['vendor'], scripts: [other] });
  remove.removeT3(fresh.ctx);
  assert(!fs.existsSync(fresh.file));
  const bad = fixture('{broken');
  merge.mergeT3(bad.ctx);
  assert.strictEqual(fs.readFileSync(bad.file, 'utf8'), '{broken');
  assert.match(bad.ctx.warnings.join('\n'), /t3\.json.*(fix|valid|parse)/i);
  const odd = fixture('{"scripts":42,"custom":true}');
  merge.mergeT3(odd.ctx);
  assert.strictEqual(fs.readFileSync(odd.file, 'utf8'), '{"scripts":42,"custom":true}');
  assert.match(odd.ctx.warnings.join('\n'), /t3\.json/);
  const dry = fixture(undefined, true);
  merge.mergeT3(dry.ctx);
  assert(!fs.existsSync(dry.file));
  const { spawnSync } = require('child_process');
  const repo = path.join(work, 'repo');
  fs.mkdirSync(repo);
  const git = spawnSync('git', ['init', '-q'], { cwd: repo, encoding: 'utf8' });
  assert.strictEqual(git.status, 0, git.stderr);
  const cli = (command, env = process.env) => {
    const result = spawnSync(process.execPath, [path.join(root, 'bin/cli.js'), command, '--no-beads', '--no-hooks', '--no-systemd'], { cwd: repo, encoding: 'utf8', env });
    assert.strictEqual(result.status, 0, result.stderr);
    return result.stdout;
  };
  // T3's data directory (~/.t3 under a temporary HOME) must stay as it is; other tools the
  // preflight probes may write elsewhere in HOME, so only the T3 directory is compared.
  const t3Home = path.join(work, 'home');
  fs.mkdirSync(path.join(t3Home, '.t3'), { recursive: true });
  fs.writeFileSync(path.join(t3Home, '.t3', 'state.json'), '{"projects":[]}');
  const homeSnapshot = () => spawnSync('find', [path.join(t3Home, '.t3'), '-printf', '%p %s %T@\\n'], { encoding: 'utf8' }).stdout;
  const homeBefore = homeSnapshot();
  // A stub `t3` stands in for the real launcher, which unpacks its runtime into its own data directory.
  const stubBin = path.join(work, 'bin');
  fs.mkdirSync(stubBin);
  fs.writeFileSync(path.join(stubBin, 't3'), "#!/bin/sh\necho 't3 v0.1.17'\n", { mode: 0o755 });
  const initOut = cli('init', { ...process.env, HOME: t3Home, PATH: `${stubBin}:${process.env.PATH}` });
  assert.match(initOut, /"Import from t3\.json" in the project settings once[^\n]*`\.\/scripts\/nogg t3 setup` by hand/);
  assert.strictEqual(homeSnapshot(), homeBefore, 'init left T3 data untouched');
  const projectFile = path.join(repo, 't3.json');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(projectFile)).scripts, [script]);
  fs.writeFileSync(projectFile, JSON.stringify({ custom: true, scripts: [other] }));
  cli('update');
  cli('update');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(projectFile)), { custom: true, scripts: [other, script] });
  cli('remove');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(projectFile)), { custom: true, scripts: [other] });
  console.log('ok   - T3 installer merge, preservation, removal and dry run');
} finally { fs.rmSync(work, { recursive: true, force: true }); }
NODE
