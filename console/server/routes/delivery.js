// GET /api/v1/delivery: the Cockpit's Delivery page from its shared refresher (console-observability
// Decisions 2 and 7). The route only reads the refresher's state; it starts no process, and a read
// is shared by every browser. GET and HEAD only: the Cockpit adds no write.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export default {
  name: 'delivery',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/delivery' ? {} : null),
  async handle(ctx) {
    const source = sourcesOf(ctx.deps).delivery;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the delivery page is not available' } });
      return;
    }
    // HEAD asks for headers only: it reads the state as it is, notes no look and starts nothing.
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, snapshotBody(source.snapshot(), 'nogg could not read the delivery state'));
      return;
    }
    ctx.sendJson(200, snapshotBody(await source.current(), 'nogg could not read the delivery state'));
  },
};
