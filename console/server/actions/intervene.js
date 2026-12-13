// Bounded same-task guidance or an explicit stop (console-product-workspace TASK-NCW-025).
// Every action carries the exact live launch, Bead and task that the owner reviewed.
import { runGranted } from '../actions.js';

export function interveneHandler(deps) {
  return async ({ params, actionId, sessionHash }) => {
    const outcome = await runGranted(deps, 'intervene', {
      ticket: null, params, actionId, sessionHash,
    }, []);
    if (outcome.state !== 'done') return outcome;
    const result = outcome.result ?? {};
    const message = result.action === 'stop' && result.result === 'stopped'
      ? 'The Lead stopped. Its worktree is preserved; any restart goes through the ordinary release and eligibility checks.'
      : result.action === 'stop'
        ? 'The stop outcome is unconfirmed. Its worktree is preserved; inspect session state before acting again.'
      : result.message ?? 'The transport returned no verified receipt; this guidance will not be sent again.';
    return { ...outcome, message };
  };
}
