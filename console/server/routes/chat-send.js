// The orchestrator message routes (console-chat-send-and-voice Decision 2, TASK-CVS-002):
//
//   POST /api/v1/planner/chat-send/step-up   {code}   a fresh step-up grant for this session and device
//   POST /api/v1/planner/chat-send/<session> {step_up, idempotency_key, text, confirmed, agent, conversation}
//
// They live under the planner path so that the enrolled device's owner cookie (Path=/api/v1/planner)
// reaches them. server.js has checked the Host, the Origin (required on a POST), the JSON content
// type, the body size and the login session. Here, in this order: the CSRF token, the enrolled
// device, then for a send the idempotency key (a repeat returns the first result and sends nothing),
// the body, and the step-up grant. Nothing reaches nogg before every check has passed.
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { createFailureLimiter, redeemLoginCode } from '../login-codes.js';
import { secretsFor } from './actions.js';
import { identityOf } from './planner.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { sessionHash } from '../actions.js';
import { appendChatAudit, createChatSender, createStepUps, deviceHash, parseSendBody } from '../chat-send.js';

const PATH = /^\/api\/v1\/planner\/chat-send\/(step-up|[A-Za-z0-9][A-Za-z0-9._-]{0,127})$/;
const parts = new WeakMap();

/** The step-ups, sender and limiter of one server (tests hand theirs in through deps). */
export function chatSendFor(deps) {
  if (!parts.has(deps)) {
    const now = deps.now ?? Date.now;
    parts.set(deps, {
      stepUps: deps.stepUps ?? createStepUps({ now }),
      sender: deps.chatSender ?? (deps.nogg && deps.stateDir ? createChatSender({ nogg: deps.nogg, stateDir: deps.stateDir, now }) : null),
      limiter: deps.stepUpLimiter ?? createFailureLimiter({ max: 5, globalMax: 20, windowMs: 10 * 60_000, now }),
    });
  }
  return parts.get(deps);
}

function codeOf(body) {
  try {
    const doc = JSON.parse(body ? body.toString('utf8') : '');
    return doc && typeof doc === 'object' && !Array.isArray(doc) && Object.keys(doc).length === 1 && typeof doc.code === 'string'
      ? doc.code : null;
  } catch {
    return null;
  }
}

export default {
  name: 'chat-send',
  auth: true,
  methods: ['POST'],
  match(pathname) {
    const found = PATH.exec(pathname);
    if (!found) return null;
    return found[1] === 'step-up' ? { kind: 'step-up' } : { kind: 'send', target: found[1] };
  },
  /** @param {import('../server.js').RouteContext} ctx */
  async handle(ctx) {
    const refuse = (status, code, message, headers = {}) =>
      ctx.sendJson(status, { error: { code, message } }, { 'Cache-Control': 'no-store', ...headers });
    if (typeof ctx.deps.stateDir !== 'string' || !ctx.deps.stateDir) {
      return refuse(503, 'send_unavailable', 'this Console was started without its state directory');
    }
    if (!csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return refuse(403, 'csrf_required', 'a message needs this session\'s X-Nogg-Csrf token');
    }
    const origin = ctx.req.headers.origin;
    const own = `${ctx.secureCookie ? 'https:' : 'http:'}//${ctx.req.headers.host}`;
    if (typeof origin !== 'string' || origin !== own) return refuse(403, 'wrong_origin', 'a message needs a request from this Console\'s own origin');
    let identity;
    try {
      const owners = createOwners(openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root }), { now: ctx.deps.now ?? Date.now });
      const found = identityOf(owners, ctx.req.headers.cookie);
      identity = found.ambiguous ? null : found.identity;
    } catch (error) {
      if (error instanceof PlannerUnavailable) return refuse(503, error.code, error.message);
      return refuse(503, 'send_unavailable', 'the enrolled devices cannot be read');
    }
    if (!identity) return refuse(403, 'owner_required', 'only an enrolled device sends a message; enrol or pair this device first');
    const { stepUps, sender, limiter } = chatSendFor(ctx.deps);
    const sessionId = ctx.session.id;
    const now = ctx.deps.now ?? Date.now;

    if (ctx.params.kind === 'step-up') {
      const who = sessionHash(sessionId);
      const wait = limiter.retryAfter(who);
      if (wait > 0) {
        const retryAfterS = Math.ceil(wait / 1000);
        return refuse(429, 'too_many_attempts', `too many failed step-ups; try again in ${retryAfterS} s`, { 'Retry-After': String(retryAfterS) });
      }
      const code = codeOf(ctx.body);
      if (code === null) return refuse(400, 'bad_request', 'a step-up takes {"code": "<code>"}');
      if (!redeemLoginCode(ctx.deps.stateDir, code, { now })) {
        limiter.fail(who);
        audit(ctx, { act: 'chat-step-up', sessionHash: who, device: deviceHash(identity.device), outcome: 'bad_code' });
        return refuse(401, 'bad_code', 'this code was used, has expired or was never issued; run `nogg console login` for a new one');
      }
      const grant = stepUps.issue({ sessionId, device: identity.device, origin });
      audit(ctx, { act: 'chat-step-up', sessionHash: who, device: deviceHash(identity.device), outcome: 'granted' });
      return ctx.sendJson(200, { step_up: grant.id, expires_at: new Date(grant.expiresAt).toISOString() }, { 'Cache-Control': 'no-store' });
    }

    if (!sender) return refuse(503, 'send_unavailable', 'this Console cannot send messages');
    const request = parseSendBody(ctx.body);
    if (!request.ok) return refuse(request.status, request.code, request.message);
    const target = ctx.params.target;
    const prior = sender.existing({ sessionId, key: request.key, target, text: request.text });
    if (prior?.conflict) return refuse(409, 'idempotency_conflict', 'this idempotency key was used for another message');
    if (prior) {
      const repeated = await prior.done;
      return ctx.sendJson(repeated.status, repeated.status === 200 ? { ...repeated.body, repeat: true } : repeated.body, { 'Cache-Control': 'no-store' });
    }
    const granted = stepUps.consume(request.stepUp, { sessionId, device: identity.device, origin });
    if (!granted.ok) {
      audit(ctx, { act: 'chat-send', sessionHash: sessionHash(sessionId), device: deviceHash(identity.device), target, agent: request.agent,
        outcome: 'step_up_required' });
      return refuse(401, 'step_up_required', 'confirm it is you again: step up with a fresh code from `nogg console login`');
    }
    const sent = await sender.send({ sessionId, device: identity.device, key: request.key, target, agent: request.agent,
      conversation: request.conversation, text: request.text });
    return ctx.sendJson(sent.status, sent.body, { 'Cache-Control': 'no-store' });
  },
};

function audit(ctx, entry) {
  try {
    (ctx.deps.chatAudit ?? ((line) => appendChatAudit(ctx.deps.stateDir, line, { now: ctx.deps.now ?? Date.now })))(entry);
  } catch {
    // an audit line that cannot be written does not grant anything; refusals stay refusals
  }
}
