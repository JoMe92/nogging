// The planning chat's calls to `nogg planner` (architecture-improvements-40), moved out of
// nogg-client.js without behavior changes. This module starts no process itself: it takes the
// client's process primitives (`run`, `start`, `stop`, `whenFinished`) and call settings by
// injection, as nogg-reader.js takes `spawnReader`, so nogg-client.js stays the only module that
// imports node:child_process and its allow-list in `start` still decides what runs.
//
// It decides which grant ids, queries, paths, change names, search text and commit ids reach a
// `nogg planner` argument vector or standard input, and how a turn is cancelled: the message is
// the first stdin line, never an argument, and that input stays open as the cancel channel.
import { hasHidden } from '../web/hidden-chars.js';
import { createEventLines } from './event-lines.js';
import { API_VERSION, NoggError } from './nogg-envelope.js';
/**
 * A planning turn's limits: one event line, and the hard stop of a turn whose `nogg` outlives
 * its own deadline (`console.planner_turn_seconds` is at most an hour); after a cancel `nogg`
 * has `cancelGraceMs` to abort Pi and report before it gets SIGTERM, which it also turns into a
 * cancel that stops Pi.
 */
export const PLANNER_LIMITS = Object.freeze({ maxEventBytes: 512 * 1024, hardStopMs: 65 * 60_000, cancelGraceMs: 30_000 });

/**
 * The planner calls of the Console client, built on its own process primitives.
 * @param {{run: Function, start: Function, stop: Function, whenFinished: Function, settings: object}} primitives
 */
export function createPlannerCalls({ run, start, stop, whenFinished, settings }) {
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
    let ended = false;
    let done = false;
    let graceTimer = null;
    const lines = createEventLines({
      maxLineBytes: maxEventBytes,
      stopped: () => ended,
      accept: (event) => {
        if (event && event.api_version === API_VERSION && typeof event.event === 'string') return true;
        fail('api_version_mismatch', `nogg planner turn speaks version ${event?.api_version}, the Console ${API_VERSION}`);
        return false;
      },
      deliver: (event) => {
        onEvent(event);
        if (event.event !== 'done') return false;
        done = true;
        if (child.stdin.writable && !child.stdin.writableEnded) child.stdin.end();
        end(null);
        return true;
      },
      badJson: () => fail('bad_output', 'nogg planner turn printed a line that is not JSON'),
      tooLong: () => fail('output_too_large', 'nogg planner turn printed a line that is too long'),
    });
    const end = (error) => {
      if (ended) return;
      ended = true;
      clearTimeout(hard);
      clearTimeout(graceTimer);
      lines.clear();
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
    child.stdout.on('data', lines.push);
    child.stderr.resume();
    const finish = whenFinished(child, (status) =>
      end(done ? null : new NoggError('exited', `nogg planner turn ended with status ${status} before its last event`)));
    child.on('error', (error) => {
      fail('spawn_failed', `cannot run nogg planner turn: ${error.message}`);
      finish(null);
    });
    return { cancel, stop: cancel };
  }

  return { plannerCapabilities, plannerTurn, plannerSource, plannerResearchPreview, plannerResearch };
}
