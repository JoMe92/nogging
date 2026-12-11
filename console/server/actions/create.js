// The `ticket.create` action (console-board-actions Decisions 2 and 3): the Product Owner creates
// a human ticket from the Board's "New ticket" form. The title, description, type and priority
// travel to nogg only inside the single-use grant, with the browser's idempotency key, so a
// repeated key creates nothing; the command line is `nogg ticket create --grant <id>` and holds
// no text. The action's per-ticket key is `new`, so at most one create runs at a time. It
// starts no process of its own.
import { runGranted } from '../actions.js';

/** The sentence of a finished create, from the data of `nogg ticket create`. */
export function createMessage(data) {
  const ticket = typeof data?.ticket === 'string' ? data.ticket : '';
  if (!ticket) return '';
  if (data.outcome === 'existing') return `${ticket} was already created by this request; nothing new was made`;
  return data.note === 'failed' ? `created ${ticket}, but its note did not reach Beads` : `created ${ticket}`;
}

/**
 * The handler of `ticket.create`.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 */
export function createHandler(deps) {
  return async ({ params, key, actionId, sessionHash }) => {
    const fields = {};
    for (const name of ['title', 'description', 'type', 'priority']) {
      if (params?.[name] !== undefined && params[name] !== null) fields[name] = params[name];
    }
    const outcome = await runGranted(deps, 'create',
      { ticket: null, params: { ...fields, key }, actionId, sessionHash }, []);
    if (outcome.state !== 'done') return outcome;
    const created = typeof outcome.result?.ticket === 'string' ? outcome.result.ticket : null;
    return { ...outcome, message: createMessage(outcome.result), created };
  };
}
