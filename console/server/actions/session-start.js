// Start one Planner session next to the orchestrator (console-chat-images-and-model-switch
// Decision 3, TASK-CIM-005): `nogg ticket session-start --grant <id>`. The grant names the runtime,
// the tier, the text's UTF-8 length and SHA-256 digest and the idempotency key; the text itself
// reaches nogg on standard input only, never in the grant, an argument, the audit or the result.
import { createHash } from 'node:crypto';
import { runGranted } from '../actions.js';
import { textBytes } from '../../web/chat-text-rules.js';

/**
 * The browser sees a fixed sentence per code, never nogg's own text: a launch's output can name
 * absolute paths of the host.
 */
export const START_MESSAGES = Object.freeze({
  cap_reached: 'The most Console-started sessions are already running; stop one first. Nothing was started.',
  bad_config: 'console.max_chat_sessions in the project configuration is not an integer from 1 to 3. Nothing was started.',
  usage_denied: 'The usage gate refused the launch for now. Nothing was started.',
  agent_not_ready: 'This runtime is not ready for a planning session here. Nothing was started.',
  agent_not_listed: 'The planning routing on the host does not list this runtime. Nothing was started.',
  launch_failed: 'The session could not be started. Check the session list before trying again.',
  launch_uncertain: 'The launch did not confirm a session. Check the session list; this request starts nothing more.',
  busy: 'Another session start is running. Nothing was started.',
  idempotency_conflict: 'This request was already used for another start.',
});
const FALLBACK = 'The session could not be started.';

export function fixedMessage(code) {
  return Object.hasOwn(START_MESSAGES, code) ? START_MESSAGES[code] : FALLBACK;
}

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
    if (outcome.state !== 'done') return { ...outcome, message: fixedMessage(outcome.code) };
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
