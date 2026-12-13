// The `ticket.release` action (console-tickets Decisions 4 and 8): release a ticket's plan and
// start one Lead per ready Bead within the cap. It writes the single-use grant with the plan commit
// the Product Owner confirmed and the reviewed scope (console-product-workspace TASK-NCW-022: the
// selected tasks, the Lead access profile and the cap) in its `params`, runs `nogg ticket release
// <ticket> --plan-commit <sha> --grant <id>` through the client's one write call and removes the
// grant if nogg left it. A request without the whole scope calls nothing. This module adds what the browser reads back: one
// sentence naming the Leads that started and the Beads that wait, so the result names the
// sessions it is about. It starts no process of its own.
import { runGranted } from '../actions.js';

const REASONS = Object.freeze({
  no_room: 'no room under the Lead cap',
  held: 'a live Lead already holds it',
  usage_denied: 'the usage gate refused the launch',
  launch_failed: 'the launch failed',
  not_mapped: 'it carries the change label but is no task of the plan',
  launch_uncertain: 'the launch did not say whether it started; it keeps its room',
  out_of_time: 'not started in this call',
  outside_scope: 'its task is not in the approved scope',
  plan_changed: 'the plan changed during this release',
});

const safeId = (value) => (typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(value) ? value : '');

/** The sentence of a finished release action, from the data of `nogg ticket release`. */
export function releaseMessage(data) {
  if (data?.outcome === 'busy') return 'another release is starting Leads right now; nothing was started';
  const launched = (Array.isArray(data?.launched) ? data.launched : [])
    .map((entry) => ({ session: safeId(entry?.session), bead: safeId(entry?.bead), kickoff: entry?.kickoff }))
    .filter((entry) => entry.session);
  const skipped = (Array.isArray(data?.skipped) ? data.skipped : [])
    .map((entry) => ({ bead: safeId(entry?.bead), reason: REASONS[entry?.reason] ?? 'skipped' }))
    .filter((entry) => entry.bead);
  const parts = [];
  if (data?.release?.recorded === true) parts.push('released the plan');
  parts.push(launched.length
    ? `started ${launched.length === 1 ? 'Lead' : 'Leads'} ${launched.map((e) => `${e.session} for ${e.bead}`).join(', ')}`
    : 'started no Lead');
  const unkicked = launched.filter((entry) => entry.kickoff === 'failed').map((entry) => entry.session);
  if (unkicked.length) parts.push(`the kickoff did not arrive at ${unkicked.join(', ')}; resend it with nogg session kickoff`);
  const waiting = skipped.filter((entry) => entry.reason !== REASONS.held);
  if (waiting.length) parts.push(`waiting: ${waiting.map((e) => `${e.bead} (${e.reason})`).join(', ')}`);
  return parts.join('; ');
}

/** The scope fields a release grant holds: every one the confirmation showed, or none. */
const SCOPE_FIELDS = Object.freeze(['tasks', 'access', 'max_leads']);

/**
 * The handler of `ticket.release`: the plan commit travels as the grant's own field and the
 * reviewed scope (TASK-NCW-022) in its `params`, never on the command line.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number}} deps
 */
export function releaseHandler(deps) {
  return async (request) => {
    if (typeof request?.planCommit !== 'string' || !request.planCommit) {
      return { state: 'refused', code: 'plan_changed', message: 'a release needs the plan commit shown in its confirmation' };
    }
    const params = request.params ?? {};
    if (!SCOPE_FIELDS.every((key) => params[key] !== undefined && params[key] !== null)) {
      return { state: 'refused', code: 'scope_required',
        message: 'a release needs the reviewed scope shown in its confirmation: the tasks, the access profile and the cap' };
    }
    const scope = Object.fromEntries(SCOPE_FIELDS.map((key) => [key, params[key]]));
    const { ticket, planCommit, actionId, sessionHash } = request;
    const outcome = await runGranted(deps, 'release', { ticket, planCommit, params: scope, actionId, sessionHash },
      [ticket, '--plan-commit', planCommit]);
    if (outcome.state === 'done') return { ...outcome, message: releaseMessage(outcome.result) };
    return outcome;
  };
}
