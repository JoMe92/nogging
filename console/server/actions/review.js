// The `ticket.accept` and `ticket.reject` actions (console-board-actions Decision 5): the Product
// Owner judges a ticket's result from its detail view. Accept runs `nogg ticket accept <ticket>
// --grant <id>`; reject carries its note only inside the single-use grant, so the command line is
// `nogg ticket reject <ticket> --grant <id>` and holds no text; the action's idempotency key
// travels with the note, so a retried reject writes its note once. A verdict is recorded without a
// name and never signs a change's acceptance report. Neither starts a process of its own.
import { runGranted } from '../actions.js';

/** The sentence of a finished accept or reject, from the data of `nogg ticket accept|reject`. */
export function reviewMessage(data) {
  const ticket = typeof data?.ticket === 'string' ? data.ticket : '';
  if (!ticket) return '';
  if (data.outcome === 'accepted') return `accepted the result of ${ticket}; the ticket is closed and nothing was signed`;
  if (data.outcome === 'rejected') {
    const round = Number.isInteger(data.round) ? ` (round ${data.round})` : '';
    return `rejected the result of ${ticket}${round}; the note is on the ticket and it stays open`;
  }
  return '';
}

/**
 * The handler of `ticket.accept` or `ticket.reject`.
 * @param {'accept' | 'reject'} verb
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 */
export function reviewHandler(verb, deps) {
  return async ({ ticket, params, key, actionId, sessionHash }) => {
    // A reject's grant also carries the action's idempotency key: nogg stores it with the round,
    // so a retry with the same key writes the note once and records no second round.
    const granted = verb === 'reject' ? { note: params?.note, key, return_path: params?.return_path ?? 'later' } : {};
    const outcome = await runGranted(deps, verb, { ticket, params: granted, actionId, sessionHash }, [ticket]);
    if (outcome.state !== 'done') return outcome;
    return { ...outcome, message: reviewMessage(outcome.result) };
  };
}
