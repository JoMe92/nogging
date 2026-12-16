// The review part of a ticket's detail view (console-board-actions Decision 5), as a pure model:
// when "Accept" and "Reject" are offered, what their confirmations say, the reject note's byte
// counter and limits (the same as `nogg ticket reject`, which stays the rule), the review rounds
// as text, and how an action's progress reads. No DOM here; the view puts every string in as text.
import { plainText } from './ticket-format.js';

export const NOTE_MAX_BYTES = 4096;
/** Accept shows at these stages; reject only at `review`. */
export const ACCEPT_STAGES = Object.freeze(['review', 'rejected']);
export const REJECT_STAGES = Object.freeze(['review']);
/** The one line under "Accept": a verdict is not the signed acceptance of the change. */
export const NOT_SIGNED = "Accepting closes only this ticket. It does not sign the change's acceptance report; that stays your own signed commit.";

// eslint-disable-next-line no-control-regex
const NOTE_BAD = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]/;
const INVISIBLE = /\p{Cf}/u;
const VERDICTS = Object.freeze({ accepted: 'accepted', rejected: 'rejected' });
const BY = Object.freeze({ console: 'from the Console', operator: 'by the operator' });
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

const asArray = (value) => (Array.isArray(value) ? value : []);
const bytes = (text) => new TextEncoder().encode(text).length;

/** The review rounds of a ticket answer as one line of text each, oldest first. */
export function roundLines(ticket) {
  return asArray(ticket?.review?.rounds).filter((round) => round && VERDICTS[round.verdict]).map((round, index) => {
    const number = Number.isInteger(round.round) ? round.round : index + 1;
    const parts = [`Round ${number}: ${VERDICTS[round.verdict]}`];
    if (BY[round.by]) parts.push(BY[round.by]);
    if (typeof round.at === 'string' && round.at) parts.push(`at ${plainText(round.at, 40)}`);
    let line = parts.join(' ');
    if (typeof round.plan_commit === 'string' && /^[0-9a-f]{7,64}$/.test(round.plan_commit)) {
      line += `, plan commit ${round.plan_commit.slice(0, 12)}`;
    }
    const rework = asArray(round.rework).filter((id) => typeof id === 'string' && ID.test(id));
    if (rework.length) line += `; rework ${rework.join(', ')}`;
    return `${line}.`;
  });
}

/**
 * What the review panel offers: "Accept" at stage `review` or `rejected`, "Reject" at `review`,
 * on an open human ticket only; and the rounds so far. `shown` is false when there is nothing to
 * offer and nothing recorded, so the view leaves the panel out.
 */
export function reviewPanel(ticket) {
  const human = ticket?.kind === 'ticket' && ticket.status !== 'closed';
  const accept = human && ACCEPT_STAGES.includes(ticket.stage);
  const reject = human && REJECT_STAGES.includes(ticket.stage);
  const rounds = roundLines(ticket);
  return { shown: accept || reject || rounds.length > 0, accept, reject, rounds };
}

/**
 * The reject note's facts: its byte counter, the problem that keeps it from being sent, and
 * `ready` when there is none.
 * @param {string} note
 */
export function noteFacts(note) {
  const text = String(note ?? '');
  const size = bytes(text);
  let problem = '';
  if (!text.trim()) problem = 'A rejection needs a note.';
  else if (size > NOTE_MAX_BYTES) problem = `A note is at most ${NOTE_MAX_BYTES} bytes; remove ${size - NOTE_MAX_BYTES} ${size - NOTE_MAX_BYTES === 1 ? 'byte' : 'bytes'} before sending.`;
  else if (NOTE_BAD.test(text)) problem = 'Only line breaks and tabs are allowed as control characters.';
  else if (INVISIBLE.test(text)) problem = 'A note holds no invisible formatting character.';
  return { count: `${size} / ${NOTE_MAX_BYTES} bytes`, problem, ready: problem === '' };
}

const changeOf = (ticket) => (typeof ticket?.plan?.change === 'string' ? plainText(ticket.plan.change, 120) : '');

/** The confirmation of an accept: it closes the ticket alone and signs nothing. */
export function acceptConfirmation(ticket) {
  const id = plainText(String(ticket?.id ?? ''), 64);
  const change = changeOf(ticket);
  return {
    title: `Accept the result of ${id}?`,
    lines: [
      change ? `Change: ${change}` : null,
      'The ticket is closed with the reason "accepted" and a review record that names no person.',
      "The Beads of the change and the change itself are not touched.",
      `This does not sign the acceptance report of ${change ? `change ${change}` : 'the change'}: that stays your own signed commit.`,
    ].filter(Boolean),
  };
}

/** The confirmation of a reject: the note goes on the ticket as data and the ticket stays open. */
export function rejectConfirmation(ticket, note) {
  const id = plainText(String(ticket?.id ?? ''), 64);
  const first = plainText(String(note ?? '').split('\n').find((line) => line.trim()) ?? '', 120);
  const change = changeOf(ticket);
  return {
    title: `Reject the result of ${id}?`,
    lines: [
      change ? `Change: ${change}` : null,
      `Note (${bytes(String(note ?? ''))} bytes): ${first}`,
      'The note goes on the ticket, quoted as data from you, with a review record that names no person.',
      'The ticket stays open at stage "rejected"; you can still accept it later.',
    ].filter(Boolean),
  };
}

/** The status line of a running or ended accept or reject. */
export function reviewProgress(action) {
  const a = action && typeof action === 'object' ? action : {};
  const message = typeof a.message === 'string' ? plainText(a.message, 500) : '';
  switch (a.state) {
    case 'running': return 'Recording the verdict…';
    case 'done': return message ? `Done: ${message}.` : 'Done.';
    case 'refused': return `Refused: ${message || a.code || 'nogg refused the verdict'}.`;
    case 'failed': return `Failed: ${message || a.code || 'the action failed'}.`;
    case 'error': return `Not sent: ${message || a.code || 'the Console refused the action'}.`;
    default: return '';
  }
}
