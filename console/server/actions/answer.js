// The `ticket.answer` action (console-product-workspace §7): the owner's reviewed answer to the current
// question of one live Lead. The target (`session`, `instance`, `bead`, `observation`) and the answer
// (`kind` with `option` or `text`) travel to nogg only inside the single-use grant; the command line is
// `nogg ticket answer --grant <id>` and holds nothing else, so the answer text never reaches an
// argument vector, a log or the audit line. nogg checks the target again just before the verified send
// and answers with the receipt state: `queued`, `started` or `unknown`. An unknown outcome is never sent
// again; a repeat of the same answer returns the recorded outcome. It starts no process of its own.
import { runGranted } from '../actions.js';

const FIELDS = Object.freeze(['session', 'instance', 'bead', 'observation', 'kind', 'option', 'text']);
const STATE_TEXT = Object.freeze({
  queued: 'the worker has the answer queued; it runs it after its current turn',
  started: 'the worker took the answer and started a turn on it',
  unknown: 'the answer may have reached the worker, but its transport did not confirm it; it is not sent again',
});

/** The sentence of a finished answer, from the data of `nogg ticket answer`. */
export function answerMessage(data) {
  const text = Object.hasOwn(STATE_TEXT, data?.result) ? STATE_TEXT[data.result] : '';
  if (!text) return '';
  return data.repeat ? `this question was already answered: ${text}` : text;
}

/**
 * The handler of `ticket.answer`.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 */
export function answerHandler(deps) {
  return async ({ params, actionId, sessionHash }) => {
    const fields = {};
    for (const name of FIELDS) if (params?.[name] !== undefined && params[name] !== null) fields[name] = params[name];
    const outcome = await runGranted(deps, 'answer', { ticket: null, params: fields, actionId, sessionHash }, []);
    if (outcome.state !== 'done') return outcome;
    return { ...outcome, message: answerMessage(outcome.result) };
  };
}
