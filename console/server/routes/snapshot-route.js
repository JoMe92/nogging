// Each snapshot endpoint has the same route name, path segment and source key.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export function snapshotRoute(name, unavailable, fallback) {
  const path = `/api/v1/${name}`;
  return {
    name,
    auth: true,
    methods: ['GET', 'HEAD'],
    match: (pathname) => (pathname === path ? {} : null),
    async handle(ctx) {
      const source = sourcesOf(ctx.deps)[name];
      if (!source) {
        ctx.sendJson(503, { error: { code: 'unavailable', message: unavailable } });
        return;
      }
      // HEAD must not register a viewer or start a refresh.
      const snapshot = ctx.req.method === 'HEAD' ? source.snapshot() : await source.current();
      ctx.sendJson(200, snapshotBody(snapshot, fallback));
    },
  };
}
