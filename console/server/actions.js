// Named, idempotent, asynchronous actions (console-tickets design Decision 4). A browser posts
// `/api/v1/actions/<name>` with a JSON body whose keys the action's body rule allows
// (console-board-actions Decision 2); the route has already checked the session, the Origin
// and the CSRF token. This module owns the rest, as plain functions with the handlers, the
// audit writer and the clock passed in:
//
// - a table of body rules per action name: whether `ticket` is required and which further keys
//   are allowed, with their pattern or limit; an action not in the table is unknown;
// - a registry of named handlers: `ticket.plan`, `ticket.release`, `ticket.create`,
//   `ticket.move`, `ticket.order`, `ticket.accept`, `ticket.reject`, `ticket.rework`,
//   `ticket.settings`, `ticket.roadmap`, `ticket.queue`, `ticket.answer` and `ticket.automation`; the act's own fields (`params`) travel to nogg only
//   inside the single-use grant;
// - a repeated idempotency key of the same session within ten minutes returns the existing
//   action and calls nothing, unless that action `failed` (no verdict: a timeout, a lost
//   answer); then the key starts it again, and the nogg verb's own idempotency (a create's
//   `nogg_create_key`) keeps the retry from doing the act twice;
// - at most one running action per ticket and two in total; more answer 429;
// - an action answers 202 with an id at once and runs on; `get(id)` reports `running`, `done`,
//   `refused` or `failed` with a code, a message and the result; the last 100 are kept;
// - one audit line when an action starts and one with its result. If the start line cannot be
//   written, nothing starts. A line never holds the grant id, the CSRF token, a cookie or the
//   secret: its fields are an allow-list with no place for one.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { AUDIT_FILE } from './audit.js';
import { ensurePrivateDir } from './secret.js';
import { removeGrant, writeGrant } from './grants.js';
import { cleanHidden } from '../web/hidden-chars.js';
import { TICKET_ID, ACTION_LIMITS, STATES, NEW_TICKET, SETTINGS_SLOT } from './action-body.js';

// The body rules and their parser live in action-body.js (TASK-AJS-001); the former public surface stays here.
export {
  ACTION_NAME,
  ACTION_ID,
  IDEMPOTENCY_KEY,
  TICKET_ID,
  PLAN_COMMIT,
  TASK_ID,
  RELEASE_ACCESS,
  RELEASE_LIMITS,
  ACTION_LIMITS,
  STATES,
  NEW_TICKET,
  SETTINGS_SLOT,
  SETTINGS_TIERS,
  SETTINGS_AGENTS,
  ROADMAP_SLOT,
  ROADMAP_PLACEMENTS,
  CHANGE_NAME,
  ROADMAP_LIMITS,
  QUEUE_OPS,
  QUEUE_POSITIONS,
  ANSWER_SLOT,
  ANSWER_KINDS,
  ANSWER_LIMITS,
  SESSION_NAME,
  SESSION_START_SLOT,
  SESSION_STOP_SLOT,
  SESSION_START_AGENTS,
  STARTED_AT,
  INSTANCE_ID,
  ORCHESTRATOR_SLOT,
  MODEL_CHOICES,
  OBSERVATION_ID,
  MODEL_NAME,
  EFFORT_NAME,
  TICKET_TYPES,
  FIELD_LIMITS,
  MOVE_TARGETS,
  POSITIONS,
  BODY_RULES,
  parseActionBody,
} from './action-body.js';

/** Codes of the client itself: the call did not reach a verdict, so the action failed. */
const CLIENT_FAILURES = new Set(['timeout', 'spawn_failed', 'bad_output', 'output_too_large', 'api_version_mismatch',
  'usage', 'exited', 'grant_unavailable', 'internal']);


/** The audit name of a browser session: a hash of its id, never the id itself. */
export function sessionHash(sessionId) {
  return createHash('sha256').update(`nogg-console-session\0${sessionId}`).digest('hex').slice(0, 16);
}

/**
 * Append one action line to `<stateDir>/audit.jsonl`, the audit file of CON-011, with the same
 * care as its own writer: created exclusively with mode 0600, then opened append-only and never
 * through a link, refused unless it is a private regular file of this user. Throws when the line
 * cannot be written.
 * @param {string} stateDir
 * @param {{act: 'action-start' | 'action-result', action: string, ticket: string, sessionHash: string,
 *          code?: string | null, launched?: string[]}} entry
 * @param {{now?: () => number}} [options]
 */
export function appendActionAudit(stateDir, entry, { now = Date.now } = {}) {
  if (entry.act !== 'action-start' && entry.act !== 'action-result') throw new Error(`not an action act: ${entry.act}`);
  const line = {
    at: new Date(now()).toISOString(),
    act: entry.act,
    class: 'browser',
    action: text(entry.action, 40),
    ticket: text(entry.ticket, 64),
    session_hash: text(entry.sessionHash, 16),
    code: text(entry.code, 40),
    launched: (Array.isArray(entry.launched) ? entry.launched : []).slice(0, 20).map((name) => text(name, 120)).filter(Boolean),
  };
  ensurePrivateDir(stateDir);
  const path = join(stateDir, AUDIT_FILE);
  // eslint-disable-next-line no-bitwise
  const append = constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW;
  let fd;
  try {
    // eslint-disable-next-line no-bitwise
    fd = openSync(path, append | constants.O_CREAT | constants.O_EXCL, 0o600);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    fd = openSync(path, append);
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error(`${path} is not a regular file`);
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw new Error(`${path} belongs to another user`);
    // eslint-disable-next-line no-bitwise
    if ((stat.mode & 0o077) !== 0) throw new Error(`${path} is readable or writable by others`);
    writeSync(fd, `${JSON.stringify(line)}\n`);
  } finally {
    closeSync(fd);
  }
  return line;
}

function text(value, limit) {
  return typeof value === 'string' && value ? cleanHidden(value, { replace: ' ' }).slice(0, limit) : null;
}

/** The session names an answer reports as launched, for the audit line and the result. */
export function launchedSessions(data) {
  const list = Array.isArray(data?.launched) ? data.launched : [];
  return list.map((item) => (typeof item === 'string' ? item : item?.session ?? item?.name))
    .filter((name) => typeof name === 'string' && name).slice(0, 20);
}

/**
 * Run one granted `nogg ticket <verb>`: write the grant (the act's fields in `params`), run
 * `nogg ticket <verb> <args> --grant <id>`, remove the grant if nogg left it.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 * @param {string} verb
 * @param {{ticket: string | null, planCommit?: string | null, params?: object | null, actionId: string,
 *          sessionHash: string}} grantFields
 * @param {string[]} args the command-line arguments before `--grant`
 * @param {{stdinText?: string | null}} [options] text for nogg's standard input, never in the grant
 */
export async function runGranted({ nogg, stateDir, now = Date.now }, verb, grantFields, args, { stdinText = null } = {}) {
  let grant;
  try {
    grant = writeGrant(stateDir, { action: `ticket.${verb}`, ...grantFields }, { now });
  } catch {
    return { state: 'failed', code: 'grant_unavailable', message: 'the Console could not write a grant' };
  }
  try {
    const data = stdinText === null ? await nogg.ticket(verb, [...args, '--grant', grant])
      : await nogg.ticket(verb, [...args, '--grant', grant], { stdinText });
    return { state: 'done', code: 'ok', message: '', result: data, launched: launchedSessions(data) };
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : 'internal';
    return { state: CLIENT_FAILURES.has(code) ? 'failed' : 'refused', code, message: String(error?.message ?? '') };
  } finally {
    removeGrant(stateDir, grant);
  }
}

/**
 * The default handler of `ticket.<verb>` for a verb on one ticket: `nogg ticket <verb> <ticket>
 * [--plan-commit <sha>] --grant <id>`. TASK-TKT-004 and TKT-005 build their handlers on it.
 * @param {'plan' | 'release'} verb
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 */
export function ticketVerbHandler(verb, deps) {
  return async ({ ticket, planCommit, actionId, sessionHash: hash }) => {
    const commit = verb === 'release' ? planCommit : null;
    const args = [ticket, ...(commit ? ['--plan-commit', commit] : [])];
    return runGranted(deps, verb, { ticket, planCommit: commit, actionId, sessionHash: hash }, args);
  };
}

/** The registry stage two starts with: one default handler per ticket verb. */
export function defaultHandlers(deps) {
  return new Map([
    ['ticket.plan', ticketVerbHandler('plan', deps)],
    ['ticket.release', ticketVerbHandler('release', deps)],
  ]);
}

/**
 * The action runner of one Console process.
 * @param {object} options
 * @param {Map<string, Function>} options.handlers name -> async handler
 * @param {{start: (entry: object) => void, result: (entry: object) => void}} options.audit
 * @param {() => number} [options.now]
 * @param {Partial<typeof ACTION_LIMITS>} [options.limits]
 */
export function createActions({ handlers, audit, now = Date.now, limits = {} }) {
  const settings = { ...ACTION_LIMITS, ...limits };
  /** @type {Map<string, object>} */
  const actions = new Map();
  /** @type {Map<string, {id: string, at: number}>} */
  const keys = new Map();
  const settled = new Map();

  const view = (action) => ({
    id: action.id, name: action.name, ticket: action.ticket, state: action.state, code: action.code,
    message: action.message, result: action.result, launched: action.launched,
    started_at: new Date(action.startedAt).toISOString(),
    ended_at: action.endedAt === null ? null : new Date(action.endedAt).toISOString(),
  });

  function prune(nowMs) {
    for (const [key, entry] of keys) {
      if (nowMs - entry.at >= settings.idempotencyMs || !actions.has(entry.id)) keys.delete(key);
    }
    for (const [id, action] of actions) {
      if (actions.size < settings.keep) break;
      if (action.state !== 'running') {
        actions.delete(id);
        settled.delete(id);
      }
    }
  }

  function finish(action, outcome) {
    const state = STATES.includes(outcome?.state) && outcome.state !== 'running' ? outcome.state : 'failed';
    action.state = state;
    action.code = typeof outcome?.code === 'string' ? outcome.code : (state === 'done' ? 'ok' : 'internal');
    action.message = typeof outcome?.message === 'string' ? cleanHidden(outcome.message, { replace: ' ' }).slice(0, 500) : '';
    action.result = outcome?.result ?? null;
    action.launched = Array.isArray(outcome?.launched) ? outcome.launched : [];
    action.endedAt = now();
    const scope = `${action.sessionHash}\0${action.key}`;
    if (state === 'failed' && keys.get(scope)?.id === action.id) keys.delete(scope);
    // A create's (or a settings request's) result line names the Bead it made; its start line said
    // `new` (or `settings`).
    const made = (action.ticket === NEW_TICKET || action.ticket === SETTINGS_SLOT)
      && typeof outcome?.created === 'string' && TICKET_ID.test(outcome.created)
      ? outcome.created : action.ticket;
    try {
      audit.result({ action: action.name, ticket: made, sessionHash: action.sessionHash, code: action.code,
        launched: action.launched });
    } catch {
      // the start line is on record; a lost result line does not undo the act
    }
  }

  /**
   * Start an action, or return the one this key already started.
   * @param {{name: string, ticket: string, key: string, planCommit?: string | null, params?: object,
   *          sessionHash: string}} request
   * @returns {{status: number, action?: object, error?: {code: string, message: string}}}
   */
  function submit({ name, ticket, key, planCommit = null, params = {}, sessionHash: hash }) {
    const handler = handlers.get(name);
    if (typeof handler !== 'function') return refusal(404, 'unknown_action', 'there is no action of that name');
    const nowMs = now();
    prune(nowMs);
    const scope = `${hash}\0${key}`;
    const known = keys.get(scope);
    if (known) {
      const action = actions.get(known.id);
      if (action.name !== name || action.ticket !== ticket) {
        return refusal(409, 'idempotency_conflict', 'this idempotency key was used for another action');
      }
      return { status: 202, action: view(action) };
    }
    const running = [...actions.values()].filter((action) => action.state === 'running');
    if (running.some((action) => action.ticket === ticket)) {
      return refusal(429, 'ticket_busy', 'an action on this ticket is still running');
    }
    if (running.length >= settings.total) return refusal(429, 'too_many_actions', 'two actions are running; wait for one to end');
    const id = randomBytes(16).toString('hex');
    try {
      audit.start({ action: name, ticket, sessionHash: hash });
    } catch {
      return refusal(503, 'audit_unavailable', 'the audit file cannot be written, so nothing was started');
    }
    const action = { id, name, ticket, key, sessionHash: hash, state: 'running', code: null, message: '', result: null,
      launched: [], startedAt: nowMs, endedAt: null };
    actions.set(id, action);
    keys.set(scope, { id, at: nowMs });
    settled.set(id, Promise.resolve()
      .then(() => handler({ ticket, planCommit, params, key, actionId: id, sessionHash: hash }))
      .then((outcome) => finish(action, outcome), () => finish(action, { state: 'failed', code: 'internal', message: 'the action failed' })));
    return { status: 202, action: view(action) };
  }

  return {
    submit,
    /** @param {string} id */
    get(id) {
      const action = actions.get(id);
      return action ? view(action) : null;
    },
    /** Resolves once an action has ended (for tests and shutdown). */
    settled(id) {
      return settled.get(id) ?? Promise.resolve();
    },
  };
}

function refusal(status, code, message) {
  return { status, error: { code, message } };
}

/** The audit writer of one Console state directory, for createActions. */
export function stateAudit(stateDir, { now = Date.now } = {}) {
  return {
    start: (entry) => appendActionAudit(stateDir, { act: 'action-start', ...entry }, { now }),
    result: (entry) => appendActionAudit(stateDir, { act: 'action-result', ...entry }, { now }),
  };
}
