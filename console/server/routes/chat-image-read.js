// The one route that reads a chat image back (console-chat-images-for-agents Decision 2, TASK-CAI-002):
//
//   GET /api/v1/planner/chat-images/<32 hex>  -> the image bytes
//
// A live login (server.js), this session's CSRF token, an enrolled device identity from the owner
// cookie, and an id of a sent, unexpired image that this device uploaded, its file checked again.
// The last three fail alike with 404 not_found, so the answer never tells whether an id exists. No
// audit or log line holds an id.
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { secretsFor } from './actions.js';
import { identityOf } from './planner.js';
import { openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { deviceHash } from '../chat-images.js';
import { imageStoreFor } from './chat-images.js';

const READ_PATH = /^\/api\/v1\/planner\/chat-images\/([0-9a-f]{32})$/;
/** The headers of an image answer: never sniffed, cached, framed, run or shared with another origin. */
export const IMAGE_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Disposition': 'inline',
});

export default {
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

