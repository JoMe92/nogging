// The orchestrator message routes (console-chat-send-and-voice Decision 2, TASK-CVS-002):
//
//   POST /api/v1/planner/chat-send/<session> {idempotency_key, text, confirmed, agent, conversation, images?}
//
// `images` (TASK-CIM-002) lists at most four ids this login session uploaded; another session's id is refused.
//
// They live under the planner path so that the enrolled device's owner cookie (Path=/api/v1/planner)
// reaches them. server.js has checked the Host, the Origin (required on a POST), the JSON content
// type, the body size and the login session. Here, in this order: the CSRF token, the enrolled
// device, then the idempotency key (a repeat returns the first result and sends nothing),
// and the body with its explicit confirmation. Since TASK-CCC-004 (console-chat-copyable-commands
// Decision 5) a send needs no step-up grant: the valid login on an enrolled device plus the in-app
// confirmation suffice. Dictation needs none either (TASK-CVD-001), and since TASK-AIP-002 the Console
// has no step-up grant at all: a body posted to the old `step-up` path is an ordinary send body and is
// refused by its checks, so a login code in it is never redeemed. Nothing reaches nogg before every
// check has passed.
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { secretsFor } from './actions.js';
import { identityOf } from './planner.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { createChatSender, parseSendBody } from '../chat-send.js';
import { sessionHash } from '../actions.js';
import { imageStoreFor } from './chat-images.js';

import { SESSION_NAME_SOURCE } from '../../web/session-name.js';

const PATH = new RegExp('^/api/v1/planner/chat-send/(' + SESSION_NAME_SOURCE + ')$');
const parts = new WeakMap();

/** The sender of one server (tests hand theirs in through deps). */
export function chatSendFor(deps) {
  if (!parts.has(deps)) {
    const now = deps.now ?? Date.now;
    parts.set(deps, {
      sender: deps.chatSender ?? (deps.nogg && deps.stateDir ? createChatSender({ nogg: deps.nogg, stateDir: deps.stateDir, now }) : null),
    });
  }
  return parts.get(deps);
}

export default {
  name: 'chat-send',
  auth: true,
  methods: ['POST'],
  match(pathname) {
    const found = PATH.exec(pathname);
    if (!found) return null;
    return { kind: 'send', target: found[1] };
  },
  /** @param {import('../server.js').RouteContext} ctx */
  async handle(ctx) {
    const refuse = (status, code, message, headers = {}) =>
      ctx.sendJson(status, { error: { code, message } }, { 'Cache-Control': 'no-store', ...headers });
    if (typeof ctx.deps.stateDir !== 'string' || !ctx.deps.stateDir) {
      return refuse(503, 'send_unavailable', 'this Console was started without its state directory');
    }
    if (!csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return refuse(403, 'csrf_required', 'a message needs this session\'s X-Nogg-Csrf token');
    }
    const origin = ctx.req.headers.origin;
    const own = `${ctx.secureCookie ? 'https:' : 'http:'}//${ctx.req.headers.host}`;
    if (typeof origin !== 'string' || origin !== own) return refuse(403, 'wrong_origin', 'a message needs a request from this Console\'s own origin');
    let identity;
    try {
      const owners = createOwners(openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root }), { now: ctx.deps.now ?? Date.now });
      const found = identityOf(owners, ctx.req.headers.cookie);
      identity = found.ambiguous ? null : found.identity;
    } catch (error) {
      if (error instanceof PlannerUnavailable) return refuse(503, error.code, error.message);
      return refuse(503, 'send_unavailable', 'the enrolled devices cannot be read');
    }
    if (!identity) return refuse(403, 'owner_required', 'only an enrolled device sends a message; enrol or pair this device first');
    const { sender } = chatSendFor(ctx.deps);
    const sessionId = ctx.session.id;

    if (!sender) return refuse(503, 'send_unavailable', 'this Console cannot send messages');
    const request = parseSendBody(ctx.body);
    if (!request.ok) return refuse(request.status, request.code, request.message);
    const target = ctx.params.target;
    const prior = sender.existing({ sessionId, key: request.key, target, text: request.text, images: request.images });
    if (prior?.conflict) return refuse(409, 'idempotency_conflict', 'this idempotency key was used for another message');
    if (prior) {
      const repeated = await prior.done;
      return ctx.sendJson(repeated.status, repeated.status === 200 ? { ...repeated.body, repeat: true } : repeated.body, { 'Cache-Control': 'no-store' });
    }
    let imageBytes = 0;
    if (request.images.length) {
      const store = imageStoreFor(ctx.deps);
      // Reserved synchronously, before the send is awaited, so a parallel send cannot use them too.
      if (!store || !store.reserve(sessionHash(sessionId), request.images)) {
        return refuse(409, 'unknown_image', 'an image of this message is not one this login session uploaded; nothing was sent');
      }
      imageBytes = store.bytesOf(request.images);
    }
    let sent;
    try {
      sent = await sender.send({ sessionId, device: identity.device, key: request.key, target, agent: request.agent,
        conversation: request.conversation, text: request.text, images: request.images, imageBytes });
    } finally {
      if (request.images.length) {
        const store = imageStoreFor(ctx.deps);
        if (sent?.status === 200) store?.markSent(request.images); else store?.release(request.images);
      }
    }
    return ctx.sendJson(sent.status, sent.body, { 'Cache-Control': 'no-store' });
  },
};
