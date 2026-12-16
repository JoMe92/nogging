// The private planner routes (console-product-workspace TASK-NCW-007). Every one is behind the
// login (server.js runs the session check first); every POST also needs this session's CSRF
// token, and policy.js has already required an Origin and a JSON body. A login is never enough
// to reach a draft: the draft routes also need the owner cookie of an enrolled or paired device
// (planner/owner.js), and they take the owner only from that cookie, never from the request.
// A key is bound to the project, not to the port, so an owner cookie of any port is read and,
// when it was named for another port, handed back under this port's name: moving the Console to
// another port locks nobody out. Cookies of two different owners in one request are refused.
// Enrolments and pairings are limited per login session, pairing codes per owner.
//
//   GET  /api/v1/planner/owner                    is this device enrolled, and as which device
//   POST /api/v1/planner/owner/enrol              {label?}       a new owner with this device
//   POST /api/v1/planner/owner/pair-code          {}             a pairing code for another device
//   POST /api/v1/planner/owner/pair               {code, label?} join the code's owner
//   GET  /api/v1/planner/owner/devices            this owner's devices
//   POST /api/v1/planner/owner/devices/<id>/revoke {}            revoke one of them
//   GET  /api/v1/planner/owner/waiting            this owner's dismissed and deferred waiting rows (TASK-CAX-001)
//   POST /api/v1/planner/owner/waiting/dismiss    {key, revision, until?} hide a row until its revision changes or until
//   POST /api/v1/planner/owner/waiting/restore    {key}          show the row again
//   GET  /api/v1/planner/drafts?q=&archived=1     list and search
//   POST /api/v1/planner/drafts                   {title?}       a new draft
//   GET  /api/v1/planner/drafts/<id>              one draft
//   POST /api/v1/planner/drafts/<id>/rename       {title, version}
//   POST /api/v1/planner/drafts/<id>/archive      {archived, version}
//   GET  /api/v1/planner/chat                     the planning chat's models, efforts and tools (TASK-NCW-008)
//   POST /api/v1/planner/drafts/<id>/turn         {request, message, provider, model, thinking}  an NDJSON stream
//   POST /api/v1/planner/drafts/<id>/turn/cancel  {request}      stop that turn (planner/chat-route.js)
//   …/drafts/<id>/conversation, resolve, fork, export, deletion, delete and …/retention:
//   the conversation and its lifetime (TASK-NCW-009, planner/conversation-route.js)
//   …/drafts/<id>/context…: attached files and project references (TASK-NCW-010, planner/context-route.js)
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { createFailureLimiter } from '../login-codes.js';
import { secretsFor } from './actions.js';
import { OPAQUE_ID, PLANNER_DIR, PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { OwnerRefused, PAIR_TTL_MS, createOwners, displayCode } from '../planner/owner.js';
import { DraftRefused, createDrafts } from '../planner/drafts.js';
import { WaitingRefused, createWaiting } from '../planner/waiting.js';
import { sourcesOf } from '../tickets-source.js';
import { rowsOf } from '../notifications/notifier.js';
import { createPlanArtifacts } from '../planner/artifacts.js';
import { chatCapabilities, streamTurn, turnsFor } from '../planner/chat-route.js';
import { MESSAGE_MAX_BYTES } from '../planner/chat.js';
import * as conversation from '../planner/conversation-route.js';
import * as context from '../planner/context-route.js';
import * as research from '../planner/research-route.js';
import * as comparison from '../planner/comparison-route.js';

export const PREFIX = '/api/v1/planner/';
export const OWNER_COOKIE_PREFIX = 'nogg-owner-';
export const OWNER_COOKIE_PATH = '/api/v1/planner';
export const OWNER_COOKIE_TTL_S = 400 * 24 * 60 * 60;
const OWNER_COOKIE = /^nogg-owner-([0-9]{1,5})$/;
/** How often one login may enrol, one login may fail a pairing code, and one owner may make a code. */
export const RATES = Object.freeze({
  enrol: { max: 3, globalMax: 30, windowMs: 60 * 60_000 },
  pair: { max: 5, globalMax: 60, windowMs: 60_000 },
  pairCode: { max: 10, globalMax: 100, windowMs: 10 * 60_000 },
});
const limiters = new WeakMap();

/** The owner cookie's name for a Console on `port`. */
export function ownerCookieName(port) {
  return `${OWNER_COOKIE_PREFIX}${port}`;
}

/** The Set-Cookie value that hands a device its key, or (key null) forgets it. */
export function ownerCookieHeader(port, key, secure = false) {
  const value = key ?? '';
  const age = key ? OWNER_COOKIE_TTL_S : 0;
  return `${ownerCookieName(port)}=${value}; Max-Age=${age}; Path=${OWNER_COOKIE_PATH}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

/** The request's route inside the planner: `{kind, id?}`, or null. */
export function plannerRoute(pathname) {
  if (!pathname.startsWith(PREFIX)) return null;
  const rest = pathname.slice(PREFIX.length);
  const fixed = {
    owner: 'owner', 'owner/enrol': 'enrol', 'owner/pair-code': 'pair-code', 'owner/pair': 'pair',
    'owner/devices': 'devices', 'owner/waiting': 'waiting',
    'owner/waiting/dismiss': 'waiting-dismiss', 'owner/waiting/restore': 'waiting-restore', drafts: 'drafts', chat: 'chat',
  };
  if (fixed[rest]) return { kind: fixed[rest] };
  let m = /^owner\/devices\/([0-9a-f]{32})\/revoke$/.exec(rest);
  if (m) return { kind: 'revoke', id: m[1] };
  m = /^drafts\/([0-9a-f]{32})(?:\/(rename|archive))?$/.exec(rest);
  if (m) return { kind: m[2] ? m[2] : 'draft', id: m[1] };
  m = /^drafts\/([0-9a-f]{32})\/turn(\/cancel)?$/.exec(rest);
  if (m) return { kind: m[2] ? 'cancel' : 'turn', id: m[1] };
  return conversation.conversationRoute(rest) ?? context.contextRoute(rest) ?? comparison.comparisonRoute(rest) ?? research.researchRoute(rest);
}

const POSTS = new Set(['waiting-dismiss', 'waiting-restore', 'enrol', 'pair-code', 'pair', 'revoke', 'drafts', 'rename', 'archive', 'turn', 'cancel', ...conversation.POSTS, ...context.POSTS, ...comparison.POSTS, ...research.POSTS]);
const GETS = new Set(['waiting', 'owner', 'devices', 'drafts', 'draft', 'chat', ...conversation.GETS, ...context.GETS, ...comparison.GETS, ...research.GETS]);

function bodyOf(ctx) {
  if (!ctx.body || ctx.body.length === 0) return {};
  try {
    const doc = JSON.parse(ctx.body.toString('utf8'));
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : null;
  } catch {
    return null;
  }
}

/** How often expired uploads are looked for across every owner. */
export const UPLOAD_SWEEP_MS = 5 * 60 * 1000;

/**
 * The row keys of the waiting list built only from the answers the Console already holds; starts
 * no read. Null without a held attention answer, so a full record then drops its oldest entry.
 */
export function heldLiveKeys(deps, nowMs) {
  try {
    const sources = sourcesOf(deps);
    const held = (source) => source?.snapshot?.()?.data ?? null;
    const attention = held(sources.attention);
    if (!attention) return null;
    return new Set(rowsOf({ attention, delivery: held(sources.delivery), tickets: held(sources.tickets) }, nowMs).map((row) => row.key));
  } catch {
    return null;
  }
}

/**
 * Remove every owner's expired uploads. Planner state that does not exist yet is not created;
 * a failure is left for the next sweep. @returns {number} the uploads removed
 */
export function sweepUploads(deps) {
  if (!existsSync(join(deps.stateDir, PLANNER_DIR))) return 0;
  try {
    const ctx = { deps };
    const state = openPlannerState({ stateDir: deps.stateDir, root: deps.root });
    const drafts = createDrafts(state, { now: deps.now ?? Date.now });
    return context.contextFor(ctx, state, conversation.conversationsFor(ctx, state, drafts)).sweep();
  } catch {
    return 0;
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
  /** Abandoned uploads are removed on a timer, not only when their draft is next opened. */
  start(deps) {
    if (typeof deps.stateDir !== 'string' || !deps.stateDir) return () => {};
    const sweep = () => sweepUploads(deps);
    sweep();
    const timer = setInterval(sweep, UPLOAD_SWEEP_MS);
    timer.unref();
    return () => clearInterval(timer);
  },
  /** @param {import('../server.js').RouteContext} ctx */
  async handle(ctx) {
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
    const failed = (error) => {
      if (error instanceof OwnerRefused || error instanceof DraftRefused || error instanceof WaitingRefused) {
        return refuse(error.status, error.code, error.message, error.extra ?? {});
      }
      if (error instanceof PlannerUnavailable) return refuse(503, error.code, error.message);
      return refuse(500, 'planner_failed', 'the planner state could not be changed');
    };
    try {
      const state = openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root });
      const owners = createOwners(state, { now });
      const drafts = createDrafts(state, { now });
      const plans = createPlanArtifacts(state, drafts, { now });
      const found = identityOf(owners, ctx.req.headers.cookie);
      if (found.ambiguous) {
        return refuse(409, 'owner_ambiguous', 'this browser sends the keys of two different owners; clear its cookies for this Console and pair it again');
      }
      const { identity } = found;
      const setKey = (made) => ({ 'Set-Cookie': ownerCookieHeader(port, made.key, ctx.secureCookie) });
      const session = ctx.session?.id ?? 'none';
      const limited = (name, key, what) => {
        const wait = limiterFor(ctx.deps, name, now).retryAfter(key);
        if (wait <= 0) return null;
        const retryAfterS = Math.ceil(wait / 1000);
        return refuse(429, 'too_many_attempts', `${what}; try again in ${retryAfterS} s`, {}, { 'Retry-After': String(retryAfterS) });
      };
      // A key that came under another port's cookie name is handed back under this one.
      if (identity && port && found.name !== ownerCookieName(port) && found.key) {
        const headers = { 'Set-Cookie': [ownerCookieHeader(port, found.key, ctx.secureCookie), forgetCookie(found.name, ctx.secureCookie)] };
        const send = ctx.sendJson;
        ctx.sendJson = (status, value, extra = {}) => send(status, value, extra['Set-Cookie'] ? extra : { ...headers, ...extra });
      }

      switch (kind) {
        case 'owner':
          return ctx.sendJson(200, identity ? { enrolled: true, device: identity.device } : { enrolled: false });
        case 'enrol': {
          if (identity) return refuse(409, 'already_enrolled', 'this device is enrolled already');
          const stop = limited('enrol', session, 'too many enrolments from this login');
          if (stop) return stop;
          limiterFor(ctx.deps, 'enrol', now).fail(session);
          const made = await owners.enrol(body.label);
          return ctx.sendJson(201, { enrolled: true, device: made.device }, setKey(made));
        }
        case 'pair': {
          if (identity) return refuse(409, 'already_enrolled', 'this device is enrolled already');
          const stop = limited('pair', session, 'too many failed pairing codes');
          if (stop) return stop;
          try {
            const made = await owners.redeemPairCode(body.code, body.label);
            return ctx.sendJson(201, { enrolled: true, device: made.device }, setKey(made));
          } catch (error) {
            if (error instanceof OwnerRefused && error.code === 'bad_code') limiterFor(ctx.deps, 'pair', now).fail(session);
            throw error;
          }
        }
        default:
          break;
      }

      // Everything below belongs to an owner.
      if (!identity) return refuse(403, 'owner_required', 'enrol this device or pair it with a code from an enrolled device first');
      const chats = conversation.conversationsFor(ctx, state, drafts);
      await conversation.sweepWhenDue(ctx, chats, identity.owner);
      if (conversation.conversationRoute(ctx.pathname.slice(PREFIX.length))) {
        return await conversation.handleConversation(ctx, { kind, id, owner: identity.owner, body, search: searchOf(ctx.req), chats, plans });
      }
      const attachments = context.contextFor(ctx, state, chats);
      if (context.contextRoute(ctx.pathname.slice(PREFIX.length))) {
        return context.handleContext(ctx, { kind, id, item: ctx.params.item, owner: identity.owner, body, search: searchOf(ctx.req), context: attachments }).catch(failed);
      }
      if (comparison.comparisonRoute(ctx.pathname.slice(PREFIX.length))) {
        return comparison.handleComparison(ctx, { kind, id, comparison: ctx.params.comparison, owner: identity.owner, body, state, context: attachments });
      }
      if (research.researchRoute(ctx.pathname.slice(PREFIX.length))) {
        return research.handleResearch(ctx, { kind, id, item: ctx.params.item, owner: identity.owner, body, state });
      }
      switch (kind) {
        case 'pair-code': {
          const stop = limited('pairCode', identity.owner, 'too many pairing codes');
          if (stop) return stop;
          limiterFor(ctx.deps, 'pairCode', now).fail(identity.owner);
          const { code, expiresAt } = owners.createPairCode(identity);
          return ctx.sendJson(201, { code: displayCode(code), expires_at: new Date(expiresAt).toISOString(), ttl_s: PAIR_TTL_MS / 1000 });
        }
        case 'waiting':
          return ctx.sendJson(200, { entries: createWaiting(state, { now }).list(identity.owner) });
        case 'waiting-dismiss':
          return ctx.sendJson(200, { entries: createWaiting(state, { now }).put(identity.owner, { key: body.key, revision: body.revision, until: body.until }, { live: () => heldLiveKeys(ctx.deps, now()) }) });
        case 'waiting-restore':
          return ctx.sendJson(200, { entries: createWaiting(state, { now }).remove(identity.owner, body.key) });
        case 'devices':
          return ctx.sendJson(200, { devices: owners.devices(identity) });
        case 'revoke': {
          const revoked = await owners.revoke(identity, id);
          const headers = revoked.id === identity.device ? { 'Set-Cookie': ownerCookieHeader(port, null, ctx.secureCookie) } : {};
          return ctx.sendJson(200, { device: revoked }, headers);
        }
        case 'drafts': {
          if (post) {
            const repeat = drafts.byRequest(identity.owner, body.request_id);
            const draft = drafts.create(identity.owner, { title: body.title, requestId: body.request_id });
            return ctx.sendJson(repeat ? 200 : 201, { draft });
          }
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
        case 'chat':
          return chatCapabilities(ctx.deps).then((caps) => ctx.sendJson(200, caps),
            () => refuse(503, 'unavailable', 'the planning chat cannot say what it offers right now'));
        case 'turn':
          drafts.get(identity.owner, id); // another owner's draft, or none: unknown_draft
          return streamTurn(ctx, {
            owner: identity.owner, chat: id, body, refuse,
            // Looked up again on every heartbeat: a revoked device must not keep a turn running.
            deviceActive: () => identityOf(owners, ctx.req.headers.cookie).identity?.device === identity.device,
            ledger: conversation.turnLedger(chats, identity.owner, id, {
              now, maxBytes: MESSAGE_MAX_BYTES, attach: (request) => attachments.take(identity.owner, id, request),
              unattach: (request) => attachments.untake(identity.owner, id, request),
            }),
          });
        case 'cancel': {
          const stopped = turnsFor(ctx.deps).cancel({ owner: identity.owner, chat: id, request: body.request });
          return stopped ? ctx.sendJson(202, { cancelled: true })
            : refuse(404, 'no_turn', 'no turn of yours with that request runs in this chat');
        }
        default:
          return refuse(404, 'not_found', 'nothing is served here');
      }
    } catch (error) {
      return failed(error);
    }
  },
};

/** Every owner cookie of a request, whatever port it was named for: `[name, value]` pairs, at most 8. */
export function ownerCookies(header) {
  if (typeof header !== 'string') return [];
  const found = [];
  for (const pair of header.split(';')) {
    const at = pair.indexOf('=');
    const name = at > 0 ? pair.slice(0, at).trim() : '';
    if (OWNER_COOKIE.test(name)) found.push([name, pair.slice(at + 1).trim()]);
  }
  return found.slice(0, 8);
}

/**
 * The identity the request's owner cookies stand for. Keys of the same owner (one device's cookie
 * under an old and a new port name) are one identity; keys of two owners are ambiguous, never a
 * choice, so a cookie planted by another page on the same host cannot switch the owner silently.
 */
export function identityOf(owners, header) {
  let chosen = null;
  for (const [name, value] of ownerCookies(header)) {
    const identity = owners.identify(value);
    if (!identity || !OPAQUE_ID.test(identity.owner)) continue;
    if (chosen && chosen.identity.owner !== identity.owner) return { ambiguous: true, identity: null };
    if (!chosen) chosen = { identity, name, key: value };
  }
  return chosen ?? { identity: null };
}

/** The Set-Cookie value that removes a cookie of another port's name. */
function forgetCookie(name, secure = false) {
  return `${name}=; Max-Age=0; Path=${OWNER_COOKIE_PATH}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

function limiterFor(deps, name, now) {
  if (!limiters.has(deps)) limiters.set(deps, new Map());
  const mine = limiters.get(deps);
  if (!mine.has(name)) mine.set(name, deps.plannerLimiters?.[name] ?? createFailureLimiter({ ...RATES[name], now }));
  return mine.get(name);
}
