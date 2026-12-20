// The image upload of the orchestrator chat (console-chat-images-and-model-switch Decision 1, TASK-CIM-002):
//
//   POST /api/v1/planner/chat-images {type, data}  -> {id}
//
// It lives under the planner path so the enrolled device's owner cookie reaches it. server.js has
// checked the Host, the Origin header's presence, the JSON content type, the body size (the route's
// own limit, set to the largest image) and the login session. Here, in this order and before the body
// is decoded: the CSRF token, this Console's own Origin and the enrolled device. Then the store checks
// the image and keeps it privately. The answer is the id only, never a path.
//
//   GET /api/v1/planner/chat-images/<32 hex>  -> the image bytes (TASK-CAI-002, design Decision 2)
//
// The one route that reads an image back: a live login (server.js), this session's CSRF token, an
// enrolled device identity from the owner cookie, and an id of a sent, unexpired image that this
// device uploaded, its file checked again. The last three fail alike with 404 not_found, so the
// answer never tells whether an id exists. No audit or log line holds an id.
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { secretsFor } from './actions.js';
import { sessionHash } from '../actions.js';
import { identityOf } from './planner.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { UPLOAD_BODY_MAX_BYTES, createImageStore, deviceHash, parseImageBody } from '../chat-images.js';

const stores = new WeakMap();

/** The image store of one server, shared with the send route (tests hand theirs in through deps). */
export function imageStoreFor(deps) {
  if (!stores.has(deps)) {
    stores.set(deps, deps.imageStore ?? (typeof deps.stateDir === 'string' && deps.stateDir
      ? createImageStore({ stateDir: deps.stateDir, now: deps.now ?? Date.now }) : null));
  }
  return stores.get(deps);
}

/**
 * The checks a send needs except its confirmation: CSRF, own Origin, enrolled device. Returns the
 * device identity, or null after answering the refusal.
 */
export function ownerOf(ctx, refuse, noun) {
  if (!csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
    refuse(403, 'csrf_required', `${noun} needs this session's X-Nogg-Csrf token`);
    return null;
  }
  const origin = ctx.req.headers.origin;
  if (typeof origin !== 'string' || origin !== `${ctx.secureCookie ? 'https:' : 'http:'}//${ctx.req.headers.host}`) {
    refuse(403, 'wrong_origin', `${noun} needs a request from this Console's own origin`);
    return null;
  }
  try {
    const owners = createOwners(openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root }), { now: ctx.deps.now ?? Date.now });
    const found = identityOf(owners, ctx.req.headers.cookie);
    if (found.ambiguous || !found.identity) {
      refuse(403, 'owner_required', `only an enrolled device sends ${noun}; enrol or pair this device first`);
      return null;
    }
    return found.identity;
  } catch (error) {
    if (error instanceof PlannerUnavailable) refuse(503, error.code, error.message);
    else refuse(503, 'images_unavailable', 'the enrolled devices cannot be read');
    return null;
  }
}

const READ_PATH = /^\/api\/v1\/planner\/chat-images\/([0-9a-f]{32})$/;
/** The headers of an image answer: never sniffed, cached, framed, run or shared with another origin. */
export const IMAGE_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Disposition': 'inline',
});

export const chatImageRead = {
  name: 'chat-image-read',
  auth: true,
  methods: ['GET'],
  match(pathname) {
    const found = READ_PATH.exec(pathname);
    return found ? { kind: 'read', id: found[1] } : null;
  },
  /** @param {import('../server.js').RouteContext} ctx */
  async handle(ctx) {
    const notFound = () => ctx.sendJson(404, { error: { code: 'not_found', message: 'nothing is served here' } }, { 'Cache-Control': 'no-store' });
    if (!csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return ctx.sendJson(403, { error: { code: 'csrf_required', message: 'an image needs this session\'s X-Nogg-Csrf token' } }, { 'Cache-Control': 'no-store' });
    }
    if (typeof ctx.deps.stateDir !== 'string' || !ctx.deps.stateDir) return notFound();
    let identity = null;
    try {
      const owners = createOwners(openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root }), { now: ctx.deps.now ?? Date.now });
      const found = identityOf(owners, ctx.req.headers.cookie);
      identity = found.ambiguous ? null : found.identity;
    } catch { identity = null; }
    if (!identity || typeof identity.device !== 'string' || !identity.device) return notFound();
    let image = null;
    try { image = imageStoreFor(ctx.deps)?.readOwn(deviceHash(identity.device), ctx.params.id) ?? null; } catch { image = null; }
    if (!image) return notFound();
    return ctx.send(200, image.data, { 'Content-Type': image.type, 'Content-Length': String(image.data.length), ...IMAGE_HEADERS });
  },
};

export default {
  name: 'chat-images',
  auth: true,
  methods: ['POST'],
  maxBodyBytes: UPLOAD_BODY_MAX_BYTES,
  /** TASK-CIM-003: the store is pruned when the Console starts (and on each upload). */
  start(deps) {
    try { imageStoreFor(deps)?.prune(); } catch { /* the next upload prunes again */ }
    return null;
  },
  match(pathname) {
    return pathname === '/api/v1/planner/chat-images' ? { kind: 'upload' } : null;
  },
  /** @param {import('../server.js').RouteContext} ctx */
  async handle(ctx) {
    const refuse = (status, code, message) => ctx.sendJson(status, { error: { code, message } }, { 'Cache-Control': 'no-store' });
    if (typeof ctx.deps.stateDir !== 'string' || !ctx.deps.stateDir) {
      return refuse(503, 'images_unavailable', 'this Console was started without its state directory');
    }
    const identity = ownerOf(ctx, refuse, 'an image');
    if (!identity) return undefined;
    const store = imageStoreFor(ctx.deps);
    if (!store) return refuse(503, 'images_unavailable', 'this Console cannot keep images');
    const request = parseImageBody(ctx.body);
    if (!request.ok) return refuse(request.status, request.code, request.message);
    let stored;
    try {
      stored = store.put({ sessionHash: sessionHash(ctx.session.id), deviceHash: deviceHash(identity.device), type: request.type, data: request.data });
    } catch {
      return refuse(503, 'images_unavailable', 'the image could not be stored');
    } finally {
      request.data.fill(0);
    }
    if (!stored.ok) return refuse(stored.status, stored.code, stored.message);
    return ctx.sendJson(201, { id: stored.id }, { 'Cache-Control': 'no-store' });
  },
};
