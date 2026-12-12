// The `ticket.queue` action (console-product-workspace §6): the owner adopts the roadmap revision the
// Queue previewed, or moves one eligible change among the peers of its adopted step, by drag or by the
// keyboard. The fields (`op`, the queue `version`, and `roadmap_version` or `change`, `position` and
// `other`) travel to nogg only inside the single-use grant; the command line is `nogg ticket queue
// --grant <id>` and holds nothing else. nogg decides against the Beads of that moment under the roadmap
// write lock and writes only the plan record's `nogg_queue`: never a ticket's board rank, never a
// launch. Once the act has ended, the roadmap's refresher reads once, so the next read shows the queue
// (or, after `queue_changed` or `plan_changed`, the newer one). It shares the roadmap's slot, so a
// queue write and a roadmap move never run at the same time. It starts no process of its own.
import { runGranted } from '../actions.js';

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FIELDS = Object.freeze(['op', 'version', 'roadmap_version', 'change', 'position', 'other']);
const safeName = (value) => (typeof value === 'string' && value.length <= 120 && NAME.test(value) ? value : '');
const whole = (value) => (Number.isInteger(value) && value >= 0 ? value : null);

/** The sentence of a finished queue write, from the data of `nogg ticket queue`. */
export function queueMessage(data) {
  if (data?.result === 'adopted' && whole(data.roadmap_version) !== null) {
    return `adopted roadmap version ${data.roadmap_version} for the queue (queue version ${whole(data.version) ?? '?'})`;
  }
  const change = safeName(data?.change);
  if (data?.result !== 'moved' || !change) return '';
  const peers = (Array.isArray(data.peers) ? data.peers : []).map(safeName).filter(Boolean);
  const place = peers.indexOf(change) + 1;
  const step = whole(data.step);
  return `placed ${change} ${place > 0 ? `at position ${place} of ${peers.length}` : ''} among the eligible work${step ? ` of step ${step}` : ''}`
    .replace(/ {2,}/g, ' ');
}

/**
 * The handler of `ticket.queue`.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number, refreshRoadmap?: () => Promise<unknown>}} deps
 */
export function queueHandler(deps) {
  return async ({ params, actionId, sessionHash }) => {
    const fields = {};
    for (const name of FIELDS) if (params?.[name] !== undefined && params[name] !== null) fields[name] = params[name];
    const outcome = await runGranted(deps, 'queue', { ticket: null, params: fields, actionId, sessionHash }, []);
    try {
      await deps.refreshRoadmap?.();
    } catch {
      // the next scheduled read shows it
    }
    if (outcome.state !== 'done') return outcome;
    return { ...outcome, message: queueMessage(outcome.result) };
  };
}
