// GET /api/v1/loops: the loop definitions of the Agents page's Loops group, from their shared
// refresher. Loops are not sessions: a loop is a schedule with a last and a next run, and the
// sessions a loop starts are listed by the sessions answer. The route only reads the refresher's
// state; it starts no process, and a read is shared by every browser. GET and HEAD only.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export default {
  name: 'loops',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/loops' ? {} : null),
  async handle(ctx) {
    const source = sourcesOf(ctx.deps).loops;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the list of loops is not available' } });
      return;
    }
    // HEAD asks for headers only: it reads the state as it is, notes no look and starts nothing.
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, snapshotBody(source.snapshot(), 'nogg could not read the loops'));
      return;
    }
    ctx.sendJson(200, snapshotBody(await source.current(), 'nogg could not read the loops'));
  },
};
