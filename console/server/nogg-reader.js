// The persistent reader's lifecycle (architecture-improvements-12 Decision 1, moved out of
// nogg-client.js by architecture-improvements-36): startup, request correlation, fallback,
// shutdown and backoff. It starts no process itself: nogg-client.js stays the only module that
// imports node:child_process and injects `spawnReader`, which starts exactly the reader command
// it chose. Response framing stays in reader-frames.js.
import { createFrameDecoder } from './reader-frames.js';
import { NoggError, unwrap } from './nogg-envelope.js';

/** Verbs that never go to the reader. */
export const READER_SKIPS = Object.freeze(['caller', 'watch']);

/**
 * @param {object} options
 * @param {string[] | null} options.argv the reader command, or null when no reader may run
 * @param {() => object} options.spawnReader starts the reader child process
 *   with stdio pipe, pipe, ignore; may throw
 * @param {{restartMs: number, maxFailures: number, maxHeaderBytes: number, maxLineBytes: number,
 *   slackMs: number, killGraceMs: number, drainMs: number}} options.settings
 * @param {() => number} [options.now] the clock
 */
export function createReaderManager({ argv, spawnReader, settings, now = Date.now }) {
  let current = null;
  let failures = 0;
  let pausedUntil = 0;
  let nextId = 1;

  function readerFailed(state) {
    if (state.dead) return;
    state.dead = true;
    if (current === state) current = null;
    failures += 1;
    pausedUntil = now() + settings.restartMs;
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

  function startReader() {
    let child;
    try {
      child = spawnReader();
    } catch {
      failures += 1;
      pausedUntil = now() + settings.restartMs;
      return null;
    }
    const state = { child, pending: new Map(), dead: false };
    // Anything out of frame ends the reader; each frame settles its pending call.
    const frames = createFrameDecoder({
      maxHeaderBytes: settings.maxHeaderBytes,
      lookup: (id) => state.pending.get(id),
      onFrame: (header, body) => {
        const entry = state.pending.get(header.id);
        state.pending.delete(header.id);
        entry.settle(header, body);
      },
    });
    child.on('error', () => readerFailed(state));
    child.on('exit', () => readerFailed(state));
    child.stdin.on('error', () => readerFailed(state));
    child.stdout.on('data', (chunk) => {
      if (state.dead) return;
      if (!frames.push(chunk)) readerFailed(state);
    });
    // The reader never keeps the Console alive: a waiting read holds its own timer.
    child.unref();
    child.stdin.unref?.();
    child.stdout.unref?.();
    return state;
  }

  function readerFor(verb, inheritStdin) {
    if (!argv || inheritStdin || READER_SKIPS.includes(verb) || failures >= settings.maxFailures) return null;
    if (current) return current;
    if (now() < pausedUntil) return null;
    current = startReader();
    return current;
  }

  /** One read through the reader; `fallback` runs it as a separate process instead. */
  function viaReader(state, verb, args, { anyVersion, timeoutMs, maxBytes }, fallback) {
    const label = `nogg api ${verb}`;
    const line = JSON.stringify({ id: nextId, argv: ['api', verb, ...args], deadline_ms: timeoutMs, max_bytes: maxBytes });
    if (Buffer.byteLength(line) > settings.maxLineBytes) return fallback();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => readerFailed(state),
        timeoutMs + settings.killGraceMs + settings.drainMs + settings.slackMs);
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

  /**
   * Run one `api` read: through the reader when one may serve it, else `fallback()` directly.
   * @param {string} verb
   * @param {string[]} args
   * @param {{anyVersion: boolean, inheritStdin: boolean, timeoutMs: number, maxBytes: number}} options
   * @param {() => Promise<unknown>} fallback
   */
  function read(verb, args, options, fallback) {
    const state = readerFor(verb, options.inheritStdin);
    return state ? viaReader(state, verb, args, options, fallback) : fallback();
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

  return { read, close };
}
