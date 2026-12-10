// GET /api/v1/tickets: the board from the single refresher (TASK-TKT-002). The route only reads
// the refresher's state; it starts no process. `/api/v1/tickets/<id>` is the ticket route.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export default {
  name: 'tickets',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/tickets' ? {} : null),
  async handle(ctx) {
    const source = sourcesOf(ctx.deps).tickets;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the board is not available' } });
      return;
    }
    // HEAD asks for headers only: it reads the state as it is, notes no look and starts nothing.
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, snapshotBody(source.snapshot(), 'nogg could not read the board'));
      return;
    }
    ctx.sendJson(200, snapshotBody(await source.current(), 'nogg could not read the board'));
  },
};
