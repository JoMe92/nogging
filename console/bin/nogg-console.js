#!/usr/bin/env node
// `nogg console [verb] [flags]`: the Nogging Console's entry point. `scripts/nogg console`
// execs this file with the canonical checkout as working directory; that directory is the
// root whose `scripts/nogg api` the Console asks (server/nogg-client.js).
//
// Every verb and flag of phase (a) is parsed here; each verb delegates to its module:
//   serve (default)            server/server.js on --bind (default 127.0.0.1) and --port (7480)
//   login [--rotate]           the one-time login link, printed only to an operator terminal
//   service enable|disable|status   the always-on user service (TASK-CON-008)
//   service run                what that unit starts: the recorded address, inside its own cgroup
import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNoggClient, createSystemctl, NoggError } from '../server/nogg-client.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createAuth } from '../server/auth.js';
import { createLoginCode } from '../server/login-codes.js';
import { rotateSecret } from '../server/secret.js';
import { authorizeBind, checkBind, DEFAULT_BIND, DEFAULT_PORT } from '../server/bind.js';
import { createSessionsSource } from '../server/sessions-source.js';
import { createLive } from '../server/live.js';
import * as service from '../server/service.js';
import { NotBuilt } from '../server/not-built.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const WEB_DIR = join(HERE, '..', 'web');

export const USAGE = `usage: nogg console [serve] [--bind <address>] [--port <n>]
       nogg console login [--rotate] [--bind <address>] [--port <n>]
       nogg console service enable [--bind <address>] [--port <n>]
       nogg console service disable
       nogg console service status
       nogg console service run   (what the enabled unit starts)`;

export class UsageError extends Error {}

const SERVICE_ACTIONS = ['enable', 'disable', 'status', 'run'];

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
      if (!SERVICE_ACTIONS.includes(action)) {
        throw new UsageError(`nogg console service needs one of ${SERVICE_ACTIONS.join(', ')}`);
      }
    }
  }
  const flags = { bind: null, port: null, rotate: false };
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
    } else if (name === '--rotate' && inline === undefined && verb === 'login') {
      flags.rotate = true;
    } else {
      throw new UsageError(`unknown argument: ${word}`);
    }
  }
  if (verb === 'service' && action !== 'enable' && (flags.bind !== null || flags.port !== null)) {
    throw new UsageError(`nogg console service ${action} takes no --bind or --port`);
  }
  const bind = flags.bind ?? DEFAULT_BIND;
  const port = flags.port ?? DEFAULT_PORT;
  if (verb === 'service') return { verb, action, bind, port };
  return { verb, bind, port, rotate: flags.rotate };
}

/** A TCP port: a decimal integer from 0 (any free port) to 65535. */
export function parsePort(text) {
  if (!/^[0-9]{1,5}$/.test(text) || Number(text) > 65535) throw new UsageError(`--port takes 0 to 65535, not ${text}`);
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
    if (error instanceof NotBuilt || error instanceof NoggError || error instanceof service.ServiceRefused) {
      err(`nogg console: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

/**
 * `nogg console service <action>`. `run` is what the enabled unit starts: it serves the
 * recorded address without the operator gate, which service.run() replaces with its own
 * (no supervised caller, the unit's own cgroup, a valid record); a refusal exits 78, on which
 * the unit does not restart.
 */
async function serviceCommand({ action, bind, port }, { root, out, err, isTTY, now, env, readCgroup, signals }) {
  const nogg = createNoggClient({ root, env });
  const stateDir = stateDirOf(await nogg.checkVersion());
  const ctx = {
    root, stateDir, env, out, isTTY, now, readCgroup,
    verdict: () => operatorVerdict(nogg),
    caller: () => nogg.call('caller'),
    systemctl: createSystemctl({ env }),
  };
  if (action !== 'run') {
    await service[action]({ bind, port }, ctx);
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

async function serve({ bind, port, fromService = false }, { root, out, err, isTTY, now, env, signals }) {
  const allowed = checkBind(bind);
  if (!allowed.ok) {
    err(`nogg console: ${allowed.message}`);
    return 1;
  }
  const nogg = createNoggClient({ root, env });
  const version = await nogg.checkVersion(); // refuses before anything is bound
  const stateDir = stateDirOf(version);
  if (!fromService) {
    // A network bind is an operator act: nogg api caller, run from this very process.
    const permitted = await authorizeBind(allowed, () => operatorVerdict(nogg));
    if (!permitted.ok) {
      err(`nogg console: ${permitted.message}`);
      return 1;
    }
  }
  let auth;
  try {
    auth = createAuth({ stateDir, now });
  } catch (error) {
    err(`nogg console: cannot prepare the login secret in ${stateDir}: ${error.message}`);
    return 1;
  }
  const sessionsSource = createSessionsSource({ nogg });
  const live = createLive({ nogg, sessionsSource });
  const console_ = createConsoleServer({
    address: allowed.address,
    port,
    assets: loadAssets(WEB_DIR),
    sessionCheck: auth,
    deps: { nogg, sessionsSource, live, auth, stateDir },
  });
  let bound;
  try {
    bound = await console_.listen();
  } catch (error) {
    err(`nogg console: cannot listen on ${allowed.address}:${port}: ${error.code ?? error.message}`);
    return 1;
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
 * `nogg console login [--rotate]`: refuse unless standard output is a terminal and
 * `nogg api caller`, run from this very process with its own environment, reports an operator
 * terminal; then rotate the secret when asked, and print a fresh one-time link. Every check
 * comes before any effect, so a refused call creates no code and rotates nothing.
 */
async function login({ bind, port, rotate }, { root, out, err, isTTY, now, env }) {
  const allowed = checkBind(bind);
  if (!allowed.ok) {
    err(`nogg console: ${allowed.message}`);
    return 1;
  }
  if (!isTTY) {
    err('nogg console: a login link is printed only to a terminal; run this at your own terminal');
    return 1;
  }
  const nogg = createNoggClient({ root, env });
  const stateDir = stateDirOf(await nogg.checkVersion());
  const verdict = await operatorVerdict(nogg);
  if (!verdict.ok) {
    err(`nogg console: refusing ${rotate ? 'to rotate the secret' : 'a login link'}: ${verdict.reason}`);
    return 1;
  }
  try {
    if (rotate) {
      rotateSecret(stateDir);
      out('The Console secret is rotated: every browser session has ended, open streams included.');
    }
    const { code } = createLoginCode(stateDir, { now });
    out(linkLine(allowed.address, port, code));
  } catch (error) {
    err(`nogg console: cannot write to ${stateDir}: ${error.message}`);
    return 1;
  }
  return 0;
}

/** `serve` prints a first link the way `login` does, or says how to get one. */
async function firstLink({ nogg, stateDir, address, port }, { out, isTTY, now }) {
  const hint = 'Log in with a link from `nogg console login`, run at your own terminal.';
  if (!isTTY) {
    out(hint);
    return;
  }
  let verdict;
  try {
    verdict = await operatorVerdict(nogg);
  } catch (error) {
    verdict = { ok: false, reason: error.message };
  }
  if (!verdict.ok) {
    out(`No login link here (${verdict.reason}). ${hint}`);
    return;
  }
  try {
    out(linkLine(address, port, createLoginCode(stateDir, { now }).code));
  } catch (error) {
    out(`No login link here (cannot write a login code: ${error.message}). ${hint}`);
  }
}

/**
 * The operator-terminal verdict of `nogg api caller`: refused for a supervised session and
 * for anything the operator-terminal test does not accept.
 * @returns {Promise<{ok: boolean, reason: string}>}
 */
export async function operatorVerdict(nogg) {
  // Its own standard input: the operator-terminal test asks whether that is a terminal.
  const caller = /** @type {any} */ (await nogg.call('caller', [], { inheritStdin: true }));
  if (!caller || typeof caller !== 'object') return { ok: false, reason: 'nogg api caller gave no verdict' };
  if (caller.supervised !== false) return { ok: false, reason: 'this is a supervised session, not the operator' };
  if (caller.operator_terminal?.ok !== true) {
    const why = typeof caller.operator_terminal?.reason === 'string' ? caller.operator_terminal.reason : 'no reason given';
    return { ok: false, reason: `not an operator terminal (${why})` };
  }
  return { ok: true, reason: 'operator terminal' };
}

function stateDirOf(version) {
  const dir = version?.console_state_dir;
  if (typeof dir !== 'string' || !isAbsolute(dir)) {
    throw new NoggError('bad_output', 'nogg api version names no absolute console_state_dir');
  }
  return dir;
}

function linkLine(address, port, code) {
  return `Log in once, within 10 minutes: http://${hostPart(address)}:${port}/#login=${code}`;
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
