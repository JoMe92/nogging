// Authenticated, read-only transcript reads for one recorded supervised session (Orchestrator,
// Planning, Lead or specialist; Claude, Codex, or Pi with an exactly matched transcript). The versioned
// nogg API owns session and file access; no request reaches an agent runtime or changes its record.

const PATH = /^\/api\/v1\/chat\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})(\/events|\/history)?$/;
const ERROR_TEXT = Object.freeze({
  unknown_session: 'no recorded supervised Claude, Codex or Pi session has that name',
  pi_identity_unverified: 'the Pi conversation cannot be matched exactly to this session',
  transcript_missing: 'the recorded conversation is not available on this host',
  transcript_unavailable: 'the recorded conversation cannot be read safely',
  bad_cursor: 'the chat cursor must be a non-negative integer',
  source_error: 'the recorded conversation is not available',
});
let inFlight = 0;
const MAX_IN_FLIGHT = 4;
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
function sendReadError(ctx, error) {
  const code = typeof error?.code === 'string' ? error.code : 'source_error';
  const known = Object.hasOwn(ERROR_TEXT, code);
  ctx.sendJson(code === 'unknown_session' ? 404 : code === 'bad_cursor' ? 400 : 503, {
    error: { code: known ? code : 'source_error', message: known ? ERROR_TEXT[code] : ERROR_TEXT.source_error },
  }, { 'Cache-Control': 'no-store' });
}

export default {
  name: 'chat',
  auth: true,
  methods: ['GET'],
  match(pathname) {
    const found = PATH.exec(pathname);
    return found ? { name: found[1], events: found[2] === '/events', ...(found[2] === '/history' ? { history: true } : {}) } : null;
  },
  handle(ctx) {
    if (!ctx.deps.nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the conversation is not available' } });
      return;
    }
    let cursor = null;
    try {
      // `/events?cursor=n` resumes after n; `/history?before=n` is one older page (TASK-CCU-004).
      const paged = ctx.params.events || ctx.params.history;
      cursor = ctx.params.events ? cursorFrom(ctx.req.url ?? '')
        : ctx.params.history ? cursorFrom(ctx.req.url ?? '', 'before', null) : null;
      if (paged && cursor === null) {
        ctx.sendJson(400, { error: { code: 'bad_cursor', message: 'the chat cursor must be a non-negative integer' } });
        return;
      }
      const flag = ctx.params.history ? '--before' : '--cursor';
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

// TASK-CX3-004: where each Orchestrator, Planning and Lead conversation's newest agent message is, for
// the unread marks. Identity and a cursor only, never text; a bounded backward read per conversation,
// a bound on the number of conversations, and the same in-flight bound as the transcript reads.
let unreadRead = null;
export const chatUnread = {
  name: 'chat-unread',
  auth: true,
  methods: ['GET'],
  match(pathname) {
    return pathname === '/api/v1/chat-unread' ? {} : null;
  },
  handle(ctx) {
    if (!ctx.deps.nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the conversations are not available' } });
      return;
    }
    if (!unreadRead) {
      if (inFlight >= MAX_IN_FLIGHT) {
        ctx.sendJson(429, { error: { code: 'busy', message: 'too many conversation reads at once; try again' } }, { 'Retry-After': '1' });
        return;
      }
      inFlight += 1;
      try {
        unreadRead = Promise.resolve(ctx.deps.nogg.call('chat-unread', []));
      } catch (error) {
        unreadRead = Promise.reject(error);
      }
      unreadRead.then(() => {}, () => {}).finally(() => { inFlight -= 1; unreadRead = null; });
    }
    return unreadRead.then((data) => {
      ctx.sendJson(200, { data }, { 'Cache-Control': 'no-store' });
    }, (error) => sendReadError(ctx, error));
  },
};
