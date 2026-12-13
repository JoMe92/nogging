// The plan part of a ticket's detail view (console-tickets Decision 7), as a pure model: when
// "Hand to planner" is offered, what its confirmation says, how an action's progress reads, and
// the plan panel (planner sessions with live status, the linked change and its tasks), and
// whether a routine ticket needs no change at all. No DOM here, so the node tests run it
// directly; the view puts every string in as text.
import { isActive, stateText } from './format.js';
import { plainText, progressOf, taskLine } from './ticket-format.js';

/** The stages at which a human ticket can be handed to a planner. */
export const PLANNABLE_STAGES = Object.freeze(['none', 'planner-ended']);

/**
 * The ticket types worked directly, without an OpenSpec change: a bug, a chore, a task such as
 * preparing a release. A feature or an epic is the kind a planner turns into a change.
 */
export const ROUTINE_TYPES = Object.freeze(['bug', 'chore', 'task']);

const asArray = (value) => (Array.isArray(value) ? value : []);
const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

/**
 * True for a human ticket of a routine type that has no linked change and that no planner has
 * worked on: it needs no change, so the detail view says so instead of reading as unplanned.
 */
export function needsNoChange(ticket) {
  if (ticket?.kind !== 'ticket' || !ROUTINE_TYPES.includes(ticket.type)) return false;
  const plan = asObject(ticket.plan);
  return !(typeof plan.change === 'string' && plan.change) && asArray(plan.planners).length === 0;
}

/** True when the detail view offers "Hand to planner": an open human ticket at `none` or `planner-ended`. */
export function canHandToPlanner(ticket) {
  return ticket?.kind === 'ticket' && ticket.status !== 'closed' && PLANNABLE_STAGES.includes(ticket.stage);
}

/**
 * "claude (herdr) → codex": the routing order of `nogg api routing` for one role (`planning` or
 * `lead`), or the fallback; `noun` names who starts ("the planner", "each Lead").
 */
export function roleRoute(routing, role, noun) {
  if (!routing || typeof routing !== 'object') return `Routing order for ${role}: not known (the routing view did not answer).`;
  const file = asObject(routing.routing_file);
  const fallback = plainText(String(routing.default_harness ?? 'claude'), 40);
  const entries = file.status === 'present' ? asArray(asObject(routing.roles)[role]) : [];
  if (entries.length === 0) {
    return file.status === 'invalid'
      ? `Routing order for ${role}: the routing file is invalid, so the launch is refused until it is fixed.`
      : `Routing order for ${role}: none set, so ${noun} runs on ${fallback}.`;
  }
  const names = entries.map((entry) => {
    const e = asObject(entry);
    const agent = plainText(String(e.agent ?? '?'), 40);
    return e.backend ? `${agent} (${plainText(String(e.backend), 20)})` : agent;
  });
  return `Routing order for ${role}: ${names.join(' → ')}; the first one the usage gate admits starts.`;
}

/** The planning routing order of `nogg api routing`, or the fallback. */
export function planningRoute(routing) {
  return roleRoute(routing, 'planning', 'the planner');
}

/**
 * The access level line: `default` or `full-access`, from `console.planning_access`. A planner
 * acts on the ticket's text, so with full access the confirmation says plainly that whoever
 * wrote the ticket steers a session that runs without asking.
 */
export function accessLine(settings) {
  return asObject(settings).planning_access === 'full-access'
    ? 'Access: FULL ACCESS (the trusted profile, --full-access). The planner acts on the ticket\'s text without asking first: '
      + 'whoever wrote or edited this ticket can steer it. Confirm only if you trust everything in the ticket.'
    : 'Access: default (the restricted profile; the planner asks before running commands).';
}

/** The planning lock line: who holds it, and that nothing starts while it is held. */
export function lockLine(lock) {
  const l = asObject(lock);
  if (!l.held) return 'The planning lock is free.';
  const owner = typeof l.session === 'string' && l.session ? plainText(l.session, 120) : 'another session';
  return `The planning lock is held by ${owner}: nothing will start; try again once it is free.`;
}

/**
 * The confirmation of "Hand to planner" (Decision 4): the role, the routing order, the access
 * level and the planning lock holder. `board` is the answer of /api/v1/tickets (settings and
 * planning lock), `routing` the data of /api/v1/routing; either may be missing.
 */
export function planConfirmation(ticket, board, routing) {
  const id = plainText(String(ticket?.id ?? ''), 64);
  const title = plainText(String(ticket?.title ?? ''), 120);
  return {
    title: `Hand ${id} to a planner?`,
    lines: [
      title ? `Ticket: ${title}` : null,
      'Role: planner. It is told to read the ticket, plan it as an OpenSpec change and link the change to the ticket.',
      planningRoute(routing),
      accessLine(asObject(board).settings),
      lockLine(asObject(board).planning_lock),
    ].filter(Boolean),
  };
}

/** The status line of a running or ended plan action, from runAction's answer. */
export function planProgress(action) {
  const a = asObject(action);
  const message = typeof a.message === 'string' ? plainText(a.message, 500) : '';
  switch (a.state) {
    case 'cancelled': return '';
    case 'running': return 'Starting the planner… this can take a minute.';
    case 'done': return message ? `Done: ${message}.` : 'Done.';
    case 'refused': return `Refused: ${message || a.code || 'nogg refused the action'}.`;
    case 'failed': return `Failed: ${message || a.code || 'the action failed'}.`;
    case 'error': return `Not sent: ${message || a.code || 'the Console refused the action'}.`;
    default: return '';
  }
}

/**
 * The plan panel's model: planners with their live status, the linked change and its tasks, and
 * `routine` when the ticket needs no change (needsNoChange).
 */
export function planPanel(ticket) {
  const plan = asObject(ticket?.plan);
  const planners = asArray(plan.planners).map((p) => {
    const s = asObject(p);
    return {
      name: plainText(String(s.name ?? ''), 120),
      status: plainText(stateText(s), 80),
      live: isActive(s),
      started: typeof s.started_at === 'string' ? plainText(s.started_at, 40) : '',
      ended: typeof s.ended_at === 'string' ? plainText(s.ended_at, 40) : '',
    };
  });
  const change = typeof plan.change === 'string' && plan.change ? plainText(plan.change, 120) : '';
  const rawIntegration = asObject(plan.integration);
  const integrationStatus = ['integrated', 'missing_base', 'diverged', 'mapping_mismatch', 'planning', 'unavailable'].includes(rawIntegration.status)
    ? rawIntegration.status : 'unavailable';
  const integration = {
    status: integrationStatus,
    validation: (() => {
      const v = asObject(rawIntegration.validation);
      return { status: v.status === 'recorded' ? 'recorded' : 'not_recorded',
        evidence: typeof v.evidence === 'string' ? plainText(v.evidence, 240) : 'Validation evidence is not recorded.' };
    })(),
    baseRef: typeof rawIntegration.base_ref === 'string' ? plainText(rawIntegration.base_ref, 40) : 'origin/develop',
    baseCommit: typeof rawIntegration.base_commit === 'string' && /^[0-9a-f]{40,64}$/.test(rawIntegration.base_commit)
      ? rawIntegration.base_commit.slice(0, 12) : '',
    planCommit: typeof rawIntegration.plan_commit === 'string' && /^[0-9a-f]{40,64}$/.test(rawIntegration.plan_commit)
      ? rawIntegration.plan_commit.slice(0, 12) : '',
    next: typeof rawIntegration.next === 'string' ? plainText(rawIntegration.next, 400) : '',
    taskMapping: (() => {
      const m = asObject(rawIntegration.task_mapping);
      const ids = (key) => asArray(m[key]).filter((id) => typeof id === 'string' && /^TASK-[A-Z0-9]+-\d+$/.test(id)).slice(0, 100);
      return { status: ['matches', 'missing_base', 'mismatch', 'unavailable'].includes(m.status) ? m.status : 'unavailable',
        planned: ids('planned'), workerBase: ids('worker_base'), materialized: ids('materialized'),
        notMaterialized: ids('not_materialized'), missing: ids('missing'), unexpected: ids('unexpected') };
    })(),
    dependencyWiring: (() => {
      const d = asObject(rawIntegration.dependency_wiring);
      const edges = (key) => asArray(d[key]).filter((edge) => Array.isArray(edge) && edge.length === 2
        && edge.every((id) => typeof id === 'string' && /^TASK-[A-Z0-9]+-\d+$/.test(id))).slice(0, 100)
        .map((edge) => `${edge[0]} → ${edge[1]}`);
      return { status: d.status === 'matches' ? 'matches' : d.status === 'mismatch' ? 'mismatch' : 'unavailable',
        expected: edges('expected'), missing: edges('missing'), unexpected: edges('unexpected') };
    })(),
  };
  const rawBrief = asObject(plan.brief_comparison);
  const briefComparison = ['matches', 'mismatch', 'scope_review', 'unavailable'].includes(rawBrief.status)
    ? { status: rawBrief.status,
      previewDigest: typeof rawBrief.preview_digest === 'string' && /^[0-9a-f]{64}$/.test(rawBrief.preview_digest)
        ? rawBrief.preview_digest : '',
      approvedTasks: asArray(rawBrief.approved_tasks).filter((id) => typeof id === 'string' && /^TASK-[A-Z0-9]+-\d+$/.test(id)),
      planTasks: asArray(rawBrief.plan_tasks).filter((id) => typeof id === 'string' && /^TASK-[A-Z0-9]+-\d+$/.test(id)),
      missingTasks: asArray(rawBrief.missing_tasks).filter((id) => typeof id === 'string' && /^TASK-[A-Z0-9]+-\d+$/.test(id)),
      unexpectedTasks: asArray(rawBrief.unexpected_tasks).filter((id) => typeof id === 'string' && /^TASK-[A-Z0-9]+-\d+$/.test(id)),
      approvedScope: typeof rawBrief.approved_scope === 'string' ? plainText(rawBrief.approved_scope, 4000) : '',
      formalScope: typeof rawBrief.formal_scope === 'string' ? plainText(rawBrief.formal_scope, 4000) : '',
      scopeReviewRequired: rawBrief.scope_review_required === true,
      reason: typeof rawBrief.reason === 'string' ? plainText(rawBrief.reason, 80) : '' }
    : null;
  return {
    change,
    onDevelop: plan.on_develop === true,
    integration,
    briefComparison,
    planners,
    tasks: asArray(plan.tasks).map(taskLine),
    progress: 'tasks_total' in plan ? progressOf(plan) : null,
    offer: canHandToPlanner(ticket),
    routine: needsNoChange(ticket),
  };
}
