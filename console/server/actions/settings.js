// The `ticket.settings` action (console-settings-and-polish Decision 3): the Product Owner requests
// a model or effort change for one tier and harness on the "Models per tier" page. The tier, agent, model,
// effort and whether a Lead starts travel to nogg only inside the single-use grant, with the
// browser's idempotency key; the command line is `nogg ticket settings --grant <id>`. nogg makes
// one settings Bead (or finds the open one for the same value) and, when asked, starts one Lead on
// it within the cap. Nothing here writes a file of the project: the change lands through the
// Lead's pull request. The action's per-ticket key is `settings`, so one request runs at a time.
// It starts no process of its own.
import { runGranted } from '../actions.js';

const safeId = (value) => (typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(value) ? value : '');
const safeKey = (value) => (typeof value === 'string' && /^tier_overrides\.[a-z]+\.[a-z]+$/.test(value) ? value : '');

/** The sentence of a finished settings request, from the data of `nogg ticket settings`. */
export function settingsMessage(data) {
  const bead = safeId(data?.bead);
  const key = safeKey(data?.key);
  if (!bead || !key) return '';
  const made = data.created === true ? `made settings Bead ${bead} for ${key}` : `settings Bead ${bead} already requests this for ${key}`;
  const session = safeId(data.session);
  if (data.outcome === 'running' && session) return `${made}; Lead ${session} already works on it, nothing was started`;
  if (data.outcome === 'launched' && session) {
    const entry = Array.isArray(data.launched) ? data.launched[0] : null;
    const lost = entry?.kickoff === 'failed' ? `; the kickoff did not arrive at ${session}, resend it with nogg session kickoff` : '';
    return `${made}; started Lead ${session}${lost}`;
  }
  return `${made}; it lands through a Lead's pull request`;
}

/**
 * The handler of `ticket.settings`.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 */
export function settingsHandler(deps) {
  return async ({ params, key, actionId, sessionHash }) => {
    const fields = { start_lead: params?.start_lead === true };
    for (const name of ['tier', 'agent', 'model', 'effort']) {
      if (params?.[name] !== undefined && params[name] !== null) fields[name] = params[name];
    }
    const outcome = await runGranted(deps, 'settings', { ticket: null, params: { ...fields, key }, actionId, sessionHash }, []);
    if (outcome.state !== 'done') return outcome;
    // The audit's result line names the settings Bead, new or found; its start line said `settings`.
    return { ...outcome, message: settingsMessage(outcome.result), created: safeId(outcome.result?.bead) || null };
  };
}
