// The guided interview of a private draft (console-product-workspace TASK-NCW-011). Behind the
// login like every planner route; a POST also needs this session's CSRF token, and every request
// the owner cookie of an enrolled or paired device (routes/planner.js `identityOf`). The owner is
// taken from that cookie only; the draft must be that owner's.
//
//   GET  /api/v1/planner/drafts/<id>/interview            the interview, its decisions and open questions
//   POST /api/v1/planner/drafts/<id>/interview/mode       {mode, version}             explore, design or prepare
//   POST /api/v1/planner/drafts/<id>/interview/language   {language, version}
//   POST /api/v1/planner/drafts/<id>/interview/ask        {topic, text, suggestions?, version}
//   POST /api/v1/planner/drafts/<id>/interview/answer     {question, choice | text, reason?, supersede?, version}
//   POST /api/v1/planner/drafts/<id>/interview/skip       {question, version}         Decide later
//   POST /api/v1/planner/drafts/<id>/interview/revise     {question, choice | text | reopen, reason?, supersede?, version}
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { secretsFor } from './actions.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { DraftRefused, createDrafts } from '../planner/drafts.js';
import { InterviewRefused, createInterviews } from '../planner/interview.js';
import { identityOf } from './planner.js';

const ROUTE = /^\/api\/v1\/planner\/drafts\/([0-9a-f]{32})\/interview(?:\/(mode|language|ask|answer|skip|revise))?$/;
const ACTIONS = { mode: 'setMode', language: 'setLanguage', ask: 'ask', answer: 'answer', skip: 'skip', revise: 'revise' };

/** The request's interview route: `{id, action}` (action null for the read), or null. */
export function interviewRoute(pathname) {
  const m = ROUTE.exec(pathname);
  return m ? { id: m[1], action: m[2] ?? null } : null;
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

export default {
  name: 'planner-interview',
  auth: true,
  methods: ['GET', 'HEAD', 'POST'],
  match: (pathname) => interviewRoute(pathname),
  /** @param {import('../server.js').RouteContext} ctx */
  handle(ctx) {
    const refuse = (status, code, message, extra = {}, headers = {}) =>
      ctx.sendJson(status, { error: { code, message }, ...extra }, headers);
    const { id, action } = ctx.params;
    const post = ctx.req.method === 'POST';
    if (post !== (action !== null)) {
      return refuse(405, 'method_not_allowed', `${ctx.req.method} is not allowed here`, {}, { Allow: post ? 'GET, HEAD' : 'POST' });
    }
    if (post && !csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return refuse(403, 'csrf_required', 'a planner change needs this session\'s X-Nogg-Csrf token');
    }
    const body = post ? bodyOf(ctx) : {};
    if (body === null) return refuse(400, 'bad_request', 'the body is not a JSON object');
    const now = ctx.deps.now ?? Date.now;
    try {
      const state = openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root });
      const found = identityOf(createOwners(state, { now }), ctx.req.headers.cookie);
      if (found.ambiguous) return refuse(409, 'owner_ambiguous', 'this browser sends the keys of two different owners');
      if (!found.identity) return refuse(403, 'owner_required', 'enrol this device or pair it with a code from an enrolled device first');
      const interviews = createInterviews(state, createDrafts(state, { now }), { now, language: ctx.deps.plannerLanguage });
      const owner = found.identity.owner;
      const interview = post ? interviews[ACTIONS[action]](owner, id, body) : interviews.get(owner, id);
      return ctx.sendJson(200, { interview });
    } catch (error) {
      if (error instanceof InterviewRefused || error instanceof DraftRefused) {
        return refuse(error.status, error.code, error.message, error.extra ?? {});
      }
      if (error instanceof PlannerUnavailable) return refuse(503, error.code, error.message);
      return refuse(500, 'planner_failed', 'the interview could not be changed');
    }
  },
};
