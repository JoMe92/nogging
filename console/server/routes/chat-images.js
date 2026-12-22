// The image upload of the orchestrator chat (console-chat-images-and-model-switch Decision 1, TASK-CIM-002):
//
//   POST /api/v1/planner/chat-images {type, data}  -> {id}
//
// It lives under the planner path so the enrolled device's owner cookie reaches it. server.js has
// checked the Host, the Origin header's presence, the JSON content type, the body size (the route's
// own limit, set to the largest image) and the login session. Here, in this order and before the body
// is decoded: the CSRF token, this Console's own Origin and the enrolled device. Then the store checks
// the image and keeps it privately. The answer is the id only, never a path.
// The one read back is routes/chat-image-read.js.
import { ownerOf } from '../owner-gate.js';
import { sessionHash } from '../actions.js';
import { UPLOAD_BODY_MAX_BYTES, createImageStore, deviceHash, parseImageBody } from '../chat-images.js';

const stores = new WeakMap();

/** The image store of one server, shared with the send route (tests hand theirs in through deps). */
export function imageStoreFor(deps) {
  if (!stores.has(deps)) {
    stores.set(deps, deps.imageStore ?? (typeof deps.stateDir === 'string' && deps.stateDir
      ? createImageStore({ stateDir: deps.stateDir, now: deps.now ?? Date.now,
        logError: deps.logError ?? console.error }) : null));
  }
  return stores.get(deps);
}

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
    const identity = ownerOf(ctx, refuse, {
      need: 'an image',
      only: 'only an enrolled device sends an image; enrol or pair this device first',
      unavailable: 'images_unavailable',
    });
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
