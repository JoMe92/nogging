#!/usr/bin/env node
// `nogg console [verb] [flags]`: the Nogging Console's entry point. `scripts/nogg console`
// execs this file with the canonical checkout as working directory; that directory is the
// root whose `scripts/nogg api` the Console asks (server/nogg-client.js).
//
// Every verb and flag of phase (a) is parsed here; each verb delegates to its module:
//   serve (default)            server/server.js on --bind (default 127.0.0.1) and --port (7480)
//   login [--rotate]           the one-time login link (TASK-CON-010)
//   service enable|disable|status   the always-on user service (TASK-CON-008)
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNoggClient, NoggError } from '../server/nogg-client.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createSessionCheck } from '../server/auth.js';
import { checkBind, DEFAULT_BIND, DEFAULT_PORT } from '../server/bind.js';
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
       nogg console service status`;

export class UsageError extends Error {}

const SERVICE_ACTIONS = ['enable', 'disable', 'status'];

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
 *          signals?: NodeJS.EventEmitter}} [io]
 */
export async function main(argv, io = {}) {
  const out = io.out ?? ((line) => process.stdout.write(`${line}\n`));
  const err = io.err ?? ((line) => process.stderr.write(`${line}\n`));
  const root = io.root ?? process.cwd();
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
        return await serve(command, { root, out, err, signals: io.signals ?? process });
      case 'login':
        throw new NotBuilt(command.rotate ? 'nogg console login --rotate' : 'nogg console login');
      case 'service':
        await service[command.action]({ bind: command.bind, port: command.port });
        return 0;
      default:
        throw new UsageError(`unknown verb: ${command.verb}`);
    }
  } catch (error) {
    if (error instanceof NotBuilt || error instanceof NoggError) {
      err(`nogg console: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

async function serve({ bind, port }, { root, out, err, signals }) {
  const allowed = checkBind(bind);
  if (!allowed.ok) {
    err(`nogg console: ${allowed.message}`);
    return 1;
  }
  const nogg = createNoggClient({ root });
  const version = await nogg.checkVersion(); // refuses before anything is bound
  const sessionsSource = createSessionsSource({ nogg });
  const live = createLive({ nogg, sessionsSource });
  const console_ = createConsoleServer({
    address: allowed.address,
    port,
    assets: loadAssets(WEB_DIR),
    sessionCheck: createSessionCheck(),
    deps: { nogg, sessionsSource, live, stateDir: version.console_state_dir },
  });
  let bound;
  try {
    bound = await console_.listen();
  } catch (error) {
    err(`nogg console: cannot listen on ${allowed.address}:${port}: ${error.code ?? error.message}`);
    return 1;
  }
  live.start();
  out(`Nogging Console listening on http://${hostPart(bound.address)}:${bound.port}/`);
  return await new Promise((resolve) => {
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
