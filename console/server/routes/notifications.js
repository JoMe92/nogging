// The notification routes of console-agentic-ux Decision 10, below the owner routes so they take
// the owner cookie (its path is /api/v1/planner) and the same checks: a login, an enrolled or
// paired device, and this session's CSRF token on a POST. Until `console.notifications` is true
// (deps.notifications) every one answers 503 `unavailable`, no key is made and no request leaves
// the host.
//
//   GET  /api/v1/planner/owner/notifications              {available, public_key, subscribed, kind, replies}
//   POST /api/v1/planner/owner/notifications/subscribe    {endpoint, kind, replies?}  this device opts in
//   POST /api/v1/planner/owner/notifications/unsubscribe  {}                this device opts out
//   GET  /api/v1/planner/owner/notifications/summary      {needs_you, info, replies}: this owner's visible waiting rows
//        and the Orchestrator replies this device's last push announced, counts only
import { CSRF_HEADER, csrfMatches } from '../csrf.js';
import { secretsFor } from './actions.js';
import { identityOf } from './planner.js';
import { PlannerUnavailable, openPlannerState } from '../planner/store.js';
import { createOwners } from '../planner/owner.js';
import { sourcesOf } from '../tickets-source.js';
import { createWaiting } from '../planner/waiting.js';
import { SubscriptionRefused, createSubscriptions } from '../notifications/subscriptions.js';
import { READ_MS, createNotifier, rowsOf, summaryOf } from '../notifications/notifier.js';
import { loadVapid, sendPush } from '../notifications/push.js';
import { chatReads } from './chat.js';

const PATH = /^\/api\/v1\/planner\/owner\/notifications(?:\/(subscribe|unsubscribe|summary))?$/;
const POSTS = new Set(['subscribe', 'unsubscribe']);
const vapids = new WeakMap();
const notifiers = new WeakMap();

/** The host's VAPID key pair for one server, made at the first need. */
export function vapidFor(deps) {
  if (!vapids.has(deps)) vapids.set(deps, loadVapid(deps.stateDir, deps.notificationsContact ?? null));
  return vapids.get(deps);
}

/**
 * The answers the rows are built from: the attention read (asked, so it reads while someone
 * listens) and the delivery and tickets answers the Console already holds, never woken.
 */
export async function readsOf(deps) {
  const sources = sourcesOf(deps);
  const attention = sources.attention ? (await sources.attention.current())?.data ?? null : null;
  const held = (source) => source?.snapshot?.()?.data ?? null;
  return { attention, delivery: held(sources.delivery), tickets: held(sources.tickets) };
}

const stateOf = (deps) => openPlannerState({ stateDir: deps.stateDir, root: deps.root });

/**
 * The bounded chat-unread read (console-chat-ux-3 Decision 4) for the reply choice; it takes a slot
 * of the same in-flight bound as the transcript reads and reads nothing when none is free.
 */
export async function repliesReadOf(deps) {
  if (!deps.nogg || !chatReads.take()) return null;
  try {
    return await deps.nogg.call('chat-unread', []);
  } finally {
    chatReads.release();
  }
}

/** The notifier of one server, made once; its ticks are driven by start() or by a test. */
export function notifierFor(deps) {
  if (notifiers.has(deps)) return notifiers.get(deps);
  const now = deps.now ?? Date.now;
  const notifier = createNotifier({
    now,
    list: () => createSubscriptions(stateOf(deps), { now }).all(),
    read: () => readsOf(deps),
    readReplies: () => repliesReadOf(deps),
    send: (endpoint) => sendPush(endpoint, vapidFor(deps), { request: deps.pushRequest, now }),
    drop: (sub) => createSubscriptions(stateOf(deps), { now }).remove(sub),
  });
  notifiers.set(deps, notifier);
  return notifier;
}

function bodyOf(body) {
  if (!body || body.length === 0) return {};
  try {
    const doc = JSON.parse(body.toString('utf8'));
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : null;
  } catch {
    return null;
  }
}

export default {
  name: 'notifications',
  auth: true,
  methods: ['GET', 'HEAD', 'POST'],
  match: (pathname) => {
    const m = PATH.exec(pathname);
    return m ? { kind: m[1] ?? 'status' } : null;
  },
  start(deps) {
    if (deps.notifications !== true || typeof deps.stateDir !== 'string' || !deps.stateDir) return () => {};
    try {
      vapidFor(deps); // the key exists before any device asks for it
    } catch {
      return () => {};
    }
    const notifier = notifierFor(deps);
    const timer = setInterval(() => { notifier.tick().catch(() => {}); }, READ_MS);
    timer.unref();
    return () => clearInterval(timer);
  },
  /** @param {import('../server.js').RouteContext} ctx */
  async handle(ctx) {
    const refuse = (status, code, message, headers = {}) => ctx.sendJson(status, { error: { code, message } }, headers);
    if (ctx.deps.notifications !== true) return refuse(503, 'unavailable', 'notifications are off on this Console (console.notifications)');
    const { kind } = ctx.params;
    const post = ctx.req.method === 'POST';
    if (post !== POSTS.has(kind)) {
      return refuse(405, 'method_not_allowed', `${ctx.req.method} is not allowed here`, { Allow: post ? 'GET, HEAD' : 'POST' });
    }
    if (post && !csrfMatches(secretsFor(ctx.deps)?.current() ?? null, ctx.session?.id, ctx.req.headers[CSRF_HEADER])) {
      return refuse(403, 'csrf_required', 'a notification change needs this session\'s X-Nogg-Csrf token');
    }
    const body = post ? bodyOf(ctx.body) : {};
    if (body === null) return refuse(400, 'bad_request', 'the body is not a JSON object');
    const now = ctx.deps.now ?? Date.now;
    try {
      const state = stateOf(ctx.deps);
      const found = identityOf(createOwners(state, { now }), ctx.req.headers.cookie);
      if (found.ambiguous) return refuse(409, 'owner_ambiguous', 'this browser sends the keys of two different owners');
      const { identity } = found;
      if (!identity) return refuse(403, 'owner_required', 'enrol this device or pair it with a code from an enrolled device first');
      const subs = createSubscriptions(state, { now });
      switch (kind) {
        case 'status': {
          const sub = subs.get(identity);
          return ctx.sendJson(200, { available: true, public_key: vapidFor(ctx.deps).publicKey, subscribed: sub !== null, kind: sub?.kind ?? null, replies: sub?.replies === true });
        }
        case 'subscribe': {
          const sub = subs.put(identity, { endpoint: body.endpoint, kind: body.kind, replies: body.replies ?? false });
          return ctx.sendJson(200, { subscribed: true, kind: sub.kind, replies: sub.replies });
        }
        case 'unsubscribe':
          subs.remove(identity);
          return ctx.sendJson(200, { subscribed: false, kind: null, replies: false });
        default: {
          const reads = await readsOf(ctx.deps);
          if (!reads.attention) return refuse(503, 'unavailable', 'the Console cannot count what waits right now');
          const hidden = new Map(createWaiting(state, { now }).list(identity.owner).map((entry) => [entry.key, entry]));
          const replies = notifierFor(ctx.deps).repliesOf(identity.device);
          return ctx.sendJson(200, { ...summaryOf(rowsOf(reads, now()), hidden, now()), replies });
        }
      }
    } catch (error) {
      if (error instanceof SubscriptionRefused) return refuse(error.status, error.code, error.message);
      if (error instanceof PlannerUnavailable) return refuse(503, error.code, error.message);
      return refuse(500, 'notifications_failed', 'the notification setting could not be changed');
    }
  },
};
