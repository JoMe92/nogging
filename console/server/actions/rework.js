// The `ticket.rework` action (console-board-actions Decision 6): send a rejected result back to the
// Leads. It builds on TKT-003's default ticket handler, which writes the single-use grant (with no
// fields: the rejection note is already on the ticket), runs `nogg ticket rework <ticket> --grant
// <id>` through the client's one write call and removes the grant if nogg left it. nogg makes one
// rework Bead for the latest rejection round and starts one Lead on it within the cap. This module
// adds what the browser reads back: one sentence naming the rework Bead and its Lead. It starts no
// process of its own.
import { ticketVerbHandler } from '../actions.js';

const safeId = (value) => (typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(value) ? value : '');

/** The sentence of a finished rework action, from the data of `nogg ticket rework`. */
export function reworkMessage(data) {
  if (data?.outcome === 'busy') return 'a release or another rework is starting Leads right now; nothing was started';
  const rework = safeId(data?.rework);
  const session = safeId(data?.session);
  if (!rework) return '';
  const made = data.created === true ? `made rework Bead ${rework}` : `rework Bead ${rework}`;
  if (data.outcome === 'running') {
    return session ? `Lead ${session} already works on rework Bead ${rework}; nothing was started` : '';
  }
  if (data.outcome === 'launched' && session) {
    const entry = Array.isArray(data.launched) ? data.launched[0] : null;
    const lost = entry?.kickoff === 'failed' ? `; the kickoff did not arrive at ${session}, resend it with nogg session kickoff` : '';
    return `sent the result back to the Leads: ${made}, started Lead ${session}${lost}`;
  }
  return '';
}

/**
 * The handler of `ticket.rework`.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 */
export function reworkHandler(deps) {
  const run = ticketVerbHandler('rework', deps);
  return async (request) => {
    const outcome = await run(request);
    if (outcome.state === 'done') return { ...outcome, message: reworkMessage(outcome.result) };
    return outcome;
  };
}
