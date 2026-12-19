// The review part of a ticket's detail view (console-board-actions Decision 5), as a pure model:
// when "Accept" and "Reject" are offered, what their confirmations say, the reject note's byte
// counter and limits (the same as `nogg ticket reject`, which stays the rule), the review rounds
// as text, and how an action's progress reads. No DOM here; the view puts every string in as text.
import { plainText } from './ticket-format.js';
import { message as t } from './messages.js';
import { hasControl, hasFormat } from './hidden-chars.js';

export const NOTE_MAX_BYTES = 4096;
/** Accept shows at these stages; reject only at `review`. */
export const ACCEPT_STAGES = Object.freeze(['review', 'rejected']);
export const REJECT_STAGES = Object.freeze(['review']);
/** The one line under "Accept": a verdict is not the signed acceptance of the change. */
export const NOT_SIGNED = t('tkrev.notSigned');

const VERDICTS = Object.freeze({ accepted: t('tkrev.accepted'), rejected: t('tkrev.rejected') });
const BY = Object.freeze({ console: t('tkrev.byConsole'), operator: t('tkrev.byOperator') });
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

const asArray = (value) => (Array.isArray(value) ? value : []);
const bytes = (text) => new TextEncoder().encode(text).length;

/** The review rounds of a ticket answer as one line of text each, oldest first. */
export function roundLines(ticket) {
  return asArray(ticket?.review?.rounds).filter((round) => round && VERDICTS[round.verdict]).map((round, index) => {
    const number = Number.isInteger(round.round) ? round.round : index + 1;
    const parts = [t('tkrev.round', { number, verdict: VERDICTS[round.verdict] })];
    if (BY[round.by]) parts.push(BY[round.by]);
    if (typeof round.at === 'string' && round.at) parts.push(t('tkrev.at', { at: plainText(round.at, 40) }));
    let line = parts.join(' ');
    if (typeof round.plan_commit === 'string' && /^[0-9a-f]{7,64}$/.test(round.plan_commit)) {
      line += t('tkrev.planCommit', { commit: round.plan_commit.slice(0, 12) });
    }
    const rework = asArray(round.rework).filter((id) => typeof id === 'string' && ID.test(id));
    if (rework.length) line += t('tkrev.rework', { ids: rework.join(', ') });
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
  if (!text.trim()) problem = t('tkrev.noteNeeded');
  else if (size > NOTE_MAX_BYTES) problem = t(size - NOTE_MAX_BYTES === 1 ? 'tkrev.noteTooLongOne' : 'tkrev.noteTooLong', { max: NOTE_MAX_BYTES, over: size - NOTE_MAX_BYTES });
  else if (hasControl(text, { keepNewline: true, keepTab: true })) problem = t('tkrev.noteControl');
  else if (hasFormat(text)) problem = t('tkrev.noteInvisible');
  return { count: t('answer.counter', { bytes: size, max: NOTE_MAX_BYTES }), problem, ready: problem === '' };
}

const changeOf = (ticket) => (typeof ticket?.plan?.change === 'string' ? plainText(ticket.plan.change, 120) : '');

/** The confirmation of an accept: it closes the ticket alone and signs nothing. */
export function acceptConfirmation(ticket) {
  const id = plainText(String(ticket?.id ?? ''), 64);
  const change = changeOf(ticket);
  return {
    title: t('tkrev.acceptTitle', { id }),
    lines: [
      change ? t('tkrel.change', { change }) : null,
      t('tkrev.acceptCloses'),
      t('tkrev.acceptUntouched'),
      t('tkrev.acceptNotSigned', { change: change ? t('tkrev.changeNamed', { change }) : t('tkrev.theChange') }),
    ].filter(Boolean),
  };
}

/** The confirmation of a reject: the note goes on the ticket as data and the ticket stays open. */
export function rejectConfirmation(ticket, note) {
  const id = plainText(String(ticket?.id ?? ''), 64);
  const first = plainText(String(note ?? '').split('\n').find((line) => line.trim()) ?? '', 120);
  const change = changeOf(ticket);
  return {
    title: t('tkrev.rejectTitle', { id }),
    lines: [
      change ? t('tkrel.change', { change }) : null,
      t('tkrev.noteLine', { bytes: bytes(String(note ?? '')), first }),
      t('tkrev.rejectNote'),
      t('tkrev.rejectOpen'),
    ].filter(Boolean),
  };
}

/**
 * The request bodies of the review actions (TASK-CST-002): the ticket page and the Wartet review
 * card build them here, so both post the same thing. Accept takes no field; a reject takes only its
 * note (the server reads a missing return path as "decide later").
 */
export function acceptFields() {
  return {};
}

/** @param {string} note */
export function rejectFields(note) {
  return { note: String(note ?? '') };
}

/** The status line of a running or ended accept or reject. */
export function reviewProgress(action) {
  const a = action && typeof action === 'object' ? action : {};
  const message = typeof a.message === 'string' ? plainText(a.message, 500) : '';
  switch (a.state) {
    case 'running': return t('tkrev.running');
    case 'done': return message ? t('tkrel.doneWith', { message }) : t('tkrel.done');
    case 'refused': return t('tkrel.refused', { message: message || a.code || t('tkrev.refusedReason') });
    case 'failed': return t('tkrel.failed', { message: message || a.code || t('tkrel.failedReason') });
    case 'error': return t('tkrel.error', { message: message || a.code || t('tkrel.errorReason') });
    default: return '';
  }
}
