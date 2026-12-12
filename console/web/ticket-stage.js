// A feature's way from the Board to its detail (console-product-workspace, TASK-NCW-004), as a
// pure model: the owner's stage in plain words, the stage timeline (which steps apply to a
// planned feature and which a routine ticket skips), the one primary action of the stage and
// the reason each other transition is unavailable, and the short texts that explain rank,
// execution priority and what moving a card does. No DOM here, so the node tests run it
// directly; the views put every string in as text. The rules are the ones nogg already
// enforces (the same stage lists the controls use): this file explains them and never widens
// what a control may do.
import { plainText, stageLabel } from './ticket-format.js';
import { canHandToPlanner, needsNoChange, ROUTINE_TYPES } from './ticket-plan.js';
import { releaseOffer } from './ticket-release.js';
import { reviewPanel } from './ticket-review.js';
import { sendBackOffer } from './ticket-sendback.js';

/** The steps of a planned feature, in order; a step is what the owner decides or waits for. */
export const STEPS = Object.freeze([
  Object.freeze({ id: 'request', label: 'Request' }),
  Object.freeze({ id: 'plan', label: 'Plan' }),
  Object.freeze({ id: 'approve', label: 'Approve plan' }),
  Object.freeze({ id: 'build', label: 'Development' }),
  Object.freeze({ id: 'accept', label: 'Accept result' }),
  Object.freeze({ id: 'done', label: 'Done' }),
]);

/** The steps a routine ticket goes through; the others are not needed. */
export const ROUTINE_STEPS = Object.freeze(['request', 'done']);

/** The owner's words per stage `nogg api tickets` derives, and the step each belongs to. */
export const OWNER_STAGES = Object.freeze({
  none: Object.freeze({ step: 'request', label: 'Waiting for a plan' }),
  planning: Object.freeze({ step: 'plan', label: 'Being planned' }),
  'planner-ended': Object.freeze({ step: 'plan', label: 'Planner ended, no plan yet' }),
  'plan-review': Object.freeze({ step: 'approve', label: 'Plan ready for approval' }),
  'in-work': Object.freeze({ step: 'build', label: 'In development' }),
  review: Object.freeze({ step: 'accept', label: 'Result ready to review' }),
  rejected: Object.freeze({ step: 'accept', label: 'Result sent back' }),
  done: Object.freeze({ step: 'done', label: 'Done' }),
});

/** What the Board's kind filter calls the two kinds of work: requests of people and technical tasks. */
export const TECHNICAL_FILTER = Object.freeze([
  Object.freeze({ value: 'ticket', label: 'Hide technical tasks' }),
  Object.freeze({ value: 'all', label: 'Show with requests' }),
  Object.freeze({ value: 'execution', label: 'Only technical tasks' }),
]);

/** Said once above the Board: what a card's place and the controls on it do, and do not do. */
export const BOARD_NOTES = Object.freeze({
  moving: 'Moving a card, putting it first or setting it aside changes this board only. It never starts a planner or a Lead.',
  rank: 'Order in a column is your rank: "Move to top", Up and Down. Priority (P0 to P4) is the execution priority that '
    + 'Beads and the Leads use. Rank does not change it, and priority does not change the order here.',
  routine: 'A routine ticket (a bug, chore or task) is worked directly: it has no plan, release or review step.',
  technical: 'Technical tasks are the execution Beads of a plan. They are hidden by default and have no controls here.',
});

/** True for a human ticket that is routine: a routine type, no change, and no planner has worked on it. */
export function isRoutine(ticket) {
  if (ticket?.kind !== 'ticket' || !ROUTINE_TYPES.includes(ticket.type)) return false;
  if (typeof ticket.change === 'string' && ticket.change) return false;
  if (ticket.plan) return needsNoChange(ticket);
  return ticket.stage === 'none' || ticket.stage === undefined || ticket.stage === null;
}

const isClosed = (ticket) => ticket?.status === 'closed';

/** The owner's stage of a human ticket: its words, its step and whether the ticket is closed. */
export function ownerStage(ticket) {
  if (ticket?.kind !== 'ticket') return { label: '', step: null, known: false };
  if (isClosed(ticket)) return { label: 'Done', step: 'done', known: true };
  const own = OWNER_STAGES[ticket.stage];
  if (own) return { label: isRoutine(ticket) && ticket.stage === 'none' ? 'Worked directly' : own.label, step: own.step, known: true };
  return { label: stageLabel(ticket.stage), step: null, known: false };
}

/**
 * The timeline of a ticket: every step with its state. `current` is where the ticket is, `past`
 * a step it has gone through, `later` one still to come and `skipped` a step a routine ticket
 * does not have. An unknown stage has no current step.
 * @returns {Array<{id: string, label: string, state: 'past'|'current'|'later'|'skipped', text: string}>}
 */
export function stageTimeline(ticket) {
  const routine = isRoutine(ticket);
  const here = ownerStage(ticket).step;
  const at = STEPS.findIndex((step) => step.id === here);
  return STEPS.map((step, index) => {
    if (routine && !ROUTINE_STEPS.includes(step.id)) return { ...step, state: 'skipped', text: `${step.label}: not needed` };
    const state = at < 0 ? 'later' : index < at ? 'past' : index === at ? 'current' : 'later';
    const word = { past: 'done', current: 'now', later: 'to come' }[state];
    return { ...step, state, text: `${step.label}: ${word}` };
  });
}

// What each transition is and the reason it is not offered at a stage. The reason names what
// has to happen first, never only "not allowed".
const WAIT = Object.freeze({
  none: 'There is no plan yet. Hand the ticket to a planner first.',
  'planner-ended': 'The planner ended without a plan. Hand the ticket to a planner again first.',
  planning: 'The planner is still writing the plan.',
  'plan-review': 'The plan is written but not released yet.',
  'in-work': 'The plan is released and the Leads are working.',
  review: 'The result is waiting for your verdict.',
  rejected: 'The result was rejected and waits to go back.',
});

function unavailableReason(id, ticket) {
  if (isClosed(ticket)) return 'The ticket is closed.';
  const stage = ticket?.stage;
  const known = WAIT[stage] ?? `The ticket is at stage ${plainText(String(stage ?? 'unknown'), 24)}.`;
  const routine = isRoutine(ticket);
  if (id === 'handoff') {
    if (stage === 'planning') return 'A planner is already working on it.';
    if (stage === 'plan-review') return 'A plan exists. Release it to start development.';
    if (stage === 'in-work') return 'The plan is released and the Leads are working.';
    if (stage === 'review' || stage === 'rejected') return 'Development has finished. Review the result instead.';
    return known;
  }
  if (id === 'release') {
    if (routine) return 'A routine ticket has no plan to release.';
    if (stage === 'in-work') return 'Every ready task already has a Lead, or none is ready yet.';
    if (stage === 'review' || stage === 'rejected') return 'The plan is released and its work has finished.';
    return known;
  }
  if (id === 'accept') {
    return routine ? 'A routine ticket has no result to review here.' : 'Nothing to accept until the work reaches review.';
  }
  if (stage === 'rejected') return 'The result is already rejected. Send it back or accept it.';
  return routine ? 'A routine ticket has no result to review here.' : 'Only a result in review can be rejected.';
}

/**
 * The transitions of a human ticket as the detail offers them, each with whether it is offered
 * now and, when it is not, why. The ids are the ones the sections of the page carry.
 * @returns {Array<{id: string, label: string, available: boolean, reason: string}>}
 */
export function transitions(ticket, liveState = null) {
  if (ticket?.kind !== 'ticket') return [];
  const review = reviewPanel(ticket);
  const offer = releaseOffer(ticket, liveState);
  const rows = [
    { id: 'handoff', label: 'Hand to planner', available: canHandToPlanner(ticket) },
    { id: 'release', label: offer ? offer.label : 'Release plan', available: offer !== null },
    { id: 'accept', label: 'Accept', available: review.accept },
    { id: 'reject', label: 'Reject', available: review.reject },
  ];
  return rows.map((row) => ({ ...row, reason: row.available ? '' : unavailableReason(row.id, ticket) }));
}

/**
 * What the owner does next: the one primary action (null when there is none), the words that
 * say so, and the transitions that are not offered with their reasons. A routine ticket never
 * has "Hand to planner" as its primary action.
 * @param {object} ticket
 * @param {object|null} [liveState] the live session stream, which tells a held ready task
 */
export function nextStep(ticket, liveState = null) {
  const stage = ownerStage(ticket);
  const all = transitions(ticket, liveState);
  const offered = (id) => all.find((row) => row.id === id && row.available);
  const routine = isRoutine(ticket);
  let primary = null;
  let summary;
  if (ticket?.kind !== 'ticket') {
    return { stage, routine: false, primary: null, summary: 'A technical task is worked by a Lead; nothing here starts it.', unavailable: [] };
  }
  if (isClosed(ticket)) {
    summary = 'Nothing to do: the ticket is closed.';
  } else if (ticket.stage === 'rejected' && sendBackOffer(ticket, liveState).leads) {
    primary = { id: 'sendback-leads', label: 'Back to Leads' };
    summary = 'Send the rejected result back to the Leads, or back to the planner if the plan itself is wrong. Accept stays possible.';
  } else if (offered('accept')) {
    primary = { id: 'accept', label: 'Accept' };
    summary = 'Read the result, then accept it or reject it with a note. Accepting closes the ticket and signs nothing.';
  } else if (offered('release')) {
    primary = { id: 'release', label: offered('release').label };
    summary = ticket.stage === 'plan-review'
      ? 'Read the plan, then release it. Only a release starts the Leads.'
      : 'Start the Leads for the tasks that are ready now.';
  } else if (offered('handoff') && !routine) {
    primary = { id: 'handoff', label: 'Hand to planner' };
    summary = 'Hand the ticket to a planner to turn it into a plan. Nothing is built before you approve the plan.';
  } else if (routine) {
    summary = 'Nothing to approve: this routine ticket is worked directly. Hand it to a planner only if it turns out to need a plan.';
  } else {
    summary = `Nothing for you to do now. ${WAIT[ticket.stage] ?? 'Wait for the next stage.'}`;
  }
  const unavailable = all.filter((row) => !row.available && (!primary || row.id !== primary.id))
    .map(({ label, reason }) => ({ label, reason }));
  return { stage, routine, primary, summary, unavailable };
}

/**
 * The card's line under the stage: the primary action in a few words, or what the ticket waits
 * for. The action itself is on the ticket page; a card only says where to find it.
 */
export function cardNext(ticket) {
  if (ticket?.kind !== 'ticket' || isClosed(ticket)) return '';
  const { primary, routine } = nextStep(ticket);
  if (primary) return `Next: ${primary.label} (on the ticket)`;
  return routine ? 'No plan needed' : 'Waiting, nothing to do now';
}
