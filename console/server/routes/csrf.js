// GET /api/v1/csrf: this session's CSRF token for the named actions (console-tickets
// Decision 4). The token is derived from the session id and the current secret, so it needs no
// storage and a rotation kills it.
import { csrfToken } from '../csrf.js';
import { secretsFor } from '../owner-identity.js';

export default {
  name: 'csrf',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/csrf' ? {} : null),
  /** @param {import('../server.js').RouteContext} ctx */
  handle(ctx) {
    const secret = secretsFor(ctx.deps)?.current();
    if (!secret) {
      ctx.sendJson(503, { error: { code: 'actions_unavailable', message: 'this Console was started without its state directory' } });
      return;
    }
    ctx.sendJson(200, { token: csrfToken(secret, ctx.session.id) });
  },
};
