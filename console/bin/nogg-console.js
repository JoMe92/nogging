#!/usr/bin/env node
// `nogg console [verb] [flags]`: the Nogging Console's entry point. `scripts/nogg console`
// execs this file with the canonical checkout as working directory; that directory is the
// root whose `scripts/nogg api` the Console asks (server/nogg-client.js).
//
// Every verb and flag of phase (a) is parsed here; each verb delegates to its module:
//   serve (default)            server/server.js on --bind (default 127.0.0.1) and --port (7480)
//   login [--rotate]           the one-time login link, for the operator at a terminal or for
//                              the Orchestration Agent (the caller gate, design Decision 12)
//   service enable|disable|status   the always-on user service (TASK-CON-008)
//   service run                what that unit starts: the recorded address, inside its own cgroup
import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNoggClient, createSystemctl, createTailscale, NoggError } from '../server/nogg-client.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createBuildDiagnosis, stampBuild, writeServedBuild } from '../server/build-info.js';
import { createAuth } from '../server/auth.js';
import { createLoginCode } from '../server/login-codes.js';
import { appendAudit, AuditRefused } from '../server/audit.js';
import { rotateSecret } from '../server/secret.js';
import { authorizeBind, checkBind, DEFAULT_BIND, DEFAULT_PORT } from '../server/bind.js';
import { createSessionsSource } from '../server/sessions-source.js';
import { createLive } from '../server/live.js';
import * as service from '../server/service.js';
import { tailscaleDisable, tailscaleEnable, tailscaleStatus } from '../server/tailscale-serve.js';
import { NotBuilt } from '../server/not-built.js';
import { sweepVoiceTemp } from '../server/chat-voice.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const WEB_DIR = join(HERE, '..', 'web');

export const USAGE = `usage: nogg console [serve] [--bind <address>] [--port <n>]
       nogg console login [--rotate] [--bind <address>] [--port <n>]
       nogg console service enable [--bind <address>] [--port <n>] [--serve-port <n>]
       nogg console service disable
       nogg console service status
       nogg console service tailscale enable|status|disable
       nogg console service run   (what the enabled unit starts)`;

export class UsageError extends Error {}

const SERVICE_ACTIONS = ['enable', 'disable', 'status', 'run', 'tailscale'];

/**
 * The command line, parsed without side effects.
 * @param {string[]} argv the arguments after `nogg console`
 * @returns {{verb: 'help'} | {verb: 'serve' | 'login', bind: string, port: number, rotate: boolean}
 *         | {verb: 'service', action: string, bind: string, port: number}}
 */
export function parseArgs(argv) {
  const words = [...argv];
  let verb = 'serve';
  let action = null;
  if (words.length && !words[0].startsWith('-')) {
    verb = words.shift();
    if (verb === 'help') return { verb: 'help' };
    if (!['serve', 'login', 'service'].includes(verb)) throw new UsageError(`unknown verb: ${verb}`);
    if (verb === 'service') {
      action = words.shift();
      if (action === 'tailscale') {
        const subaction = words.shift();
        if (!['enable', 'status', 'disable'].includes(subaction)) {
          throw new UsageError('nogg console service tailscale needs one of enable, status, disable');
        }
        action = `tailscale-${subaction}`;
      } else if (!SERVICE_ACTIONS.includes(action)) {
        throw new UsageError(`nogg console service needs one of ${SERVICE_ACTIONS.join(', ')}`);
      }
    }
  }
  const flags = { bind: null, port: null, servePort: null, rotate: false };
  while (words.length) {
    const word = words.shift();
    if (word === '-h' || word === '--help') return { verb: 'help' };
    const [name, inline] = word.startsWith('--') && word.includes('=') ? word.split(/=(.*)/s, 2) : [word, undefined];
    const value = () => {
      const given = inline ?? words.shift();
      if (given === undefined || given === '') throw new UsageError(`${name} needs a value`);
      return given;
    };
    if (name === '--bind') {
      if (flags.bind !== null) throw new UsageError('--bind is given twice');
      flags.bind = value();
    } else if (name === '--port') {
      if (flags.port !== null) throw new UsageError('--port is given twice');
      flags.port = parsePort(value());
    } else if (name === '--serve-port') {
      if (flags.servePort !== null) throw new UsageError('--serve-port is given twice');
      flags.servePort = parseServePort(value());
    } else if (name === '--rotate' && inline === undefined && verb === 'login') {
      flags.rotate = true;
    } else {
      throw new UsageError(`unknown argument: ${word}`);
    }
  }
  if (verb === 'service' && action !== 'enable' && (flags.bind !== null || flags.port !== null || flags.servePort !== null)) {
    throw new UsageError(`nogg console service ${action} takes no --bind, --port or --serve-port`);
  }
  const bind = flags.bind ?? DEFAULT_BIND;
  const port = flags.port ?? DEFAULT_PORT;
  if (verb === 'service') return { verb, action, bind, port, ...(action === 'enable' ? { servePort: flags.servePort ?? 8443 } : {}) };
  return { verb, bind, port, rotate: flags.rotate };
}

/** A TCP port: a decimal integer from 0 (any free port) to 65535. */
export function parsePort(text) {
  if (!/^[0-9]{1,5}$/.test(text) || Number(text) > 65535) throw new UsageError(`--port takes 0 to 65535, not ${text}`);
  return Number(text);
}

/** A public Tailscale HTTPS port: a decimal integer from 1 to 65535. */
export function parseServePort(text) {
  if (!/^[0-9]{1,5}$/.test(text) || Number(text) < 1 || Number(text) > 65535) {
    throw new UsageError(`--serve-port takes 1 to 65535, not ${text}`);
  }
  if (Number(text) === 443) throw new UsageError('--serve-port 443 is reserved for other Tailscale Serve mappings');
  return Number(text);
}

/**
 * Run one command. Returns the exit status; `serve` resolves only when the server stops.
 * @param {string[]} argv
 * @param {{root?: string, out?: (line: string) => void, err?: (line: string) => void,
 *          signals?: NodeJS.EventEmitter, isTTY?: boolean, now?: () => number,
 *          env?: NodeJS.ProcessEnv, readCgroup?: () => string}} [io]
 *   `isTTY` says whether `out` is a terminal (default: process.stdout's answer); `now` is
 *   the clock in milliseconds; `env` the environment of nogg and systemctl (default: this
 *   process's); `readCgroup` this process's /proc/self/cgroup (tests inject it).
 */
export async function main(argv, io = {}) {
  const out = io.out ?? ((line) => process.stdout.write(`${line}\n`));
  const err = io.err ?? ((line) => process.stderr.write(`${line}\n`));
  const root = io.root ?? process.cwd();
  const isTTY = io.isTTY ?? Boolean(process.stdout.isTTY);
  const now = io.now ?? Date.now;
  const env = io.env ?? process.env;
  let command;
  try {
    command = parseArgs(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    err(`nogg console: ${error.message}`);
    err(USAGE);
    return 2;
  }
  try {
    switch (command.verb) {
      case 'help':
        out(USAGE);
        return 0;
      case 'serve':
        return await serve(command, { root, out, err, isTTY, now, env, signals: io.signals ?? process });
      case 'login':
        return await login(command, { root, out, err, isTTY, now, env });
      case 'service':
        return await serviceCommand(command, { root, out, err, isTTY, now, env, readCgroup: io.readCgroup, signals: io.signals ?? process });
      default:
        throw new UsageError(`unknown verb: ${command.verb}`);
    }
  } catch (error) {
    if (error instanceof NotBuilt || error instanceof NoggError || error instanceof service.ServiceRefused
      || error instanceof AuditRefused) {
      err(`nogg console: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

/**
 * The reader option for a command's client: only `serve` (also as `service run`) starts the
 * one reader; `login` and the service's own checks and actions are one-shot reads without one.
 */
export function readerFor(command) {
  return command === 'serve' ? {} : { reader: null };
}

/**
 * `nogg console service <action>`. `run` is what the enabled unit starts: it serves the
 * recorded address without the caller gate, which service.run() replaces with its own
 * (no supervised caller, the unit's own cgroup, a valid record); a refusal exits 78, on which
 * the unit does not restart.
 */
async function serviceCommand({ action, bind, port, servePort }, { root, out, err, isTTY, now, env, readCgroup, signals }) {
  const nogg = createNoggClient({ root, env, ...readerFor('service') });
  const stateDir = stateDirOf(await nogg.checkVersion());
  const ctx = {
    root, stateDir, env, out, isTTY, now, readCgroup, webDir: WEB_DIR,
    gate: () => callerGate(nogg),
    caller: () => nogg.call('caller'),
    systemctl: createSystemctl({ env }),
    tailscale: createTailscale({ env }),
  };
  if (action !== 'run') {
    if (action === 'disable' && service.readRecord(ctx.stateDir)?.serveHost) {
      await tailscaleDisable({}, ctx);
    }
    const operation = {
      'tailscale-enable': tailscaleEnable,
      'tailscale-status': tailscaleStatus,
      'tailscale-disable': tailscaleDisable,
    }[action] ?? service[action];
    await operation({ bind, port, servePort }, ctx);
    return 0;
  }
  let target;
  try {
    target = await service.run({}, ctx);
  } catch (error) {
    if (!(error instanceof service.ServiceRefused || error instanceof NoggError)) throw error;
    err(`nogg console: ${error.message}`);
    return service.EX_CONFIG;
  }
  return await serve({ ...target, fromService: true }, { root, out, err, isTTY: false, now, env, signals });
}

async function serve({ bind, port, fromService = false, expectedHost = null, secureCookie = false },
  { root, out, err, isTTY, now, env, signals }) {
  const allowed = checkBind(bind);
  if (!allowed.ok) {
    err(`nogg console: ${allowed.message}`);
    return 1;
  }
  const nogg = createNoggClient({ root, env, ...readerFor('serve') });
  const version = await nogg.checkVersion(); // refuses before anything is bound
  const stateDir = stateDirOf(version);
  let admitted = null;
  if (!fromService) {
    // A network bind is an act of the operator or the Orchestration Agent: the caller gate over
    // nogg api caller, run from this very process.
    const permitted = await authorizeBind(allowed, () => callerGate(nogg));
    if (!permitted.ok) {
      err(`nogg console: ${permitted.message}`);
      return 1;
    }
    admitted = permitted.gate;
    if (!allowed.loopback) {
      out('WARNING: this is plain HTTP; anyone who can read this network can read the pages. Prefer a Tailscale address.');
    }
  }
  let auth;
  try {
    auth = createAuth({ stateDir, now, logError: err, secureCookie });
  } catch (error) {
    err(`nogg console: cannot prepare the login secret in ${stateDir}: ${error.message}`);
    return 1;
  }
  sweepVoiceTemp(); // raw audio a crashed Console left in /tmp does not outlive it
  const sessionsSource = createSessionsSource({ nogg });
  const live = createLive({ nogg, sessionsSource });
  const assets = loadAssets(WEB_DIR);
  const identity = stampBuild(assets);
  const build = createBuildDiagnosis({
    identity, startedVersion: version?.nogging_version ?? null,
    readVersion: () => nogg.call('version', [], { anyVersion: true }), readAssets: () => loadAssets(WEB_DIR),
  });
  const canonicalRoot = isAbsolute(version?.root ?? '') ? version.root : root;
  const console_ = createConsoleServer({
    address: allowed.address,
    port,
    expectedHost,
    secureCookie,
    assets,
    sessionCheck: auth,
    // The planner binds its private state to the canonical root `nogg api version` names.
    deps: { nogg, sessionsSource, live, auth, stateDir, build, root: canonicalRoot, notifications: version?.notifications === true,
      notificationsContact: typeof version?.notifications_contact === 'string' ? version.notifications_contact : null },
  });
  let bound;
  try {
    bound = await console_.listen();
  } catch (error) {
    err(`nogg console: cannot listen on ${allowed.address}:${port}: ${error.code ?? error.message}`);
    return 1;
  }
  if (admitted) {
    // A non-loopback bind is recorded once it is real; an unrecordable bind does not stay open.
    try {
      appendAudit(stateDir, { act: 'bind', class: admitted.class, session: admitted.name, address: bound.address, port: bound.port }, { now });
    } catch (error) {
      await console_.close();
      sessionsSource.stop();
      err(`nogg console: refusing --bind ${allowed.address}: the act cannot be recorded: ${error.message}`);
      return 1;
    }
  }
  if (fromService) {
    // SPEC-0smcb: `service status` compares this with the checkout to report a stale build.
    try { writeServedBuild(stateDir, identity, { now }); } catch (error) { err(`nogg console: cannot record the served build: ${error.message}`); }
  }
  live.start();
  // The signal handlers come before anything else is awaited, so a stop is never missed.
  const stopped = new Promise((resolve) => {
    const stop = async () => {
      signals.off('SIGINT', stop);
      signals.off('SIGTERM', stop);
      live.stop();
      sessionsSource.stop();
      await console_.close();
      resolve(0);
    };
    signals.on('SIGINT', stop);
    signals.on('SIGTERM', stop);
  });
  out(`Nogging Console listening on http://${hostPart(bound.address)}:${bound.port}/`);
  await firstLink({ nogg, stateDir, address: bound.address, port: bound.port }, { out, isTTY, now });
  return await stopped;
}

/**
 * `nogg console login [--rotate]`: refuse unless the caller gate, over `nogg api caller` run
 * from this very process with its own environment, admits the caller class `operator` (and
 * standard output is a terminal) or `orchestrator` (terminal or not: its tool captures the
 * output and the link goes into its reply). Then record the act, rotate the secret when asked,
 * and print one fresh one-time link. Every check comes before any effect, so a refused call
 * creates no code and rotates nothing.
 */
async function login({ bind, port, rotate }, { root, out, err, isTTY, now, env }) {
  const allowed = checkBind(bind);
  if (!allowed.ok) {
    err(`nogg console: ${allowed.message}`);
    return 1;
  }
  const nogg = createNoggClient({ root, env, ...readerFor('login') });
  const stateDir = stateDirOf(await nogg.checkVersion());
  const recordedService = service.readRecord(stateDir);
  const throughServe = Boolean(recordedService?.serveHost && recordedService.bind === allowed.address && recordedService.port === port);
  const linkPort = throughServe ? (recordedService.servePort ?? 8443) : port;
  const linkAddress = throughServe ? recordedService.serveHost : allowed.address;
  const scheme = throughServe ? 'https:' : 'http:';
  const what = rotate ? 'to rotate the secret' : 'a login link';
  const gate = await callerGate(nogg);
  if (!gate.ok) {
    err(`nogg console: refusing ${what}: ${gate.reason}`);
    return 1;
  }
  if (gate.class === 'operator' && !isTTY) {
    err('nogg console: a login link is printed only to a terminal; run this at your own terminal');
    return 1;
  }
  const actor = { class: gate.class, session: gate.name, address: linkAddress, port: linkPort };
  try {
    if (rotate) {
      // A rotation closes access, so it happens before it is recorded: a broken audit file
      // never keeps stolen sessions alive. Failing to record it still fails the command, and
      // no new code is created then.
      rotateSecret(stateDir);
      out('The Console secret is rotated: every browser session has ended, open streams included.');
      try {
        appendAudit(stateDir, { act: 'rotate', ...actor }, { now });
      } catch (error) {
        err(`nogg console: the secret is rotated, but the act cannot be recorded, so no link is created: ${error.message}`);
        return 1;
      }
    }
    appendAudit(stateDir, { act: 'login-code', ...actor }, { now });
    const { code, ttlMs } = createLoginCode(stateDir, { now, creator: gate.class });
    out(linkLine(linkAddress, linkPort, code, ttlMs, scheme));
  } catch (error) {
    err(`nogg console: cannot write to ${stateDir}: ${error.message}`);
    return 1;
  }
  return 0;
}

/**
 * `serve` prints a first link the way `login` does, or says how to get one. Only the operator
 * at a terminal gets one: an Orchestration Agent start prints none, so its every link is the
 * answer to one `login` request.
 */
async function firstLink({ nogg, stateDir, address, port }, { out, isTTY, now }) {
  const hint = 'Log in with a link from `nogg console login`, run at your own terminal.';
  if (!isTTY) {
    out(hint);
    return;
  }
  let gate;
  try {
    gate = await callerGate(nogg);
  } catch (error) {
    gate = { ok: false, reason: error.message };
  }
  if (gate.ok && gate.class === 'orchestrator') {
    out('No login link here (only the operator at a terminal gets a first link). Create one on request with `nogg console login`.');
    return;
  }
  if (!gate.ok) {
    out(`No login link here (${gate.reason}). ${hint}`);
    return;
  }
  try {
    appendAudit(stateDir, { act: 'login-code', class: 'operator', session: null, address, port }, { now });
    const { code, ttlMs } = createLoginCode(stateDir, { now, creator: 'operator' });
    out(linkLine(address, port, code, ttlMs));
  } catch (error) {
    out(`No login link here (cannot write a login code: ${error.message}). ${hint}`);
  }
}

/** The caller classes the gate admits (design Decision 12). */
export const GATED_CLASSES = Object.freeze(['operator', 'orchestrator']);

/**
 * The caller gate over `nogg api caller`'s `class`: admits `operator` (no proven session and the
 * operator-terminal test passed) and `orchestrator` (the proven Orchestration Agent), refuses
 * `session` and `unknown` by name, and treats a missing or unrecognised class as a refusal, so
 * an older `nogg` without the field fails closed. The class is decided in `nogg`, never here;
 * the cross-checks against `supervised` only refuse more.
 * @returns {Promise<{ok: boolean, reason: string, class: string, name: string | null}>}
 */
export async function callerGate(nogg) {
  // Its own standard input: the operator-terminal test asks whether that is a terminal.
  const caller = /** @type {any} */ (await nogg.call('caller', [], { inheritStdin: true }));
  const refuse = (cls, reason) => ({ ok: false, class: cls, name: null, reason });
  if (!caller || typeof caller !== 'object') return refuse('unknown', 'nogg api caller gave no verdict');
  const cls = caller.class;
  const name = typeof caller.name === 'string' && caller.name ? caller.name : null;
  const only = 'only the operator at a login terminal or the Orchestration Agent may do this';
  if (cls === 'orchestrator' && caller.supervised === true && name) {
    return { ok: true, class: 'orchestrator', name, reason: 'the Orchestration Agent' };
  }
  if (cls === 'operator' && caller.supervised === false && caller.operator_terminal?.ok === true) {
    return { ok: true, class: 'operator', name: null, reason: 'operator terminal' };
  }
  if (cls === 'session') return refuse('session', `the caller class is session (${name ?? 'a supervised session'}); ${only}`);
  if (cls === 'unknown') {
    const why = typeof caller.operator_terminal?.reason === 'string' ? caller.operator_terminal.reason : 'no session is proven';
    return refuse('unknown', `the caller class is unknown (${why}); ${only}`);
  }
  if (GATED_CLASSES.includes(cls)) return refuse('unknown', `nogg api caller reports the class ${cls} inconsistently; ${only}`);
  return refuse('unknown', `nogg api caller reports no recognised caller class (an older nogg?); ${only}`);
}

function stateDirOf(version) {
  const dir = version?.console_state_dir;
  if (typeof dir !== 'string' || !isAbsolute(dir)) {
    throw new NoggError('bad_output', 'nogg api version names no absolute console_state_dir');
  }
  return dir;
}

function linkLine(address, port, code, ttlMs, scheme = 'http:') {
  const authority = port === 443 && scheme === 'https:' ? address : `${hostPart(address)}:${port}`;
  return `Log in once, within ${Math.round(ttlMs / 60000)} minutes: ${scheme}//${authority}/#login=${code}`;
}

function hostPart(address) {
  return address.includes(':') ? `[${address}]` : address;
}

function invokedDirectly() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main(process.argv.slice(2)).then(
    (status) => process.exit(status),
    (error) => {
      process.stderr.write(`nogg console: ${error.stack ?? error}\n`);
      process.exit(1);
    },
  );
}
