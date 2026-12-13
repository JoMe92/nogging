// Owner-authenticated versioned plan artifacts (console-product-workspace TASK-NCW-017).
// Every write is CSRF protected and names the current plan version.
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { secretsFor } from './actions.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { createDrafts } from '../planner/drafts.js';
import { ArtifactRefused, createPlanArtifacts } from '../planner/artifacts.js';
import * as conversation from '../planner/conversation-route.js';
import * as context from '../planner/context-route.js';
import { identityOf } from './planner.js';

const ROUTE = /^\/api\/v1\/planner\/drafts\/([0-9a-f]{32})\/plan(?:\/(edit|suggest|accept|reject|comment|restore|compare))?$/;
export const artifactRoute = (pathname) => {
  const match = ROUTE.exec(pathname);
  return match ? { id: match[1], action: match[2] ?? null } : null;
};

function bodyOf(ctx) {
  if (!ctx.body || ctx.body.length === 0) return {};
  try {
    const body = JSON.parse(ctx.body.toString('utf8'));
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch { return null; }
}

const METHODS = Object.freeze({ read: ['GET', 'HEAD'], write: ['POST'] });
export default {
  name: 'planner-artifacts', auth: true, methods: ['GET', 'HEAD', 'POST'],
  match: (pathname) => artifactRoute(pathname),
  async handle(ctx) {
    const { id, action } = ctx.params;
    const post = ctx.req.method === 'POST';
    const allowed = action === null || action === 'compare' ? METHODS.read : METHODS.write;
    if (!allowed.includes(ctx.req.method)) return ctx.sendJson(405, { error: { code: 'method_not_allowed', message: 'method not allowed' } }, { Allow: allowed.join(', ') });
    if (post && !csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return ctx.sendJson(403, { error: { code: 'csrf_required', message: 'a planner change needs this session\'s X-Nogg-Csrf token' } });
    }
    const body = post ? bodyOf(ctx) : {};
    if (body === null) return ctx.sendJson(400, { error: { code: 'bad_request', message: 'the body is not a JSON object' } });
    const now = ctx.deps.now ?? Date.now;
    try {
      const state = openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root });
      const found = identityOf(createOwners(state, { now }), ctx.req.headers.cookie);
      if (found.ambiguous) return ctx.sendJson(409, { error: { code: 'owner_ambiguous', message: 'this browser sends keys of two owners' } });
      if (!found.identity) return ctx.sendJson(403, { error: { code: 'owner_required', message: 'enrol this device or pair it first' } });
      const drafts = createDrafts(state, { now });
      const chats = conversation.conversationsFor(ctx, state, drafts);
      const sources = context.contextFor(ctx, state, chats);
      const plans = createPlanArtifacts(state, drafts, { now,
        evidenceIds: (sourceOwner, draft) => new Set(sources.list(sourceOwner, draft).attachments.map((item) => item.id)) });
      const owner = found.identity.owner;
      if (!action) return ctx.sendJson(200, { plan: plans.get(owner, id) });
      if (action === 'compare') {
        const query = new URL(ctx.req.url, 'http://localhost').searchParams;
        return ctx.sendJson(200, { comparison: plans.compare(owner, id, query.get('from'), query.get('to')) });
      }
      const result = await plans[action](owner, id, body);
      return ctx.sendJson(200, { plan: result });
    } catch (error) {
      if (error instanceof ArtifactRefused) return ctx.sendJson(error.status, { error: { code: error.code, message: error.message }, ...error.extra });
      if (error instanceof PlannerUnavailable) return ctx.sendJson(503, { error: { code: error.code, message: error.message } });
      return ctx.sendJson(500, { error: { code: 'planner_failed', message: 'the plan could not be changed' } });
    }
  },
};
