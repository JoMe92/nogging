// The release part of a ticket's detail view (console-tickets Decision 8), as a pure model: when
// "Release plan" or "Start next ready tasks (N)" is offered, what its confirmation says (the
// ready Beads, the room under the Lead cap, the Lead routing order, the access level and the plan
// commit), how an action's progress reads, and the progress panel: per Bead of the change its
// status, its Lead session and that session's live status, joined from the live session stream
// (live-state.js) so it moves without a reload. No DOM here; the view puts every string in as text.
import { isActive, stateText } from './format.js';
import { plainText } from './ticket-format.js';
import { roleRoute } from './ticket-plan.js';

/** The stage at which a plan is released for the first time. */
export const RELEASE_STAGE = 'plan-review';
/** `console.max_leads` when the board did not say: the default of design Decision 8. */
export const DEFAULT_MAX_LEADS = 5;
const WORDS = Object.freeze(['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']);

const asArray = (value) => (Array.isArray(value) ? value : []);
const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const count = (n, one, many) => `${WORDS[n] ?? String(n)} ${n === 1 ? one : many}`;

/** Every live-stream session entry by name, from the state of live-state.js (or null). */
export function liveIndex(liveState) {
  const index = new Map();
  for (const list of Object.values(asObject(asObject(liveState).groups))) {
    for (const entry of asArray(list)) {
      if (entry && typeof entry.name === 'string') index.set(entry.name, entry);
    }
  }
  return index;
}

const isLive = (entry) => isActive(asObject(entry));

/**
 * The progress panel's rows: per Bead of the change its status, ready mark and Lead sessions.
 * A session the ticket answer named takes its status from the live stream when the stream knows
 * it; a Lead the stream shows for the Bead that the answer did not know yet is added.
 */
export function progressRows(ticket, liveState = null) {
  const index = liveIndex(liveState);
  return asArray(asObject(ticket?.progress).beads).map((raw) => {
    const bead = asObject(raw);
    const beadId = typeof bead.bead_id === 'string' ? bead.bead_id : '';
    const known = asArray(bead.sessions).filter((s) => s && typeof s.name === 'string');
    const named = new Set(known.map((s) => s.name));
    const extra = [...index.values()].filter((entry) => entry.role === 'lead' && entry.bead_id === beadId && !named.has(entry.name));
    const sessions = [...known, ...extra].map((s) => {
      const current = index.get(s.name) ?? s;
      return {
        name: plainText(String(s.name), 120),
        status: plainText(stateText(asObject(current)), 80),
        live: isLive(current),
      };
    });
    return {
      beadId: plainText(beadId, 80),
      taskId: typeof bead.task_id === 'string' ? plainText(bead.task_id, 80) : '',
      title: plainText(String(bead.title ?? ''), 300),
      status: /^[a-z_]+$/.test(String(bead.status)) ? bead.status : 'unknown',
      ready: bead.ready === true,
      sessions,
    };
  });
}

/**
 * The ready Beads of the change that no live Lead holds, in the answer's order. Only a Bead of a
 * mapped task counts, as `nogg ticket release` starts only those: a rework Bead (no task) gets its
 * Lead only through the "Back to Leads" control, never through a release.
 */
export function readyUnheld(ticket, liveState = null) {
  return progressRows(ticket, liveState)
    .filter((row) => row.taskId && row.ready && row.status !== 'closed' && !row.sessions.some((s) => s.live))
    .map((row) => row.beadId);
}

/**
 * The release control the detail view offers, or null: "Release plan" at `plan-review`, and
 * "Start next ready tasks (N)" once a release exists while N ready Beads no Lead holds remain.
 */
export function releaseOffer(ticket, liveState = null) {
  if (ticket?.kind !== 'ticket' || ticket.status === 'closed') return null;
  const integration = asObject(ticket.plan?.integration);
  if (ticket.plan && Object.hasOwn(ticket.plan, 'integration')
    && (integration.status !== 'integrated' || asObject(integration.task_mapping).status !== 'matches'
      || asObject(integration.dependency_wiring).status !== 'matches')) return null;
  const ready = readyUnheld(ticket, liveState);
  if (ticket.stage === RELEASE_STAGE) return { label: 'Release plan', ready: ready.length, first: true };
  if (asObject(ticket.plan).release && ready.length > 0) {
    return { label: `Start next ready tasks (${ready.length})`, ready: ready.length, first: false };
  }
  return null;
}

// Why the plan comparison is unavailable (workspace-delivery-trust Decision 2), by the stable
// reason codes of scripts/lib/console_ticket_compare.py, plus `not_reported` for an older server.
const UNAVAILABLE = Object.freeze({
  release_commit_unknown: 'the release record names no full commit',
  plan_commit_unknown: 'the current plan commit on develop is not known',
  missing_object: 'the released commit, or a file of it, is no longer in this repository\'s history',
  unsupported_entry: 'the change holds a symbolic link or a submodule, which is not compared',
  bad_path: 'a file name in the change cannot be compared safely',
  ambiguous_tasks: 'tasks.md does not parse cleanly (it repeats a task id or is not UTF-8)',
  limit: 'the change is too large, or Git too slow, to compare within the limits',
  git_failed: 'Git did not answer as expected',
  not_reported: 'this Console server sent no comparison (an older version)',
});
/** What the comparison never covers: shown with every comparison of a changed commit. */
export const COMPARISON_LIMIT = 'This compares the plan files only. It does not say whether the ready Beads, their '
  + 'dependencies, the Lead access or the routing changed: the lines below show those as they are now.';
const COMMIT = /^[0-9a-f]{7,64}$/;
const sameCommit = (a, b) => typeof a === 'string' && typeof b === 'string'
  && COMMIT.test(a) && COMMIT.test(b) && (a.startsWith(b) || b.startsWith(a));
const TASK = /^TASK-[A-Z0-9]+-\d+$/;
const short = (value) => plainText(String(value), 64).slice(0, 12);
const listed = (items, pattern, limit) => asArray(items).filter((item) => typeof item === 'string' && (!pattern || pattern.test(item)))
  .slice(0, limit).map((item) => plainText(item, 300));

/**
 * What changed between the released plan and the current plan commit, in plain words: null when
 * there was no release yet or both name the same commit. `status` is the answer's status
 * (`identical`, `progress_only`, `changed` or `unavailable`); an older answer without a
 * comparison reads as unavailable. `headline` says what changed, `next` what to do; neither
 * grants anything, and `nogg ticket release` still refuses a stale commit with `plan_changed`.
 */
export function planComparison(ticket) {
  const plan = asObject(ticket?.plan);
  const current = typeof plan.plan_commit === 'string' && COMMIT.test(plan.plan_commit) ? plan.plan_commit : null;
  const release = asObject(plan.release);
  const released = release.plan_commit;
  if (plan.release == null || ticket?.stage === RELEASE_STAGE) return null;
  const known = typeof released === 'string' && COMMIT.test(released);
  if (known && current !== null && current.startsWith(released)) return null;
  const raw = asObject(plan.comparison);
  const pairReported = typeof raw.plan_commit === 'string' || typeof raw.released_commit === 'string';
  if (pairReported && (!sameCommit(raw.plan_commit, current) || !sameCommit(raw.released_commit, released))) {
    return { status: 'unavailable', reason: 'commit_mismatch',
      headline: 'The plan comparison does not match the commits shown and is unavailable.',
      next: 'Treat it as a changed plan: read the plan on develop before you confirm the current commit.' };
  }
  const status = !pairReported || !['identical', 'progress_only', 'changed', 'unavailable'].includes(raw.status)
    ? 'unavailable' : raw.status;
  const reason = status === 'unavailable' ? (Object.hasOwn(UNAVAILABLE, raw.reason) ? raw.reason
    : !pairReported || raw.status === undefined ? 'not_reported' : null) : null;
  const since = known ? `since it was released at ${short(released)}` : 'since it was released';
  const now = current ? short(current) : 'the current commit';
  const paths = listed(raw.paths, null, 20);
  const more = raw.paths_truncated === true ? ' and more' : '';
  const ticked = listed(raw.ticked, TASK, 50);
  const unticked = listed(raw.unticked, TASK, 50);
  const marks = [ticked.length ? `ticked ${ticked.join(', ')}` : null, unticked.length ? `unticked ${unticked.join(', ')}` : null]
    .filter(Boolean).join('; ');
  switch (status) {
    case 'identical':
      return { status, headline: `The plan content is the same ${since}: commit ${now} changed nothing in the plan files.`,
        next: `Confirming records commit ${now} as the released plan.` };
    case 'progress_only':
      return { status, headline: `Progress update only: ${since}, commit ${now} changed only task checkboxes in tasks.md${marks ? ` (${marks})` : ''}.`,
        next: `No task text, acceptance check, dependency text or other file changed. Confirming records commit ${now} as the released plan.` };
    case 'changed':
      return { status, headline: `The plan changed ${since}${paths.length ? `: ${paths.join(', ')}${more}` : ''}.`,
        next: `Read the changed plan on develop before you confirm: confirming releases the new plan at ${now}.` };
    default:
      return { status, reason: reason ?? 'unknown',
        headline: `The plan commit changed ${since}, and what changed is not known: ${reason ? UNAVAILABLE[reason] : 'the reason is not known'}.`,
        next: `Treat it as a changed plan: read the plan on develop before you confirm the new plan at ${now}.` };
  }
}

/** The access level line for a Lead, from `console.lead_access`. */
export function leadAccessLine(settings) {
  return asObject(settings).lead_access === 'full-access'
    ? 'Access: FULL ACCESS (the trusted profile, --full-access): each Lead may commit, push its branch and open a pull request without asking.'
    : 'Access: default (the restricted profile): each Lead asks before running commands and cannot push, so no pull request opens by itself.';
}

/**
 * The tasks a release may cover (console-product-workspace TASK-NCW-022), from the ticket read's
 * `release_scope` preview, or from the progress rows of an older server. A closed task, or one
 * without its one Bead, cannot be selected. `selected` starts as the approved scope when one is
 * recorded for the current plan commit, otherwise every open task.
 */
export function scopeChoices(ticket, liveState = null) {
  const plan = asObject(ticket?.plan);
  const rows = progressRows(ticket, liveState);
  const preview = asArray(asObject(plan.release_scope).tasks);
  const source = preview.length ? preview.map((raw) => asObject(raw)).filter((row) => TASK.test(String(row.id)))
    .map((row) => ({ id: row.id, bead: typeof row.bead === 'string' ? row.bead : '', title: row.title ?? '',
      status: /^[a-z_]+$/.test(String(row.status)) ? row.status : 'unknown', ready: row.ready === true }))
    : rows.filter((row) => TASK.test(row.taskId))
      .map((row) => ({ id: row.taskId, bead: row.beadId, title: row.title, status: row.status, ready: row.ready }));
  const held = new Set(rows.filter((row) => row.sessions.some((s) => s.live)).map((row) => row.beadId));
  const recorded = asObject(asObject(plan.release).scope);
  const approved = sameCommit(recorded.plan_commit, plan.plan_commit) && Array.isArray(recorded.tasks)
    ? new Set(recorded.tasks) : null;
  return source.slice(0, 200).map((row) => {
    const selectable = Boolean(row.bead) && row.status !== 'closed' && row.status !== 'missing';
    return {
      id: plainText(row.id, 80), bead: plainText(row.bead, 80), title: plainText(String(row.title ?? ''), 300),
      status: row.status, ready: row.ready, held: held.has(row.bead), selectable,
      selected: selectable && (approved ? approved.has(row.id) : true),
    };
  });
}

/** The edges `[task, prerequisite]` of the plan whose task is selected and prerequisite is open and not. */
export function missingPrerequisites(ticket, selected) {
  const chosen = new Set(selected);
  const done = new Set(scopeChoices(ticket).filter((c) => c.status === 'closed').map((c) => c.id));
  return asArray(asObject(ticket?.plan?.release_scope).dependencies)
    .filter((edge) => Array.isArray(edge) && edge.length === 2 && edge.every((t) => typeof t === 'string' && TASK.test(t)))
    .filter(([task, need]) => chosen.has(task) && !chosen.has(need) && !done.has(need));
}

/** The approved scope's waves of tasks that may run at the same time, as one line. */
function groupsLine(ticket, selected) {
  const chosen = new Set(selected);
  const groups = asArray(asObject(ticket?.plan?.release_scope).groups)
    .map((group) => asArray(group).filter((task) => typeof task === 'string' && chosen.has(task)))
    .filter((group) => group.length);
  if (!groups.length) return 'Parallel groups: not reported; nogg orders the Leads by their dependencies.';
  return `Parallel groups: ${groups.map((group, i) => `${i + 1}) ${group.join(', ')}`).join('; ')}.`;
}

/** Room under the cap: `console.max_leads` minus the live Leads of the checkout, never below zero. */
export function roomLeft(board) {
  const b = asObject(board);
  const cap = Number.isInteger(asObject(b.settings).max_leads) ? b.settings.max_leads : DEFAULT_MAX_LEADS;
  const running = Number.isInteger(b.live_leads) && b.live_leads > 0 ? b.live_leads : 0;
  return { cap, running, room: Math.max(0, cap - running) };
}

/**
 * The confirmation of a release (Decision 4): the ready Beads and the room under the cap, the
 * Lead routing order, the access level and the plan commit. `board` is the answer of
 * /api/v1/tickets (settings, live Leads), `routing` the data of /api/v1/routing.
 * Returns the dialog and the plan commit the action is sent with.
 */
export function releaseConfirmation(ticket, board, routing, liveState = null, selected = null) {
  const id = plainText(String(ticket?.id ?? ''), 64);
  const plan = asObject(ticket?.plan);
  const change = typeof plan.change === 'string' ? plainText(plan.change, 120) : '';
  const planCommit = typeof plan.plan_commit === 'string' && /^[0-9a-f]{7,64}$/.test(plan.plan_commit) ? plan.plan_commit : null;
  // The reviewed scope (TASK-NCW-022): the selected open tasks, or the default selection.
  const choices = scopeChoices(ticket, liveState);
  const open = choices.filter((c) => c.selectable);
  const wanted = Array.isArray(selected) ? new Set(selected) : new Set(open.filter((c) => c.selected).map((c) => c.id));
  const tasks = open.filter((c) => wanted.has(c.id)).map((c) => c.id);
  const kept = open.filter((c) => !wanted.has(c.id)).map((c) => c.id);
  const inScope = new Set(open.filter((c) => wanted.has(c.id)).map((c) => c.bead));
  const ready = readyUnheld(ticket, liveState).filter((bead) => inScope.has(bead));
  const { cap, running, room } = roomLeft(board);
  const starting = Math.min(ready.length, room);
  const waiting = ready.length - starting;
  const first = ticket?.stage === RELEASE_STAGE;
  const comparison = first ? null : planComparison(ticket);
  const access = asObject(asObject(board).settings).lead_access === 'full-access' ? 'full-access' : 'default';
  const missing = missingPrerequisites(ticket, tasks);
  const cost = asObject(asObject(plan.release_scope).cost);
  return {
    title: first ? `Release the plan of ${id}?` : `Start the next ready tasks of ${id}?`,
    planCommit,
    starting,
    waiting,
    tasks,
    missing,
    // The scope travels in the action's body and from there only inside the single-use grant.
    fields: tasks.length ? { tasks, access, max_leads: cap } : {},
    lines: [
      change ? `Change: ${change}` : null,
      planCommit ? `Plan commit: ${planCommit.slice(0, 12)}. If the plan changes before this runs, nothing starts.` : 'Plan commit: not known; read the ticket again.',
      comparison ? comparison.headline : null,
      comparison ? comparison.next : null,
      comparison ? COMPARISON_LIMIT : null,
      tasks.length
        ? `Scope: ${count(tasks.length, 'task', 'tasks')} of ${open.length} open: ${tasks.join(', ')}.`
        : 'Scope: no task is selected, so nothing can be released.',
      kept.length ? `Kept in the backlog: ${kept.join(', ')}. They get no Lead until a later release names them.` : null,
      tasks.length ? groupsLine(ticket, tasks) : null,
      missing.length
        ? `Missing prerequisites: ${missing.map(([task, need]) => `${task} needs ${need}`).join(', ')}. nogg refuses this scope until they are selected.`
        : null,
      `Ready Beads no Lead holds: ${ready.length}${ready.length ? ` (${ready.join(', ')})` : ''}.`,
      `Lead cap: ${cap}, running now: ${running}, room: ${room}.`,
      `${count(starting, 'Lead', 'Leads')} will start and ${count(waiting, 'Bead', 'Beads')} will wait.`,
      starting ? `Likely starts now: ${ready.slice(0, starting).join(', ')}.` : null,
      `Cost: not known${cost.status === 'unavailable' && typeof cost.reason === 'string' ? ` (${plainText(cost.reason, 200)})` : ''}.`,
      'This approves only these tasks at this plan commit, with the access and cap shown. It enrolls nothing for automatic starts.',
      'Role: Lead, one per ready Bead, each told to implement its Bead and that it belongs to this ticket.',
      first ? null : 'A ready Bead whose earlier Lead session has ended counts as free: it gets a new Lead.',
      roleRoute(routing, 'lead', 'each Lead'),
      leadAccessLine(asObject(board).settings),
    ].filter(Boolean),
  };
}

/** What "Keep in backlog" says: nothing is written, released or started. */
export const BACKLOG_TEXT = 'Kept in the backlog: nothing was released and no Lead started. The plan stays ready for a later reviewed release.';

/** The status line of a running or ended release action, from runAction's answer. */
export function releaseProgress(action) {
  const a = asObject(action);
  const message = typeof a.message === 'string' ? plainText(a.message, 800) : '';
  switch (a.state) {
    case 'cancelled': return '';
    case 'running': return 'Starting Leads… each one can take a minute.';
    case 'done': return message ? `Done: ${message}.` : 'Done.';
    case 'refused':
      // A full cap can still have recorded a first release: nogg's message says so, and the
      // line leads with what did not happen.
      if (a.code === 'lead_cap_reached') return `No Lead started: ${message || 'the Lead cap is full'}.`;
      // Even a task tick after the dialog opened makes the confirmed commit stale: nothing was
      // recorded or started, and the page reads the ticket again for a new confirmation.
      if (a.code === 'scope_changed' || a.code === 'scope_incomplete' || a.code === 'scope_required') {
        return `Nothing was released or started: ${message || 'the reviewed scope no longer holds'}. The ticket is read again: review the scope and confirm again.`;
      }
      if (a.code === 'plan_changed') {
        return 'Nothing was released or started: the plan commit changed after this confirmation was read '
          + '(a task tick is enough). The ticket is read again: check the new plan commit and confirm again.';
      }
      return `Refused: ${message || a.code || 'nogg refused the action'}.`;
    case 'failed': return `Failed: ${message || a.code || 'the action failed'}.`;
    case 'error': return `Not sent: ${message || a.code || 'the Console refused the action'}.`;
    default: return '';
  }
}
