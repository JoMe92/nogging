// Start or stop a Console-started Planner session (console-chat-images-and-model-switch Decision 3,
// TASK-CIM-005):
//
//   POST /api/v1/planner/actions/session.start {idempotency_key, agent, tier, text, confirmed}
//   POST /api/v1/planner/actions/session.stop  {idempotency_key, session, instance, confirmed}
//
// Both live under the planner path so that the enrolled device's owner cookie (Path=/api/v1/planner)
// reaches them; the generic /api/v1/actions/<name> refuses them (`owner_route`). server.js has checked
// the Host, the JSON content type, the body size and the login session. Here, in this order: the
// state directory, the CSRF token, the Origin, the enrolled device, then the body with its explicit
// confirmation. The action runner writes the start and the result audit lines; the action is polled
// at GET /api/v1/actions/<id> like any other.
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { actionsFor, secretsFor } from './actions.js';
import { identityOf } from './planner.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { parseActionBody, sessionHash } from '../actions.js';
import { sourcesOf } from '../tickets-source.js';
import { planningListed } from './routing.js';

/**
 * Whether the capabilities read lists this runtime without an error: the server's own re-check of
 * what the "+" sheet offers, so a hand-posted runtime that is not ready never reaches a grant.
 * Fails closed: no read, a failed read or a missing entry is not ready.
 */
export async function agentReady(deps, agent) {
  try {
    const snap = await sourcesOf(deps).capabilities?.current();
    const agents = Array.isArray(snap?.data?.agents) ? snap.data.agents : [];
    return !snap?.error && agents.some((entry) => entry?.agent === agent && entry.error == null);
  } catch {
    return false;
  }
}

const PATH = /^\/api\/v1\/planner\/actions\/(session\.start|session\.stop)$/;

export default {
  name: 'session-control',
  auth: true,
  methods: ['POST'],
  match(pathname) {
    const found = PATH.exec(pathname);
    return found ? { name: found[1] } : null;
  },
  /** @param {import('../server.js').RouteContext} ctx */
  async handle(ctx) {
    const refuse = (status, code, message) =>
      ctx.sendJson(status, { error: { code, message } }, { 'Cache-Control': 'no-store' });
    if (typeof ctx.deps.stateDir !== 'string' || !ctx.deps.stateDir) {
      return refuse(503, 'actions_unavailable', 'this Console was started without its state directory');
    }
    if (!csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return refuse(403, 'csrf_required', 'an action needs this session\'s X-Nogg-Csrf token');
    }
    const origin = ctx.req.headers.origin;
    const own = `${ctx.secureCookie ? 'https:' : 'http:'}//${ctx.req.headers.host}`;
    if (typeof origin !== 'string' || origin !== own) return refuse(403, 'wrong_origin', 'an action needs a request from this Console\'s own origin');
    let identity;
    try {
      const owners = createOwners(openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root }), { now: ctx.deps.now ?? Date.now });
      const found = identityOf(owners, ctx.req.headers.cookie);
      identity = found.ambiguous ? null : found.identity;
    } catch (error) {
      if (error instanceof PlannerUnavailable) return refuse(503, error.code, error.message);
      return refuse(503, 'actions_unavailable', 'the enrolled devices cannot be read');
    }
    if (!identity) return refuse(403, 'owner_required', 'only an enrolled device starts or stops a session; enrol or pair this device first');
    const runner = actionsFor(ctx.deps);
    if (!runner) return refuse(503, 'actions_unavailable', 'this Console cannot run actions');
    const { name } = ctx.params;
    const request = parseActionBody(ctx.body, name);
    if (!request.ok) return refuse(request.status ?? 400, request.code, request.message);
    if (name === 'session.start' && !(await agentReady(ctx.deps, request.params.agent))) {
      return refuse(409, 'agent_not_ready', 'this runtime is not ready for a planning session here; nothing was started');
    }
    if (name === 'session.start' && !(await planningListed(ctx.deps, request.params.agent, request.params.tier))) {
      return refuse(409, 'agent_not_listed', 'the planning routing does not list this runtime; nothing was started');
    }
    const outcome = runner.submit({
      name, ticket: request.ticket, key: request.key, planCommit: null, params: request.params,
      sessionHash: sessionHash(ctx.session.id),
    });
    if (outcome.error) return ctx.sendJson(outcome.status, { error: outcome.error }, { 'Cache-Control': 'no-store' });
    return ctx.sendJson(outcome.status, { action: outcome.action }, { 'Cache-Control': 'no-store' });
  },
};
