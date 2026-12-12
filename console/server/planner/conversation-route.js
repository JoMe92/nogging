// The conversation routes of a planning draft (console-product-workspace TASK-NCW-009), used by
// routes/planner.js once it has the request's owner from the owner cookie:
//
//   GET  /api/v1/planner/drafts/<id>/conversation             the bounded snapshot (?before=<seq>)
//   GET  /api/v1/planner/drafts/<id>/conversation?since=<n>   what changed after cursor n, or a reset
//   POST /api/v1/planner/drafts/<id>/resolve   {request, revision}         abandon an interrupted reply
//   POST /api/v1/planner/drafts/<id>/fork      {seq, revision, request_id, title?}
//   GET  /api/v1/planner/drafts/<id>/export                   the chat as a portable JSON download
//   GET  /api/v1/planner/drafts/<id>/deletion                 what a permanent deletion removes and keeps
//   POST /api/v1/planner/drafts/<id>/delete    {confirm}      delete it for good
//   GET  /api/v1/planner/retention   POST /api/v1/planner/retention {archived_days}
//
// The owner's sweep (retention and orphan cleanup) runs at most once per SWEEP_EVERY_MS per owner,
// on the first planner read after that.
import { createConversations } from './conversation.js';

export const SWEEP_EVERY_MS = 60 * 60_000;
export const GETS = Object.freeze(['conversation', 'export', 'deletion', 'retention']);
export const POSTS = Object.freeze(['resolve', 'fork', 'delete', 'retention']);
const swept = new WeakMap();

/** The conversation route of a path below the planner prefix: `{kind, id?}`, or null. */
export function conversationRoute(rest) {
  if (rest === 'retention') return { kind: 'retention' };
  const m = /^drafts\/([0-9a-f]{32})\/(conversation|resolve|fork|export|deletion|delete)$/.exec(rest);
  return m ? { kind: m[2], id: m[1] } : null;
}

const integer = (value) => (typeof value === 'string' && /^[0-9]{1,9}$/.test(value) ? Number(value) : null);

/** The conversations of an opened planner state, with this server's view of running turns. */
export function conversationsFor(ctx, state, drafts) {
  const live = ctx.deps.plannerLive ?? (() => false);
  return createConversations(state, { drafts, now: ctx.deps.now ?? Date.now, live });
}

/** Run the owner's sweep when it is due; a failure never fails the read that triggered it. */
export function sweepWhenDue(ctx, chats, owner) {
  const now = (ctx.deps.now ?? Date.now)();
  if (!swept.has(ctx.deps)) swept.set(ctx.deps, new Map());
  const last = swept.get(ctx.deps).get(owner);
  if (last !== undefined && now - last < SWEEP_EVERY_MS) return null;
  swept.get(ctx.deps).set(owner, now);
  try {
    return chats.sweep(owner);
  } catch {
    return null;
  }
}

/**
 * Answer one conversation route for `owner`. Refusals are thrown (ConversationRefused) and
 * answered by the planner route like any draft refusal.
 */
export function handleConversation(ctx, { kind, id, owner, body, search, chats }) {
  switch (kind) {
    case 'conversation': {
      const since = search.get('since');
      if (since !== null) return ctx.sendJson(200, chats.since(owner, id, integer(since)));
      const before = search.get('before');
      return ctx.sendJson(200, { reset: true, ...chats.snapshot(owner, id, { before: before === null ? null : integer(before) }) });
    }
    case 'resolve':
      return ctx.sendJson(200, { reset: true, ...chats.resolve(owner, id, { request: body.request, revision: body.revision }) });
    case 'fork': {
      const made = chats.forkAt(owner, id, { seq: body.seq, revision: body.revision, requestId: body.request_id, title: body.title });
      return ctx.sendJson(made.repeat ? 200 : 201, { draft: made.draft, forked_from: { chat: id, seq: body.seq } });
    }
    case 'export':
      return ctx.sendJson(200, chats.export(owner, id), {
        'Content-Disposition': `attachment; filename="planner-chat-${id.slice(0, 8)}.json"`,
        'Cache-Control': 'no-store',
      });
    case 'deletion':
      return ctx.sendJson(200, { preview: chats.deletionPreview(owner, id) });
    case 'delete': {
      const gone = chats.delete(owner, id, { confirm: body.confirm });
      ctx.deps.plannerForget?.(owner, gone.provider_session && { chat: id, ...gone.provider_session });
      return ctx.sendJson(200, { deleted: gone.deleted, formal_records_kept: gone.formal_records_kept });
    }
    case 'retention':
      if (ctx.req.method === 'POST') return ctx.sendJson(200, { retention: chats.setRetention(owner, { archived_days: body.archived_days }) });
      return ctx.sendJson(200, { retention: chats.retention(owner) });
    default:
      return ctx.sendJson(404, { error: { code: 'not_found', message: 'nothing is served here' } });
  }
}
