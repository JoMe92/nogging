// The body rules of the Console's named actions (console-board-actions Decision 2), split out of
// actions.js (architecture-improvements-39, TASK-AJS-001) without a change in behavior: the name,
// identifier and key patterns, the per-field limits, the slot names, `BODY_RULES` and
// `parseActionBody`. actions.js re-exports all of it, so callers keep importing from there.
// This module imports only the automation table, the hidden-character check and the shared JSON
// body rule (body-doc.js): no file system,
// no crypto, no process, and never actions.js.
import { automationFields } from './automation-rules.js';
import { hasHidden } from '../web/hidden-chars.js';
import { SESSION_NAME } from '../web/session-name.js';
import { bad, jsonObject } from './body-doc.js';
import { CHAT_TEXT_MAX_BYTES, COMMAND_PREFIX, textBytes } from '../web/chat-text-rules.js';

export const ACTION_NAME = /^[a-z]+(?:\.[a-z]+)+$/;
export const ACTION_ID = /^[0-9a-f]{32}$/;
export const IDEMPOTENCY_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
import { BEAD_ID as TICKET_ID } from '../web/bead-id.js';
export { TICKET_ID };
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
export { SESSION_NAME };
/** The slots of a Console-started Planner session's start and stop (console-chat-images-and-model-switch Decision 3). */
export const SESSION_START_SLOT = 'session-start';
export const SESSION_STOP_SLOT = 'session-stop';
/** The runtimes a Console-started Planner session may run on. */
export const SESSION_START_AGENTS = Object.freeze(['claude', 'codex', 'pi']);
/** A session row's `started_at`, the instance the owner saw. */
export const STARTED_AT = /^[0-9T:.+\-Z]{1,50}$/;
export const INSTANCE_ID = /^[0-9a-f]{16}$/;
/** The per-ticket key of an orchestrator model switch (console-chat-images-and-model-switch Decision 2). */
export const ORCHESTRATOR_SLOT = 'orchestrator';
/** The orchestrator model choices a switch may name: the runtime's default or a tier; never a model name. */
export const MODEL_CHOICES = Object.freeze(['default', 'routine', 'standard', 'complex']);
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

const isText = (limit) => (value) => typeof value === 'string' && value.length <= limit;
/** A note keeps line feeds and tabs; any other hidden character (console/web/hidden-chars.js) is refused. */
const NOTE_HIDDEN = (v) => hasHidden(v, { keepNewline: true, keepTab: true });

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
        && !hasHidden(v),
      // A description and a move reason keep line feeds and tabs, as nogg does (console_ticket_board.py).
      description: (v) => typeof v === 'string' && Buffer.byteLength(v, 'utf8') <= FIELD_LIMITS.descriptionBytes && !NOTE_HIDDEN(v),
      type: (v) => TICKET_TYPES.includes(v),
      priority: (v) => Number.isInteger(v) && v >= 0 && v <= 4,
    },
  },
  'ticket.move': {
    ticket: true,
    required: ['to'],
    fields: {
      to: (v) => MOVE_TARGETS.includes(v),
      reason: (v) => typeof v === 'string' && Buffer.byteLength(v, 'utf8') <= FIELD_LIMITS.reasonBytes && !NOTE_HIDDEN(v),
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
        && !NOTE_HIDDEN(v),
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
  // The PO's orchestrator model choice: a tier or `default`, and the explicit confirmation. nogg checks the
  // choice against the allowed tier rows of the orchestrator's agent and refuses anything else.
  'orchestrator.model': {
    ticket: false,
    slot: ORCHESTRATOR_SLOT,
    required: ['choice', 'confirmed'],
    fields: {
      choice: (v) => MODEL_CHOICES.includes(v),
      confirmed: (v) => v === true,
    },
  },
  // A new Planner session next to the orchestrator: the runtime, the tier and the first message. The
  // text travels to nogg on standard input only; the grant holds its length and digest.
  'session.start': {
    ticket: false,
    slot: SESSION_START_SLOT,
    required: ['agent', 'tier', 'text', 'confirmed'],
    fields: {
      agent: (v) => SESSION_START_AGENTS.includes(v),
      tier: (v) => SETTINGS_TIERS.includes(v),
      text: (v) => typeof v === 'string' && v.trim() !== '' && textBytes(v) <= CHAT_TEXT_MAX_BYTES
        && !NOTE_HIDDEN(v) && !COMMAND_PREFIX.test(v),
      confirmed: (v) => v === true,
    },
  },
  // Stop one Console-started session at the launch the owner saw; nogg keeps its worktree.
  'session.stop': {
    ticket: false,
    slot: SESSION_STOP_SLOT,
    required: ['session', 'instance', 'confirmed'],
    fields: {
      session: (v) => typeof v === 'string' && SESSION_NAME.test(v),
      instance: (v) => typeof v === 'string' && STARTED_AT.test(v),
      confirmed: (v) => v === true,
    },
  },
  'ticket.reject': {
    ticket: true,
    required: ['note'],
    fields: {
      note: (v) => typeof v === 'string' && v.trim() !== '' && Buffer.byteLength(v, 'utf8') <= FIELD_LIMITS.noteBytes
        && !NOTE_HIDDEN(v),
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
  const parsed = jsonObject(body, 'an action');
  if (!parsed.ok) return parsed;
  const { doc } = parsed;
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
