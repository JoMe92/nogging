// The private planner routes (console-product-workspace TASK-NCW-007). Every one is behind the
// login (server.js runs the session check first); every POST also needs this session's CSRF
// token, and policy.js has already required an Origin and a JSON body. A login is never enough
// to reach a draft: the draft routes also need the owner cookie of an enrolled or paired device
// (planner/owner.js), and they take the owner only from that cookie, never from the request.
//
//   GET  /api/v1/planner/owner                    is this device enrolled, and as which device
//   POST /api/v1/planner/owner/enrol              {label?}       a new owner with this device
//   POST /api/v1/planner/owner/pair-code          {}             a pairing code for another device
//   POST /api/v1/planner/owner/pair               {code, label?} join the code's owner
//   GET  /api/v1/planner/owner/devices            this owner's devices
//   POST /api/v1/planner/owner/devices/<id>/revoke {}            revoke one of them
//   GET  /api/v1/planner/drafts?q=&archived=1     list and search
//   POST /api/v1/planner/drafts                   {title?}       a new draft
//   GET  /api/v1/planner/drafts/<id>              one draft
//   POST /api/v1/planner/drafts/<id>/rename       {title, version}
//   POST /api/v1/planner/drafts/<id>/archive      {archived, version}
import { cookieValues } from '../auth.js';
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { createFailureLimiter } from '../login-codes.js';
import { secretsFor } from './actions.js';
import { OPAQUE_ID, PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { OwnerRefused, PAIR_TTL_MS, createOwners, displayCode } from '../planner/owner.js';
import { DraftRefused, createDrafts } from '../planner/drafts.js';

export const PREFIX = '/api/v1/planner/';
export const OWNER_COOKIE_PREFIX = 'nogg-owner-';
export const OWNER_COOKIE_PATH = '/api/v1/planner';
export const OWNER_COOKIE_TTL_S = 400 * 24 * 60 * 60;
const limiters = new WeakMap();

/** The owner cookie's name for a Console on `port`. */
export function ownerCookieName(port) {
  return `${OWNER_COOKIE_PREFIX}${port}`;
}

/** The Set-Cookie value that hands a device its key, or (key null) forgets it. */
export function ownerCookieHeader(port, key) {
  const value = key ?? '';
  const age = key ? OWNER_COOKIE_TTL_S : 0;
  return `${ownerCookieName(port)}=${value}; Max-Age=${age}; Path=${OWNER_COOKIE_PATH}; HttpOnly; SameSite=Strict`;
}

/** The request's route inside the planner: `{kind, id?}`, or null. */
export function plannerRoute(pathname) {
  if (!pathname.startsWith(PREFIX)) return null;
  const rest = pathname.slice(PREFIX.length);
  const fixed = {
    owner: 'owner', 'owner/enrol': 'enrol', 'owner/pair-code': 'pair-code', 'owner/pair': 'pair',
    'owner/devices': 'devices', drafts: 'drafts',
  };
  if (fixed[rest]) return { kind: fixed[rest] };
  let m = /^owner\/devices\/([0-9a-f]{32})\/revoke$/.exec(rest);
  if (m) return { kind: 'revoke', id: m[1] };
  m = /^drafts\/([0-9a-f]{32})(?:\/(rename|archive))?$/.exec(rest);
  if (m) return { kind: m[2] ? m[2] : 'draft', id: m[1] };
  return null;
}

const POSTS = new Set(['enrol', 'pair-code', 'pair', 'revoke', 'drafts', 'rename', 'archive']);
const GETS = new Set(['owner', 'devices', 'drafts', 'draft']);

function bodyOf(ctx) {
  if (!ctx.body || ctx.body.length === 0) return {};
  try {
    const doc = JSON.parse(ctx.body.toString('utf8'));
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : null;
  } catch {
    return null;
  }
}

function searchOf(req) {
  const at = typeof req.url === 'string' ? req.url.indexOf('?') : -1;
  return new URLSearchParams(at >= 0 ? req.url.slice(at + 1) : '');
}

export default {
  name: 'planner',
  auth: true,
  methods: ['GET', 'HEAD', 'POST'],
  match: (pathname) => plannerRoute(pathname),
  /** @param {import('../server.js').RouteContext} ctx */
  handle(ctx) {
    const refuse = (status, code, message, extra = {}, headers = {}) =>
      ctx.sendJson(status, { error: { code, message }, ...extra }, headers);
    const { kind, id } = ctx.params;
    const post = ctx.req.method === 'POST';
    if (post ? !POSTS.has(kind) : !GETS.has(kind)) {
      return refuse(405, 'method_not_allowed', `${ctx.req.method} is not allowed here`, {}, { Allow: post ? 'GET, HEAD' : 'POST' });
    }
    if (post && !csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return refuse(403, 'csrf_required', 'a planner change needs this session\'s X-Nogg-Csrf token');
    }
    const body = post ? bodyOf(ctx) : {};
    if (body === null) return refuse(400, 'bad_request', 'the body is not a JSON object');
    const port = ctx.req.socket?.localPort;
    const now = ctx.deps.now ?? Date.now;
    try {
      const state = openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root });
      const owners = createOwners(state, { now });
      const drafts = createDrafts(state, { now });
      const identity = identityOf(owners, ctx.req.headers.cookie, port);
      const setKey = (made) => ({ 'Set-Cookie': ownerCookieHeader(port, made.key) });

      switch (kind) {
        case 'owner':
          return ctx.sendJson(200, identity ? { enrolled: true, device: identity.device } : { enrolled: false });
        case 'enrol': {
          if (identity) return refuse(409, 'already_enrolled', 'this device is enrolled already');
          const made = owners.enrol(body.label);
          return ctx.sendJson(201, { enrolled: true, device: made.device }, setKey(made));
        }
        case 'pair': {
          if (identity) return refuse(409, 'already_enrolled', 'this device is enrolled already');
          const limiter = limiterFor(ctx.deps, now);
          const who = ctx.req.socket?.remoteAddress ?? 'unknown';
          const wait = limiter.retryAfter(who);
          if (wait > 0) {
            const retryAfterS = Math.ceil(wait / 1000);
            return refuse(429, 'too_many_attempts', `too many failed pairing codes; try again in ${retryAfterS} s`, {},
              { 'Retry-After': String(retryAfterS) });
          }
          try {
            const made = owners.redeemPairCode(body.code, body.label);
            return ctx.sendJson(201, { enrolled: true, device: made.device }, setKey(made));
          } catch (error) {
            if (error instanceof OwnerRefused && error.code === 'bad_code') limiter.fail(who);
            throw error;
          }
        }
        default:
          break;
      }

      // Everything below belongs to an owner.
      if (!identity) return refuse(403, 'owner_required', 'enrol this device or pair it with a code from an enrolled device first');
      switch (kind) {
        case 'pair-code': {
          const { code, expiresAt } = owners.createPairCode(identity);
          return ctx.sendJson(201, { code: displayCode(code), expires_at: new Date(expiresAt).toISOString(), ttl_s: PAIR_TTL_MS / 1000 });
        }
        case 'devices':
          return ctx.sendJson(200, { devices: owners.devices(identity) });
        case 'revoke': {
          const revoked = owners.revoke(identity, id);
          const headers = revoked.id === identity.device ? { 'Set-Cookie': ownerCookieHeader(port, null) } : {};
          return ctx.sendJson(200, { device: revoked }, headers);
        }
        case 'drafts': {
          if (post) return ctx.sendJson(201, { draft: drafts.create(identity.owner, { title: body.title }) });
          const search = searchOf(ctx.req);
          const archived = search.get('archived');
          if (archived !== null && archived !== '0' && archived !== '1') return refuse(400, 'bad_request', 'archived is 0 or 1');
          return ctx.sendJson(200, drafts.list(identity.owner, { q: search.get('q'), archived: archived === '1' }));
        }
        case 'draft':
          return ctx.sendJson(200, { draft: drafts.get(identity.owner, id) });
        case 'rename':
          return ctx.sendJson(200, { draft: drafts.rename(identity.owner, id, { title: body.title, version: body.version }) });
        case 'archive':
          return ctx.sendJson(200, { draft: drafts.setArchived(identity.owner, id, { archived: body.archived, version: body.version }) });
        default:
          return refuse(404, 'not_found', 'nothing is served here');
      }
    } catch (error) {
      if (error instanceof OwnerRefused || error instanceof DraftRefused) {
        return refuse(error.status, error.code, error.message, error.extra ?? {});
      }
      if (error instanceof PlannerUnavailable) return refuse(503, error.code, error.message);
      return refuse(500, 'planner_failed', 'the planner state could not be changed');
    }
  },
};

/** The identity of the first owner cookie that stands for a live device, or null. */
function identityOf(owners, header, port) {
  if (!port) return null;
  for (const value of cookieValues(header, ownerCookieName(port))) {
    const identity = owners.identify(value);
    if (identity && OPAQUE_ID.test(identity.owner)) return identity;
  }
  return null;
}

function limiterFor(deps, now) {
  if (deps.plannerLimiter) return deps.plannerLimiter;
  if (!limiters.has(deps)) limiters.set(deps, createFailureLimiter({ now }));
  return limiters.get(deps);
}
