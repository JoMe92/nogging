// The `ticket.order` action (console-board-actions Decisions 1 and 4): "Make next", up, down and
// the priority choice on a human ticket's card. The browser names the place it saw: "Make next"
// is `top`, up is `before` the ticket above, down is `after` the ticket below. The place and
// the priority travel inside the single-use grant; the command line is `nogg ticket order
// <ticket> --grant <id>`. "Make next" starts nothing: the next mark is only a mark. Once the act
// has ended, the board's refresher reads once. It starts no process of its own.
import { runGranted } from '../actions.js';
import { refreshOnce } from './move.js';

/** The sentence of a finished order, from the data of `nogg ticket order`. */
export function orderMessage(data) {
  const ticket = typeof data?.ticket === 'string' ? data.ticket : '';
  if (!ticket) return '';
  const ranks = data.ranks && typeof data.ranks === 'object' ? Object.keys(data.ranks).length : 0;
  const parts = [];
  if (ranks) parts.push(ranks > 1 ? `placed ${ticket} (${ranks} tickets renumbered)` : `placed ${ticket}`);
  if (Number.isInteger(data.priority)) parts.push(`${ranks ? 'priority' : `${ticket} priority`} set to P${data.priority}`);
  return parts.join('; ');
}

/**
 * The handler of `ticket.order`.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number, refreshBoard?: () => Promise<unknown>}} deps
 */
export function orderHandler(deps) {
  return async ({ ticket, params, actionId, sessionHash }) => {
    const fields = {};
    for (const name of ['position', 'other', 'priority']) {
      if (params?.[name] !== undefined && params[name] !== null) fields[name] = params[name];
    }
    const outcome = await runGranted(deps, 'order', { ticket, params: fields, actionId, sessionHash }, [ticket]);
    await refreshOnce(deps);
    if (outcome.state !== 'done') return outcome;
    return { ...outcome, message: orderMessage(outcome.result) };
  };
}
