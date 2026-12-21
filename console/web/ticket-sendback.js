// The send-back part of a ticket's detail view (console-board-actions Decision 6), as a pure model:
// where a rejected result goes (back to the planner, back to the Leads, or decide later), what the
// chosen send-back's confirmation says (role, routing order, access level, and the planning lock
// holder or the room under the Lead cap), the reject-then-send-back chain, and which rows of the
// progress panel are rework Beads. No DOM here; the view puts every string in as text.
//
// The chain asks once, then posts `ticket.reject` and, only once that is done, the chosen send-back
// (`ticket.plan` for a revision planner, `ticket.rework` for the Leads): two actions with two audit
// records. A reject that does not end `done` sends nothing back.
import { plainText } from './ticket-format.js';
import { accessLine, lockLine, planningRoute, roleRoute } from './ticket-plan.js';
import { leadAccessLine, progressRows, roomLeft } from './ticket-release.js';
import { rejectConfirmation, reviewProgress } from './ticket-review.js';
import { confirmationText } from './actions.js';
import { createKeys } from './ticket-create.js';
import { message as t } from './messages.js';
import { BEAD_ID as ID } from './bead-id.js';

/** The stage at which the send-back controls stay on the ticket. */
export const SENDBACK_STAGE = 'rejected';
/** The reject dialog's choices, in the order shown; `later` sends nothing back. */
export const DESTINATIONS = Object.freeze([
  Object.freeze({ value: 'planner', label: t('sendBack.planner'), toward: t('sendBack.towardPlanner'), action: 'ticket.plan' }),
  Object.freeze({ value: 'leads', label: t('sendBack.leads'), toward: t('sendBack.towardLeads'), action: 'ticket.rework' }),
  Object.freeze({ value: 'later', label: t('sendBack.later'), toward: '', action: null }),
]);

const asArray = (value) => (Array.isArray(value) ? value : []);
const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const destinationOf = (value) => DESTINATIONS.find((entry) => entry.value === value) ?? DESTINATIONS[2];

/** True when the view offers "Back to planner" and "Back to Leads": an open human ticket at `rejected`. */
export function canSendBack(ticket) {
  return ticket?.kind === 'ticket' && ticket.status !== 'closed' && ticket.stage === SENDBACK_STAGE;
}

/**
 * The latest rejection round's rework Bead while it waits for a Lead: open, in the progress panel,
 * and no live Lead on it (a full cap or a usage denial kept it). Its id and title, or null. The
 * ticket is then `in-work`, and "Back to Leads" stays so the next press starts its Lead.
 */
export function pendingRework(ticket, liveState = null) {
  if (ticket?.kind !== 'ticket' || ticket.status === 'closed') return null;
  const rounds = asArray(asObject(ticket.review).rounds);
  const latest = asObject(rounds.at(-1));
  if (latest.verdict !== 'rejected') return null;
  const ids = asArray(latest.rework).filter((id) => typeof id === 'string' && ID.test(id));
  if (!ids.length) return null;
  const row = progressRows(ticket, liveState).find((entry) => entry.beadId === ids.at(-1));
  if (!row || row.status === 'closed' || row.sessions.some((s) => s.live)) return null;
  return { id: row.beadId, title: row.title };
}

/** What the review section offers: "Back to planner" at `rejected`; "Back to Leads" also while a rework waits. */
export function sendBackOffer(ticket, liveState = null) {
  const planner = canSendBack(ticket);
  const rework = pendingRework(ticket, liveState);
  return { planner, leads: planner || rework !== null, rework };
}

/** The rework Beads the ticket's review rounds name, as a set of ids. */
export function reworkIds(ticket) {
  const ids = new Set();
  for (const round of asArray(asObject(ticket?.review).rounds)) {
    for (const id of asArray(asObject(round).rework)) if (typeof id === 'string' && ID.test(id)) ids.add(id);
  }
  return ids;
}

/**
 * The idempotency keys of the send-backs. A press of one send-back (its ticket, destination and
 * rejection round) keeps its key until that action reaches a verdict (`done` or `refused`), so a
 * repeated or retried post (a double press, a lost answer, a `failed` call) is the same action to
 * the Console and starts nothing twice. After a verdict the next press is a new act with a new key:
 * a rework refused for a full cap runs again once a Lead has ended.
 * @param {() => string} randomUUID
 */
export function createSendBackKeys(randomUUID) {
  const keys = createKeys(randomUUID);
  return {
    keyFor(ticket, destination) {
      const rounds = asArray(asObject(ticket?.review).rounds);
      return keys.keyFor({ ticket: String(ticket?.id ?? ''), destination, round: rounds.length });
    },
    ended(action) {
      if (action?.state === 'done' || action?.state === 'refused') keys.done();
    },
  };
}

/**
 * The confirmation lines of one send-back. `board` is the answer of /api/v1/tickets (settings,
 * planning lock, live Leads), `routing` the data of /api/v1/routing; either may be missing.
 */
export function sendBackLines(destination, ticket, board, routing, liveState = null) {
  const change = typeof ticket?.plan?.change === 'string' ? plainText(ticket.plan.change, 120) : t('sendBack.linkedChange');
  const settings = asObject(asObject(board).settings);
  if (destination === 'planner') {
    return [
      t('sendBack.thenPlanner', { change }),
      planningRoute(routing),
      accessLine(settings),
      lockLine(asObject(board).planning_lock),
    ];
  }
  if (destination === 'leads') {
    const { cap, running, room } = roomLeft(board);
    const waiting = pendingRework(ticket, liveState);
    return [
      waiting
        ? t('sendBack.thenLeadsWaiting', { id: waiting.id, title: plainText(waiting.title, 120) })
        : t('sendBack.thenLeads'),
      roleRoute(routing, 'lead', t('sendBack.theLead')),
      leadAccessLine(settings),
      room > 0
        ? t('sendBack.room', { cap, running, room })
        : t('sendBack.noRoom', { cap, running }),
    ];
  }
  return [t('sendBack.thenLater')];
}

/** The confirmation of a reject with its chosen send-back: one dialog for both actions. */
export function rejectSendBackConfirmation(ticket, note, destination, board, routing) {
  const reject = rejectConfirmation(ticket, note);
  const chosen = destinationOf(destination);
  const id = plainText(String(ticket?.id ?? ''), 64);
  return {
    title: chosen.action ? t('sendBack.rejectTitle', { id, toward: chosen.toward }) : reject.title,
    lines: [...reject.lines, ...sendBackLines(chosen.value, ticket, board, routing)],
  };
}

/** The confirmation of "Back to planner" or "Back to Leads" at stage `rejected`, and its action. */
export function sendBackConfirmation(destination, ticket, board, routing, liveState = null) {
  const chosen = destinationOf(destination);
  const id = plainText(String(ticket?.id ?? ''), 64);
  return {
    name: chosen.action,
    title: t('sendBack.sendTitle', { id, toward: chosen.toward }),
    lines: sendBackLines(chosen.value, ticket, board, routing, liveState),
  };
}

/**
 * Ask once, then post the reject and, only once it is done, the chosen send-back. `key` is the
 * reject's idempotency key and `sendBackKey()` makes the send-back's, asked only once the reject is
 * done (the review round it belongs to then exists).
 * @param {{ticket: string, note: string, destination: string, key?: string | null,
 *          sendBackKey?: () => string | null, confirmation: {title: string, lines: string[], locale?: string}}} request
 * @param {import('./actions.js').ActionDeps} deps
 * @param {Function} run runAction
 * @param {(step: 'reject' | 'sendBack', action: object) => void} [progress]
 * @returns {Promise<{reject: object, sendBack: object | null}>}
 */
export async function rejectThenSendBack({ ticket, note, destination, key = null, sendBackKey = () => null, confirmation }, deps, run,
  progress = () => {}) {
  if (!deps.confirm(confirmationText(confirmation.title, confirmation.lines, undefined, confirmation.locale))) {
    return { reject: { state: 'cancelled' }, sendBack: null };
  }
  const step = (name) => ({ ...deps, onProgress: (action) => progress(name, action) });
  const reject = await run({ name: 'ticket.reject', ticket, fields: { note, return_path: destinationOf(destination).value }, key, confirm: false }, step('reject'));
  const chosen = destinationOf(destination);
  if (reject.state !== 'done' || !chosen.action) return { reject, sendBack: null };
  const sendBack = await run({ name: chosen.action, ticket, key: sendBackKey(), confirm: false }, step('sendBack'));
  return { reject, sendBack };
}

/**
 * The ticket page's reject (console-simplify-stage-2): the note and one button are the decision, so
 * it posts one `ticket.reject` at once with no browser dialog. The send-backs keep theirs.
 * @param {{ticket: string, note: string, key?: string | null}} request
 * @param {import('./actions.js').ActionDeps} deps
 * @param {Function} run runAction
 * @param {(action: object) => void} [progress]
 */
export async function rejectNow({ ticket, note, key = null }, deps, run, progress = () => {}) {
  return run({ name: 'ticket.reject', ticket, fields: { note, return_path: 'later' }, key, confirm: false },
    { ...deps, onProgress: progress });
}

/** The status line of a running or ended send-back action. */
export function sendBackProgress(action) {
  const a = asObject(action);
  const message = typeof a.message === 'string' ? plainText(a.message, 500) : '';
  switch (a.state) {
    case 'running': return t('sendBack.running');
    case 'done': return message ? t('sendBack.doneWith', { message }) : t('sendBack.done');
    case 'refused':
      if (a.code === 'lead_cap_reached') return t('sendBack.noLead', { reason: message || t('sendBack.capFull') });
      return t('sendBack.refused', { reason: message || a.code || t('sendBack.refusedDefault') });
    case 'failed': return t('sendBack.failed', { reason: message || a.code || t('sendBack.failedDefault') });
    case 'error': return t('sendBack.error', { reason: message || a.code || t('sendBack.errorDefault') });
    default: return '';
  }
}

/** The status line of the whole chain: the verdict, then the send-back if one ran. */
export function chainProgress({ reject, sendBack }) {
  return [reviewProgress(reject), sendBack ? sendBackProgress(sendBack) : ''].filter(Boolean).join(' ');
}
