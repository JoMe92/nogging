// Authenticated, read-only transcript reads for one recorded supervised session (Orchestrator,
// Planning, Lead or specialist; Claude, Codex, or Pi with an exactly matched transcript). The versioned
// nogg API owns session and file access; no request reaches an agent runtime or changes its record.

const PATH = /^\/api\/v1\/chat\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})(\/events)?$/;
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

function cursorFrom(url) {
  const values = new URL(url, 'http://console.invalid').searchParams.getAll('cursor');
  if (values.length > 1) return null;
  const raw = values[0] ?? null;
  if (raw === null) return 0;
  if (!/^(0|[1-9][0-9]{0,15})$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

export default {
  name: 'chat',
  auth: true,
  methods: ['GET'],
  match(pathname) {
    const found = PATH.exec(pathname);
    return found ? { name: found[1], events: Boolean(found[2]) } : null;
  },
  handle(ctx) {
    if (!ctx.deps.nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the conversation is not available' } });
      return;
    }
    if (inFlight >= MAX_IN_FLIGHT) {
      ctx.sendJson(429, { error: { code: 'busy', message: 'too many conversation reads at once; try again' } }, { 'Retry-After': '1' });
      return;
    }
    let cursor = null;
    try {
      cursor = ctx.params.events ? cursorFrom(ctx.req.url ?? '') : null;
      if (ctx.params.events && cursor === null) {
        ctx.sendJson(400, { error: { code: 'bad_cursor', message: 'the chat cursor must be a non-negative integer' } });
        return;
      }
      const args = [ctx.params.name, ...(cursor === null ? [] : ['--cursor', String(cursor)])];
      const read = ctx.deps.nogg.call('chat', args);
      inFlight += 1;
      return Promise.resolve(read).then((data) => {
        ctx.sendJson(200, { data }, { 'Cache-Control': 'no-store' });
      }, (error) => {
        const code = typeof error?.code === 'string' ? error.code : 'source_error';
        const known = Object.hasOwn(ERROR_TEXT, code);
        ctx.sendJson(code === 'unknown_session' ? 404 : code === 'bad_cursor' ? 400 : 503, {
          error: { code: known ? code : 'source_error', message: known ? ERROR_TEXT[code] : ERROR_TEXT.source_error },
        }, { 'Cache-Control': 'no-store' });
      }).finally(() => { inFlight -= 1; });
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'source_error';
      const known = Object.hasOwn(ERROR_TEXT, code);
      ctx.sendJson(code === 'unknown_session' ? 404 : code === 'bad_cursor' ? 400 : 503, {
        error: { code: known ? code : 'source_error', message: known ? ERROR_TEXT[code] : ERROR_TEXT.source_error },
      }, { 'Cache-Control': 'no-store' });
    }
  },
};
