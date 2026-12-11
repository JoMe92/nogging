// GET /api/v1/health: the health panel of the Cockpit's "Today" page from its shared refresher
// (console-observability Decisions 2 and 4). The route only reads the refresher's state; it starts
// no process of its own, and one read every 15 seconds is shared by every browser. GET and HEAD
// only: the panel adds no write, and `nogg api health` itself changes nothing it reads.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export default {
  name: 'health',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/health' ? {} : null),
  async handle(ctx) {
    const source = sourcesOf(ctx.deps).health;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the health panel is not available' } });
      return;
    }
    // HEAD asks for headers only: it reads the state as it is, notes no look and starts nothing.
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, snapshotBody(source.snapshot(), 'nogg could not read the health'));
      return;
    }
    ctx.sendJson(200, snapshotBody(await source.current(), 'nogg could not read the health'));
  },
};
