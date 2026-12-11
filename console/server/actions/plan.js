// The `ticket.plan` action (console-tickets Decisions 4 and 7): hand a human ticket to a planner.
// It builds on TKT-003's default ticket handler, which writes the single-use grant, runs
// `nogg ticket plan <ticket> --grant <id>` through the client's one write call and removes the
// grant if nogg left it. This module adds what the browser reads back: one sentence naming the
// planner that started, or the one already running, so the result names the session it is about.
// It starts no process of its own.
import { ticketVerbHandler } from '../actions.js';

/** The sentence of a finished plan action, from the data of `nogg ticket plan`. */
export function planMessage(data) {
  const session = typeof data?.session === 'string' ? data.session : '';
  if (data?.outcome === 'running') {
    return session ? `planner ${session} is already working on this ticket; nothing was started` : 'a planner is already working on this ticket';
  }
  if (data?.outcome === 'starting') {
    return 'another call is starting a planner for this ticket right now; nothing was started';
  }
  if (data?.outcome === 'launched' && session) {
    return data.kickoff === 'failed'
      ? `started planner ${session}, but its kickoff did not arrive; resend it at a terminal with `
        + `nogg session kickoff ${session} --message and the kickoff text in this action's result`
      : `started planner ${session}`;
  }
  return '';
}

/**
 * The handler of `ticket.plan`.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 */
export function planHandler(deps) {
  const run = ticketVerbHandler('plan', deps);
  return async (request) => {
    const outcome = await run(request);
    if (outcome.state === 'done') return { ...outcome, message: planMessage(outcome.result) };
    return outcome;
  };
}
