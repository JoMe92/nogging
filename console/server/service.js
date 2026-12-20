// The always-on user service (design Decisions 4 and 12, TASK-CON-008 and TASK-CON-011):
//
//   service enable [--bind <addr>] [--port N]   an act of the operator at a login terminal or of
//                                               the Orchestration Agent: checks the address,
//                                               records it in the Console state, writes the unit
//                                               and runs `systemctl --user enable --now`
//   service disable                             the same two classes: stops and disables the
//                                               unit, removes it and the record
//   service status                              open to every caller, read-only: the unit state,
//                                               the recorded address, the last five audit lines
//   service run                                 what the unit starts: serves exactly the recorded
//                                               address, only inside the unit's own cgroup
//
// Every refusal comes before anything is written and before any systemctl call. `systemctl`
// runs through server/nogg-client.js, the Console's only process boundary.
import {
  closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { userInfo } from 'node:os';
import { checkBind } from './bind.js';
import { appendAudit, auditTail } from './audit.js';
import { ensurePrivateDir } from './secret.js';
import { loadAssets } from './assets.js';
import { assetDigest, buildFreshness, pidAlive, readServedBuild, removeServedBuild } from './build-info.js';

export const RECORD_FILE = 'service.json';
export const RECORD_SCHEMA = 1;
export const DEFAULT_SERVE_PORT = 8443;
/** `service run`'s exit status for a refusal: the unit does not restart on it. */
export const EX_CONFIG = 78;

/**
 * The unit, as templates/systemd/nogg-console.service.tmpl holds it (a test keeps the two
 * equal): the installer renders that file into `systemd/`, and `service enable` renders this
 * copy into the user unit directory, since an installed repository carries no templates/.
 */
export const UNIT_TEMPLATE = `# The Nogging Console's always-on user service ({{NAME}}). \`nogg console service enable\`,
# run by the operator at a login terminal, renders this unit into the user unit directory and
# enables it. \`service run\` serves only the address that act recorded, and refuses outside
# this unit's own cgroup; without that record it serves nothing.
[Unit]
Description=Nogging Console ({{NAME}})
After=default.target
StartLimitIntervalSec=0

[Service]
Type=simple
WorkingDirectory={{WORKDIR}}
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
UMask=0077
LimitCORE=0
NoNewPrivileges=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
# Filesystem confinement, which everything the Console starts inherits: the system and the
# home directory are read-only. Writable: the directory holding the checkout and the
# worktrees a planner launch allocates beside it, nogg's cache (usage reservations, the pull
# request cache), /tmp, and herdr's session state when it exists. /tmp stays the host's (no
# PrivateTmp), for the shared tmux server's socket. A launch from here uses the running
# tmux or herdr server and never starts one; start it from your own shell.
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=no
CacheDirectory=nogging
CacheDirectoryMode=0700
ReadWritePaths="{{WORKTREES}}" /tmp -%E/herdr
# The Dolt server is the host's: no bd the Console runs may start one inside the unit.
Environment=BEADS_DOLT_AUTO_START=0
ExecStart="{{WORKDIR}}/scripts/nogg" console service run
Restart=always
RestartSec=5
RestartPreventExitStatus=78

[Install]
WantedBy=default.target
`;

export class ServiceRefused extends Error {}

/** Lower case, non-alphanumerics to single hyphens, trimmed; as bin/lib/install.js slugify(). */
export function slugify(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'repo';
}

/** `nogg-console-<slug>.service` for the canonical checkout `root`. */
export function unitName(root) {
  return `nogg-console-${slugify(basename(root))}.service`;
}

/** The user unit directory: `$XDG_CONFIG_HOME/systemd/user`, else `~/.config/systemd/user`. */
export function unitDir(env) {
  const config = env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(env.HOME ?? '', '.config');
  if (!isAbsolute(config)) throw new ServiceRefused('cannot find the user unit directory: HOME is not set');
  return join(config, 'systemd', 'user');
}

/**
 * `text` as a unit file can carry it: WorkingDirectory= takes a path verbatim and ExecStart=
 * quotes it and expands `$`, so a quote, a backslash, a dollar sign, a control character
 * (a newline among them) or edge whitespace has no safe form and is refused; `%` is escaped.
 * bin/lib/systemd.js unitValue() applies the same rule to the installer's units.
 */
export function unitValue(text, what) {
  // eslint-disable-next-line no-control-regex
  if (/["\\$\x00-\x1f\x7f]/.test(text) || text !== text.trim()) {
    throw new ServiceRefused(`refusing to render the unit: the ${what} ${JSON.stringify(text)} holds a character ` +
      'a unit file cannot carry safely; move the checkout to a plain path');
  }
  return text.replace(/%/g, '%%');
}

/** The home directory of this user's passwd entry, which systemd's ProtectHome= and %h follow; null when unknown. */
export function passwdHome() {
  try {
    return userInfo().homedir || null;
  } catch {
    return null;
  }
}

/**
 * Why ReadWritePaths= on the checkout's parent would void the confinement, or null. Worktrees
 * are the checkout's siblings, so its whole parent is writable: when that is `/`, ProtectSystem
 * is void; when it is a home directory or holds one, ProtectHome is; and when it is, holds or
 * lies in `~/.config` (or `$XDG_CONFIG_HOME`, systemd's %E), `~/.local` or `~/.ssh`, the unit would
 * open your user units, the ~/.local/bin on your PATH or your keys. Both the environment's home
 * and the passwd entry's count, since systemd follows the latter.
 * bin/lib/systemd.js writableParentProblem() is the same check.
 * @param {string} workdir @param {{HOME?: string, XDG_CONFIG_HOME?: string}} [env]
 * @param {string | null} [passwd]
 */
export function writableParentProblem(workdir, env = {}, passwd = passwdHome()) {
  const real = (path) => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  const within = (path, dir) => path === dir || path.startsWith(dir.endsWith('/') ? dir : `${dir}/`);
  // The directory the unit names, as systemd resolves it.
  const parent = real(dirname(resolve(workdir)));
  if (parent === '/') return `the checkout ${workdir} sits directly in /, so the unit would make the whole file system writable`;
  const homes = [...new Set([env.HOME, passwd].filter((home) => home && isAbsolute(home)).map(real))];
  for (const home of homes) {
    if (within(home, parent)) {
      return `the checkout ${workdir} sits directly in ${parent}, which holds your home directory, so the unit would make your home directory writable`;
    }
  }
  const sensitive = homes.flatMap((home) => ['.config', '.local', '.ssh'].map((name) => join(home, name)));
  if (env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME)) sensitive.push(env.XDG_CONFIG_HOME);
  for (const dir of [...new Set(sensitive.map(real))]) {
    if (within(parent, dir) || within(dir, parent)) {
      return `the checkout ${workdir} sits in ${parent}, so the unit would make ${dir} writable`;
    }
  }
  return null;
}

/**
 * The unit text for the canonical checkout, every value through unitValue().
 * ReadWritePaths= names the checkout's parent ({{WORKTREES}}): worktrees are its siblings. A
 * parent that would void the confinement (writableParentProblem()) is refused.
 * @param {{name: string, workdir: string, env?: {HOME?: string, XDG_CONFIG_HOME?: string}, passwd?: string | null}} values
 */
export function renderUnit({ name, workdir, env = {}, passwd = passwdHome() }) {
  if (!isAbsolute(workdir)) throw new ServiceRefused(`refusing to render the unit: ${workdir} is not an absolute path`);
  const checkout = unitValue(workdir, 'checkout path');
  const problem = writableParentProblem(workdir, env, passwd);
  if (problem) {
    throw new ServiceRefused(`refusing to render the unit: ${problem}; move the checkout one directory down, ` +
      'for example into ~/src/');
  }
  return UNIT_TEMPLATE.replaceAll('{{NAME}}', unitValue(name, 'repository name')).replaceAll('{{WORKDIR}}', checkout)
    .replaceAll('{{WORKTREES}}', dirname(checkout));
}

/**
 * The recorded address, or null when there is none. A record that is not a regular `0600`
 * file of this user holding a private address is refused, never served.
 * @returns {{bind: string, port: number, unit: string, at: string} | null}
 */
export function readRecord(stateDir) {
  const path = join(stateDir, RECORD_FILE);
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isFile()) throw new ServiceRefused(`${path} is not a regular file`);
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw new ServiceRefused(`${path} belongs to another user`);
  if ((stat.mode & 0o077) !== 0) throw new ServiceRefused(`${path} is readable or writable by others`);
  let record;
  try {
    record = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new ServiceRefused(`${path} is not valid JSON`);
  }
  const bind = checkBind(record?.bind);
  if (record?.schema !== RECORD_SCHEMA || !bind.ok || bind.address !== record.bind
    || !Number.isInteger(record.port) || record.port < 1 || record.port > 65535
    || (record.servePort !== undefined && (!Number.isInteger(record.servePort) || record.servePort < 1 || record.servePort > 65535))
    || (record.serveHost !== undefined && (typeof record.serveHost !== 'string'
      || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+ts\.net$/.test(record.serveHost)))) {
    throw new ServiceRefused(`${path} does not hold a private address and a port`);
  }
  return record;
}

/** The record, written exclusively under a random name and renamed into place, mode 0600. */
export function writeRecord(stateDir, record) {
  ensurePrivateDir(stateDir);
  const temporary = join(stateDir, `.${RECORD_FILE}.${randomBytes(8).toString('hex')}.tmp`);
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeSync(fd, `${JSON.stringify(record, null, 2)}\n`);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, join(stateDir, RECORD_FILE));
}

/** The unit file, through a fresh temporary file renamed over the old one. */
function writeUnit(dir, name, text) {
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  const temporary = join(dir, `.${name}.${randomBytes(8).toString('hex')}.tmp`);
  const fd = openSync(temporary, 'wx', 0o644);
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, join(dir, name));
}

/**
 * The context every action takes, built by the CLI.
 * @typedef {object} ServiceContext
 * @property {string} root the canonical checkout (the Console's working directory)
 * @property {string} stateDir `nogg api version`'s console_state_dir
 * @property {NodeJS.ProcessEnv} env
 * @property {(line: string) => void} out
 * @property {boolean} isTTY whether standard output is a terminal
 * @property {() => Promise<{ok: boolean, reason: string, class: string, name: string | null}>} gate
 *   the caller gate (bin/nogg-console.js callerGate): admits `operator` and `orchestrator`
 * @property {() => Promise<any>} caller `nogg api caller`'s data
 * @property {(args: string[]) => Promise<{status: number | null, stdout: string, stderr: string}>} systemctl
 * @property {() => number} now
 * @property {() => string} [readCgroup] this process's /proc/self/cgroup
 */

async function mustRun(ctx, args, hint) {
  const result = await ctx.systemctl(args);
  if (result.status !== 0) {
    const why = (result.stderr || result.stdout).trim() || `status ${result.status}`;
    throw new ServiceRefused(`systemctl --user ${args.join(' ')} failed: ${why}${hint ? `; ${hint}` : ''}`);
  }
  return result;
}

async function unitState(ctx, unit) {
  const word = async (verb) => {
    const result = await ctx.systemctl([verb, unit]);
    return result.stdout.trim().split('\n')[0] || (result.status === null ? 'unknown' : 'not-found');
  };
  return { enabled: await word('is-enabled'), active: await word('is-active') };
}

/** The caller gate's answer, or a ServiceRefused naming the refused class. */
async function admit(ctx, command) {
  let gate;
  try {
    gate = await ctx.gate();
  } catch (error) {
    gate = { ok: false, reason: error.message };
  }
  if (!gate.ok) throw new ServiceRefused(`refusing ${command}: ${gate.reason}`);
  return gate;
}

/**
 * `service enable`: refuse unless the caller gate admits the caller class `operator` with
 * standard output a terminal, or `orchestrator`; and unless the address is in the private list.
 * Then record the act in the audit file, record the address, write the unit and enable it now.
 * @param {{bind: string, port: number}} options @param {ServiceContext} ctx
 */
export async function enable({ bind, port, servePort = DEFAULT_SERVE_PORT }, ctx) {
  const command = '`nogg console service enable`';
  const gate = await admit(ctx, command);
  if (gate.class === 'operator' && !ctx.isTTY) {
    throw new ServiceRefused(`refusing ${command}: standard output is not a terminal; run it at your own login terminal`);
  }
  const allowed = checkBind(bind);
  if (!allowed.ok) throw new ServiceRefused(allowed.message);
  if (port === 0) throw new ServiceRefused(`refusing ${command} --port 0: a service needs a fixed port`);
  if (!Number.isInteger(servePort) || servePort < 1 || servePort > 65535) {
    throw new ServiceRefused(`refusing ${command} --serve-port: a Tailscale HTTPS port must be from 1 to 65535`);
  }
  if (servePort === 443) throw new ServiceRefused(`refusing ${command} --serve-port 443: this port is reserved for other Tailscale Serve mappings`);
  const current = readRecord(ctx.stateDir);
  if (current?.serveHost && (allowed.address !== '127.0.0.1' || current.port !== port || (current.servePort ?? DEFAULT_SERVE_PORT) !== servePort)) {
    throw new ServiceRefused('Tailscale Serve is enabled; disable its Console mapping before changing the local listener or Serve port');
  }
  const unit = unitName(ctx.root);
  const text = renderUnit({ name: basename(ctx.root), workdir: ctx.root, env: ctx.env });
  const dir = unitDir(ctx.env);
  const before = await unitState(ctx, unit);
  const record = { schema: RECORD_SCHEMA, bind: allowed.address, port, servePort, unit, at: new Date(ctx.now()).toISOString(),
    ...(current?.serveHost ? { serveHost: current.serveHost } : {}) };
  // Recorded before any effect: an act that cannot be recorded does not happen.
  appendAudit(ctx.stateDir, { act: 'service-enable', class: gate.class, session: gate.name, address: allowed.address, port }, { now: ctx.now });
  writeRecord(ctx.stateDir, record);
  writeUnit(dir, unit, text);
  const hint = `the address is recorded; fix the cause and run \`nogg console service enable\` again, or end it with \`nogg console service disable\``;
  await mustRun(ctx, ['daemon-reload'], hint);
  await mustRun(ctx, ['enable', '--now', unit], hint);
  if (before.active === 'active') await mustRun(ctx, ['restart', unit], hint);
  const host = allowed.family === 6 ? `[${allowed.address}]` : allowed.address;
  ctx.out(`Enabled ${unit}: the Console serves http://${host}:${port}/ whenever you are logged in, and systemd restarts it when it ends.`);
  ctx.out(`Log in with a link from \`nogg console login --bind ${allowed.address} --port ${port}\`${gate.class === 'operator' ? ', run at your own terminal' : ''}.`);
  if (!allowed.loopback && !allowed.address.startsWith('100.')) {
    ctx.out('WARNING: this is plain HTTP; anyone who can read this network can read the pages. Prefer a Tailscale address.');
  }
  return record;
}

/**
 * `service disable`: stop and disable the unit, then remove it and the record. Allowed for the
 * caller classes `operator` and `orchestrator` only, as the caller gate decides. Nothing
 * enabled is success and changes nothing (and records nothing). The act is recorded after it
 * is done: closing access never waits on the audit file.
 * @param {object} _options @param {ServiceContext} ctx
 */
export async function disable(_options, ctx) {
  const gate = await admit(ctx, '`nogg console service disable`');
  const unit = unitName(ctx.root);
  const unitPath = join(unitDir(ctx.env), unit);
  const recordPath = join(ctx.stateDir, RECORD_FILE);
  const state = await unitState(ctx, unit);
  const loaded = existsSync(unitPath) || ['enabled', 'enabled-runtime'].includes(state.enabled) || state.active === 'active';
  if (!loaded && !existsSync(recordPath)) {
    ctx.out('The Console service is not enabled; nothing to disable.');
    return false;
  }
  let recorded = null;
  try {
    recorded = readRecord(ctx.stateDir);
  } catch { /* a refused record still names no address worth recording */ }
  if (existsSync(recordPath)) unlinkSync(recordPath); // first: a restart now refuses (exit 78)
  removeServedBuild(ctx.stateDir);
  if (loaded) await mustRun(ctx, ['disable', '--now', unit], `the record is gone, so a restart refuses; stop it with \`systemctl --user stop ${unit}\``);
  if (existsSync(unitPath)) unlinkSync(unitPath);
  await ctx.systemctl(['daemon-reload']);
  ctx.out(`Disabled ${unit}: the unit and the recorded address are gone.`);
  // An act that closes access is recorded after it is done, so a broken audit file never
  // keeps the Console open; the failure to record is still an error.
  try {
    appendAudit(ctx.stateDir, { act: 'service-disable', class: gate.class, session: gate.name, address: recorded?.bind, port: recorded?.port }, { now: ctx.now });
  } catch (error) {
    throw new ServiceRefused(`the service is disabled, but the act cannot be recorded: ${error.message}`);
  }
  return true;
}

/**
 * `service status`: the unit's state, the recorded address and the last five gated Console acts
 * of the audit file. Read-only and open to every caller.
 * @param {object} _options @param {ServiceContext} ctx
 */
export async function status(_options, ctx) {
  const unit = unitName(ctx.root);
  const state = await unitState(ctx, unit);
  let where;
  try {
    const record = readRecord(ctx.stateDir);
    where = record ? `address ${record.bind} port ${record.port}, recorded ${record.at}` : 'no recorded address';
  } catch (error) {
    where = `the recorded address is refused: ${error.message}`;
  }
  ctx.out(`${unit}: ${state.enabled}, ${state.active}; ${where}`);
  const acts = auditTail(ctx.stateDir, 5);
  if (acts.length) {
    ctx.out('Last gated Console acts (audit.jsonl):');
    for (const line of acts) ctx.out(`  ${line}`);
  } else {
    ctx.out('No gated Console act is recorded.');
  }
  const build = servedBuildState(ctx, unit, state);
  return { ...state, unit, build };
}

/** SPEC-0smcb: the served build against the checkout's console/web now; prints one line. */
function servedBuildState(ctx, unit, state) {
  // The record counts only while the process that wrote it runs; the digest is of the very
  // directory that process read, not of this command's own copy.
  const recorded = state.active === 'active' ? readServedBuild(ctx.stateDir) : null;
  const served = recorded && (ctx.pidAlive ?? pidAlive)(recorded.pid) ? recorded : null;
  let diskId = null;
  try {
    diskId = served ? assetDigest(loadAssets(served.web_dir)) : null;
  } catch { /* missing or unreadable files: unknown */ }
  const verdict = buildFreshness({ served, diskId });
  if (verdict.state === 'current') {
    ctx.out(`Web build ${verdict.served}: current`);
  } else if (verdict.state === 'stale') {
    ctx.out(`Web build STALE: the service serves ${verdict.served}, the checkout holds ${verdict.disk}; `
      + `run \`systemctl --user restart ${unit}\`, then reload open Console pages`);
  } else if (state.active === 'active') {
    ctx.out(`Web build unknown: served ${verdict.served ?? 'unknown'}, checkout ${verdict.disk ?? 'unknown'}`);
  }
  return verdict;
}

/**
 * `service run`: what the unit starts. Refused for a supervised session, outside the unit's own
 * cgroup, and without a valid record; otherwise the recorded address and port to serve.
 * @param {object} _options @param {ServiceContext} ctx
 * @returns {Promise<{bind: string, port: number}>}
 */
export async function run(_options, ctx) {
  const unit = unitName(ctx.root);
  const caller = await ctx.caller();
  if (caller?.supervised !== false) throw new ServiceRefused('refusing `nogg console service run` inside a supervised session');
  let cgroup = '';
  try {
    cgroup = (ctx.readCgroup ?? (() => readFileSync('/proc/self/cgroup', 'utf8')))();
  } catch { /* no cgroup information: refused below */ }
  if (!cgroup.split('\n').some((line) => line.split('/').includes(unit))) {
    throw new ServiceRefused(`refusing \`nogg console service run\` outside ${unit}; enable it with \`nogg console service enable\``);
  }
  const record = readRecord(ctx.stateDir);
  if (!record) throw new ServiceRefused('refusing `nogg console service run`: no address is recorded; run `nogg console service enable`');
  return { bind: record.bind, port: record.port,
    expectedHost: record.serveHost ? `${record.serveHost}:${record.servePort ?? DEFAULT_SERVE_PORT}` : null,
    secureCookie: Boolean(record.serveHost) };
}
