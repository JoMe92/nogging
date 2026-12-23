#!/usr/bin/env bash
# TASK-T3R-005 (t3-remove-console, Decisions 2 and 3): `update` and `remove` retire an installed
# Console or dashboard service of the target checkout, and `doctor` reports a leftover.
#
# Small: whose unit a file is from its working directory, the secret-or-kept classification of
# every state file (and the same answer from doctor's copy of the table), the Tailscale command
# from a service record, the retired stub unit. Medium: a temporary HOME and XDG_CONFIG_HOME, a
# stub `systemctl` that records its calls (SYSTEMCTL_FAIL=bus|notfound|unknown|reload makes one
# fail, SYSTEMCTL_ACTIVE is what `is-active` answers, `none` for no answer) and a stub `tailscale` that fails the test if it runs;
# no test reaches this host's units, state or secrets.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
if ! command -v node >/dev/null 2>&1; then
  echo 'ok   - skipped (node not installed)'
  exit 0
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The stubs. systemctl appends its arguments to $SYSTEMCTL_LOG and fails as SYSTEMCTL_FAIL says.
# tailscale must never run.
mkdir -p "$work/bin"
cat >"$work/bin/systemctl" <<'STUB'
#!/bin/sh
printf '%s\n' "$*" >>"${SYSTEMCTL_LOG:?}"
case "$2" in
  disable)
    case "${SYSTEMCTL_FAIL:-}" in
      bus) echo 'Failed to connect to bus: No medium found' >&2; exit 1 ;;
      notfound) echo 'Failed to connect to user scope bus via local transport: socket not found' >&2; exit 1 ;;
      unknown) echo "Failed to disable unit: Unit file $4 does not exist." >&2; exit 1 ;;
    esac ;;
  daemon-reload) [ "${SYSTEMCTL_FAIL:-}" = reload ] && { echo 'Failed to reload daemon: Access denied' >&2; exit 1; } ;;
  is-enabled) echo disabled; exit 1 ;;
  is-active)
    case "${SYSTEMCTL_ACTIVE:-inactive}" in
      none) exit 1 ;;
      active) echo active; exit 0 ;;
      *) echo "${SYSTEMCTL_ACTIVE:-inactive}"; exit 3 ;;
    esac ;;
esac
exit 0
STUB
cat >"$work/bin/tailscale" <<STUB
#!/bin/sh
printf '%s\n' "\$*" >>"$work/tailscale-ran"
exit 1
STUB
chmod +x "$work/bin/systemctl" "$work/bin/tailscale"

node - "$root" "$work" <<'NODE'
'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const [root, work] = process.argv.slice(2);
const retire = require(path.join(root, 'bin/lib/retire'));
const systemd = require(path.join(root, 'bin/lib/systemd'));
const manifest = require(path.join(root, 'bin/lib/manifest'));
const install = require(path.join(root, 'bin/lib/install'));
const fsops = require(path.join(root, 'bin/lib/fsops'));
let count = 0;
function check(name, fn) {
  fn();
  console.log(`ok   - ${name}`);
}

// --- small ------------------------------------------------------------------
check('a unit is this checkout\'s only when its working directory names it', () => {
  assert.strictEqual(retire.unitWorkdir('[Service]\nWorkingDirectory=/srv/a%%b/repo\n'), '/srv/a%b/repo');
  assert.ok(retire.namesCheckout('WorkingDirectory=/srv/a%%b/repo\n', '/srv/a%b/repo'));
  assert.ok(retire.namesCheckout('WorkingDirectory=/srv/repo/\n', '/srv/repo'));
  assert.ok(!retire.namesCheckout('WorkingDirectory=/elsewhere/repo\n', '/srv/repo'));
  assert.ok(!retire.namesCheckout('[Service]\nExecStart=/bin/true\n', '/srv/repo'));
  assert.ok(!retire.namesCheckout('WorkingDirectory=repo\n', '/srv/repo'));
});

// Every file the Console and the dashboard write under their state directories.
const STATE = {
  console: {
    secret: 'secret', '.secret.0123abcd.tmp': 'secret', 'login-codes/0f3a': 'secret',
    'grants/0123456789abcdef0123456789abcdef.json': 'secret', 'notifications/vapid.json': 'secret',
    'service.json': 'record', '.service.json.0123abcd.tmp': 'record', 'served-build.json': 'record',
    '.served-build.json.0123abcd.tmp': 'record', 'pi-search.sock': 'record',
    'audit.jsonl': 'kept', 'chat-images/index.json': 'kept', 'chat-images/0123456789abcdef0123456789abcdef.png': 'kept',
    'planner/devices/ab.json': 'secret', 'planner/pairing/cd.json': 'secret', 'planner/owners/o1/push/d1.json': 'secret',
    'planner/project.json': 'kept', 'planner/owners/o1/owner.json': 'kept', 'planner/audit.jsonl': 'kept',
    'planner-pi/c1/session.json': 'kept',
    'planner-claude/c1/session.json': 'kept', 'planner-codex/c1/session.json': 'kept', 'voice.json': 'kept',
    'chat-sends/x.json': 'kept', 'started-sessions/x.json': 'kept', 'notes-of-mine.txt': 'kept',
  },
  dashboard: { secret: 'secret', 'consent.json': 'record', 'control.sock': 'record', 'audit.jsonl': 'kept', 'other.txt': 'kept' },
};
check('every state file is classified as a secret, a service record or kept', () => {
  for (const [service, files] of Object.entries(STATE)) {
    for (const [rel, kind] of Object.entries(files)) assert.strictEqual(retire.classify(service, rel), kind, `${service}/${rel}`);
  }
});
check('doctor classifies every state file as update does', () => {
  const pairs = Object.entries(STATE).flatMap(([service, files]) => Object.keys(files).map((rel) => [service, rel]));
  const r = spawnSync('python3', ['-c', `
import json, sys
sys.path.insert(0, sys.argv[1])
import doctor_cli
print(json.dumps([doctor_cli.retired_state_kind(s, r) for s, r in json.loads(sys.argv[2])]))
`, path.join(root, 'scripts/lib'), JSON.stringify(pairs)], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const doctor = JSON.parse(r.stdout);
  pairs.forEach(([service, rel], i) =>
    assert.strictEqual(doctor[i], retire.classify(service, rel) === 'kept' ? 'kept' : 'deleted', `${service}/${rel}`));
});

check('a service record\'s Tailscale mapping becomes its exact off command', () => {
  const record = { schema: 1, bind: '127.0.0.1', port: 8080, unit: 'nogg-console-r.service', at: 'now' };
  assert.strictEqual(retire.tailscaleOffCommand(JSON.stringify({ ...record, serveHost: 'h.tail1.ts.net', servePort: 8443 })),
    'tailscale serve --https=8443 --set-path=/ off');
  assert.strictEqual(retire.tailscaleOffCommand(JSON.stringify({ ...record, serveHost: 'h.tail1.ts.net' })),
    'tailscale serve --https=8443 --set-path=/ off');
  assert.strictEqual(retire.tailscaleOffCommand(JSON.stringify({ ...record, serveHost: 'h.tail1.ts.net', servePort: 10000 })),
    'tailscale serve --https=10000 --set-path=/ off');
  assert.strictEqual(retire.tailscaleOffCommand(JSON.stringify(record)), null);
  assert.strictEqual(retire.tailscaleOffCommand(JSON.stringify({ ...record, serveHost: 'h', servePort: '1; rm' })), null);
  assert.strictEqual(retire.tailscaleOffCommand('not json'), null);
});

const oldTemplate = fs.readFileSync(path.join(root, 'scripts/fixtures/retired-units/nogg-console.service.tmpl'), 'utf8');
check('the stub unit is no longer rendered and the last shipped template is known as retired', () => {
  assert.ok(!manifest.systemd.some((u) => /nogg-console/.test(u.to)));
  assert.ok(!fs.existsSync(path.join(root, 'templates/systemd/nogg-console.service.tmpl')));
  const digest = crypto.createHash('sha256').update(oldTemplate).digest('hex');
  assert.ok(manifest.retiredUnits[0].templates.includes(digest));
});

function stubRepo(name = 'consumer') {
  const dir = path.join(work, `stub-${++count}`, name);
  fs.mkdirSync(path.join(dir, 'systemd'), { recursive: true });
  return dir;
}
function retireCtx(targetRoot) {
  return {
    targetRoot, repoName: path.basename(targetRoot), slug: path.basename(targetRoot), dryRun: false,
    installedManifest: { files: {} }, nextInstalledManifest: { files: {} }, log: new fsops.ChangeLog(), warnings: [],
  };
}
check('an unmodified rendered stub unit is retired and a changed one is kept and reported', () => {
  for (const targetRoot of [stubRepo(), stubRepo('a%b repo')]) {
    const ctx = retireCtx(targetRoot);
    ctx.slug = install.slugify(ctx.repoName);
    const rel = `systemd/nogg-console-${ctx.slug}.service`;
    fs.writeFileSync(path.join(targetRoot, rel), systemd.render(oldTemplate, ctx));
    install.retireFiles(ctx);
    assert.ok(!fs.existsSync(path.join(targetRoot, rel)), targetRoot);
    assert.ok(ctx.log.entries.some((e) => e.action === 'remove' && e.path === rel && e.note === 'retired'));
    const changed = retireCtx(targetRoot);
    changed.slug = ctx.slug;
    fs.writeFileSync(path.join(targetRoot, rel), `${systemd.render(oldTemplate, ctx)}# mine\n`);
    install.retireFiles(changed);
    assert.ok(fs.existsSync(path.join(targetRoot, rel)));
    assert.deepStrictEqual(changed.review, [{ kind: 'retired', path: rel }]);
  }
});

// --- medium: retireServices against a temporary home ----------------------------
const bin = path.join(work, 'bin');
function host() {
  const home = path.join(work, `home-${++count}`);
  fs.mkdirSync(home);
  const log = path.join(work, `systemctl-${count}.log`);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: home,
    XDG_CONFIG_HOME: path.join(home, 'config'), SYSTEMCTL_LOG: log };
  return { env, unitDir: path.join(home, 'config', 'systemd', 'user'), calls: () =>
    (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []) };
}
function unit(h, name, workdir) {
  fs.mkdirSync(h.unitDir, { recursive: true });
  const file = path.join(h.unitDir, name);
  fs.writeFileSync(file, `[Service]\nWorkingDirectory=${workdir}\nExecStart="${workdir}/scripts/nogg" console service run\n`);
  return file;
}
function state(dir, service, files) {
  for (const [rel, body] of Object.entries(files)) {
    const file = path.join(dir, '.nogging/state', service, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }
}
const CONSOLE_FILES = {
  secret: 's', 'login-codes/aa': 'c', 'grants/bb.json': 'g', 'notifications/vapid.json': 'k',
  'service.json': JSON.stringify({ schema: 1, bind: '127.0.0.1', port: 8080, serveHost: 'h.tail1.ts.net', servePort: 8443 }),
  'audit.jsonl': '{}\n', 'chat-images/0123456789abcdef0123456789abcdef.png': 'png', 'chat-images/index.json': '{}',
};
const there = (dir, rel) => fs.existsSync(path.join(dir, rel));

check('another checkout\'s unit is left alone and this checkout\'s secrets are kept while it may run', () => {
  const h = host();
  const dir = stubRepo();
  const other = path.join(work, `other-${count}`, 'consumer');
  fs.mkdirSync(other, { recursive: true });
  const file = unit(h, 'nogg-console-consumer.service', other);
  const before = fs.readFileSync(file, 'utf8');
  state(dir, 'console', { secret: 's', 'service.json': '{}' });
  const result = retire.retireServices(retireCtx(dir), h.env);
  assert.deepStrictEqual(h.calls(), []);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  assert.ok(result.lines.some((l) => l.startsWith('left alone:') && l.includes(other)), result.lines.join('\n'));
  assert.ok(there(dir, '.nogging/state/console/secret') && there(dir, '.nogging/state/console/service.json'));
  assert.ok(result.lines.includes('kept .nogging/state/console/secret (secret, while the unit may still run)'), result.lines.join('\n'));
  assert.deepStrictEqual(result.failures, []);
  assert.deepStrictEqual(result.checkSteps, []);
});

check('a unit naming a directory that is gone is an operator step: the checkout may have been moved', () => {
  const h = host();
  const dir = stubRepo();
  const gone = path.join(work, `moved-${count}`, 'consumer');
  const file = unit(h, 'nogg-console-consumer.service', gone);
  state(dir, 'console', { secret: 's' });
  const result = retire.retireServices(retireCtx(dir), h.env);
  assert.deepStrictEqual(h.calls(), []);
  assert.ok(fs.existsSync(file) && there(dir, '.nogging/state/console/secret'));
  assert.deepStrictEqual(result.failures, []);
  assert.strictEqual(result.checkSteps.length, 1);
  assert.match(result.checkSteps[0], /may have been moved/);
  assert.ok(result.checkSteps[0].includes(gone) && result.checkSteps[0].includes(file));
  assert.ok(result.checkSteps[0].includes('`systemctl --user disable --now nogg-console-consumer.service`'));
});

check('a unit that cannot be looked at is a failure; a unit directory that is a file means no unit', () => {
  const h = host();
  const dir = stubRepo();
  unit(h, 'nogg-console-consumer.service', dir);
  state(dir, 'console', { secret: 's' });
  fs.chmodSync(h.unitDir, 0o000);
  let result;
  try {
    result = retire.retireServices(retireCtx(dir), h.env);
  } finally {
    fs.chmodSync(h.unitDir, 0o755);
  }
  assert.deepStrictEqual(result.failures, ['systemctl --user disable --now nogg-console-consumer.service',
    'systemctl --user disable --now nogg-dashboard-consumer.service']);
  assert.ok(there(dir, '.nogging/state/console/secret'));

  const g = host();
  const other = stubRepo();
  fs.mkdirSync(path.dirname(g.unitDir), { recursive: true });
  fs.writeFileSync(g.unitDir, 'not a directory');
  state(other, 'console', { secret: 's' });
  const none = retire.retireServices(retireCtx(other), g.env);
  assert.deepStrictEqual(none.failures, []);
  assert.ok(!there(other, '.nogging/state/console/secret'));
});

check('the unit counts as stopped only when is-active says so after disable', () => {
  for (const [answer, stopped] of [['inactive', true], ['failed', true], ['unknown', true], ['active', false],
    ['activating', false], ['deactivating', false], ['none', false]]) {
    const h = host();
    const dir = stubRepo();
    const file = unit(h, 'nogg-console-consumer.service', dir);
    state(dir, 'console', { secret: 's' });
    const result = retire.retireServices(retireCtx(dir), { ...h.env, SYSTEMCTL_ACTIVE: answer });
    assert.ok(h.calls().includes('--user is-active nogg-console-consumer.service'), answer);
    assert.strictEqual(!fs.existsSync(file), stopped, answer);
    assert.strictEqual(!there(dir, '.nogging/state/console/secret'), stopped, answer);
    assert.strictEqual(result.failures.length === 0, stopped, answer);
  }
});

check('the retirement removes only the directories it emptied', () => {
  const h = host();
  const dir = stubRepo();
  unit(h, 'nogg-console-consumer.service', dir);
  state(dir, 'console', { secret: 's', 'grants/bb.json': 'g' });
  fs.mkdirSync(path.join(dir, '.nogging/state/console/chat-images'));
  retire.retireServices(retireCtx(dir), h.env);
  assert.ok(!there(dir, '.nogging/state/console/grants'));
  assert.ok(there(dir, '.nogging/state/console/chat-images'), 'the user\'s empty directory stays');

  const only = stubRepo();
  state(only, 'dashboard', { secret: 's', 'consent.json': '{}' });
  retire.retireServices(retireCtx(only), h.env);
  assert.ok(!there(only, '.nogging/state/dashboard'), 'a state directory the retirement emptied goes');
});

check('a dangling unit link names removing the link as the step', () => {
  const h = host();
  const dir = stubRepo();
  fs.mkdirSync(h.unitDir, { recursive: true });
  const link = path.join(h.unitDir, 'nogg-console-consumer.service');
  fs.symlinkSync(path.join(work, 'no-such-unit'), link);
  state(dir, 'console', { secret: 's' });
  const result = retire.retireServices(retireCtx(dir), h.env);
  assert.deepStrictEqual(result.failures, [`rm ${link}`]);
  assert.ok(result.lines.some((l) => l.includes('dangling') && l.includes(`rm ${link}`)), result.lines.join('\n'));
  assert.ok(there(dir, '.nogging/state/console/secret'));
});

check('a unit file that cannot be deleted is never reported as deleted', () => {
  const h = host();
  const dir = stubRepo();
  const file = unit(h, 'nogg-console-consumer.service', dir);
  fs.chmodSync(h.unitDir, 0o555);
  let result;
  try {
    result = retire.retireServices(retireCtx(dir), h.env);
  } finally {
    fs.chmodSync(h.unitDir, 0o755);
  }
  assert.ok(fs.existsSync(file));
  assert.ok(!result.lines.some((l) => l.startsWith('stopped, disabled and deleted')), result.lines.join('\n'));
  assert.ok(result.lines.some((l) => l.startsWith('FAILED:') && l.includes('could not be deleted')));
  assert.deepStrictEqual(result.failures, [`rm -f ${file}`]);
});

check('a linked state directory is reported and not followed', () => {
  const h = host();
  const dir = stubRepo();
  const target = path.join(work, `linked-${count}`);
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'secret'), 'theirs');
  fs.mkdirSync(path.join(dir, '.nogging/state'), { recursive: true });
  fs.symlinkSync(target, path.join(dir, '.nogging/state/console'));
  state(dir, 'dashboard', { secret: 's' });
  fs.symlinkSync(target, path.join(dir, '.nogging/state/dashboard/link'));
  const result = retire.retireServices(retireCtx(dir), h.env);
  assert.strictEqual(fs.readFileSync(path.join(target, 'secret'), 'utf8'), 'theirs');
  assert.ok(fs.lstatSync(path.join(dir, '.nogging/state/console')).isSymbolicLink());
  assert.ok(result.lines.some((l) => /^not followed: \.nogging\/state\/console is a symbolic link/.test(l)), result.lines.join('\n'));
  assert.ok(fs.lstatSync(path.join(dir, '.nogging/state/dashboard/link')).isSymbolicLink());
  assert.ok(result.lines.some((l) => l.includes('.nogging/state/dashboard/link is a symbolic link')));
  assert.ok(!there(dir, '.nogging/state/dashboard/secret'));
});

check('nothing installed prints nothing and runs nothing', () => {
  const h = host();
  const result = retire.retireServices(retireCtx(stubRepo()), h.env);
  assert.deepStrictEqual(result, { lines: [], failures: [], operatorSteps: [], checkSteps: [] });
  assert.deepStrictEqual(h.calls(), []);
});

check('a linked unit is read to see whose it is: another checkout\'s is left alone, this one\'s is retired', () => {
  const h = host();
  const dir = stubRepo();
  fs.mkdirSync(h.unitDir, { recursive: true });
  const theirs = path.join(work, `their-unit-${count}`);
  fs.writeFileSync(theirs, '[Service]\nWorkingDirectory=/elsewhere/consumer\n');
  fs.symlinkSync(theirs, path.join(h.unitDir, 'nogg-console-consumer.service'));
  const mine = path.join(dir, 'systemd/nogg-dashboard-consumer.service');
  fs.writeFileSync(mine, `[Service]\nWorkingDirectory=${dir}\n`);
  fs.symlinkSync(mine, path.join(h.unitDir, 'nogg-dashboard-consumer.service'));
  state(dir, 'console', { secret: 's' });
  const result = retire.retireServices(retireCtx(dir), h.env);
  assert.deepStrictEqual(h.calls(), ['--user disable --now nogg-dashboard-consumer.service',
    '--user is-active nogg-dashboard-consumer.service', '--user daemon-reload']);
  assert.ok(fs.lstatSync(path.join(h.unitDir, 'nogg-console-consumer.service')).isSymbolicLink());
  assert.ok(!fs.existsSync(path.join(h.unitDir, 'nogg-dashboard-consumer.service')));
  assert.ok(fs.existsSync(theirs) && fs.existsSync(mine), 'a link target is never deleted');
  assert.deepStrictEqual(result.failures, []);
  // The other checkout's unit may still run, so this checkout's Console secret stays.
  assert.ok(there(dir, '.nogging/state/console/secret'));
});

check('only a refusal naming this very unit as unknown counts as stopped', () => {
  for (const [mode, stops] of [['unknown', true], ['notfound', false], ['reload', true]]) {
    const h = host();
    const dir = stubRepo();
    const file = unit(h, 'nogg-console-consumer.service', dir);
    state(dir, 'console', { secret: 's' });
    const result = retire.retireServices(retireCtx(dir), { ...h.env, SYSTEMCTL_FAIL: mode });
    assert.strictEqual(!fs.existsSync(file), stops, mode);
    assert.strictEqual(!there(dir, '.nogging/state/console/secret'), stops, mode);
    assert.deepStrictEqual(result.failures, mode === 'unknown' ? [] : mode === 'reload'
      ? ['systemctl --user daemon-reload'] : ['systemctl --user disable --now nogg-console-consumer.service'], mode);
  }
});

check('a state directory behind a linked .nogging/state and a link in the Console state are not followed', () => {
  const h = host();
  const dir = stubRepo();
  const elsewhere = path.join(work, `elsewhere-state-${count}`);
  fs.mkdirSync(path.join(elsewhere, 'console'), { recursive: true });
  fs.writeFileSync(path.join(elsewhere, 'console/secret'), 'theirs');
  fs.mkdirSync(path.join(dir, '.nogging'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(dir, '.nogging/state'));
  const result = retire.retireServices(retireCtx(dir), h.env);
  assert.strictEqual(fs.readFileSync(path.join(elsewhere, 'console/secret'), 'utf8'), 'theirs');
  assert.ok(result.lines.some((l) => l === 'not followed: .nogging/state/console lies behind a symbolic link; nothing in it was read or deleted'));

  const own = stubRepo();
  state(own, 'console', { secret: 's' });
  fs.symlinkSync(path.join(elsewhere, 'console/secret'), path.join(own, '.nogging/state/console/grants'));
  const linked = retire.retireServices(retireCtx(own), h.env);
  assert.ok(fs.lstatSync(path.join(own, '.nogging/state/console/grants')).isSymbolicLink());
  assert.strictEqual(fs.readFileSync(path.join(elsewhere, 'console/secret'), 'utf8'), 'theirs');
  assert.ok(linked.lines.includes('not followed: .nogging/state/console/grants is a symbolic link; kept'));
});

check('state that holds only the user\'s files prints nothing on a later update', () => {
  const h = host();
  const dir = stubRepo();
  state(dir, 'console', { 'audit.jsonl': '{}\n', 'chat-images/a.png': 'p' });
  const result = retire.retireServices(retireCtx(dir), h.env);
  assert.deepStrictEqual(result.lines, []);
  assert.ok(there(dir, '.nogging/state/console/chat-images/a.png'));
});

check('a dry run names the retirement and changes nothing', () => {
  const h = host();
  const dir = stubRepo();
  const file = unit(h, 'nogg-console-consumer.service', dir);
  state(dir, 'console', CONSOLE_FILES);
  const result = retire.retireServices({ ...retireCtx(dir), dryRun: true }, h.env);
  assert.deepStrictEqual(h.calls(), []);
  assert.ok(fs.existsSync(file) && there(dir, '.nogging/state/console/secret'));
  assert.ok(result.lines.some((l) => l.startsWith('would stop, disable and delete nogg-console-consumer.service')));
});

// --- medium: the installer commands ------------------------------------------
// One init, copied for each case; `basename` is the slug, so every copy is `consumer`.
const seed = path.join(work, 'seed', 'consumer');
const seedHost = host();
fs.mkdirSync(seed, { recursive: true });
spawnSync('git', ['init', '-q'], { cwd: seed });
const init = spawnSync('node', [path.join(root, 'bin/cli.js'), 'init', '--no-beads', '--no-hooks'],
  { cwd: seed, env: seedHost.env, encoding: 'utf8' });
assert.strictEqual(init.status, 0, init.stderr);
check('init renders no Console unit stub', () => {
  assert.ok(!there(seed, 'systemd/nogg-console-consumer.service'));
  assert.ok(there(seed, 'systemd/nogg-sync-consumer.timer'));
  assert.doesNotMatch(init.stdout, /Console unit/);
});
function copy() {
  const dir = path.join(work, `case-${++count}`, 'consumer');
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.cpSync(seed, dir, { recursive: true });
  return dir;
}
function cli(dir, h, command, extra = {}) {
  return spawnSync('node', [path.join(root, 'bin/cli.js'), command, '--no-hooks'],
    { cwd: dir, env: { ...h.env, ...extra }, encoding: 'utf8', timeout: 300000 });
}
const stops = (h) => h.calls().filter((c) => !/^--user is-(enabled|active) /.test(c));

check('update retires an enabled Console unit, deletes its secrets and keeps the audit log and chat images', () => {
  const h = host();
  const dir = copy();
  const file = unit(h, 'nogg-console-consumer.service', dir);
  state(dir, 'console', CONSOLE_FILES);
  const out = cli(dir, h, 'update');
  assert.strictEqual(out.status, 0, out.stderr + out.stdout);
  assert.deepStrictEqual(stops(h), ['--user disable --now nogg-console-consumer.service', '--user daemon-reload']);
  assert.ok(!fs.existsSync(file));
  for (const rel of ['secret', 'login-codes/aa', 'grants/bb.json', 'notifications/vapid.json', 'service.json']) {
    assert.ok(!there(dir, `.nogging/state/console/${rel}`), rel);
  }
  for (const rel of ['audit.jsonl', 'chat-images/0123456789abcdef0123456789abcdef.png', 'chat-images/index.json']) {
    assert.ok(there(dir, `.nogging/state/console/${rel}`), rel);
  }
  assert.match(out.stdout, /^ {2}kept \.nogging\/state\/console\/audit\.jsonl \(yours\)$/m);
  assert.match(out.stdout, /^ {2}kept \.nogging\/state\/console\/chat-images\/ \(2 files, yours\)$/m);
  assert.match(out.stdout, /stopped, disabled and deleted nogg-console-consumer\.service/);
  assert.match(out.stdout, /tailscale serve --https=8443 --set-path=\/ off/);
  assert.doesNotMatch(out.stdout, /dashboard service disable/);
  assert.ok(!fs.existsSync(path.join(work, 'tailscale-ran')), 'tailscale ran');
});

check('remove retires the dashboard unit without asking for `nogg dashboard service disable`', () => {
  const h = host();
  const dir = copy();
  const file = unit(h, 'nogg-dashboard-consumer.service', dir);
  state(dir, 'dashboard', { secret: 's', 'consent.json': '{}', 'audit.jsonl': '{}\n' });
  const out = cli(dir, h, 'remove');
  assert.strictEqual(out.status, 0, out.stderr + out.stdout);
  assert.deepStrictEqual(stops(h), ['--user disable --now nogg-dashboard-consumer.service', '--user daemon-reload']);
  assert.ok(!fs.existsSync(file));
  assert.ok(!there(dir, '.nogging/state/dashboard/secret') && !there(dir, '.nogging/state/dashboard/consent.json'));
  assert.ok(there(dir, '.nogging/state/dashboard/audit.jsonl'));
  assert.doesNotMatch(out.stdout, /dashboard service disable/);
});

check('a unit that cannot be stopped keeps its file and secrets and update exits non-zero naming the command', () => {
  const h = host();
  const dir = copy();
  const file = unit(h, 'nogg-console-consumer.service', dir);
  state(dir, 'console', CONSOLE_FILES);
  fs.rmSync(path.join(dir, 'scripts/nogg'));
  // The rendered stub the unit may be linked to stays too.
  const stubCtx = { targetRoot: dir, repoName: 'consumer', slug: 'consumer' };
  fs.writeFileSync(path.join(dir, 'systemd/nogg-console-consumer.service'), systemd.render(oldTemplate, stubCtx));
  const out = cli(dir, h, 'update', { SYSTEMCTL_FAIL: 'bus' });
  assert.notStrictEqual(out.status, 0);
  assert.ok(fs.existsSync(file));
  for (const rel of ['secret', 'login-codes/aa', 'grants/bb.json', 'service.json']) assert.ok(there(dir, `.nogging/state/console/${rel}`), rel);
  assert.match(out.stderr, /`systemctl --user disable --now nogg-console-consumer\.service`/);
  assert.match(out.stdout, /FAILED: `systemctl --user disable --now nogg-console-consumer\.service`/);
  assert.ok(there(dir, 'scripts/nogg'), 'update restores the payload');
  assert.ok(there(dir, 'systemd/nogg-console-consumer.service'), 'the stub stays while the unit may run');
  assert.deepStrictEqual(stops(h), ['--user disable --now nogg-console-consumer.service']);
});

check('a dry run never exits non-zero, even for a unit it could not retire', () => {
  const h = host();
  const dir = copy();
  fs.mkdirSync(h.unitDir, { recursive: true });
  fs.symlinkSync(path.join(work, 'no-such-unit'), path.join(h.unitDir, 'nogg-console-consumer.service'));
  const out = spawnSync('node', [path.join(root, 'bin/cli.js'), 'update', '--dry-run', '--no-hooks'],
    { cwd: dir, env: h.env, encoding: 'utf8', timeout: 300000 });
  assert.strictEqual(out.status, 0, out.stderr + out.stdout);
  assert.match(out.stdout, /dangling/);
});

check('doctor warns about a leftover unit and kept files without changing anything', () => {
  const h = host();
  const dir = copy();
  const file = unit(h, 'nogg-console-consumer.service', dir);
  state(dir, 'console', { secret: 's', 'audit.jsonl': '{}\n' });
  const out = spawnSync(path.join(dir, 'scripts/nogg'), ['doctor'], { cwd: dir, env: h.env, encoding: 'utf8', timeout: 300000 });
  assert.match(out.stdout, /^WARN {2}retired Console unit nogg-console-consumer\.service is still installed; `update`/m, out.stdout);
  assert.match(out.stdout, /^WARN {2}retired Console secrets or service records remain under \.nogging\/state\/console\/ \(1\); `update`/m);
  assert.match(out.stdout, /^NOTE {2}retired Console state keeps 1 file\(s\) of yours under \.nogging\/state\/console\/; `update`/m);
  assert.deepStrictEqual(stops(h), []);
  assert.ok(fs.existsSync(file) && there(dir, '.nogging/state/console/secret'));
});
NODE
echo 'Nogging: all retire-console checks passed'
