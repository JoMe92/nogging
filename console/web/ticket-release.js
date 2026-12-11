// The release part of a ticket's detail view (console-tickets Decision 8), as a pure model: when
// "Release plan" or "Start next ready tasks (N)" is offered, what its confirmation says (the
// ready Beads, the room under the Lead cap, the Lead routing order, the access level and the plan
// commit), how an action's progress reads, and the progress panel: per Bead of the change its
// status, its Lead session and that session's live status, joined from the live session stream
// (live-state.js) so it moves without a reload. No DOM here; the view puts every string in as text.
import { plainText } from './ticket-format.js';
import { roleRoute } from './ticket-plan.js';

/** The stage at which a plan is released for the first time. */
export const RELEASE_STAGE = 'plan-review';
/** `console.max_leads` when the board did not say: the default of design Decision 8. */
export const DEFAULT_MAX_LEADS = 5;
const LIVE_STATES = Object.freeze(['starting', 'running', 'idle']);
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

const isLive = (entry) => LIVE_STATES.includes(asObject(entry).lifecycle_state);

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
        status: plainText(String(current.status ?? current.lifecycle_state ?? 'unknown'), 40),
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
  const ready = readyUnheld(ticket, liveState);
  if (ticket.stage === RELEASE_STAGE) return { label: 'Release plan', ready: ready.length, first: true };
  if (asObject(ticket.plan).release && ready.length > 0) {
    return { label: `Start next ready tasks (${ready.length})`, ready: ready.length, first: false };
  }
  return null;
}

/** The access level line for a Lead, from `console.lead_access`. */
export function leadAccessLine(settings) {
  return asObject(settings).lead_access === 'full-access'
    ? 'Access: FULL ACCESS (the trusted profile, --full-access): each Lead may commit, push its branch and open a pull request without asking.'
    : 'Access: default (the restricted profile): each Lead asks before running commands and cannot push, so no pull request opens by itself.';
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
export function releaseConfirmation(ticket, board, routing, liveState = null) {
  const id = plainText(String(ticket?.id ?? ''), 64);
  const plan = asObject(ticket?.plan);
  const change = typeof plan.change === 'string' ? plainText(plan.change, 120) : '';
  const planCommit = typeof plan.plan_commit === 'string' && /^[0-9a-f]{7,64}$/.test(plan.plan_commit) ? plan.plan_commit : null;
  const ready = readyUnheld(ticket, liveState);
  const { cap, running, room } = roomLeft(board);
  const starting = Math.min(ready.length, room);
  const waiting = ready.length - starting;
  const first = ticket?.stage === RELEASE_STAGE;
  const released = asObject(plan.release).plan_commit;
  const changed = !first && typeof released === 'string' && planCommit !== null && !planCommit.startsWith(released);
  return {
    title: first ? `Release the plan of ${id}?` : `Start the next ready tasks of ${id}?`,
    planCommit,
    starting,
    waiting,
    lines: [
      change ? `Change: ${change}` : null,
      planCommit ? `Plan commit: ${planCommit.slice(0, 12)}. If the plan changes before this runs, nothing starts.` : 'Plan commit: not known; read the ticket again.',
      changed ? `The plan changed since it was released at ${plainText(released, 64).slice(0, 12)}: confirming releases the new plan.` : null,
      `Ready Beads no Lead holds: ${ready.length}${ready.length ? ` (${ready.join(', ')})` : ''}.`,
      `Lead cap: ${cap}, running now: ${running}, room: ${room}.`,
      `${count(starting, 'Lead', 'Leads')} will start and ${count(waiting, 'Bead', 'Beads')} will wait.`,
      'Role: Lead, one per ready Bead, each told to implement its Bead and that it belongs to this ticket.',
      first ? null : 'A ready Bead whose earlier Lead session has ended counts as free: it gets a new Lead.',
      roleRoute(routing, 'lead', 'each Lead'),
      leadAccessLine(asObject(board).settings),
    ].filter(Boolean),
  };
}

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
      return `Refused: ${message || a.code || 'nogg refused the action'}.`;
    case 'failed': return `Failed: ${message || a.code || 'the action failed'}.`;
    case 'error': return `Not sent: ${message || a.code || 'the Console refused the action'}.`;
    default: return '';
  }
}
