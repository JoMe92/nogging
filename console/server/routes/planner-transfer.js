// Hand one reviewed brief to the formal planner (console-product-workspace TASK-NCW-020). Behind the
// login like every planner route; a POST also needs this session's CSRF token, and every request the
// owner cookie of an enrolled or paired device (routes/planner.js `identityOf`). The preview is built
// here again from the draft's current plan revision and its open interview questions, never taken
// from the browser: the browser sends only the digest it showed and the target it was made for.
//
//   GET  /api/v1/planner/drafts/<id>/transfer?target=new|<ticket>   the preview, project and receipts
//   POST /api/v1/planner/drafts/<id>/transfer   {request, digest, project, target, consent: true}
//   POST /api/v1/planner/drafts/<id>/transfer/<receipt>/retry   {}   retry that receipt
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { secretsFor } from './actions.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { DraftRefused, createDrafts } from '../planner/drafts.js';
import { createPlanArtifacts } from '../planner/artifacts.js';
import { createInterviews } from '../planner/interview.js';
import { preparePreview } from '../planner/prepare.js';
import { NEW_TARGET, TICKET_TARGET, createTransfers } from '../planner/transfer.js';
import { identityOf } from './planner.js';

const ROUTE = /^\/api\/v1\/planner\/drafts\/([0-9a-f]{32})\/transfer(?:\/([0-9a-f]{32})\/retry)?$/;

/** The request's transfer route: `{id, receipt}` (receipt null unless it is a retry), or null. */
export function transferRoute(pathname) {
  const m = ROUTE.exec(pathname);
  return m ? { id: m[1], receipt: m[2] ?? null } : null;
}

function bodyOf(ctx) {
  if (!ctx.body || ctx.body.length === 0) return {};
  try {
    const doc = JSON.parse(ctx.body.toString('utf8'));
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : null;
  } catch {
    return null;
  }
}

/** The preview of one draft for one target, from the server's own records. */
export function serverPreview({ plans, interviews }, owner, id, target) {
  const current = plans.get(owner, id).current;
  if (!current) throw new DraftRefused(409, 'no_revision', 'save a plan revision before handing it over');
  let open = [];
  try {
    open = interviews.get(owner, id).open_questions;
  } catch (error) {
    if (!(error instanceof DraftRefused)) throw error;
  }
  const existing = target === NEW_TARGET ? undefined : target;
  return preparePreview({
    revision: current, tasks: [], unresolvedQuestions: open.map((q) => ({ question: q.text, required: true })),
    existingTickets: existing ? [{ id: existing }] : [], existingTicketId: existing,
  });
}

export default {
  name: 'planner-transfer',
  auth: true,
  methods: ['GET', 'HEAD', 'POST'],
  match: (pathname) => transferRoute(pathname),
  /** @param {import('../server.js').RouteContext} ctx */
  async handle(ctx) {
    const refuse = (status, code, message, extra = {}, headers = {}) =>
      ctx.sendJson(status, { error: { code, message }, ...extra }, headers);
    const { id, receipt } = ctx.params;
    const post = ctx.req.method === 'POST';
    if (receipt && !post) return refuse(405, 'method_not_allowed', `${ctx.req.method} is not allowed here`, {}, { Allow: 'POST' });
    if (post && !csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return refuse(403, 'csrf_required', 'a planner change needs this session\'s X-Nogg-Csrf token');
    }
    const body = post ? bodyOf(ctx) : {};
    if (body === null) return refuse(400, 'bad_request', 'the body is not a JSON object');
    if (post && !ctx.deps.nogg?.ticket) return refuse(503, 'planner_unavailable', 'the planner hand-over is not wired on this Console');
    const now = ctx.deps.now ?? Date.now;
    try {
      const state = openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root });
      const found = identityOf(createOwners(state, { now }), ctx.req.headers.cookie);
      if (found.ambiguous) return refuse(409, 'owner_ambiguous', 'this browser sends the keys of two different owners');
      if (!found.identity) return refuse(403, 'owner_required', 'enrol this device or pair it with a code from an enrolled device first');
      const owner = found.identity.owner;
      const drafts = createDrafts(state, { now });
      const draft = drafts.get(owner, id);
      const records = { plans: createPlanArtifacts(state, drafts, { now }), interviews: createInterviews(state, drafts, { now }) };
      const transfers = createTransfers(state, { nogg: ctx.deps.nogg, stateDir: ctx.deps.stateDir, now });
      if (receipt) {
        const transfer = transfers.get(owner, receipt);
        if (transfer.draft !== id) return refuse(404, 'unknown_receipt', 'there is no such transfer');
        return ctx.sendJson(200, { transfer: await transfers.retry(owner, receipt) });
      }
      const target = post ? body.target : new URL(ctx.req.url, 'http://localhost').searchParams.get('target') ?? NEW_TARGET;
      if (typeof target !== 'string' || (target !== NEW_TARGET && !TICKET_TARGET.test(target))) {
        return refuse(400, 'bad_request', 'a target is `new` or a ticket id');
      }
      const preview = serverPreview(records, owner, id, target);
      if (!post) return ctx.sendJson(200, { project: state.project, target, preview, transfers: transfers.list(owner, id) });
      const transfer = await transfers.request(owner, id, { title: draft.title, preview, body });
      return ctx.sendJson(transfer.duplicate ? 200 : 201, { transfer });
    } catch (error) {
      if (error instanceof DraftRefused) return refuse(error.status, error.code, error.message, error.extra ?? {});
      if (error instanceof PlannerUnavailable) return refuse(503, error.code, error.message);
      return refuse(500, 'planner_failed', 'the transfer could not be recorded');
    }
  },
};
