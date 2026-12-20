// The `ticket.automation` action (console-product-workspace TASK-NCW-027): the owner sets the automation
// policy, pauses or resumes new automatic starts, or enrols or withdraws one released ticket at the scope
// digest the Automation panel showed. The fields travel to nogg only inside the single-use grant; the
// command line is `nogg ticket automation --grant <id>` and holds nothing else. nogg decides against the
// Beads of that moment under the roadmap write lock and writes only the plan record's `nogg_automation`:
// never a release, a launch, a merge or a signature. Once the act has ended the roadmap's refresher reads
// once, so the panel shows the new state (or, after `automation_changed`, the newer one).
import { runGranted } from '../actions.js';

const FIELDS = Object.freeze(['op', 'version', 'policy', 'reason', 'target', 'digest']);
import { BEAD_ID as TICKET } from '../../web/bead-id.js';
const RESULTS = Object.freeze({
  policy: 'saved the automation policy', pause: 'paused new automatic starts; running Leads continue',
  resume: 'resumed automatic starts', enrol: 'enrolled', withdraw: 'withdrew',
});

/** The sentence of a finished automation write, from the data of `nogg ticket automation`. */
export function automationMessage(data, target = null) {
  const text = RESULTS[data?.result];
  if (!text) return '';
  const version = Number.isInteger(data.version) ? ` (automation version ${data.version})` : '';
  if (data.result === 'enrol' || data.result === 'withdraw') {
    const ticket = typeof target === 'string' && TICKET.test(target) ? target : '';
    return ticket ? `${text} ${ticket}${data.result === 'enrol' ? ' for automatic starts' : ''}${version}` : '';
  }
  return `${text}${version}`;
}

/**
 * The handler of `ticket.automation`.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number, refreshRoadmap?: () => Promise<unknown>}} deps
 */
export function automationHandler(deps) {
  return async ({ params, actionId, sessionHash }) => {
    const fields = {};
    for (const name of FIELDS) if (params?.[name] !== undefined && params[name] !== null) fields[name] = params[name];
    const outcome = await runGranted(deps, 'automation', { ticket: null, params: fields, actionId, sessionHash }, []);
    try {
      await deps.refreshRoadmap?.();
    } catch {
      // the next scheduled read shows it
    }
    if (outcome.state !== 'done') return outcome;
    return { ...outcome, message: automationMessage(outcome.result, fields.target) };
  };
}
