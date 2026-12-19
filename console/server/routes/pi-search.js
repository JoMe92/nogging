// The owner's approval of a Pi public search (pi-planner-research TASK-PLR-001, design Decision 1):
//   GET  /api/v1/pi-search                 the requests waiting: session, exact query, expiry
//   POST /api/v1/planner/pi-search/<id>/approve    {"session": "...", "query": "..."}, repeating the display
//   POST /api/v1/planner/pi-search/<id>/decline    {}
// server.js has checked the Host, the Origin, the JSON body and the login session cookie. Since
// TASK-CFS-004 (console-chat-first-stage-1 Decision 6) a decision lives below the owner cookie's
// path and needs, in this order: this session's CSRF token, this Console's own Origin, exactly one
// enrolled owner from the owner cookie, the body allow-list, then the store's own rules. A POST to
// the old /api/v1/pi-search/<id>/<verb> address answers 403 owner_required and decides nothing. The requests themselves arrive on the private socket that
// start() opens (server/pi-search.js) and live only in this process's memory.
import { createApprovals, listenApprovals, livePiPlanner, ApprovalRefused } from '../pi-search.js';
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { secretsFor } from './actions.js';
import { identityOf } from './planner.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';

const PREFIX = '/api/v1/pi-search';
const stores = new WeakMap();

/** The approvals of one server: `deps.piSearch` when a test hands one in, else the real one. */
export function approvalsFor(deps) {
  if (deps.piSearch) return deps.piSearch;
  if (typeof deps.stateDir !== 'string' || !deps.stateDir) return null;
  if (!stores.has(deps)) stores.set(deps, createApprovals());
  return stores.get(deps);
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
  name: 'pi-search',
  auth: true,
  methods: ['GET', 'HEAD', 'POST'],
  match(pathname) {
    if (pathname === PREFIX) return {};
    const m = /^\/api\/v1\/(planner\/)?pi-search\/([0-9a-f]{32})\/(approve|decline)$/.exec(pathname);
    return m ? { id: m[2], verb: m[3], old: !m[1] } : null;
  },
  /** Open the broker socket while the server listens; closing it settles every waiting request. */
  start(deps) {
    const approvals = approvalsFor(deps);
    if (!approvals || typeof deps.stateDir !== 'string' || !deps.stateDir || deps.piSearchSocket === false) return () => {};
    let listener = null;
    let stopped = false;
    // Only a live supervised Pi planner may ask (a test hands in its own check).
    const isLiveSession = deps.piSearchLive ?? livePiPlanner(deps.sessionsSource);
    listenApprovals(approvals, deps.stateDir, { isLiveSession }).then((opened) => {
      if (stopped) opened.close(); else listener = opened;
    }, (error) => (deps.logError ?? console.error)(`nogg console: Pi search approvals are unavailable: ${error.message}`));
    return () => {
      stopped = true;
      approvals.closeAll();
      listener?.close();
    };
  },
  /** @param {import('../server.js').RouteContext} ctx */
  handle(ctx) {
    const approvals = approvalsFor(ctx.deps);
    const refuse = (status, code, message, headers) => ctx.sendJson(status, { error: { code, message } }, headers);
    if (!approvals) return refuse(503, 'pi_search_unavailable', 'this Console was started without its state directory');
    const { id, verb, old } = ctx.params;
    if (ctx.req.method !== 'POST') {
      if (verb) return refuse(405, 'method_not_allowed', 'a decision is a POST', { Allow: 'POST' });
      return ctx.sendJson(200, { requests: approvals.list() }, { 'Cache-Control': 'no-store' });
    }
    if (!verb) return refuse(405, 'method_not_allowed', 'the list is read with GET', { Allow: 'GET, HEAD' });
    if (old) return refuse(403, 'owner_required', 'a decision is taken only at /api/v1/planner/pi-search by an enrolled device');
    if (!csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return refuse(403, 'csrf_required', 'a decision needs this session\'s X-Nogg-Csrf token');
    }
    const own = `${ctx.secureCookie ? 'https:' : 'http:'}//${ctx.req.headers.host}`;
    if (ctx.req.headers.origin !== own) return refuse(403, 'wrong_origin', 'a decision needs a request from this Console\'s own origin');
    let found;
    try {
      const owners = createOwners(openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root }), { now: ctx.deps.now ?? Date.now });
      found = identityOf(owners, ctx.req.headers.cookie);
    } catch (error) {
      if (error instanceof PlannerUnavailable) return refuse(503, error.code, error.message);
      return refuse(503, 'pi_search_unavailable', 'the enrolled devices cannot be read');
    }
    if (found.ambiguous) return refuse(409, 'owner_ambiguous', 'this browser sends the keys of two different owners');
    if (!found.identity) return refuse(403, 'owner_required', 'only an enrolled device decides a search; enrol or pair this device first');
    const body = bodyOf(ctx);
    const allowed = verb === 'approve' ? ['query', 'session'] : [];
    if (!body || Object.keys(body).some((key) => !allowed.includes(key))) {
      return refuse(400, 'bad_request', 'this decision received an unexpected field');
    }
    try {
      const result = verb === 'approve'
        ? approvals.approve(id, { session: body.session, query: body.query })
        : approvals.decline(id);
      return ctx.sendJson(200, result);
    } catch (error) {
      if (error instanceof ApprovalRefused) return refuse(error.status, error.code, error.message);
      throw error;
    }
  },
};
