// The Console unit's filesystem confinement (SPEC-h2xp), shown on this host without systemd: the
// rendered unit's ProtectSystem=, ProtectHome=, CacheDirectory= and ReadWritePaths= become the
// same read-only and writable bind mounts in a user and mount namespace, and a probe inside it
// makes the writes the Console and its ticket actions make (the Console state, a ticket lock, a
// session record, a planner worktree beside the checkout, nogg's cache, herdr's session state,
// a temporary file), reaches a tmux server and a herdr socket started outside, and tries the
// writes the confinement exists to stop. Skipped where unprivileged namespaces are unavailable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { renderUnit } from '../server/service.js';
import { CONSOLE_DIR, REPO_DIR } from './helpers/root.js';

const NAMESPACE_PROBE = spawnSync('unshare', ['-rm', 'sh', '-c', 'mount -o remount,bind,ro /'], { encoding: 'utf8' });
const MAPPED_NAMESPACE_PROBE = NAMESPACE_PROBE.status === 0
  ? spawnSync('unshare', ['-rm', 'sh', '-c', 'exec unshare --map-user=1 --map-group=1 true'])
  : null;
const NAMESPACES = NAMESPACE_PROBE.status === 0 && MAPPED_NAMESPACE_PROBE.status === 0;
const SKIP = NAMESPACES ? false : `unprivileged user and mount namespaces are not available: ${(NAMESPACE_PROBE.stderr || MAPPED_NAMESPACE_PROBE?.stderr || 'namespace probe failed').trim()}`;
const HAS_TMUX = spawnSync('tmux', ['-V']).status === 0;
const HAS_GIT = spawnSync('git', ['--version']).status === 0;
const HANDLED = new Set(['ProtectSystem', 'ProtectHome', 'PrivateTmp', 'CacheDirectory', 'CacheDirectoryMode', 'ReadWritePaths']);
// Every directive that changes what the unit sees of the file system. One this emulation does
// not handle fails the test, so a later change to the unit is not passed off as shown here.
const FILESYSTEM = /^(Protect\w+|Private\w+|ReadOnlyPaths|InaccessiblePaths|ExecPaths|NoExecPaths|TemporaryFileSystem|Bind\w*Paths|\w+Directory|RootDirectory|RootImage|MountAPIVFS|ProcSubset)$/;

/** A unit value's words: whitespace-separated, double quotes grouping. */
function words(value) {
  return [...value.matchAll(/"([^"]*)"|(\S+)/g)].map((match) => match[1] ?? match[2]);
}

/**
 * The bind mounts that stand for the unit's file system directives, in the order to apply them:
 * the root and the home directory read-only, the cache directory and every ReadWritePaths= entry
 * writable, a shorter path before a longer one, as systemd orders them.
 * @returns {{mounts: Array<[string, 'ro' | 'rw']>, made: string[]}}
 */
function sandboxMounts(text, { home, configHome, cacheHome }) {
  const service = text.split(/^\[Service\]$/m)[1].split(/^\[/m)[0];
  const settings = new Map();
  for (const line of service.split('\n')) {
    const match = /^(\w+)=(.*)$/.exec(line);
    if (!match) continue;
    if (FILESYSTEM.test(match[1]) && !HANDLED.has(match[1]) && match[1] !== 'WorkingDirectory') {
      throw new Error(`the emulation does not handle ${match[1]}=`);
    }
    settings.set(match[1], match[2]);
  }
  const expand = (value) => value.replace(/%(.)/g, (_, letter) => {
    const known = { h: home, E: configHome, C: cacheHome, '%': '%' };
    if (!(letter in known)) throw new Error(`the emulation does not expand %${letter}`);
    return known[letter];
  });
  const mounts = [];
  const made = [];
  if (settings.get('ProtectSystem') === 'strict') mounts.push(['/', 'ro']);
  if (settings.get('ProtectHome') === 'read-only') mounts.push([home, 'ro']);
  assert.equal(settings.get('PrivateTmp') ?? 'no', 'no', 'the emulation shares /tmp with the host');
  for (const name of words(settings.get('CacheDirectory') ?? '')) {
    const path = join(cacheHome, name);
    mkdirSync(path, { recursive: true, mode: Number.parseInt(settings.get('CacheDirectoryMode') ?? '0755', 8) });
    made.push(path);
    mounts.push([path, 'rw']);
  }
  for (const word of words(settings.get('ReadWritePaths') ?? '')) {
    const optional = word.startsWith('-');
    const path = expand(optional ? word.slice(1) : word);
    if (optional && !existsSync(path)) continue;
    mounts.push([path, 'rw']);
  }
  const depth = (path) => (path === '/' ? 0 : path.split('/').length);
  return { mounts: mounts.sort((a, b) => depth(a[0]) - depth(b[0])), made };
}

/** Runs `argv` inside the mounts, as this user again, and returns what it printed. */
function confined(mounts, argv, env) {
  // The root is remounted in place: a mount stacked on / would leave this process outside its
  // namespace's root, where the kernel refuses the inner user namespace.
  const steps = mounts.map(([path, mode], index) => (path === '/' ? `mount -o remount,bind,${mode} /`
    : `mount --rbind "$${index + 1}" "$${index + 1}" && mount -o remount,bind,${mode} "$${index + 1}"`));
  const script = `set -e\n${steps.join('\n')}\nshift ${mounts.length}\nexec unshare --map-user=${process.getuid()} --map-group=${process.getgid()} "$@"`;
  const result = spawnSync('unshare', ['-rm', 'sh', '-c', script, 'sh', ...mounts.map(([path]) => path), ...argv],
    { env, encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
  return result.stdout;
}

// Inside the namespace: each step's outcome by name, `ok` or the error code.
const PROBE = String.raw`
import errno, json, os, socket, subprocess, sys, tempfile
from pathlib import Path
repo, home, lib, console_dir, tmux_socket = (Path(p) for p in sys.argv[1:6])
herdr_socket = home / ".config/herdr/sessions/nogging/herdr.sock"
sys.path.insert(0, str(lib))
sys.dont_write_bytecode = True
outcomes = {}
def step(name, action):
    try:
        action()
        outcomes[name] = "ok"
    except OSError as exc:
        outcomes[name] = errno.errorcode.get(exc.errno, str(exc))
    except subprocess.CalledProcessError as exc:
        outcomes[name] = f"exit {exc.returncode}: {exc.stderr or exc.stdout}".strip()
def write(path):
    def act():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("x")
    return act
def run(*argv):
    return lambda: subprocess.run(argv, check=True, capture_output=True, text=True)
state = repo / ".nogging/state/console"
step("console state", run("node", "--input-type=module", "-e", f"""
import {{ readOrCreateSecret }} from {json.dumps(str(console_dir / 'server/secret.js'))};
import {{ writeRecord }} from {json.dumps(str(console_dir / 'server/service.js'))};
import {{ appendAudit }} from {json.dumps(str(console_dir / 'server/audit.js'))};
import {{ writeGrant }} from {json.dumps(str(console_dir / 'server/grants.js'))};
const dir = {json.dumps(str(state))};
readOrCreateSecret(dir);
writeRecord(dir, {{ schema: 1, bind: '127.0.0.1', port: 8080, unit: 'nogg-console-repo.service', at: 'now' }});
appendAudit(dir, {{ act: 'service-enable', class: 'operator', address: '127.0.0.1', port: 8080 }});
writeGrant(dir, {{ action: 'plan', ticket: 'SPEC-x', actionId: 'a', sessionHash: 'h' }});
"""))
def ticket_lock():
    import console_ticket
    with console_ticket.exclusive_file(repo / ".nogging/locks/tickets/ticket-spec-x.plan.lock") as held:
        assert held
step("ticket lock", ticket_lock)
step("session record", write(repo / ".nogging/state/sessions/sf-probe.json"))
if (repo / ".git").exists():
    step("planner worktree", run("git", "-C", str(repo), "worktree", "add", "-q", "-b", "plan-probe",
                                 str(repo.parent / f"{repo.name}-plan-probe")))
step("usage reservation", write(home / ".cache/nogging/usage/reservations/probe.json"))
step("pull request cache", write(home / ".cache/nogging/console-pr/probe/entry.json"))
step("herdr session state", write(herdr_socket.parent / "herdr-client.log"))
def herdr_connect():
    client = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    client.connect(str(herdr_socket))
    client.close()
step("herdr socket", herdr_connect)
step("temporary file", lambda: os.close(tempfile.mkstemp()[0]))
if tmux_socket.name != "none":
    # The pane runs in the host's server, so it is not confined: it writes the home directory.
    step("tmux launch", run("tmux", "-S", str(tmux_socket), "new-session", "-d", "-s", "probe",
                            f"touch {home / 'written-by-pane'}; tmux -S {tmux_socket} wait-for -S probe"))
    step("tmux pane ran", run("tmux", "-S", str(tmux_socket), "wait-for", "probe"))
for name, path in (("home rc file", home / ".bashrc"), ("ssh keys", home / ".ssh/authorized_keys"),
                   ("user units", home / ".config/systemd/user/evil.service"),
                   ("PATH binaries", home / ".local/bin/git"), ("probe in home", home / "written-by-probe")):
    step(name, write(path))
print(json.dumps(outcomes))
`;

test('under the unit\'s confinement the Console and its ticket actions write only what they need', { skip: SKIP }, async (t) => {
  const base = mkdtempSync('/tmp/nogg-confine-');
  t.after(() => {
    if (HAS_TMUX) spawnSync('tmux', ['-S', join(base, 'tmux.sock'), 'kill-server']);
    rmSync(base, { recursive: true, force: true });
  });
  const home = join(base, 'home');
  const repo = join(home, 'src', 'repo');
  for (const dir of [join(repo, '.nogging'), join(home, '.ssh'), join(home, '.config', 'systemd', 'user'),
    join(home, '.local', 'bin'), join(home, '.config', 'herdr', 'sessions', 'nogging')]) {
    mkdirSync(dir, { recursive: true });
  }
  const env = {
    ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'probe', GIT_AUTHOR_EMAIL: 'probe@invalid',
    GIT_COMMITTER_NAME: 'probe', GIT_COMMITTER_EMAIL: 'probe@invalid',
  };
  delete env.TMUX;
  if (HAS_GIT) {
    for (const argv of [['init', '-q', repo], ['-C', repo, 'commit', '-q', '--allow-empty', '-m', 'base']]) {
      assert.equal(spawnSync('git', argv, { env }).status, 0);
    }
  }
  const herdr = createServer((connection) => connection.end());
  await new Promise((resolve) => herdr.listen(join(home, '.config', 'herdr', 'sessions', 'nogging', 'herdr.sock'), resolve));
  t.after(() => herdr.close());
  const tmuxSocket = HAS_TMUX ? join(base, 'tmux.sock') : join(base, 'none');
  if (HAS_TMUX) {
    assert.equal(spawnSync('tmux', ['-S', tmuxSocket, '-f', '/dev/null', 'new-session', '-d', '-s', 'host'], { env }).status, 0);
  }

  const unit = renderUnit({ name: 'repo', workdir: repo });
  const { mounts, made } = sandboxMounts(unit, { home, configHome: join(home, '.config'), cacheHome: join(home, '.cache') });
  assert.deepEqual(mounts, [
    ['/', 'ro'], ['/tmp', 'rw'], [home, 'ro'], [join(home, 'src'), 'rw'],
    [join(home, '.cache', 'nogging'), 'rw'], [join(home, '.config', 'herdr'), 'rw'],
  ]);
  assert.deepEqual(made, [join(home, '.cache', 'nogging')]);
  writeFileSync(join(base, 'probe.py'), PROBE);
  // A connect completes in the listener's backlog, so the blocked event loop does not matter.
  const output = confined(mounts, ['python3', join(base, 'probe.py'), repo, home, join(REPO_DIR, 'scripts', 'lib'), CONSOLE_DIR, tmuxSocket], env);
  const outcomes = JSON.parse(output.trim().split('\n').at(-1));

  const allowed = ['console state', 'ticket lock', 'session record', 'usage reservation', 'pull request cache',
    'herdr session state', 'herdr socket', 'temporary file'];
  if (HAS_GIT) allowed.push('planner worktree');
  if (HAS_TMUX) allowed.push('tmux launch', 'tmux pane ran');
  for (const name of allowed) assert.equal(outcomes[name], 'ok', `${name}: ${outcomes[name]}`);
  for (const name of ['home rc file', 'ssh keys', 'user units', 'PATH binaries', 'probe in home']) {
    assert.equal(outcomes[name], 'EROFS', `${name} must be read-only: ${outcomes[name]}`);
  }
  assert.equal(existsSync(join(repo, '.nogging', 'state', 'console', 'service.json')), true);
  if (HAS_GIT) assert.equal(existsSync(join(home, 'src', 'repo-plan-probe', '.git')), true);
  if (HAS_TMUX) assert.equal(existsSync(join(home, 'written-by-pane')), true, 'the pane ran outside the confinement');
  assert.equal(readFileSync(join(home, '.config', 'herdr', 'sessions', 'nogging', 'herdr-client.log'), 'utf8'), 'x');
});

test('a unit directive the emulation cannot show fails instead of passing untested', () => {
  const unit = renderUnit({ name: 'repo', workdir: '/srv/repo' });
  const dirs = { home: '/home/op', configHome: '/home/op/.config', cacheHome: mkdtempSync('/tmp/nogg-confine-cache-') };
  assert.throws(() => sandboxMounts(unit.replace('PrivateTmp=no', 'PrivateTmp=no\nInaccessiblePaths=/etc'), dirs), /InaccessiblePaths/);
  assert.throws(() => sandboxMounts(unit.replace('/tmp -%E', '/tmp %t -%E'), dirs), /%t/);
  rmSync(dirs.cacheHome, { recursive: true, force: true });
});
