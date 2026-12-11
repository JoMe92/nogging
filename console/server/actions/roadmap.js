// The `ticket.roadmap` action (console-flow-and-graph Decisions 4 and 6): the Product Owner moves a
// change on the Roadmap's order of work, by drag or by the "Move" menu. The change, the placement
// (`join`, `before`, `after`), the step and the plan version the browser read travel to nogg only
// inside the single-use grant; the command line is `nogg ticket roadmap --grant <id>` and holds
// nothing else. nogg checks the move against the Beads of that moment and writes only the plan
// record. Once the act has ended, the roadmap's refresher reads once, so the next read shows the
// new order (or, after `plan_changed`, the newer plan). The action's per-ticket key is `roadmap`,
// so one move runs at a time. It needs no confirmation: it launches nothing and the next move
// undoes it. It starts no process of its own.
import { runGranted } from '../actions.js';

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const safeName = (value) => (typeof value === 'string' && value.length <= 120 && NAME.test(value) ? value : '');
const whole = (value) => (Number.isInteger(value) && value > 0 ? value : null);

/** The sentence of a finished move, from the data of `nogg ticket roadmap`. */
export function roadmapMessage(data) {
  const change = safeName(data?.change);
  const step = whole(data?.step);
  if (!change || !step) return '';
  const others = (Array.isArray(data.steps) ? data.steps : []).find((entry) => entry?.step === step);
  const alongside = (Array.isArray(others?.changes) ? others.changes : []).map(safeName).filter((name) => name && name !== change);
  const where = data.placement === 'join' || alongside.length
    ? `moved ${change} to step ${step}${alongside.length ? `, in parallel with ${alongside.join(', ')}` : ''}`
    : `moved ${change} to a new step ${step}`;
  return Number.isInteger(data.version) ? `${where} (plan version ${data.version})` : where;
}

/**
 * The handler of `ticket.roadmap`.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number, refreshRoadmap?: () => Promise<unknown>}} deps
 */
export function roadmapHandler(deps) {
  return async ({ params, actionId, sessionHash }) => {
    const fields = { change: params?.change, placement: params?.placement, step: params?.step, version: params?.version };
    const outcome = await runGranted(deps, 'roadmap', { ticket: null, params: fields, actionId, sessionHash }, []);
    try {
      await deps.refreshRoadmap?.();
    } catch {
      // the next scheduled read shows it
    }
    if (outcome.state !== 'done') return outcome;
    return { ...outcome, message: roadmapMessage(outcome.result) };
  };
}
