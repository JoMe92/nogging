// Tests of the always-on service (TASK-CON-008). Small: the unit rendering and the record.
// Medium: the real entry point against a stub `scripts/nogg` (scripted `caller`) and a stub
// `systemctl` first on PATH, with a temporary state directory and user unit directory. Nothing
// talks to systemd, nothing binds beyond loopback, nothing sleeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../bin/nogg-console.js';
import { createLoginCode } from '../server/login-codes.js';
import {
  enable as enableService, EX_CONFIG, readRecord, renderUnit, ServiceRefused, slugify, UNIT_TEMPLATE, unitDir, unitName, unitValue,
  writableParentProblem, writeRecord,
} from '../server/service.js';
import { makeRoot, REPO_DIR, send } from './helpers/root.js';

const T0 = Date.UTC(2026, 11, 10, 12, 0, 0);
const OPERATOR = { supervised: false, class: 'operator', operator_terminal: { ok: true, reason: 'login terminal' } };
const SUPERVISED = { supervised: true, class: 'session', name: 'sf-lead-spec-x-1', role: 'lead', operator_terminal: { ok: false, reason: 'inside a supervised session' } };
const ORCHESTRATOR = { supervised: true, class: 'orchestrator', name: 'nogg-orchestrator-x', role: 'orchestrator', operator_terminal: { ok: false, reason: 'inside a supervised session' } };
const NOT_A_TERMINAL = { supervised: false, class: 'unknown', operator_terminal: { ok: false, reason: 'not a login terminal' } };

// --- small ---------------------------------------------------------------------------------

test('the unit restarts the Console whenever it ends, from the canonical checkout', () => {
  const text = renderUnit({ name: 'nogging', workdir: '/home/op/src/nogging' });
  assert.match(text, /^Restart=always$/m);
  assert.match(text, /^RestartPreventExitStatus=78$/m);
  assert.match(text, /^NoNewPrivileges=yes$/m);
  assert.match(text, /^RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6$/m);
  // Confined (SPEC-h2xp): the system and the home read-only; the checkout's parent, which
  // holds the worktrees beside it, nogg's cache, /tmp and herdr's state writable.
  assert.match(text, /^ProtectSystem=strict$/m);
  assert.match(text, /^ProtectHome=read-only$/m);
  assert.match(text, /^PrivateTmp=no$/m);
  assert.match(text, /^CacheDirectory=nogging\nCacheDirectoryMode=0700$/m);
  assert.match(text, /^ReadWritePaths="\/home\/op\/src" \/tmp -%E\/herdr$/m);
  assert.match(text, /^Environment=BEADS_DOLT_AUTO_START=0$/m);
  assert.match(text, /^WorkingDirectory=\/home\/op\/src\/nogging$/m);
  assert.match(text, /^ExecStart="\/home\/op\/src\/nogging\/scripts\/nogg" console service run$/m);
  assert.match(text, /^\[Install\]\nWantedBy=default\.target$/m);
  assert.match(text, /^Description=Nogging Console \(nogging\)$/m);
  assert.doesNotMatch(text, /\{\{/);
});

test('the unit escapes % and refuses what a unit file cannot carry', () => {
  assert.match(renderUnit({ name: 'a%b', workdir: '/srv/a%b' }), /^WorkingDirectory=\/srv\/a%%b$/m);
  assert.match(renderUnit({ name: 'b', workdir: '/srv/a%b/b' }), /^ReadWritePaths="\/srv\/a%%b" /m);
  for (const workdir of ['relative/path', '/srv/a"b', '/srv/a\\b', '/srv/$HOME', '/srv/a\nb', '/srv/a ']) {
    assert.throws(() => renderUnit({ name: 'x', workdir }), ServiceRefused, JSON.stringify(workdir));
  }
});

test('the unit is refused when the writable parent would void the confinement', () => {
  // The checkout's parent is writable (worktrees are its siblings): directly in / it voids
  // ProtectSystem, directly in the home directory or a directory holding it, ProtectHome.
  const env = { HOME: '/home/op' };
  for (const workdir of ['/repo', '/home/op/repo', '/home/repo']) {
    assert.throws(() => renderUnit({ name: 'repo', workdir, env, passwd: null }), ServiceRefused, workdir);
  }
  assert.throws(() => renderUnit({ name: 'repo', workdir: '/home/op/repo', env: { HOME: '/home/op/' }, passwd: null }), ServiceRefused);
  for (const workdir of ['/home/op/src/repo', '/home/opx/repo', '/srv/repo']) {
    assert.match(renderUnit({ name: 'repo', workdir, env, passwd: null }), /^ProtectHome=read-only$/m, workdir);
  }
  // In, or holding, the directories that hold user units, PATH binaries or keys.
  for (const workdir of ['/home/op/.config/repo', '/home/op/.local/repo', '/home/op/.local/share/repo',
    '/home/op/.ssh/repo', '/home/op/.config/systemd/repo']) {
    assert.match(writableParentProblem(workdir, env, null), /would make \/home\/op\/\.(config|local|ssh) writable/, workdir);
  }
  assert.match(writableParentProblem('/srv/cfg/repo', { ...env, XDG_CONFIG_HOME: '/srv/cfg' }, null), /\/srv\/cfg writable/);
  assert.match(writableParentProblem('/srv/repo', { ...env, XDG_CONFIG_HOME: '/srv/x/cfg' }, null), /\/srv\/x\/cfg writable/);
  assert.equal(writableParentProblem('/home/op/.configs/repo', env, null), null);
  // systemd follows the passwd entry's home, whatever HOME says.
  assert.match(writableParentProblem('/home/pw/repo', { HOME: '/home/op' }, '/home/pw'), /home directory/);
  assert.match(writableParentProblem('/home/pw/.config/repo', {}, '/home/pw'), /\.config writable/);
  assert.equal(writableParentProblem('/home/pw/src/repo', { HOME: '/home/op' }, '/home/pw'), null);
  assert.throws(() => renderUnit({ name: 'repo', workdir: '/home/pw/repo', env, passwd: '/home/pw' }), ServiceRefused);
  // A symlink is judged by what systemd resolves: the directory the unit names.
  const dir = mkdtempSync(join(tmpdir(), 'nogg-unit-'));
  try {
    mkdirSync(join(dir, 'home', 'src'), { recursive: true });
    symlinkSync(join(dir, 'home'), join(dir, 'link'));
    assert.match(writableParentProblem(join(dir, 'link', 'repo'), { HOME: join(dir, 'home') }, null), /home directory/);
    assert.equal(writableParentProblem(join(dir, 'link', 'src', 'repo'), { HOME: join(dir, 'home') }, null), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the installer renders unit values and judges the parent as the Console does', () => {
  const installer = createRequire(import.meta.url)(join(REPO_DIR, 'bin', 'lib', 'systemd.js'));
  const values = ['/srv/a%b', '/srv/plain dir', '/srv/a"b', '/srv/a\\b', '/srv/$HOME', '/srv/a\nb', '/srv/a\rb',
    '/srv/a\x7fb', ' /srv/a', '/srv/a\t'];
  for (const value of values) {
    let console;
    let cli;
    try { console = unitValue(value, 'checkout path'); } catch { console = 'refused'; }
    try { cli = installer.unitValue(value, 'checkout path'); } catch { cli = 'refused'; }
    assert.equal(cli, console, JSON.stringify(value));
  }
  const cases = [['/repo', { HOME: '/home/op' }], ['/home/op/repo', { HOME: '/home/op' }], ['/home/repo', { HOME: '/home/op' }],
    ['/home/op/src/repo', { HOME: '/home/op' }], ['/srv/repo', {}], ['/home/op/.config/repo', { HOME: '/home/op' }],
    ['/home/op/.local/share/repo', { HOME: '/home/op' }], ['/home/op/.ssh/repo', { HOME: '/home/op' }],
    ['/srv/cfg/repo', { XDG_CONFIG_HOME: '/srv/cfg' }], ['/home/pw/repo', { HOME: '/home/op' }, '/home/pw']];
  for (const [workdir, env, passwd = null] of cases) {
    assert.equal(installer.writableParentProblem(workdir, env, passwd), writableParentProblem(workdir, env, passwd), workdir);
  }
  // By default both take the passwd entry's home.
  assert.equal(installer.writableParentProblem('/srv/repo', {}), writableParentProblem('/srv/repo', {}));
  // Every installer unit gets the same values: a newline or a quote is refused, % escaped.
  const ctx = { slug: 's', repoName: 'r' };
  assert.equal(installer.render('WorkingDirectory={{WORKDIR}}\nReadWritePaths="{{WORKTREES}}"', { ...ctx, targetRoot: '/srv/a%b/r' }),
    'WorkingDirectory=/srv/a%%b/r\nReadWritePaths="/srv/a%%b"');
  for (const targetRoot of ['/srv/a\nExecStartPre=/bin/x', '/srv/a"b', '/srv/a\\b']) {
    assert.throws(() => installer.render('WorkingDirectory={{WORKDIR}}', { ...ctx, targetRoot }), /cannot carry safely/);
  }
  assert.throws(() => installer.render('Description={{NAME}}', { ...ctx, targetRoot: '/srv/r', repoName: 'a\nb' }), /cannot carry safely/);
});

test('the template file is the unit the Console renders', () => {
  assert.equal(readFileSync(join(REPO_DIR, 'templates', 'systemd', 'nogg-console.service.tmpl'), 'utf8'), UNIT_TEMPLATE);
});

test('unit name and directory', () => {
  assert.equal(slugify('My Repo_2'), 'my-repo-2');
  assert.equal(slugify('---'), 'repo');
  assert.equal(unitName('/home/op/src/Nogging'), 'nogg-console-nogging.service');
  assert.equal(unitDir({ XDG_CONFIG_HOME: '/cfg', HOME: '/home/op' }), '/cfg/systemd/user');
  assert.equal(unitDir({ XDG_CONFIG_HOME: 'relative', HOME: '/home/op' }), '/home/op/.config/systemd/user');
  assert.throws(() => unitDir({}), ServiceRefused);
});

test('a record is read back only as a private 0600 file holding a private address', () => {
  const made = makeRoot();
  try {
    const stateDir = join(made.root, 'state');
    assert.equal(readRecord(stateDir), null);
    const record = { schema: 1, bind: '100.64.0.7', port: 7480, unit: 'nogg-console-x.service', at: '2026-12-10T12:00:00.000Z' };
    writeRecord(stateDir, record);
    assert.equal(statSync(join(stateDir, 'service.json')).mode & 0o777, 0o600);
    assert.equal(statSync(stateDir).mode & 0o777, 0o700);
    assert.deepEqual(readRecord(stateDir), record);
    chmodSync(join(stateDir, 'service.json'), 0o644);
    assert.throws(() => readRecord(stateDir), /readable or writable by others/);
    for (const bad of [{ ...record, bind: '8.8.8.8' }, { ...record, bind: '0.0.0.0' }, { ...record, port: 0 }, { ...record, schema: 2 }]) {
      writeRecord(stateDir, bad);
      assert.throws(() => readRecord(stateDir), /does not hold a private address/);
    }
  } finally {
    made.remove();
  }
});

// --- medium --------------------------------------------------------------------------------

const STUB_SYSTEMCTL = `#!/bin/sh
# A stub systemctl --user: logs each call; is-enabled/is-active answer from marker files.
dir="$STUB_SYSTEMCTL_DIR"
printf '%s\\n' "$*" >> "$dir/calls.log"
[ "$1" = "--user" ] || { echo "stub systemctl: --user only" >&2; exit 2; }
shift
[ -e "$dir/fail-$1" ] && { echo "stub systemctl: $1 failed" >&2; exit 1; }
case "$1" in
  is-enabled) if [ -e "$dir/enabled" ]; then echo enabled; else echo disabled; exit 1; fi ;;
  is-active) if [ -e "$dir/active" ]; then echo active; else echo inactive; exit 3; fi ;;
  enable) touch "$dir/enabled"; [ "$2" = "--now" ] && touch "$dir/active" ;;
  disable) rm -f "$dir/enabled"; [ "$2" = "--now" ] && rm -f "$dir/active" ;;
  daemon-reload|restart) ;;
  *) echo "stub systemctl: unknown $1" >&2; exit 2 ;;
esac
exit 0
`;

const STUB_TAILSCALE = `#!/bin/sh
dir="$STUB_TAILSCALE_DIR"
printf '%s\\n' "$*" >> "$dir/calls.log"
if [ "$1" = status ] && [ "$2" = --json ]; then
  printf '%s\\n' '{"Self":{"DNSName":"console.tailnet.ts.net."}}'
  exit 0
fi
if [ "$1" = funnel ] && [ "$2" = status ]; then
  port=8443
  [ ! -e "$dir/port" ] || port=$(cat "$dir/port")
  if [ -e "$dir/funnel-port" ]; then
    funnel_port=$(cat "$dir/funnel-port")
    printf 'https://console.tailnet.ts.net:%s (Funnel on)\\n' "$funnel_port"
    exit 0
  fi
  if [ -e "$dir/invalid-funnel" ]; then printf '%s\\n' 'unrecognized status'; exit 0; fi
  if [ -e "$dir/public" ]; then printf 'https://console.tailnet.ts.net:%s (Funnel on)\\n' "$port"; exit 0; fi
  printf 'https://console.tailnet.ts.net:%s (tailnet only)\\n' "$port"
  exit 0
fi
if [ "$1" = serve ] && [ "$2" = status ] && [ "$3" = --json ]; then
  port=8443
  [ ! -e "$dir/port" ] || port=$(cat "$dir/port")
  if [ -e "$dir/invalid-serve" ]; then printf '%s\\n' 'not JSON'; exit 0; fi
  if [ -e "$dir/empty" ] && [ ! -e "$dir/console" ]; then printf '%s\\n' '{}'; exit 0; fi
  if [ -e "$dir/no-https" ] || [ -e "$dir/permission-denied" ]; then printf '{"TCP":{},"Web":{}}\\n'; exit 0; fi
  funnel=''
  if [ -e "$dir/allow-funnel" ] || [ -e "$dir/public" ]; then funnel=",\\"AllowFunnel\\":{\\"console.tailnet.ts.net:$port\\":true}"; fi
  if [ -e "$dir/foreign-443" ]; then
    if [ -e "$dir/console" ]; then
      printf '{"TCP":{"443":{"HTTPS":true},"%s":{"HTTPS":true}},"Web":{"console.tailnet.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3005"}}},"console.tailnet.ts.net:%s":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:7480"}}}}%s}\\n' "$port" "$port" "$funnel"
    else
      printf '{"TCP":{"443":{"HTTPS":true},"%s":{"HTTPS":true}},"Web":{"console.tailnet.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3005"}}}}%s}\\n' "$port" "$funnel"
    fi
    exit 0
  fi
  if [ -e "$dir/fail-verification" ] && [ -e "$dir/attempted" ]; then
    printf '{"TCP":{"%s":{"HTTPS":true}},"Web":{"console.tailnet.ts.net:%s":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3005"}}}}%s}\\n' "$port" "$port" "$funnel"
  elif [ -e "$dir/console" ]; then
    printf '{"TCP":{"%s":{"HTTPS":true}},"Web":{"console.tailnet.ts.net:%s":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:7480"},"/other":{"Proxy":"http://127.0.0.1:3005"}}}}%s}\\n' "$port" "$port" "$funnel"
  elif [ -e "$dir/no-root" ]; then
    printf '{"TCP":{"%s":{"HTTPS":true}},"Web":{"console.tailnet.ts.net:%s":{"Handlers":{"/other":{"Proxy":"http://127.0.0.1:3005"}}}}%s}\\n' "$port" "$port" "$funnel"
  else
    printf '{"TCP":{"%s":{"HTTPS":true}},"Web":{"console.tailnet.ts.net:%s":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3005"}}}}}\\n' "$port" "$port"
  fi
  exit 0
fi
if [ "$1" = serve ] && [ -e "$dir/permission-denied" ]; then
  printf '%s\\n' 'Error: serve config denied' 'To configure HTTPS, run: sudo tailscale set --operator=$USER' >&2
  exit 1
fi
if [ "$1" = serve ] && [ -e "$dir/no-https" ]; then echo 'HTTPS setup failed; authenticate at https://login.tailscale.com/auth/secret-example' >&2; exit 1; fi
case "$*" in *" off") rm -f "$dir/console"; exit 0 ;; esac
if [ "$1" = serve ] && [ "$2" = --bg ]; then
  touch "$dir/console"
  # Change only Funnel status, leaving the Serve mapping valid for verification.
  if [ -e "$dir/public-after-serve" ]; then cp "$dir/public-after-serve" "$dir/funnel-port"; fi
  if [ -e "$dir/fail-verification" ]; then touch "$dir/attempted"; fi
  exit 0
fi
echo "stub tailscale: unsupported command $*" >&2
exit 2
`;

/** A temporary checkout with stub nogg and stub systemctl, and the environment that finds them. */
function host(caller) {
  const made = makeRoot({}, { nested: true });
  const stateDir = join(made.root, 'state', 'console');
  const bin = join(made.root, 'bin');
  const systemd = join(made.root, 'systemd-stub');
  mkdirSync(bin);
  mkdirSync(systemd);
  writeFileSync(join(bin, 'systemctl'), STUB_SYSTEMCTL, { mode: 0o755 });
  writeFileSync(join(bin, 'tailscale'), STUB_TAILSCALE, { mode: 0o755 });
  const envelope = (data) => ({ stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-10T12:00:00Z', data }) });
  const script = (who) => writeFileSync(join(made.root, 'stub.json'), JSON.stringify({
    version: envelope({ supported: [1], console_state_dir: stateDir }),
    caller: envelope(who),
  }));
  script(caller);
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    STUB_SYSTEMCTL_DIR: systemd,
    STUB_TAILSCALE_DIR: join(made.base, 'tailscale'),
    XDG_CONFIG_HOME: join(made.base, 'config'),
  };
  mkdirSync(env.STUB_TAILSCALE_DIR);
  const unit = unitName(made.root);
  const unitPath = join(made.base, 'config', 'systemd', 'user', unit);
  const systemctlCalls = () => (existsSync(join(systemd, 'calls.log'))
    ? readFileSync(join(systemd, 'calls.log'), 'utf8').split('\n').filter(Boolean) : []);
  const nothingDone = () => {
    assert.equal(existsSync(unitPath), false, 'no unit is rendered');
    assert.equal(existsSync(join(stateDir, 'service.json')), false, 'no address is recorded');
    assert.deepEqual(systemctlCalls(), [], 'systemctl is never called');
  };
  const tailscaleCalls = () => (existsSync(join(env.STUB_TAILSCALE_DIR, 'calls.log'))
    ? readFileSync(join(env.STUB_TAILSCALE_DIR, 'calls.log'), 'utf8').split('\n').filter(Boolean) : []);
  return { ...made, stateDir, env, unit, unitPath, systemd, script, systemctlCalls, tailscaleCalls, nothingDone };
}

function io(h, { isTTY = true, readCgroup } = {}) {
  const out = [];
  const err = [];
  let listening;
  const firstLine = new Promise((resolve) => { listening = resolve; });
  return {
    root: h.root, env: h.env, isTTY, now: () => T0, readCgroup, signals: new EventEmitter(),
    out: (line) => { out.push(line); listening(line); },
    err: (line) => err.push(line),
    lines: { out, err },
    firstLine,
  };
}

test('enable records the address and calls systemctl --user enable --now', async () => {
  const h = host(OPERATOR);
  try {
    const run = io(h);
    assert.equal(await main(['service', 'enable', '--bind', '100.64.0.7', '--port', '7490'], run), 0, run.lines.err.join('\n'));
    assert.deepEqual(readRecord(h.stateDir), { schema: 1, bind: '100.64.0.7', port: 7490, servePort: 8443, unit: h.unit, at: new Date(T0).toISOString() });
    const unitText = readFileSync(h.unitPath, 'utf8');
    assert.match(unitText, /^Restart=always$/m);
    assert.equal(unitText, renderUnit({ name: h.root.split('/').at(-1), workdir: h.root }));
    assert.deepEqual(h.systemctlCalls(), [
      `--user is-enabled ${h.unit}`, `--user is-active ${h.unit}`, '--user daemon-reload', `--user enable --now ${h.unit}`,
    ]);
    assert.match(run.lines.out.join('\n'), /http:\/\/100\.64\.0\.7:7490\//);
    assert.match(run.lines.out.join('\n'), /nogg console login --bind 100\.64\.0\.7 --port 7490/);
    assert.ok(h.calls().includes('api caller'), 'nogg api caller decided');

    // Enabling again with another address replaces the record and restarts the running unit.
    const again = io(h);
    assert.equal(await main(['service', 'enable', '--bind', '192.168.1.10'], again), 0, again.lines.err.join('\n'));
    assert.equal(readRecord(h.stateDir).bind, '192.168.1.10');
    assert.equal(h.systemctlCalls().at(-1), `--user restart ${h.unit}`);
    assert.match(again.lines.out.join('\n'), /WARNING: this is plain HTTP/);
  } finally {
    h.remove();
  }
});

test('disable reverses it', async () => {
  const h = host(OPERATOR);
  try {
    assert.equal(await main(['service', 'enable', '--bind', 'fd00::7'], io(h)), 0);
    assert.equal(readRecord(h.stateDir).bind, 'fd00::7');
    const status = io(h);
    assert.equal(await main(['service', 'status'], status), 0);
    assert.match(status.lines.out.join('\n'), new RegExp(`${h.unit}: enabled, active; address fd00::7 port 7480`));
    const run = io(h);
    assert.equal(await main(['service', 'disable'], run), 0, run.lines.err.join('\n'));
    assert.equal(existsSync(h.unitPath), false);
    assert.equal(existsSync(join(h.stateDir, 'service.json')), false);
    assert.deepEqual(h.systemctlCalls().slice(-2), [`--user disable --now ${h.unit}`, '--user daemon-reload']);
    assert.equal(existsSync(join(h.systemd, 'enabled')), false);
    const after = io(h);
    assert.equal(await main(['service', 'status'], after), 0);
    assert.match(after.lines.out.join('\n'), /disabled, inactive; no recorded address/);
    const twice = io(h);
    assert.equal(await main(['service', 'disable'], twice), 0);
    assert.match(twice.lines.out.join('\n'), /not enabled; nothing to disable/);
  } finally {
    h.remove();
  }
});

test('Tailscale Serve enables verified HTTPS on the loopback service and disable removes only its path', async () => {
  const h = host(OPERATOR);
  try {
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'no-root'), '');
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1'], io(h)), 0);
    const enabled = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], enabled), 0, enabled.lines.err.join('\n'));
    assert.match(enabled.lines.out.join('\n'), /https:\/\/console\.tailnet\.ts\.net:8443\//);
    assert.deepEqual(readRecord(h.stateDir).serveHost, 'console.tailnet.ts.net');
    assert.ok(h.tailscaleCalls().includes('serve --bg --https=8443 --set-path=/ http://127.0.0.1:7480'));
    assert.ok(h.systemctlCalls().includes(`--user restart ${h.unit}`));

    const status = io(h);
    assert.equal(await main(['service', 'tailscale', 'status'], status), 0);
    assert.match(status.lines.out.join('\n'), /enabled, verified HTTPS.*tailnet only/);
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'public'), '');
    const publicStatus = io(h);
    assert.equal(await main(['service', 'tailscale', 'status'], publicStatus), 0);
    assert.match(publicStatus.lines.out.join('\n'), /public Funnel exposure.*disable Funnel/);
    rmSync(join(h.env.STUB_TAILSCALE_DIR, 'public'));

    const disabled = io(h);
    assert.equal(await main(['service', 'disable'], disabled), 0, disabled.lines.err.join('\n'));
    assert.equal(existsSync(join(h.stateDir, 'service.json')), false);
    assert.ok(h.tailscaleCalls().includes('serve --https=8443 --set-path=/ off'));
    const after = io(h);
    assert.equal(await main(['service', 'tailscale', 'status'], after), 0);
    assert.match(after.lines.out.join('\n'), /not enabled/);
    assert.ok(h.tailscaleCalls().includes('funnel status'));
    assert.doesNotMatch(h.tailscaleCalls().join('\n'), /funnel --|serve reset/);
  } finally {
    h.remove();
  }
});

test('default dedicated port leaves a foreign 443 mapping untouched', async () => {
  const h = host(OPERATOR);
  try {
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'foreign-443'), '');
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1'], io(h)), 0);
    const enabled = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], enabled), 0, enabled.lines.err.join('\n'));
    assert.equal(readRecord(h.stateDir).servePort, 8443);
    assert.match(enabled.lines.out.join('\n'), /https:\/\/console\.tailnet\.ts\.net:8443\//);
    assert.ok(h.tailscaleCalls().includes('serve --bg --https=8443 --set-path=/ http://127.0.0.1:7480'));
    assert.equal(h.tailscaleCalls().some((call) => call.includes('--https=443')), false);
    const disabled = io(h);
    assert.equal(await main(['service', 'tailscale', 'disable'], disabled), 0, disabled.lines.err.join('\n'));
    assert.ok(h.tailscaleCalls().includes('serve --https=8443 --set-path=/ off'));
    assert.equal(h.tailscaleCalls().some((call) => call.includes('--https=443')), false);
  } finally {
    h.remove();
  }
});

test('custom Serve port accepts empty configuration and is stored for phone access', async () => {
  const h = host(OPERATOR);
  try {
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'port'), '9443');
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'empty'), '');
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1', '--serve-port', '9443'], io(h)), 0);
    assert.equal(readRecord(h.stateDir).servePort, 9443);
    const enabled = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], enabled), 0, enabled.lines.err.join('\n'));
    assert.ok(h.tailscaleCalls().includes('serve --bg --https=9443 --set-path=/ http://127.0.0.1:7480'));
    assert.ok(h.tailscaleCalls().indexOf('funnel status') < h.tailscaleCalls().indexOf('serve --bg --https=9443 --set-path=/ http://127.0.0.1:7480'));
    assert.match(enabled.lines.out.join('\n'), /https:\/\/console\.tailnet\.ts\.net:9443\//);
    const disabled = io(h);
    assert.equal(await main(['service', 'tailscale', 'disable'], disabled), 0, disabled.lines.err.join('\n'));
    assert.ok(h.tailscaleCalls().includes('serve --https=9443 --set-path=/ off'));
  } finally {
    h.remove();
  }
});

test('custom-port Funnel exposure refuses before configuring Serve', async () => {
  const h = host(OPERATOR);
  try {
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'port'), '9443');
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'public'), '');
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1', '--serve-port', '9443'], io(h)), 0);
    const refused = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], refused), 1);
    assert.match(refused.lines.err.join('\n'), /console\.tailnet\.ts\.net:9443.*public Funnel exposure/);
    assert.equal(readRecord(h.stateDir).serveHost, undefined);
    assert.equal(h.tailscaleCalls().some((call) => call.startsWith('serve --bg')), false);
  } finally {
    h.remove();
  }
});

test('Funnel on foreign port 443 does not block the Console on 9443', async () => {
  const h = host(OPERATOR);
  try {
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'port'), '9443');
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'funnel-port'), '443');
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'no-root'), '');
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1', '--serve-port', '9443'], io(h)), 0);
    const enabled = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], enabled), 0, enabled.lines.err.join('\n'));
    assert.ok(h.tailscaleCalls().includes('serve --bg --https=9443 --set-path=/ http://127.0.0.1:7480'));
  } finally {
    h.remove();
  }
});

test('AllowFunnel on the configured custom port refuses before configuring Serve', async () => {
  const h = host(OPERATOR);
  try {
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'port'), '9443');
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'allow-funnel'), '');
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'no-root'), '');
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1', '--serve-port', '9443'], io(h)), 0);
    const refused = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], refused), 1);
    assert.match(refused.lines.err.join('\n'), /public Funnel is enabled for console\.tailnet\.ts\.net:9443/);
    assert.equal(readRecord(h.stateDir).serveHost, undefined);
    assert.equal(h.tailscaleCalls().some((call) => call.startsWith('serve --bg')), false);
  } finally {
    h.remove();
  }
});

test('service enable rejects Serve port 443 before writing state or calling systemctl', async () => {
  const h = host(OPERATOR);
  try {
    const refused = io(h);
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1', '--serve-port', '443'], refused), 2);
    assert.match(refused.lines.err.join('\n'), /--serve-port 443 is reserved/);
    h.nothingDone();
  } finally {
    h.remove();
  }
});

test('service layer also refuses Serve port 443 before invoking systemctl', async () => {
  const h = host(OPERATOR);
  const calls = [];
  try {
    const ctx = {
      root: h.root, stateDir: h.stateDir, env: h.env, isTTY: true, now: () => T0, out: () => {},
      gate: async () => ({ ok: true, class: 'operator', name: 'operator' }),
      systemctl: async (args) => { calls.push(args); return { status: 0, stdout: '', stderr: '' }; },
    };
    await assert.rejects(enableService({ bind: '127.0.0.1', port: 7480, servePort: 443 }, ctx), /--serve-port 443: this port is reserved/);
    assert.deepEqual(calls, []);
    h.nothingDone();
  } finally {
    h.remove();
  }
});

test('unparseable Serve status refuses before changing mappings or the service record', async () => {
  const h = host(OPERATOR);
  try {
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1'], io(h)), 0);
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'invalid-serve'), '');
    const refused = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], refused), 1);
    assert.match(refused.lines.err.join('\n'), /Tailscale Serve status is not valid JSON/);
    assert.equal(readRecord(h.stateDir).serveHost, undefined);
    assert.equal(h.tailscaleCalls().some((call) => call.startsWith('serve --bg')), false);
    assert.equal(h.tailscaleCalls().some((call) => call.endsWith(' off')), false);
  } finally {
    h.remove();
  }
});

test('Tailscale Serve refuses unavailable HTTPS without recording or exposing the Console', async () => {
  const h = host(OPERATOR);
  try {
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1'], io(h)), 0);
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'no-https'), '');
    const refused = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], refused), 1);
    assert.match(refused.lines.err.join('\n'), /tailnet HTTPS is unavailable/);
    assert.doesNotMatch(refused.lines.err.join('\n'), /login\.tailscale\.com|secret-example/);
    assert.equal(readRecord(h.stateDir).serveHost, undefined);
    assert.equal(existsSync(join(h.env.STUB_TAILSCALE_DIR, 'console')), false);
  } finally {
    h.remove();
  }
});

test('Tailscale Serve reports operator access denial despite the HTTPS hint in stderr', async () => {
  const h = host(OPERATOR);
  try {
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1'], io(h)), 0);
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'permission-denied'), '');
    const refused = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], refused), 1);
    assert.match(refused.lines.err.join('\n'), /permission was denied/i);
    assert.match(refused.lines.err.join('\n'), /sudo tailscale set --operator=\$USER/);
    assert.doesNotMatch(refused.lines.err.join('\n'), /tailnet HTTPS is unavailable/);
    assert.equal(readRecord(h.stateDir).serveHost, undefined);
    assert.equal(existsSync(join(h.env.STUB_TAILSCALE_DIR, 'console')), false);
  } finally {
    h.remove();
  }
});

test('Tailscale Serve refuses a public Funnel endpoint for the Console host', async () => {
  const h = host(OPERATOR);
  try {
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1'], io(h)), 0);
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'public'), '');
    const refused = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], refused), 1);
    assert.match(refused.lines.err.join('\n'), /public Funnel exposure/);
    assert.equal(readRecord(h.stateDir).serveHost, undefined);
    assert.equal(existsSync(join(h.env.STUB_TAILSCALE_DIR, 'console')), false);
    assert.doesNotMatch(h.tailscaleCalls().join('\n'), /serve --bg/);
  } finally {
    h.remove();
  }
});

for (const existed of [false, true]) {
  test(`Funnel turns public after Serve starts: ${existed ? 'preserve the existing' : 'remove the new'} Console mapping`, async () => {
    const h = host(OPERATOR);
    try {
      assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1'], io(h)), 0);
      const previous = readRecord(h.stateDir);
      const start = h.systemctlCalls().length;
      const dir = h.env.STUB_TAILSCALE_DIR;
      writeFileSync(join(dir, 'foreign-443'), '');
      if (existed) writeFileSync(join(dir, 'console'), '');
      writeFileSync(join(dir, 'public-after-serve'), '8443');

      const refused = io(h);
      assert.equal(await main(['service', 'tailscale', 'enable'], refused), 1);
      assert.match(refused.lines.err.join('\n'), /public Funnel exposure/);
      const calls = h.tailscaleCalls();
      assert.deepEqual(calls.filter(call => call === 'funnel status' || call.startsWith('serve --bg')), [
        'funnel status',
        'serve --bg --https=8443 --set-path=/ http://127.0.0.1:7480',
        'funnel status',
      ]);
      assert.deepEqual(calls.filter(call => call.endsWith(' off') || call.startsWith('serve reset')),
        existed ? [] : ['serve --https=8443 --set-path=/ off']);
      assert.equal(existsSync(join(dir, 'console')), existed);
      assert.deepEqual(readRecord(h.stateDir), previous);
      assert.deepEqual(h.systemctlCalls().slice(start).filter(call => call.includes(' restart ')), [
        `--user restart ${h.unit}`, `--user restart ${h.unit}`,
      ]);
    } finally {
      h.remove();
    }
  });
}

test('Tailscale Serve refuses the real pre-existing foreign root mapping without changing it', async () => {
  const h = host(OPERATOR);
  try {
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1'], io(h)), 0);
    const refused = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], refused), 1);
    assert.match(refused.lines.err.join('\n'), /refusing to replace console\.tailnet\.ts\.net:8443\/; it already maps to http:\/\/127\.0\.0\.1:3005/);
    assert.equal(readRecord(h.stateDir).serveHost, undefined);
    assert.equal(h.tailscaleCalls().some((call) => call.startsWith('serve --bg')), false);
    assert.equal(h.tailscaleCalls().some((call) => call.endsWith(' off')), false);
  } finally {
    h.remove();
  }
});

test('Tailscale Serve rollback preserves a matching mapping that existed before enable', async () => {
  const h = host(OPERATOR);
  try {
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1'], io(h)), 0);
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'console'), '');
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'fail-verification'), '');
    const refused = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], refused), 1);
    assert.match(refused.lines.err.join('\n'), /did not report the expected HTTPS Console mapping/);
    assert.equal(readRecord(h.stateDir).serveHost, undefined);
    assert.equal(h.tailscaleCalls().some((call) => call.endsWith(' off')), false);
  } finally {
    h.remove();
  }
});

test('Tailscale Serve fails closed on unknown Funnel status and AllowFunnel true', async () => {
  const h = host(OPERATOR);
  try {
    assert.equal(await main(['service', 'enable', '--bind', '127.0.0.1'], io(h)), 0);
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'no-root'), '');
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'invalid-funnel'), '');
    const unknown = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], unknown), 1);
    assert.match(unknown.lines.err.join('\n'), /cannot verify Tailscale Funnel status/);
    rmSync(join(h.env.STUB_TAILSCALE_DIR, 'invalid-funnel'));
    writeFileSync(join(h.env.STUB_TAILSCALE_DIR, 'allow-funnel'), '');
    const publicState = io(h);
    assert.equal(await main(['service', 'tailscale', 'enable'], publicState), 1);
    assert.match(publicState.lines.err.join('\n'), /public Funnel is enabled for console\.tailnet\.ts\.net:8443/);
    assert.equal(readRecord(h.stateDir).serveHost, undefined);
  } finally {
    h.remove();
  }
});

test('the Orchestration Agent may disable it; another supervised session may not', async () => {
  const h = host(OPERATOR);
  try {
    assert.equal(await main(['service', 'enable', '--bind', '100.64.0.7'], io(h)), 0);
    h.script(SUPERVISED);
    const lead = io(h);
    assert.equal(await main(['service', 'disable'], lead), 1);
    assert.match(lead.lines.err.join('\n'), /refusing `nogg console service disable`: the caller class is session/);
    assert.ok(existsSync(h.unitPath));
    h.script(ORCHESTRATOR);
    assert.equal(await main(['service', 'disable'], io(h)), 0);
    assert.equal(existsSync(h.unitPath), false);
  } finally {
    h.remove();
  }
});

test('An agent cannot enable the service', async () => {
  const h = host(SUPERVISED);
  try {
    const run = io(h);
    assert.equal(await main(['service', 'enable', '--bind', '192.168.1.10'], run), 1);
    assert.match(run.lines.err.join('\n'), /refusing `nogg console service enable`: the caller class is session/);
    h.nothingDone();
  } finally {
    h.remove();
  }
});

test('a non-terminal enable is refused', async () => {
  const h = host(NOT_A_TERMINAL);
  try {
    const run = io(h);
    assert.equal(await main(['service', 'enable', '--bind', '192.168.1.10'], run), 1);
    assert.match(run.lines.err.join('\n'), /the caller class is unknown \(not a login terminal\)/);
    h.nothingDone();
    h.script(OPERATOR);
    const piped = io(h, { isTTY: false });
    assert.equal(await main(['service', 'enable', '--bind', '192.168.1.10'], piped), 1);
    assert.match(piped.lines.err.join('\n'), /standard output is not a terminal/);
    h.nothingDone();
  } finally {
    h.remove();
  }
});

test('enable refuses a public, wildcard or hostname address and port 0, writing nothing', async () => {
  const h = host(OPERATOR);
  try {
    for (const argv of [['--bind', '8.8.8.8'], ['--bind', '0.0.0.0'], ['--bind', 'localhost'], ['--bind', '::ffff:10.0.0.1'], ['--port', '0']]) {
      const run = io(h);
      assert.equal(await main(['service', 'enable', ...argv], run), 1, argv.join(' '));
      assert.match(run.lines.err.join('\n'), /refusing/);
      h.nothingDone();
    }
  } finally {
    h.remove();
  }
});

test('a failing systemctl is reported; the record says what to do next', async () => {
  const h = host(OPERATOR);
  try {
    writeFileSync(join(h.systemd, 'fail-enable'), '');
    const run = io(h);
    assert.equal(await main(['service', 'enable', '--bind', '100.64.0.7'], run), 1);
    assert.match(run.lines.err.join('\n'), /systemctl --user enable --now .* failed: stub systemctl: enable failed; the address is recorded/);
  } finally {
    h.remove();
  }
});

test('service run refuses a supervised caller, a foreign cgroup and a missing record (exit 78)', async () => {
  const h = host(OPERATOR);
  const inUnit = () => `0::/user.slice/user-1000.slice/user@1000.service/app.slice/${h.unit}\n`;
  try {
    const noRecord = io(h, { readCgroup: inUnit });
    assert.equal(await main(['service', 'run'], noRecord), EX_CONFIG);
    assert.match(noRecord.lines.err.join('\n'), /no address is recorded/);
    writeRecord(h.stateDir, { schema: 1, bind: '127.0.0.1', port: 7480, unit: h.unit, at: 'x' });
    const outside = io(h, { readCgroup: () => '0::/user.slice/user-1000.slice/session-3.scope\n' });
    assert.equal(await main(['service', 'run'], outside), EX_CONFIG);
    assert.match(outside.lines.err.join('\n'), new RegExp(`outside ${h.unit.replace(/\./g, '\\.')}`));
    h.script(SUPERVISED);
    const agent = io(h, { readCgroup: inUnit });
    assert.equal(await main(['service', 'run'], agent), EX_CONFIG);
    assert.match(agent.lines.err.join('\n'), /inside a supervised session/);
    assert.deepEqual(h.systemctlCalls(), []);
  } finally {
    h.remove();
  }
});

test('service run serves exactly the recorded address, prints no link, and stops on SIGTERM', async () => {
  const h = host(OPERATOR);
  try {
    // Loopback only: the suite never binds a network address. A free port comes from a probe.
    const probe = io(h, { isTTY: false });
    const probing = main(['serve', '--port', '0'], probe);
    const port = Number((await probe.firstLine).match(/:(\d+)\/$/)[1]);
    probe.signals.emit('SIGTERM');
    assert.equal(await probing, 0);
    writeRecord(h.stateDir, { schema: 1, bind: '127.0.0.1', port, unit: h.unit, at: 'x' });
    const run = io(h, { readCgroup: () => `0::/user.slice/user@1000.service/app.slice/${h.unit}\n` });
    const serving = main(['service', 'run'], run);
    assert.equal(await run.firstLine, `Nogging Console listening on http://127.0.0.1:${port}/`);
    const answer = await send({ port, path: '/', headers: { host: `127.0.0.1:${port}` } });
    assert.equal(answer.status, 200);
    run.signals.emit('SIGTERM');
    assert.equal(await serving, 0);
    assert.doesNotMatch(run.lines.out.join('\n'), /#login=/);
  } finally {
    h.remove();
  }
});

test('service run behind Tailscale Serve checks the HTTPS host and sets Secure login cookies', async () => {
  const h = host(OPERATOR);
  try {
    const probe = io(h, { isTTY: false });
    const probing = main(['serve', '--port', '0'], probe);
    const port = Number((await probe.firstLine).match(/:(\d+)\/$/)[1]);
    probe.signals.emit('SIGTERM');
    assert.equal(await probing, 0);
    writeRecord(h.stateDir, {
      schema: 1, bind: '127.0.0.1', port, servePort: 9443, unit: h.unit, at: 'x', serveHost: 'console.tailnet.ts.net',
    });
    const { code } = createLoginCode(h.stateDir, { now: () => T0 });
    const run = io(h, { readCgroup: () => `0::/user.slice/user@1000.service/app.slice/${h.unit}\n` });
    const serving = main(['service', 'run'], run);
    assert.equal(await run.firstLine, `Nogging Console listening on http://127.0.0.1:${port}/`);

    const accepted = await send({ port, path: '/', headers: { host: 'console.tailnet.ts.net:9443' } });
    assert.equal(accepted.status, 200);
    const wrongHost = await send({ port, path: '/', headers: { host: 'attacker.example' } });
    assert.equal(wrongHost.status, 421);
    const wrongPort = await send({ port, path: '/', headers: { host: 'console.tailnet.ts.net:8443' } });
    assert.equal(wrongPort.status, 421);
    const wrongOrigin = await send({ port, path: '/', headers: { host: 'console.tailnet.ts.net:9443', origin: `http://console.tailnet.ts.net:9443` } });
    assert.equal(wrongOrigin.status, 403);

    const body = JSON.stringify({ code });
    const login = await send({ port, method: 'POST', path: '/api/v1/login', body, headers: {
      host: 'console.tailnet.ts.net:9443', origin: 'https://console.tailnet.ts.net:9443', 'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
    } });
    assert.equal(login.status, 200);
    assert.match(login.headers['set-cookie'][0], /; Secure/);
    run.signals.emit('SIGTERM');
    assert.equal(await serving, 0);
  } finally {
    h.remove();
  }
});
