// Authenticated, read-only transcript reads for one recorded supervised session (Orchestrator,
// Planning, Lead or specialist; Claude, Codex, or Pi with an exactly matched transcript). The versioned
// nogg API owns session and file access; no request reaches an agent runtime or changes its record.

import { SESSION_NAME_SOURCE } from '../../web/session-name.js';

const PATH = new RegExp('^/api/v1/chat/(' + SESSION_NAME_SOURCE + ')(/events|/history|/message)?$');
const ERROR_TEXT = Object.freeze({
  unknown_session: 'no recorded supervised Claude, Codex or Pi session has that name',
  pi_identity_unverified: 'the Pi conversation cannot be matched exactly to this session',
  transcript_missing: 'the recorded conversation is not available on this host',
  transcript_unavailable: 'the recorded conversation cannot be read safely',
  bad_cursor: 'the chat cursor must be a non-negative integer',
  message_missing: 'no message of that conversation ends at that cursor',
  source_error: 'the recorded conversation is not available',
});
let inFlight = 0;
const MAX_IN_FLIGHT = 4;
/** The one in-flight bound of every conversation read, shared with the unread read (TASK-CX3-004). */
export const chatReads = Object.freeze({
  take() { if (inFlight >= MAX_IN_FLIGHT) return false; inFlight += 1; return true; },
  release() { inFlight -= 1; },
});
// One running read per session, direction and cursor: browsers asking for the same page at once
// share it, and the in-flight bound counts it once (TASK-AIL-002).
const running = new Map();

function cursorFrom(url, key = 'cursor', fallback = 0) {
  const values = new URL(url, 'http://console.invalid').searchParams.getAll(key);
  if (values.length > 1) return null;
  const raw = values[0] ?? null;
  if (raw === null) return fallback;
  if (!/^(0|[1-9][0-9]{0,15})$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/** The one error answer of a chat read, whether its source threw or its read rejected. */
export function sendReadError(ctx, error) {
  const code = typeof error?.code === 'string' ? error.code : 'source_error';
  const known = Object.hasOwn(ERROR_TEXT, code);
  const status = { unknown_session: 404, message_missing: 404, bad_cursor: 400 }[code] ?? 503;
  ctx.sendJson(status, {
    error: { code: known ? code : 'source_error', message: known ? ERROR_TEXT[code] : ERROR_TEXT.source_error },
  }, { 'Cache-Control': 'no-store' });
}

export default {
  name: 'chat',
  auth: true,
  methods: ['GET'],
  match(pathname) {
    const found = PATH.exec(pathname);
    if (!found) return null;
    return { name: found[1], events: found[2] === '/events', ...(found[2] === '/history' ? { history: true } : {}),
      ...(found[2] === '/message' ? { message: true } : {}) };
  },
  handle(ctx) {
    if (!ctx.deps.nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the conversation is not available' } });
      return;
    }
    let cursor = null;
    try {
      // `/events?cursor=n` resumes after n; `/history?before=n` is one older page (TASK-CCU-004).
      // `/message?cursor=n` is the one message ending at n, read whole (TASK-HS4-002).
      const paged = ctx.params.events || ctx.params.history || ctx.params.message;
      cursor = ctx.params.events ? cursorFrom(ctx.req.url ?? '')
        : ctx.params.history ? cursorFrom(ctx.req.url ?? '', 'before', null)
          : ctx.params.message ? cursorFrom(ctx.req.url ?? '', 'cursor', null) : null;
      if (paged && cursor === null) {
        ctx.sendJson(400, { error: { code: 'bad_cursor', message: 'the chat cursor must be a non-negative integer' } });
        return;
      }
      const flag = ctx.params.history ? '--before' : ctx.params.message ? '--message' : '--cursor';
      const args = [ctx.params.name, ...(cursor === null ? [] : [flag, String(cursor)])];
      const key = JSON.stringify([ctx.params.name, flag, cursor]);
      let read = running.get(key);
      if (!read) {
        if (inFlight >= MAX_IN_FLIGHT) {
          ctx.sendJson(429, { error: { code: 'busy', message: 'too many conversation reads at once; try again' } }, { 'Retry-After': '1' });
          return;
        }
        inFlight += 1;
        try {
          read = Promise.resolve(ctx.deps.nogg.call('chat', args));
        } catch (error) {
          read = Promise.reject(error);
        }
        running.set(key, read);
        read.then(() => {}, () => {}).finally(() => { inFlight -= 1; running.delete(key); });
      }
      return read.then((data) => {
        ctx.sendJson(200, { data }, { 'Cache-Control': 'no-store' });
      }, (error) => sendReadError(ctx, error));
    } catch (error) {
      sendReadError(ctx, error);
    }
  },
};

