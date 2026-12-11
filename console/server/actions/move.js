// The `ticket.move` action (console-board-actions Decisions 1 and 4): "Later", "Back to open",
// "Drop" and "Reopen" on a human ticket's card. The target and a drop's reason travel to nogg
// only inside the single-use grant; the command line is `nogg ticket move <ticket> --grant <id>`
// and holds no text. nogg checks the allow-list against the ticket's derived stage. Once the
// act has ended, the board's refresher reads once, so the browser's next read shows the move.
// It starts no process of its own.
import { runGranted } from '../actions.js';

const MOVED = Object.freeze({ deferred: 'set aside for later', open: 'moved back to open', closed: 'dropped' });

/** The sentence of a finished move, from the data of `nogg ticket move`. */
export function moveMessage(data) {
  const ticket = typeof data?.ticket === 'string' ? data.ticket : '';
  const words = data?.from === 'closed' && data?.to === 'open' ? 'reopened' : MOVED[data?.to];
  if (!ticket || !words) return '';
  return data.note === 'failed' ? `${ticket} ${words}, but its note did not reach Beads` : `${ticket} ${words}`;
}

/**
 * The handler of `ticket.move`.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number, refreshBoard?: () => Promise<unknown>}} deps
 */
export function moveHandler(deps) {
  return async ({ ticket, params, actionId, sessionHash }) => {
    const fields = { to: params?.to };
    if (typeof params?.reason === 'string') fields.reason = params.reason;
    const outcome = await runGranted(deps, 'move', { ticket, params: fields, actionId, sessionHash }, [ticket]);
    await refreshOnce(deps);
    if (outcome.state !== 'done') return outcome;
    return { ...outcome, message: moveMessage(outcome.result) };
  };
}

/** One read of the board's refresher after an act; a failed read leaves the act as it ended. */
export async function refreshOnce(deps) {
  try {
    await deps.refreshBoard?.();
  } catch {
    // the timed read picks the change up within 30 s
  }
}
