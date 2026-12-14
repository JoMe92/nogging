// The board's card controls (console-board-actions Decisions 1 and 4), as a pure model: which
// controls a card offers for its kind, column and stage, the request each sends, the drop flow
// that asks for a reason and a confirmation first, and how an act's progress reads. No DOM
// here, so the node tests run it directly. nogg stays the rule: a control shown here can still
// be refused there (`transition_not_allowed`, `bad_position`, `unchanged`).
import { runAction } from './actions.js';
import { plainText } from './ticket-format.js';
import { message } from './messages.js';

/** The stages at which "Later" and "Drop" show, as the allow-list of Decision 1 has them. */
export const LATER_STAGES = Object.freeze(['none', 'planner-ended', 'plan-review', 'review']);
export const DROP_STAGES = Object.freeze(['none', 'planner-ended']);
export const REASON_MAX_BYTES = 1024;

const bytes = (text) => new TextEncoder().encode(text).length;
// eslint-disable-next-line no-control-regex
const REASON_BAD = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]/;
const INVISIBLE = /\p{Cf}/u;

const move = (id, label, to, extra = {}) => ({ id, label, name: 'ticket.move', fields: { to }, ...extra });
const order = (id, label, fields, extra = {}) => ({ id, label, name: 'ticket.order', fields, ...extra });

/**
 * The controls of one card, in the order the card shows them. An execution Bead has none, nor
 * has a ticket that is in progress or blocked: those columns belong to claims and agents.
 * Up and down name the neighbour the Product Owner sees: the human ticket just above or below
 * in the column as shown.
 * @param {object} ticket an entry of `nogg api tickets`
 * @param {object[]} column the tickets of its column as the board shows them
 * @returns {Array<{id: string, label: string, name: string, fields: object, title?: string, drop?: boolean}>}
 */
export function cardControls(ticket, column = []) {
  if (!ticket || ticket.kind !== 'ticket') return [];
  if (ticket.status === 'closed') return ticket.change ? [] : [move('reopen', message('board.action.reopen'), 'open')];
  if (ticket.status !== 'open' && ticket.status !== 'deferred') return [];
  const humans = (Array.isArray(column) ? column : []).filter((item) => item?.kind === 'ticket');
  const at = humans.findIndex((item) => item.id === ticket.id);
  const above = at > 0 ? humans[at - 1] : null;
  const below = at >= 0 && at < humans.length - 1 ? humans[at + 1] : null;
  const controls = [];
  if (ticket.status === 'open' && ticket.next !== true) controls.push(order('next', message('board.action.top'), { position: 'top' }, { title: message('board.action.topTitle') }));
  if (above) controls.push(order('up', message('board.action.up'), { position: 'before', other: above.id }, { title: message('board.action.above', { id: above.id }) }));
  if (below) controls.push(order('down', message('board.action.down'), { position: 'after', other: below.id }, { title: message('board.action.below', { id: below.id }) }));
  if (ticket.status === 'open' && LATER_STAGES.includes(ticket.stage)) controls.push(move('later', message('board.action.later'), 'deferred'));
  if (ticket.status === 'deferred') controls.push(move('back', message('board.action.back'), 'open'));
  if (DROP_STAGES.includes(ticket.stage)) controls.push(move('drop', message('board.action.drop'), 'closed', { drop: true }));
  return controls;
}

/** True when a card offers the priority choice: the columns that can be ordered. */
export function offersPriority(ticket) {
  return ticket?.kind === 'ticket' && (ticket.status === 'open' || ticket.status === 'deferred');
}

/** The order request of a priority choice; null when it is not a priority or not a change. */
export function priorityControl(ticket, value) {
  const priority = Number(value);
  if (!Number.isInteger(priority) || priority < 0 || priority > 4 || priority === ticket?.priority) return null;
  return order('priority', message('board.action.priority', { priority }), { priority });
}

/** What is wrong with a drop's reason, or '' when it may be sent (nogg checks it again). */
export function reasonProblem(reason) {
  const text = typeof reason === 'string' ? reason : '';
  if (!text.trim()) return message('board.dropReasonNeeded');
  if (bytes(text) > REASON_MAX_BYTES) return message('board.dropReasonBytes', { bytes: REASON_MAX_BYTES });
  if (REASON_BAD.test(text) || INVISIBLE.test(text)) return message('board.dropReasonChars');
  return '';
}

/**
 * Run one control. A drop asks for the reason, then for a confirmation, and sends nothing when
 * either is cancelled; every other control runs on one press. Each press has a fresh
 * idempotency key (runAction makes one).
 * @param {object} ticket
 * @param {{name: string, fields: object, drop?: boolean}} control
 * @param {import('./actions.js').ActionDeps & {prompt: (text: string) => string | null}} deps
 */
export async function runControl(ticket, control, deps) {
  if (!control.drop) {
    return runAction({ name: control.name, ticket: ticket.id, fields: control.fields, confirm: false }, deps);
  }
  const reason = deps.prompt(message('board.dropPrompt', { id: ticket.id }));
  if (reason === null || reason === undefined) return { state: 'cancelled' };
  const problem = reasonProblem(reason);
  if (problem) return { state: 'error', code: 'bad_field', message: problem };
  return runAction({
    name: control.name, ticket: ticket.id, fields: { ...control.fields, reason }, confirm: true,
    ask: message('board.dropConfirmAsk'),
    title: message('board.dropConfirmTitle', { id: ticket.id }),
    lines: [plainText(String(ticket.title ?? ''), 200), message('board.dropConfirmReason', { reason: plainText(reason, 300) }),
      message('board.dropConfirmClosed')],
  }, deps);
}

/** How an act on a card reads while it runs and once it ended. */
export function controlProgress(action) {
  if (!action || action.state === 'cancelled') return '';
  if (action.state === 'running') return message('board.working');
  if (action.state === 'done') return action.message || message('board.done');
  if (action.code === 'unchanged') return message('board.unchanged');
  const actionMessage = typeof action.message === 'string' && action.message ? action.message : `refused (${action.code ?? 'unknown'})`;
  return action.state === 'failed' ? `${message('board.actionFailed')}: ${actionMessage}` : actionMessage;
}
