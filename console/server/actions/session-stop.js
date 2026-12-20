// Stop one Console-started Planner session (console-chat-images-and-model-switch Decision 3,
// TASK-CIM-005): `nogg ticket session-stop --grant <id>`. The grant names the session, the launch
// (`started_at`) the owner saw and the confirmation; nogg refuses a session without a start receipt,
// a changed launch and a planning-lock holder, and keeps the session's worktree. The browser sees a
// fixed sentence per code, never nogg's own text.
import { runGranted } from '../actions.js';

export const STOP_MESSAGES = Object.freeze({
  not_console_started: 'Only a session the Console started is stopped here. Nothing was stopped.',
  stale: 'The session was launched again after you saw it. Nothing was stopped.',
  planning_lock_held: 'The session holds the planning lock: ask it to run plan-end, or the operator ends it. Nothing was stopped.',
  unknown_session: 'No recorded session has that name.',
  stop_failed: 'The stop did not finish. Check the session list.',
});

export function sessionStopHandler(deps) {
  return async ({ params, actionId, sessionHash }) => {
    const outcome = await runGranted(deps, 'session-stop', {
      action: 'session.stop', ticket: null,
      params: { session: params.session, instance: params.instance, confirmed: params.confirmed === true },
      actionId, sessionHash,
    }, []);
    if (outcome.state === 'done') return outcome;
    return { ...outcome, message: Object.hasOwn(STOP_MESSAGES, outcome.code) ? STOP_MESSAGES[outcome.code] : 'The session could not be stopped.' };
  };
}
