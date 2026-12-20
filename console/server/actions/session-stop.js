// Stop one Console-started Planner session (console-chat-images-and-model-switch Decision 3,
// TASK-CIM-005): `nogg ticket session-stop --grant <id>`. The grant names the session, the launch
// (`started_at`) the owner saw and the confirmation; nogg refuses a session without a start receipt,
// a changed launch and a planning-lock holder, and keeps the session's worktree.
import { runGranted } from '../actions.js';

export function sessionStopHandler(deps) {
  return async ({ params, actionId, sessionHash }) => runGranted(deps, 'session-stop', {
    action: 'session.stop', ticket: null,
    params: { session: params.session, instance: params.instance, confirmed: params.confirmed === true },
    actionId, sessionHash,
  }, []);
}
