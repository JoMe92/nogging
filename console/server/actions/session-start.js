// Start one Planner session next to the orchestrator (console-chat-images-and-model-switch
// Decision 3, TASK-CIM-005): `nogg ticket session-start --grant <id>`. The grant names the runtime,
// the tier, the text's UTF-8 length and SHA-256 digest and the idempotency key; the text itself
// reaches nogg on standard input only, never in the grant, an argument, the audit or the result.
import { createHash } from 'node:crypto';
import { runGranted } from '../actions.js';
import { textBytes } from '../../web/chat-text-rules.js';

export function sessionStartHandler(deps) {
  return async ({ params, key, actionId, sessionHash }) => {
    const text = String(params?.text ?? '');
    const grantParams = {
      agent: params.agent,
      tier: params.tier,
      length: textBytes(text),
      digest: createHash('sha256').update(text, 'utf8').digest('hex'),
      key,
    };
    const outcome = await runGranted(deps, 'session-start',
      { action: 'session.start', ticket: null, params: grantParams, actionId, sessionHash }, [], { stdinText: text });
    if (outcome.state !== 'done') return outcome;
    const data = outcome.result ?? {};
    const session = typeof data.session === 'string' ? data.session : null;
    const result = {
      session,
      planning_id: typeof data.planning_id === 'string' ? data.planning_id : null,
      agent: typeof data.agent === 'string' ? data.agent : params.agent,
      tier: typeof data.tier === 'string' ? data.tier : params.tier,
      outcome: ['repeat', 'unverified'].includes(data.outcome) ? data.outcome : 'launched',
      first_message: data.first_message === 'sent' ? 'sent' : 'failed',
    };
    return { ...outcome, result, launched: session ? [session] : [] };
  };
}
