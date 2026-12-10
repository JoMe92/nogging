// Named, idempotent, asynchronous actions (console-tickets design Decision 4). A browser posts
// `/api/v1/actions/<name>` with a JSON body `{ticket, idempotency_key[, plan_commit]}`; the
// route has already checked the session, the Origin and the CSRF token. This module owns the
// rest, as plain functions with the handlers, the audit writer and the clock passed in:
//
// - a registry of named handlers: `ticket.plan` and `ticket.release` (later tasks replace their
//   default handlers with richer ones); any other name is unknown;
// - a repeated idempotency key of the same session within ten minutes returns the existing
//   action and calls nothing;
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

export const ACTION_NAME = /^[a-z]+(?:\.[a-z]+)+$/;
export const ACTION_ID = /^[0-9a-f]{32}$/;
export const IDEMPOTENCY_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const TICKET_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const PLAN_COMMIT = /^[0-9a-f]{7,64}$/;
export const ACTION_LIMITS = Object.freeze({ perTicket: 1, total: 2, keep: 100, idempotencyMs: 10 * 60_000 });
export const STATES = Object.freeze(['running', 'done', 'refused', 'failed']);
/** Codes of the client itself: the call did not reach a verdict, so the action failed. */
const CLIENT_FAILURES = new Set(['timeout', 'spawn_failed', 'bad_output', 'output_too_large', 'api_version_mismatch',
  'usage', 'exited', 'grant_unavailable', 'internal']);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/g;

/** The audit name of a browser session: a hash of its id, never the id itself. */
export function sessionHash(sessionId) {
  return createHash('sha256').update(`nogg-console-session\0${sessionId}`).digest('hex').slice(0, 16);
}

/**
 * The fields of an action request, or a refusal. Only the known keys are accepted, and only
 * `ticket.release` takes a plan commit. The action name is required: there is no default.
 * @param {Buffer | null} body
 * @param {string} name the action name from the path
 * @returns {{ok: true, ticket: string, key: string, planCommit: string | null}
 *         | {ok: false, code: string, message: string}}
 */
export function parseActionBody(body, name) {
  if (typeof name !== 'string' || !ACTION_NAME.test(name)) return bad('an action needs its name');
  let doc;
  try {
    doc = JSON.parse(body ? body.toString('utf8') : '');
  } catch {
    return bad('an action takes a JSON object');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return bad('an action takes a JSON object');
  const extra = Object.keys(doc).filter((key) => !['ticket', 'idempotency_key', 'plan_commit'].includes(key));
  if (extra.length) return bad('an action takes only ticket, idempotency_key and plan_commit');
  if (typeof doc.ticket !== 'string' || !TICKET_ID.test(doc.ticket)) return bad('ticket must be a ticket id');
  if (typeof doc.idempotency_key !== 'string' || !IDEMPOTENCY_KEY.test(doc.idempotency_key)) {
    return bad('idempotency_key must be a lower-case UUID');
  }
  const planCommit = doc.plan_commit ?? null;
  if (planCommit !== null && (typeof planCommit !== 'string' || !PLAN_COMMIT.test(planCommit))) {
    return bad('plan_commit must be a commit id');
  }
  if (planCommit !== null && name !== 'ticket.release') return bad('only ticket.release takes a plan_commit');
  return { ok: true, ticket: doc.ticket, key: doc.idempotency_key, planCommit };
}

function bad(message) {
  return { ok: false, code: 'bad_request', message };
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
  return typeof value === 'string' && value ? value.replace(CONTROL, ' ').slice(0, limit) : null;
}

/** The session names an answer reports as launched, for the audit line and the result. */
export function launchedSessions(data) {
  const list = Array.isArray(data?.launched) ? data.launched : [];
  return list.map((item) => (typeof item === 'string' ? item : item?.session ?? item?.name))
    .filter((name) => typeof name === 'string' && name).slice(0, 20);
}

/**
 * The default handler of `ticket.<verb>`: write a grant, run `nogg ticket <verb> <ticket>
 * [--plan-commit <sha>] --grant <id>`, remove the grant if nogg left it. TASK-TKT-004 and
 * TKT-005 replace it with their own handlers that build on this one.
 * @param {'plan' | 'release'} verb
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 */
export function ticketVerbHandler(verb, { nogg, stateDir, now = Date.now }) {
  return async ({ ticket, planCommit, actionId, sessionHash: hash }) => {
    let grant;
    try {
      grant = writeGrant(stateDir, { action: `ticket.${verb}`, ticket, planCommit: verb === 'release' ? planCommit : null,
        actionId, sessionHash: hash }, { now });
    } catch {
      return { state: 'failed', code: 'grant_unavailable', message: 'the Console could not write a grant' };
    }
    const args = [ticket, ...(verb === 'release' && planCommit ? ['--plan-commit', planCommit] : []), '--grant', grant];
    try {
      const data = await nogg.ticket(verb, args);
      return { state: 'done', code: 'ok', message: '', result: data, launched: launchedSessions(data) };
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'internal';
      return { state: CLIENT_FAILURES.has(code) ? 'failed' : 'refused', code, message: String(error?.message ?? '') };
    } finally {
      removeGrant(stateDir, grant);
    }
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
    action.message = typeof outcome?.message === 'string' ? outcome.message.replace(CONTROL, ' ').slice(0, 500) : '';
    action.result = outcome?.result ?? null;
    action.launched = Array.isArray(outcome?.launched) ? outcome.launched : [];
    action.endedAt = now();
    try {
      audit.result({ action: action.name, ticket: action.ticket, sessionHash: action.sessionHash, code: action.code,
        launched: action.launched });
    } catch {
      // the start line is on record; a lost result line does not undo the act
    }
  }

  /**
   * Start an action, or return the one this key already started.
   * @param {{name: string, ticket: string, key: string, planCommit?: string | null, sessionHash: string}} request
   * @returns {{status: number, action?: object, error?: {code: string, message: string}}}
   */
  function submit({ name, ticket, key, planCommit = null, sessionHash: hash }) {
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
    const action = { id, name, ticket, sessionHash: hash, state: 'running', code: null, message: '', result: null,
      launched: [], startedAt: nowMs, endedAt: null };
    actions.set(id, action);
    keys.set(scope, { id, at: nowMs });
    settled.set(id, Promise.resolve()
      .then(() => handler({ ticket, planCommit, actionId: id, sessionHash: hash }))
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
