// POST /api/v1/login: redeem a one-time login code for a session cookie (design Decision 4).
// server.js has already refused any other method, a missing or foreign Origin and a body
// that is not `application/json` or is too large. This handler reads `{"code": "<code>"}`
// and asks the Console's auth (server/auth.js, handed in as `deps.auth`); the failure limiter
// lives there, so a refused attempt never reaches the code store once the limit is hit.

export default {
  name: 'login',
  auth: false,
  methods: ['POST'],
  match: (pathname) => (pathname === '/api/v1/login' ? {} : null),
  /** @param {import('../server.js').RouteContext} ctx */
  handle(ctx) {
    const auth = ctx.deps.auth;
    if (!auth) {
      ctx.sendJson(503, { error: { code: 'login_unavailable', message: 'this Console was started without a login' } });
      return;
    }
    const code = codeFrom(ctx.body);
    if (code === null) {
      ctx.sendJson(400, { error: { code: 'bad_request', message: 'a login takes {"code": "<code>"}' } });
      return;
    }
    const result = auth.login(code, ctx.req);
    if (!result.ok) {
      const headers = result.retryAfterS ? { 'Retry-After': String(result.retryAfterS) } : {};
      ctx.sendJson(result.status, { error: { code: result.code, message: result.message } }, headers);
      return;
    }
    ctx.sendJson(200, { ok: true }, { 'Set-Cookie': result.setCookie });
  },
};

/** The `code` string of a JSON body, or null. */
export function codeFrom(body) {
  if (!body || body.length === 0) return null;
  let doc;
  try {
    doc = JSON.parse(body.toString('utf8'));
  } catch {
    return null;
  }
  return doc && typeof doc === 'object' && !Array.isArray(doc) && typeof doc.code === 'string' ? doc.code : null;
}
