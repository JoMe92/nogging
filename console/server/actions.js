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
import { automationFields } from './automation-rules.js';

export const ACTION_NAME = /^[a-z]+(?:\.[a-z]+)+$/;
export const ACTION_ID = /^[0-9a-f]{32}$/;
export const IDEMPOTENCY_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const TICKET_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const PLAN_COMMIT = /^[0-9a-f]{7,64}$/;
/** A task id of tasks.md, and the bounds of a reviewed release scope (scripts/lib/release_scope.py). */
export const TASK_ID = /^TASK-[A-Z0-9]+-\d+$/;
export const RELEASE_ACCESS = Object.freeze(['default', 'full-access']);
export const RELEASE_LIMITS = Object.freeze({ tasks: 200, maxLeads: 5 });
export const ACTION_LIMITS = Object.freeze({ perTicket: 1, total: 2, keep: 100, idempotencyMs: 10 * 60_000 });
export const STATES = Object.freeze(['running', 'done', 'refused', 'failed']);
/** The per-ticket key of an action that makes a new ticket: at most one create runs at a time. */
export const NEW_TICKET = 'new';
/** The per-ticket key of a settings request (console-settings-and-polish Decision 3): one at a time. */
export const SETTINGS_SLOT = 'settings';
/** The tiers and harnesses a settings request may name; Antigravity and Pi are never overridden. */
export const SETTINGS_TIERS = Object.freeze(['routine', 'standard', 'complex']);
export const SETTINGS_AGENTS = Object.freeze(['claude', 'codex']);
/** The per-ticket key of a move on the Roadmap's order of work (console-flow-and-graph Decision 6): one at a time. */
export const ROADMAP_SLOT = 'roadmap';
/** A move joins a step, or makes a new step before or after it; a change is named in kebab case. */
export const ROADMAP_PLACEMENTS = Object.freeze(['join', 'before', 'after']);
export const CHANGE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ROADMAP_LIMITS = Object.freeze({ changeChars: 120, stepMax: 10_000, versionMax: 2 ** 31 - 1 });
/** A queue write adopts a revision or moves a change to the top, or before or after an eligible peer. */
export const QUEUE_OPS = Object.freeze(['adopt', 'move']);
export const QUEUE_POSITIONS = Object.freeze(['top', 'before', 'after']);
/** The per-ticket key of an answer to a worker question (console-product-workspace §7): one at a time. */
export const ANSWER_SLOT = 'answer';
/** An answer is one of the question's options or the owner's own text, at most 4 KiB (console_decision.py). */
export const ANSWER_KINDS = Object.freeze(['option', 'free']);
export const ANSWER_LIMITS = Object.freeze({ textBytes: 4096, options: 4 });
export const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const INSTANCE_ID = /^[0-9a-f]{16}$/;
export const OBSERVATION_ID = /^[0-9a-f]{24}$/;
/**
 * A model name as nogg's tier_overrides rule takes it (or `table`): a letter or digit, then letters,
 * digits and `. _ : / @ + -`, at most 120 characters (scripts/lib/tier_overrides.py MODEL_NAME).
 */
export const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,119}$/;
export const EFFORT_NAME = /^[a-z]{1,20}$/;
export const TICKET_TYPES = Object.freeze(['feature', 'bug', 'task', 'chore', 'epic']);
export const FIELD_LIMITS = Object.freeze({ titleChars: 200, descriptionBytes: 8 * 1024, reasonBytes: 1024, noteBytes: 4096 });
/** The columns a ticket moves to, and the places an order names (console-board-actions Decision 4). */
export const MOVE_TARGETS = Object.freeze(['open', 'deferred', 'closed']);
export const POSITIONS = Object.freeze(['top', 'bottom', 'before', 'after']);
/** Codes of the client itself: the call did not reach a verdict, so the action failed. */
const CLIENT_FAILURES = new Set(['timeout', 'spawn_failed', 'bad_output', 'output_too_large', 'api_version_mismatch',
  'usage', 'exited', 'grant_unavailable', 'internal']);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/g;

/** The audit name of a browser session: a hash of its id, never the id itself. */
export function sessionHash(sessionId) {
  return createHash('sha256').update(`nogg-console-session\0${sessionId}`).digest('hex').slice(0, 16);
}

const isText = (limit) => (value) => typeof value === 'string' && value.length <= limit;
/** Format characters (bidi overrides and isolates, zero-width marks, the byte-order mark) hide or reorder text. */
const INVISIBLE = /\p{Cf}/u;
/** A note keeps line feeds and tabs; any other control character or line separator is refused. */
// eslint-disable-next-line no-control-regex
const NOTE_CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]/;

/**
 * Each action's body rule (console-board-actions Decision 2): whether `ticket` is required, and
 * which further keys it allows with a check each; `required` keys must be present. A key of
 * another action is refused. The limits here keep junk out of a grant; nogg's own checks of
 * the fields (`bad_field`) stay the rule, so a text that passes here can still be refused there.
 */
export const BODY_RULES = Object.freeze({
  'ticket.plan': { ticket: true, fields: {} },
  // A release names the reviewed scope its confirmation showed (console-product-workspace
  // TASK-NCW-022): the selected tasks, the Lead access profile and the cap; nogg checks them again.
  'ticket.release': {
    ticket: true,
    fields: {
      plan_commit: (v) => typeof v === 'string' && PLAN_COMMIT.test(v),
      tasks: (v) => Array.isArray(v) && v.length >= 1 && v.length <= RELEASE_LIMITS.tasks
        && v.every((task) => typeof task === 'string' && TASK_ID.test(task)) && new Set(v).size === v.length,
      access: (v) => RELEASE_ACCESS.includes(v),
      max_leads: (v) => Number.isInteger(v) && v >= 1 && v <= RELEASE_LIMITS.maxLeads,
    },
  },
  'ticket.create': {
    ticket: false,
    required: ['title'],
    fields: {
      // Characters are code points, as nogg counts them: an emoji is one.
      title: (v) => isText(FIELD_LIMITS.titleChars * 4)(v) && [...v.trim()].length >= 1 && [...v.trim()].length <= FIELD_LIMITS.titleChars
        && !INVISIBLE.test(v),
      description: (v) => typeof v === 'string' && Buffer.byteLength(v, 'utf8') <= FIELD_LIMITS.descriptionBytes && !INVISIBLE.test(v),
      type: (v) => TICKET_TYPES.includes(v),
      priority: (v) => Number.isInteger(v) && v >= 0 && v <= 4,
    },
  },
  'ticket.move': {
    ticket: true,
    required: ['to'],
    fields: {
      to: (v) => MOVE_TARGETS.includes(v),
      reason: (v) => typeof v === 'string' && Buffer.byteLength(v, 'utf8') <= FIELD_LIMITS.reasonBytes && !INVISIBLE.test(v),
    },
  },
  'ticket.order': {
    ticket: true,
    anyOf: ['position', 'priority'],
    fields: {
      position: (v) => POSITIONS.includes(v),
      other: (v) => typeof v === 'string' && TICKET_ID.test(v),
      priority: (v) => Number.isInteger(v) && v >= 0 && v <= 4,
    },
  },
  'ticket.accept': { ticket: true, fields: {} },
  // A send-back to the Leads carries no text: the rejection note is already on the ticket.
  'ticket.rework': { ticket: true, fields: {} },
  // A settings request names one tier and harness and a model, an effort or both (a value or
  // `table`); nogg's own tier_overrides rules (`bad_setting`) stay the rule.
  'ticket.settings': {
    ticket: false,
    slot: SETTINGS_SLOT,
    required: ['tier', 'agent'],
    anyOf: ['model', 'effort'],
    fields: {
      tier: (v) => SETTINGS_TIERS.includes(v),
      agent: (v) => SETTINGS_AGENTS.includes(v),
      model: (v) => typeof v === 'string' && MODEL_NAME.test(v),
      effort: (v) => typeof v === 'string' && EFFORT_NAME.test(v),
      start_lead: (v) => typeof v === 'boolean',
    },
  },
  // A move on the Roadmap's order of work names the change, the placement, the step and the plan
  // version the browser read; it carries no text. nogg checks the move against the Beads of that
  // moment (`must_not_run_in_parallel`, `would_run_before_prerequisite`, `plan_changed`).
  'ticket.roadmap': {
    ticket: false,
    slot: ROADMAP_SLOT,
    required: ['change', 'placement', 'step', 'version'],
    fields: {
      change: (v) => typeof v === 'string' && v.length <= ROADMAP_LIMITS.changeChars && CHANGE_NAME.test(v),
      placement: (v) => ROADMAP_PLACEMENTS.includes(v),
      step: (v) => Number.isInteger(v) && v >= 1 && v <= ROADMAP_LIMITS.stepMax,
      version: (v) => Number.isInteger(v) && v >= 0 && v <= ROADMAP_LIMITS.versionMax,
    },
  },
  // A queue write adopts the previewed roadmap revision or places one eligible change among the peers
  // of its adopted step; each names the queue version it was read at. It carries no text. nogg refuses
  // a stale version (`queue_changed`), a changed roadmap (`plan_changed`) and work that is not eligible.
  'ticket.queue': {
    ticket: false,
    slot: ROADMAP_SLOT,
    required: ['op', 'version'],
    fields: {
      op: (v) => QUEUE_OPS.includes(v),
      version: (v) => Number.isInteger(v) && v >= 0 && v <= ROADMAP_LIMITS.versionMax,
      roadmap_version: (v) => Number.isInteger(v) && v >= 0 && v <= ROADMAP_LIMITS.versionMax,
      change: (v) => typeof v === 'string' && v.length <= ROADMAP_LIMITS.changeChars && CHANGE_NAME.test(v),
      position: (v) => QUEUE_POSITIONS.includes(v),
      other: (v) => typeof v === 'string' && v.length <= ROADMAP_LIMITS.changeChars && CHANGE_NAME.test(v),
    },
  },
  // An automation write (TASK-NCW-027) sets the whole policy, pauses or resumes new automatic starts, or
  // enrols or withdraws one released ticket by the scope digest the owner saw; each names the automation
  // version it was read at. It shares the roadmap's slot: both write the one plan record.
  'ticket.automation': { ticket: false, slot: ROADMAP_SLOT, required: ['op', 'version'], fields: automationFields },
  // An answer to one current worker question names the whole target the owner confirmed: the session,
  // its launch, its Bead and the question. nogg checks every one again at send and refuses a stale one.
  'ticket.answer': {
    ticket: false,
    slot: ANSWER_SLOT,
    required: ['session', 'instance', 'bead', 'observation', 'kind'],
    anyOf: ['option', 'text'],
    fields: {
      session: (v) => typeof v === 'string' && SESSION_NAME.test(v),
      instance: (v) => typeof v === 'string' && INSTANCE_ID.test(v),
      bead: (v) => typeof v === 'string' && TICKET_ID.test(v),
      observation: (v) => typeof v === 'string' && OBSERVATION_ID.test(v),
      kind: (v) => ANSWER_KINDS.includes(v),
      option: (v) => Number.isInteger(v) && v >= 1 && v <= ANSWER_LIMITS.options,
      text: (v) => typeof v === 'string' && v.trim() !== '' && Buffer.byteLength(v, 'utf8') <= ANSWER_LIMITS.textBytes
        && !INVISIBLE.test(v) && !NOTE_CONTROL.test(v),
    },
  },
  // Same-task guidance and explicit stop share one action slot. The launch, Bead and task are
  // named in the owner's confirmation; stop also binds the exact worktree snapshot.
  'session.intervene': {
    ticket: false,
    required: ['action', 'session', 'instance', 'bead', 'task', 'confirmed'],
    fields: {
      action: (v) => ['steer', 'stop'].includes(v),
      session: (v) => typeof v === 'string' && SESSION_NAME.test(v),
      instance: (v) => typeof v === 'string' && INSTANCE_ID.test(v),
      bead: (v) => typeof v === 'string' && TICKET_ID.test(v),
      task: (v) => typeof v === 'string' && /^TASK-[A-Z0-9-]{1,40}$/.test(v),
      confirmed: (v) => v === true,
      text: (v) => typeof v === 'string' && v.trim() !== '' && Buffer.byteLength(v, 'utf8') <= 2048,
      worktree: (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v),
    },
  },
  'ticket.reject': {
    ticket: true,
    required: ['note'],
    fields: {
      note: (v) => typeof v === 'string' && v.trim() !== '' && Buffer.byteLength(v, 'utf8') <= FIELD_LIMITS.noteBytes
        && !INVISIBLE.test(v) && !NOTE_CONTROL.test(v),
      return_path: (v) => ['later', 'planner', 'leads'].includes(v),
    },
  },
});

/**
 * The fields of an action request, or a refusal. Only the keys of the action's body rule are
 * accepted; an action not in the table is unknown (404). The action name is required.
 * @param {Buffer | null} body
 * @param {string} name the action name from the path
 * @returns {{ok: true, ticket: string, key: string, planCommit: string | null, params: object}
 *         | {ok: false, status: number, code: string, message: string}}
 */
export function parseActionBody(body, name) {
  if (typeof name !== 'string' || !ACTION_NAME.test(name)) return bad('an action needs its name');
  const rule = Object.hasOwn(BODY_RULES, name) ? BODY_RULES[name] : null;
  if (!rule) return { ok: false, status: 404, code: 'unknown_action', message: 'there is no action of that name' };
  let doc;
  try {
    doc = JSON.parse(body ? body.toString('utf8') : '');
  } catch {
    return bad('an action takes a JSON object');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return bad('an action takes a JSON object');
  const allowed = ['idempotency_key', ...(rule.ticket ? ['ticket'] : []), ...Object.keys(rule.fields)];
  const extra = Object.keys(doc).filter((key) => !allowed.includes(key));
  if (extra.length) return bad(`${name} takes only ${allowed.join(', ')}`);
  if (typeof doc.idempotency_key !== 'string' || !IDEMPOTENCY_KEY.test(doc.idempotency_key)) {
    return bad('idempotency_key must be a lower-case UUID');
  }
  if (rule.ticket && (typeof doc.ticket !== 'string' || !TICKET_ID.test(doc.ticket))) return bad('ticket must be a ticket id');
  const missing = (rule.required ?? []).filter((key) => doc[key] === undefined || doc[key] === null);
  if (missing.length) return bad(`${name} needs ${missing.join(', ')}`);
  if (rule.anyOf && !rule.anyOf.some((key) => doc[key] !== undefined && doc[key] !== null)) {
    return bad(`${name} needs one of ${rule.anyOf.join(', ')}`);
  }
  const params = {};
  for (const [key, check] of Object.entries(rule.fields)) {
    const value = doc[key] ?? null;
    if (value === null) continue;
    if (!check(value)) return bad(`${key} breaks the limit of ${name}`);
    params[key] = value;
  }
  if (name === 'session.intervene'
      && ((params.action === 'steer' && (typeof params.text !== 'string' || params.worktree !== undefined))
        || (params.action === 'stop' && (typeof params.worktree !== 'string' || params.text !== undefined)))) {
    return bad('session.intervene needs only the fields for its confirmed action');
  }
  const { plan_commit: planCommit = null, ...rest } = params;
  const ticket = rule.ticket ? doc.ticket : name === 'session.intervene' ? params.bead : (rule.slot ?? NEW_TICKET);
  return { ok: true, ticket, key: doc.idempotency_key, planCommit, params: rest };
}

function bad(message) {
  return { ok: false, status: 400, code: 'bad_request', message };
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
 * Run one granted `nogg ticket <verb>`: write the grant (the act's fields in `params`), run
 * `nogg ticket <verb> <args> --grant <id>`, remove the grant if nogg left it.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 * @param {string} verb
 * @param {{ticket: string | null, planCommit?: string | null, params?: object | null, actionId: string,
 *          sessionHash: string}} grantFields
 * @param {string[]} args the command-line arguments before `--grant`
 */
export async function runGranted({ nogg, stateDir, now = Date.now }, verb, grantFields, args) {
  let grant;
  try {
    grant = writeGrant(stateDir, { action: `ticket.${verb}`, ...grantFields }, { now });
  } catch {
    return { state: 'failed', code: 'grant_unavailable', message: 'the Console could not write a grant' };
  }
  try {
    const data = await nogg.ticket(verb, [...args, '--grant', grant]);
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
    action.message = typeof outcome?.message === 'string' ? outcome.message.replace(CONTROL, ' ').slice(0, 500) : '';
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
