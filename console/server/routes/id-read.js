/** Each route owns its four slots, independent of other kinds of reads. */
export const MAX_IN_FLIGHT = 4;

export function idRead({ name, path, param, idOf, verb, unavailable, busy, failed, notFound }) {
  let inFlight = 0;
  return {
    name,
    auth: true,
    methods: ['GET', 'HEAD'],
    // Claim malformed segments too, so they get the route's own 404.
    match: (pathname) => (path.test(pathname) ? { [param]: idOf(pathname) } : null),
    async handle(ctx) {
      const id = ctx.params[param];
      if (id === null) {
        ctx.sendJson(404, notFound.invalid);
        return;
      }
      const nogg = ctx.deps.nogg;
      if (!nogg) {
        ctx.sendJson(503, { error: { code: 'unavailable', message: unavailable } });
        return;
      }
      if (ctx.req.method === 'HEAD') {
        ctx.sendJson(200, {});
        return;
      }
      if (inFlight >= MAX_IN_FLIGHT) {
        ctx.sendJson(429, { error: { code: 'busy', message: busy } }, { 'Retry-After': '1' });
        return;
      }
      inFlight += 1;
      try {
        const data = await nogg.call(verb, [id]);
        ctx.sendJson(200, { fetched_at: new Date().toISOString(), data });
      } catch (error) {
        const mapped = notFound.fromError(error?.code);
        if (mapped) ctx.sendJson(mapped.status, mapped.body);
        else ctx.sendJson(502, { error: { code: 'source_error', message: failed } });
      } finally {
        inFlight -= 1;
      }
    },
  };
}
