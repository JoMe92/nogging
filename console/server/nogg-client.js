// The Console's only way to learn Nogging state (design Decision 2), and the only module of
// the Console that starts a process: it runs `<root>/scripts/nogg api <verb> ...` with an
// argument vector (never a shell), the environment the Console was started with (so nogg's
// redactor and session proof work), a timeout and an output cap. A contract test checks that
// no other module imports node:child_process.
//
// Its one write call (console-tickets Decision 4) runs `<root>/scripts/nogg ticket <verb> ...`
// with an allow-listed verb and nothing else: the command words and the verbs are below, the
// contract test pins them, and `link` (an agent and operator verb) is never among them.
//
// The planning chat (console-product-workspace TASK-NCW-008) adds `nogg planner capabilities` and
// `nogg planner turn --grant <id>`: the grant names the turn, the message travels as the first
// line of the child's standard input, never in an argument, and that input stays open as the
// turn's cancel channel.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { hasHidden } from '../web/hidden-chars.js';

/** The `nogg api` version this Console speaks. */
export const API_VERSION = 1;

/** The only command words the Console starts, and the only `ticket` verbs. */
export const COMMAND_WORDS = Object.freeze(['api', 'ticket', 'planner']);
/** Read-only API calls the Console may start; every verb has a matching `scripts/nogg` allow-list. */
export const API_VERBS = Object.freeze(['version', 'caller', 'sessions', 'watch', 'session', 'output', 'routing', 'capabilities', 'tickets', 'ticket', 'roadmap', 'evidence', 'attention', 'delivery', 'discoveries', 'usage', 'insights', 'work-record', 'intervention', 'loops', 'release', 'graph', 'health', 'question', 'chat', 'chat-unread', 'plan', 'diff']);
export const TICKET_VERBS = Object.freeze(['plan', 'release', 'create', 'move', 'order', 'accept', 'reject', 'rework', 'settings', 'roadmap', 'queue', 'answer', 'intervene', 'transfer', 'automation', 'chat-send']);
export const PLANNER_VERBS = Object.freeze(['capabilities', 'turn', 'source', 'web-search']);

/**
 * A planning turn's limits: one event line, and the hard stop of a turn whose `nogg` outlives
 * its own deadline (`console.planner_turn_seconds` is at most an hour); after a cancel `nogg`
 * has `cancelGraceMs` to abort Pi and report before it gets SIGTERM, which it also turns into a
 * cancel that stops Pi.
 */
export const PLANNER_LIMITS = Object.freeze({ maxEventBytes: 512 * 1024, hardStopMs: 65 * 60_000, cancelGraceMs: 30_000 });

/** The one verb that returns file bytes may print this much: a 5 MiB screenshot, base64 encoded. */
export const EVIDENCE_MAX_BYTES = 8 * 1024 * 1024;

/**
 * The read verbs whose answer may pass the usual cap, and their own cap: `graph` is the whole Beads
 * graph with its layout, up to 5000 nodes (console-flow-and-graph Decision 8).
 */
export const READ_LIMITS = Object.freeze({ graph: Object.freeze({ maxBytes: 8 * 1024 * 1024 }) });

/** The write call's limits: a launch can take a minute, its answer is small. */
export const TICKET_LIMITS = Object.freeze({ timeoutMs: 300_000, maxBytes: 256 * 1024 });

export const DEFAULTS = Object.freeze({
  timeoutMs: 20_000,
  maxBytes: 4 * 1024 * 1024,
  maxLineBytes: 1024 * 1024,
  killGraceMs: 2_000,
  drainMs: 500,     // how long the pipes may stay open after nogg itself has exited
});

/**
 * The reader (architecture-improvements-12 Decision 1): one process that compiles `scripts/nogg`
 * once and runs each `api` read in a fresh forked child. `caller` and `watch` never go to it, nor
 * any `ticket` or `planner` call. `restartMs` is the pause after a failure before a new reader
 * starts; after `maxFailures` failures in a row every read stays on separate processes.
 */
export const READER = Object.freeze({ restartMs: 5_000, maxFailures: 3, maxHeaderBytes: 4096, slackMs: 5_000,
  maxLineBytes: 60 * 1024, switch: 'NOGG_CONSOLE_READER' });
const READER_SKIPS = Object.freeze(['caller', 'watch']);

/**
 * The command that starts the reader for `nogg`, or null: the environment switch is off
 * (`NOGG_CONSOLE_READER=0`), the environment is restricted or sandboxed, or `nogg` has no
 * launcher beside it (a stub).
 */
export function readerCommand(nogg, env = process.env) {
  if (['0', 'false', 'no', 'off'].includes(String(env[READER.switch] ?? '').trim().toLowerCase())) return null;
  if (env.NOGG_SESSION_AUTHORITY === 'restricted' || env.CODEX_SANDBOX) return null;
  const launcher = join(dirname(nogg), 'lib', 'nogg_launch.py');
  return existsSync(launcher) ? ['python3', '-I', '-B', launcher, '--reader', nogg] : null;
}

/** A failed call: `code` is the API's error code or one of the client's own. */
export class NoggError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'NoggError';
    this.code = code;
  }
}

/**
 * @param {object} options
 * @param {string} options.root the canonical checkout; `scripts/nogg` lives under it
 * @param {string} [options.nogg] the nogg executable (tests point it at a stub)
 * @param {NodeJS.ProcessEnv} [options.env] defaults to the Console's own environment
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxBytes]
 */
export function createNoggClient({ root, nogg = join(root, 'scripts', 'nogg'), env = process.env, ticketLimits = {},
  reader = undefined, readerLimits = {}, ...limits }) {
  const settings = { ...DEFAULTS, ...limits };
  const readerSettings = { ...READER, ...readerLimits };
  const readerArgv = reader === undefined ? readerCommand(nogg, env) : reader;
  let current = null;
  let failures = 0;
  let pausedUntil = 0;
  let nextId = 1;

  function readerFailed(state) {
    if (state.dead) return;
    state.dead = true;
    if (current === state) current = null;
    failures += 1;
    pausedUntil = Date.now() + readerSettings.restartMs;
    // Closing its input or SIGTERM makes the reader end its children's groups; SIGKILL is the last resort.
    try {
      state.child.stdin.end();
      state.child.kill('SIGTERM');
      setTimeout(() => { try { state.child.kill('SIGKILL'); } catch { /* already gone */ } }, settings.killGraceMs).unref();
    } catch { /* already gone */ }
    const waiting = [...state.pending.values()];
    state.pending.clear();
    waiting.forEach((entry) => entry.fallback());
  }

  /** Split the reader's output into framed answers; anything out of frame ends the reader. */
  function parse(state) {
    for (;;) {
      if (!state.header) {
        const newline = state.buffer.indexOf(10);
        if (newline < 0) {
          if (state.buffer.length > readerSettings.maxHeaderBytes) readerFailed(state);
          return;
        }
        let header;
        try {
          header = JSON.parse(state.buffer.subarray(0, newline).toString('utf8'));
        } catch {
          header = null;
        }
        state.buffer = state.buffer.subarray(newline + 1);
        if (!header || !state.pending.has(header.id) || !Number.isSafeInteger(header.length) || header.length < 0
            || header.length > state.pending.get(header.id).maxBytes + readerSettings.maxHeaderBytes) {
          readerFailed(state);
          return;
        }
        state.header = header;
      }
      if (state.buffer.length < state.header.length) return;
      const body = state.buffer.subarray(0, state.header.length);
      state.buffer = state.buffer.subarray(state.header.length);
      const header = state.header;
      state.header = null;
      const entry = state.pending.get(header.id);
      state.pending.delete(header.id);
      entry.settle(header, body);
    }
  }

  function startReader() {
    let child;
    try {
      child = spawn(readerArgv[0], readerArgv.slice(1), { cwd: root, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      failures += 1;
      pausedUntil = Date.now() + readerSettings.restartMs;
      return null;
    }
    const state = { child, pending: new Map(), buffer: Buffer.alloc(0), header: null, dead: false };
    child.on('error', () => readerFailed(state));
    child.on('exit', () => readerFailed(state));
    child.stdin.on('error', () => readerFailed(state));
    child.stdout.on('data', (chunk) => {
      if (state.dead) return;
      state.buffer = Buffer.concat([state.buffer, chunk]);
      parse(state);
    });
    // The reader never keeps the Console alive: a waiting read holds its own timer.
    child.unref();
    child.stdin.unref?.();
    child.stdout.unref?.();
    return state;
  }

  function readerFor(verb, inheritStdin) {
    if (!readerArgv || inheritStdin || READER_SKIPS.includes(verb) || failures >= readerSettings.maxFailures) return null;
    if (current) return current;
    if (Date.now() < pausedUntil) return null;
    current = startReader();
    return current;
  }

  /** One read through the reader; `fallback` runs it as a separate process instead. */
  function viaReader(state, verb, args, { anyVersion, timeoutMs, maxBytes }, fallback) {
    const label = `nogg api ${verb}`;
    const line = JSON.stringify({ id: nextId, argv: ['api', verb, ...args], deadline_ms: timeoutMs, max_bytes: maxBytes });
    if (Buffer.byteLength(line) > readerSettings.maxLineBytes) return fallback();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => readerFailed(state),
        timeoutMs + settings.killGraceMs + settings.drainMs + readerSettings.slackMs);
      state.pending.set(id, {
        maxBytes,
        fallback: () => { clearTimeout(timer); fallback().then(resolve, reject); },
        settle: (header, body) => {
          clearTimeout(timer);
          if (header.error === 'refused') {
            fallback().then(resolve, reject);
            return;
          }
          failures = 0;
          if (header.error === 'timeout') reject(new NoggError('timeout', `${label} gave no answer within ${timeoutMs} ms`));
          else if (header.error === 'output_too_large') reject(new NoggError('output_too_large', `${label} printed more than ${maxBytes} bytes`));
          else if (header.error !== null || !Number.isInteger(header.status)) {
            readerFailed(state);
            fallback().then(resolve, reject);
          }
          else {
            try {
              resolve(unwrap(verb, header.status, body.toString('utf8'), anyVersion, 'api'));
            } catch (error) {
              reject(error);
            }
          }
        },
      });
      state.child.stdin.write(`${line}\n`);
    });
  }

  /** End the reader, if one runs; the next read starts a new one. */
  function close() {
    if (!current) return;
    const state = current;
    current = null;
    state.dead = true;
    state.child.stdin.end();
    const waiting = [...state.pending.values()];
    state.pending.clear();
    waiting.forEach((entry) => entry.fallback());
  }

  function start(verb, args, stdin, word = 'api') {
    if (!COMMAND_WORDS.includes(word) || (word === 'api' && !API_VERBS.includes(verb))
        || (word === 'ticket' && !TICKET_VERBS.includes(verb))
        || (word === 'planner' && !PLANNER_VERBS.includes(verb))) {
      throw new NoggError('not_allowed', `the Console does not run nogg ${word} ${verb}`);
    }
    return spawn(nogg, [word, verb, ...args], {
      cwd: root,
      env,
      shell: false,
      windowsHide: true,
      stdio: [stdin, 'pipe', 'pipe'],
    });
  }

  function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), settings.killGraceMs);
    timer.unref();
    child.once('exit', () => clearTimeout(timer));
  }

  /**
   * Call `done(status)` once the child is finished: on 'close', or `drainMs` after its 'exit'
   * when something it started still holds its pipes. Then the pipes are destroyed, so a
   * grandchild can delay an answer by at most `drainMs`, never hold it forever.
   */
  function whenFinished(child, done) {
    let finished = false;
    let drain = null;
    const finish = (status) => {
      if (finished) return;
      finished = true;
      clearTimeout(drain);
      child.stdout?.destroy();
      child.stderr?.destroy();
      done(status);
    };
    child.on('exit', (status) => {
      drain = setTimeout(() => finish(status), settings.drainMs);
    });
    child.on('close', (status) => finish(status));
    return finish;
  }

  /**
   * One one-shot verb: resolves with the envelope's `data`, rejects with a NoggError. It
   * settles within `timeoutMs + killGraceMs + drainMs`, whatever the child does.
   * @param {string} verb
   * @param {string[]} [args]
   * @param {{anyVersion?: boolean, inheritStdin?: boolean, maxBytes?: number}} [options] only `version` reads a
   *   document of any version; `inheritStdin` hands the child this process's own standard input,
   *   which `caller`'s operator-terminal test looks at (otherwise it sees no terminal at all);
   *   `maxBytes` raises the output cap for `evidence` alone, never above EVIDENCE_MAX_BYTES
   * @returns {Promise<unknown>}
   */
  function call(verb, args = [], { anyVersion = false, inheritStdin = false, maxBytes = undefined } = {}) {
    // Only `evidence` returns file bytes and raises its cap on request; a verb of READ_LIMITS always
    // has its own cap, never below the usual one.
    const cap = verb === 'evidence' && maxBytes !== undefined ? Math.min(maxBytes, EVIDENCE_MAX_BYTES)
      : Object.hasOwn(READ_LIMITS, verb) ? Math.max(settings.maxBytes, READ_LIMITS[verb].maxBytes) : settings.maxBytes;
    const options = { anyVersion, inheritStdin, ...settings, maxBytes: cap };
    const state = readerFor(verb, inheritStdin);
    const spawned = () => run('api', verb, args, options);
    return state ? viaReader(state, verb, args, options, spawned) : spawned();
  }

  /**
   * The one write call: `nogg ticket <verb> <args>` with its own timeout (300 s) and
   * output cap (256 KiB). Resolves with the envelope's `data`, rejects with a NoggError that
   * carries the verb's error code (`not_allowed`, `bad_grant`, ...) or one of the client's own.
   * @param {'plan' | 'release' | 'create' | 'move' | 'order' | 'accept' | 'reject' | 'rework' | 'settings' | 'roadmap' | 'queue' | 'answer' | 'intervene' | 'transfer' | 'automation'} verb
   * @param {string[]} args
   * @param {{stdinText?: string}} [options] text for the child's standard input; only `chat-send`
   *   takes one (console-chat-ux TASK-CCU-001), so a message never lands in a file, argument or
   *   environment variable.
   * @returns {Promise<unknown>}
   */
  function ticket(verb, args = [], { stdinText = null } = {}) {
    if (!TICKET_VERBS.includes(verb)) {
      return Promise.reject(new NoggError('not_allowed', `the Console does not run nogg ticket ${verb}`));
    }
    if (stdinText !== null && (verb !== 'chat-send' || typeof stdinText !== 'string')) {
      return Promise.reject(new NoggError('not_allowed', `nogg ticket ${verb} takes no standard input from the Console`));
    }
    return run('ticket', verb, args, { anyVersion: false, inheritStdin: false, ...settings, ...TICKET_LIMITS, ...ticketLimits,
      stdinText });
  }

  function run(word, verb, args, { anyVersion, inheritStdin, timeoutMs, maxBytes, stdinText = null, signal = null }) {
    const label = `nogg ${word} ${verb}`;
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = start(verb, args, inheritStdin ? 'inherit' : stdinText !== null ? 'pipe' : 'ignore', word);
      } catch (error) {
        reject(error instanceof NoggError ? error : new NoggError('spawn_failed', `cannot run ${label}: ${error.message}`));
        return;
      }
      const chunks = [];
      let size = 0;
      let failure = null;
      const fail = (code, message) => {
        if (failure) return;
        failure = new NoggError(code, message);
        stop(child);
      };
      const timer = setTimeout(() => fail('timeout', `${label} gave no answer within ${timeoutMs} ms`), timeoutMs);
      const abort = () => fail('cancelled', `${label} was cancelled`);
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort, { once: true });
      if (stdinText !== null) {
        child.stdin.on('error', () => {}); // a child that ended before reading its input is not a crash
        child.stdin.end(stdinText);
      }
      child.stdout.on('data', (chunk) => {
        if (failure) return;
        size += chunk.length;
        if (size > maxBytes) {
          chunks.length = 0;
          fail('output_too_large', `${label} printed more than ${maxBytes} bytes`);
        } else {
          chunks.push(chunk);
        }
      });
      child.stderr.resume(); // diagnostics are not part of the contract; never let the pipe fill
      const finish = whenFinished(child, (status) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (failure) {
          reject(failure);
          return;
        }
        try {
          resolve(unwrap(word === 'api' ? verb : `${word} ${verb}`, status, Buffer.concat(chunks).toString('utf8'), anyVersion, word));
        } catch (error) {
          reject(error);
        }
      });
      child.on('error', (error) => {
        fail('spawn_failed', `cannot run ${label}: ${error.message}`);
        finish(null);
      });
    });
  }

  /**
   * A long-lived verb (`watch`): every newline-delimited JSON document goes to `onEvent`.
   * Closing its standard input is how the child is asked to end; stop() does that first.
   * After `onEnd` no further event is delivered.
   * @param {string} verb
   * @param {string[]} args
   * @param {{onEvent: (event: unknown) => void, onEnd?: (error: NoggError | null) => void}} handlers
   */
  function stream(verb, args, { onEvent, onEnd = () => {} }) {
    const child = start(verb, args, 'pipe');
    let buffered = '';
    let ended = false;
    let failure = null;
    const end = (error) => {
      if (ended) return;
      ended = true;
      buffered = '';
      onEnd(error);
    };
    const fail = (code, message) => {
      if (failure || ended) return;
      failure = new NoggError(code, message);
      buffered = '';
      child.stdout.pause();
      end(failure);
      stop(child);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      if (failure || ended) return;
      buffered += text;
      let newline;
      while ((newline = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        if (line.trim() === '') continue;
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          fail('bad_output', `nogg api ${verb} printed a line that is not JSON`);
          return;
        }
        if (!event || event.api_version !== API_VERSION) {
          fail('api_version_mismatch', `nogg api ${verb} speaks version ${event?.api_version}, the Console ${API_VERSION}`);
          return;
        }
        onEvent(event);
        if (ended) return;
      }
      if (Buffer.byteLength(buffered) > settings.maxLineBytes) {
        fail('output_too_large', `nogg api ${verb} printed a line longer than ${settings.maxLineBytes} bytes`);
      }
    });
    child.stderr.resume();
    child.stdin.on('error', () => {}); // a child that ended before reading its input is not a crash
    const finish = whenFinished(child, (status) =>
      end(status === 0 ? null : new NoggError('exited', `nogg api ${verb} ended with status ${status}`)));
    child.on('error', (error) => {
      fail('spawn_failed', `cannot run nogg api ${verb}: ${error.message}`);
      finish(null);
    });
    return {
      stop() {
        child.stdin.end();
        stop(child);
      },
    };
  }

  /** `nogg planner capabilities`: whether the planning chat works here, its models and tools. */
  function plannerCapabilities() {
    return run('planner', 'capabilities', [], { anyVersion: false, inheritStdin: false, ...settings });
  }

  /** Scrub a candidate query with the host's shared secret scrubber before the consent preview. */
  function plannerResearchPreview({ query }) {
    if (typeof query !== 'string' || Buffer.byteLength(query, 'utf8') > 500 || hasHidden(query)) {
      return Promise.reject(new NoggError('bad_request', 'public research needs a bounded query'));
    }
    return run('planner', 'web-search', ['--preview'], { anyVersion: false, inheritStdin: false,
      stdinText: JSON.stringify({ query }), timeoutMs: 10_000, maxBytes: 16 * 1024 });
  }

  /** Public research runs in the narrow host adapter; the exact public query travels on stdin. */
  function plannerResearch({ query, grant, signal, timeoutMs = 45_000 }) {
    if (typeof query !== 'string' || Buffer.byteLength(query, 'utf8') > 500 || hasHidden(query)
        || !/^[0-9a-f]{32}$/.test(grant ?? '')) {
      return Promise.reject(new NoggError('bad_request', 'public research needs a bounded query and one-use grant'));
    }
    return run('planner', 'web-search', ['--grant', grant], { anyVersion: false, inheritStdin: false, stdinText: JSON.stringify({ query }),
      timeoutMs: Number.isFinite(timeoutMs) ? Math.min(45_000, Math.max(1, timeoutMs)) : 45_000, maxBytes: 512 * 1024, signal });
  }

  /**
   * The planning chooser's source reader (TASK-NCW-010): `nogg planner source --path <p>
   * [--start <n> --count <m>]` or `--change <name>`, a directory or numbered lines of one tracked file at HEAD. The
   * path is passed as one argument after its flag, never through a shell.
   * @param {{path?: string, start?: number, count?: number}} query
   */
  function plannerSource({ path = '', start, count, change, search, commit } = {}) {
    if (change !== undefined) {
      // A change's proposal: nogg knows where it lives; the Console names only the change.
      if (typeof change !== 'string' || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(change)) return Promise.reject(new NoggError('bad_path', 'not a change name'));
      return run('planner', 'source', ['--change', change], { anyVersion: false, inheritStdin: false, ...settings });
    }
    if (typeof path !== 'string' || path.length > 300 || hasHidden(path) || path.startsWith('-')) {
      return Promise.reject(new NoggError('bad_path', 'only a plain path inside the project can be read'));
    }
    const args = ['--path', path];
    if (typeof search === 'string') {
      if (search.length < 2 || search.length > 120 || hasHidden(search)) return Promise.reject(new NoggError('bad_query', 'search needs 2 to 120 plain characters'));
      args.push(`--search=${search}`); // one argument: a leading dash stays query text
    }
    if (typeof commit === 'string') {
      if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit)) return Promise.reject(new NoggError('unknown_snapshot', 'a source revision must be a full commit id'));
      args.push('--commit', commit);
    }
    if (Number.isInteger(start) && start >= 1) args.push('--start', String(start));
    if (Number.isInteger(count) && count >= 1) args.push('--count', String(Math.min(count, 400)));
    return run('planner', 'source', args, { anyVersion: false, inheritStdin: false, ...settings });
  }

  /**
   * One planning turn: `nogg planner turn --grant <id>` with `message` as the first line of its
   * standard input. Every event line goes to `onEvent` (each carries `api_version`); `onEnd` runs
   * once, with null after the `done` event or a NoggError. `cancel()` asks the turn to stop (Pi is
   * aborted and its partial text reported); `stop()` is the same when nobody listens any more.
   * @param {{grant: string, message: string}} turn
   * @param {{onEvent: (event: any) => void, onEnd?: (error: NoggError | null) => void}} handlers
   * @param {{hardStopMs?: number, cancelGraceMs?: number}} [limits]
   */
  function plannerTurn({ grant, message }, { onEvent, onEnd = () => {} }, limits = {}) {
    const { maxEventBytes, hardStopMs, cancelGraceMs } = { ...PLANNER_LIMITS, ...limits };
    if (!/^[0-9a-f]{32}$/.test(grant) || typeof message !== 'string') {
      throw new NoggError('bad_request', 'a planning turn needs a grant id and a message');
    }
    const child = start('turn', ['--grant', grant], 'pipe', 'planner');
    let buffered = '';
    let ended = false;
    let done = false;
    let graceTimer = null;
    const end = (error) => {
      if (ended) return;
      ended = true;
      clearTimeout(hard);
      clearTimeout(graceTimer);
      buffered = '';
      onEnd(error);
    };
    const fail = (code, text) => {
      if (ended) return;
      end(new NoggError(code, text));
      cancel();
    };
    const hard = setTimeout(() => fail('timeout', `nogg planner turn ran past ${hardStopMs} ms`), hardStopMs);
    hard.unref?.();
    function cancel() {
      if (child.stdin.writable && !child.stdin.writableEnded) {
        child.stdin.write('{"type":"cancel"}\n');
        child.stdin.end();
      }
      if (!graceTimer) {
        graceTimer = setTimeout(() => stop(child), cancelGraceMs);
        graceTimer.unref?.();
      }
    }
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify({ message })}\n`);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => {
      if (ended) return;
      buffered += text;
      let newline;
      while ((newline = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        if (line.trim() === '') continue;
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          fail('bad_output', 'nogg planner turn printed a line that is not JSON');
          return;
        }
        if (!event || event.api_version !== API_VERSION || typeof event.event !== 'string') {
          fail('api_version_mismatch', `nogg planner turn speaks version ${event?.api_version}, the Console ${API_VERSION}`);
          return;
        }
        onEvent(event);
        if (event.event === 'done') {
          done = true;
          if (child.stdin.writable && !child.stdin.writableEnded) child.stdin.end();
          end(null);
          return;
        }
      }
      if (Buffer.byteLength(buffered) > maxEventBytes) fail('output_too_large', 'nogg planner turn printed a line that is too long');
    });
    child.stderr.resume();
    const finish = whenFinished(child, (status) =>
      end(done ? null : new NoggError('exited', `nogg planner turn ended with status ${status} before its last event`)));
    child.on('error', (error) => {
      fail('spawn_failed', `cannot run nogg planner turn: ${error.message}`);
      finish(null);
    });
    return { cancel, stop: cancel };
  }

  /**
   * `nogg api version`, refusing a nogg that does not speak this Console's version.
   * @returns {Promise<{supported: number[], console_state_dir?: string}>}
   */
  async function checkVersion() {
    const data = /** @type {any} */ (await call('version', [], { anyVersion: true }));
    const supported = Array.isArray(data?.supported) ? data.supported : [];
    if (!supported.includes(API_VERSION)) {
      throw new NoggError('api_version_mismatch', versionMismatch(supported));
    }
    return data;
  }

  return { call, ticket, stream, close, checkVersion, plannerCapabilities, plannerTurn, plannerSource, plannerResearchPreview, plannerResearch };
}

/**
 * `systemctl --user <args>` for the always-on service (server/service.js, TASK-CON-008): the
 * one other command the Console runs, here so that this module stays the only one that starts
 * processes. An argument vector, never a shell; a timeout and an output cap. `env` carries the
 * user bus (`XDG_RUNTIME_DIR`, `DBUS_SESSION_BUS_ADDRESS`) and the `PATH` that finds systemctl.
 * @param {{env?: NodeJS.ProcessEnv, timeoutMs?: number, maxBytes?: number}} [options]
 * @returns {(args: string[]) => Promise<{status: number | null, stdout: string, stderr: string}>}
 */
export function createSystemctl({ env = process.env, timeoutMs = 30_000, maxBytes = 64 * 1024 } = {}) {
  return (args) => new Promise((resolve) => {
    const out = { stdout: [], stderr: [] };
    let size = 0;
    let settled = false;
    const done = (status, extra = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const text = (name) => Buffer.concat(out[name]).toString('utf8');
      resolve({ status, stdout: text('stdout'), stderr: `${text('stderr')}${extra}` });
    };
    let child;
    try {
      child = spawn('systemctl', ['--user', ...args], { env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ status: null, stdout: '', stderr: `cannot run systemctl: ${error.message}` });
      return;
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done(null, `systemctl --user ${args.join(' ')} gave no answer within ${timeoutMs} ms`);
    }, timeoutMs);
    for (const name of ['stdout', 'stderr']) {
      child[name].on('data', (chunk) => {
        size += chunk.length;
        if (size <= maxBytes) out[name].push(chunk);
      });
    }
    child.on('error', (error) => done(null, `cannot run systemctl: ${error.message}`));
    child.on('close', (status) => done(status));
  });
}

/** Run an argument-vector-only Tailscale CLI call for the explicit Serve operator flow. */
export function createTailscale({ env = process.env, timeoutMs = 15_000, maxBytes = 256 * 1024 } = {}) {
  return (args) => new Promise((resolve) => {
    const out = { stdout: [], stderr: [] };
    let size = 0;
    let settled = false;
    const done = (status, extra = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const text = (name) => Buffer.concat(out[name]).toString('utf8');
      resolve({ status, stdout: text('stdout'), stderr: `${text('stderr')}${extra}` });
    };
    let child;
    try {
      child = spawn('tailscale', args, { env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ status: null, stdout: '', stderr: `cannot run tailscale: ${error.message}` });
      return;
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done(null, `tailscale ${args.join(' ')} gave no answer within ${timeoutMs} ms`);
    }, timeoutMs);
    for (const name of ['stdout', 'stderr']) {
      child[name].on('data', (chunk) => {
        size += chunk.length;
        if (size <= maxBytes) out[name].push(chunk);
      });
    }
    child.on('error', (error) => done(null, `cannot run tailscale: ${error.message}`));
    child.on('close', (status) => done(status));
  });
}

/** The refusal line of a version mismatch, naming both sides. */
export function versionMismatch(supported) {
  const theirs = supported.length ? supported.join(', ') : 'none';
  return `this Console speaks nogg api version ${API_VERSION}, but nogg supports version ${theirs}; ` +
    'update Nogging so both match';
}

/**
 * The `data` of an envelope, or a NoggError: exit 0 carries `data`, 1 an `error` document,
 * 2 a usage error. Anything else, or a different API version, is refused.
 * @param {string} verb @param {number | null} status @param {string} text
 * @param {boolean} [anyVersion] accept another envelope version (for `version` alone)
 */
export function unwrap(verb, status, text, anyVersion = false, word = 'api') {
  const label = word === 'api' ? `nogg api ${verb}` : `nogg ${verb}`;
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new NoggError('bad_output', `${label} exited ${status} without a JSON document`);
  }
  if (!doc || typeof doc !== 'object' || (!anyVersion && doc.api_version !== API_VERSION)) {
    throw new NoggError('api_version_mismatch',
      `${label} answered in version ${doc?.api_version}, the Console speaks ${API_VERSION}`);
  }
  if (status === 0 && 'data' in doc) return doc.data;
  if (doc.error && typeof doc.error.code === 'string') {
    throw new NoggError(doc.error.code, String(doc.error.message ?? ''));
  }
  throw new NoggError(status === 2 ? 'usage' : 'bad_output', `${label} exited ${status}`);
}

/**
 * Run the operator's configured local speech recognizer once (server/chat-voice.js, TASK-CVS-003):
 * an absolute command and an argument vector, never a shell; no network-relevant environment, a
 * timeout that kills the whole process group, and an output cap. Resolves the recognizer's stdout; rejects on any non-zero end.
 * @returns {(command: string, args: string[], options: {timeoutMs: number}) => Promise<string>}
 */
export function createRecognizerRunner({ maxBytes = 64 * 1024 } = {}) {
  return (command, args, { timeoutMs }) => new Promise((resolve, reject) => {
    const out = [];
    let size = 0;
    let child;
    try {
      // its own process group, so a timeout ends the recognizer and every helper it started
      child = spawn(command, args, { env: { PATH: process.env.PATH ?? '', LANG: 'C.UTF-8' }, shell: false, windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    } catch (error) {
      reject(error);
      return;
    }
    const killGroup = () => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
    };
    const timer = setTimeout(killGroup, timeoutMs);
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size <= maxBytes) out.push(chunk);
    });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (status) => {
      clearTimeout(timer);
      if (status === 0 && size <= maxBytes) resolve(Buffer.concat(out).toString('utf8'));
      else reject(new Error('recognizer failed'));
    });
  });
}
