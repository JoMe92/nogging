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
  // Medium: a fresh repository, `init` with its hooks, then the two commits exactly as the next steps print
  // them, run without --no-verify. The first is the install-writer scaffold, the second the rest of the payload.
  const fresh2 = path.join(work, 'two-commits');
  fs.mkdirSync(fresh2);
  const sh = (args, env = {}) => spawnSync(args[0], args.slice(1), { cwd: fresh2, encoding: 'utf8', env: { ...process.env, ...env } });
  assert.strictEqual(sh(['git', 'init', '-q', '-b', 'develop']).status, 0);
  sh(['git', 'config', 'user.email', 'installer@example.invalid']);
  sh(['git', 'config', 'user.name', 'Installer']);
  const init2 = spawnSync(process.execPath, [path.join(root, 'bin/cli.js'), 'init', '--no-beads', '--no-systemd'], { cwd: fresh2, encoding: 'utf8' });
  assert.strictEqual(init2.status, 0, init2.stderr);
  const steps = init2.stdout.split('\n').filter((l) => /^ {2}\d+\. /.test(l));
  const scaffoldAt = steps.findIndex((l) => /NOGGING_WRITER=install git commit/.test(l));
  const payloadAt = steps.findIndex((l) => /bd create "Install Nogging" -t task --silent/.test(l) && /\[<bead-id>\]/.test(l));
  assert(scaffoldAt >= 0 && payloadAt === scaffoldAt + 1, `the scaffold commit, then the payload commit:\n${steps.join('\n')}`);
  const printed = (line) => [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const scaffoldCmd = printed(steps[scaffoldAt]).find((c) => c.startsWith('git add openspec'));
  const payloadCmd = printed(steps[payloadAt]).find((c) => c.startsWith('git add -A') && c.includes('git commit'));
  assert(scaffoldCmd && payloadCmd);
  const first = sh(['bash', '-c', scaffoldCmd]);
  assert.strictEqual(first.status, 0, first.stderr);
  // The commit-msg hook asks `bd` about the token's Bead and allows the commit where `bd` is unreachable
  // (--no-beads), so a token of the tracker's shape stands in for the one `bd create` prints.
  const untokened = sh(['bash', '-c', payloadCmd.replace(' [<bead-id>]', '')]);
  assert.notStrictEqual(untokened.status, 0, 'the hooks are live: a payload commit without the token is refused');
  const second = sh(['bash', '-c', payloadCmd.replace('<bead-id>', 'SPEC-inst1')]);
  assert.strictEqual(second.status, 0, second.stderr);
  assert(!/--no-verify/.test(`${scaffoldCmd}\n${payloadCmd}`));
  assert.match(sh(['git', 'log', '--format=%s']).stdout, /chore\(install\): add the Nogging payload \[SPEC-inst1\]/);
  assert.strictEqual(sh(['git', 'status', '--porcelain']).stdout.trim(), '', 'the two commits hold the whole payload');
  console.log('ok   - init next steps: scaffold commit, then payload commit, both through the hooks');
} finally { fs.rmSync(work, { recursive: true, force: true }); }
NODE
