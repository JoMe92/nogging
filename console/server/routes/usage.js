// GET /api/v1/usage: the Cockpit's "Usage" page from its shared refresher (console-observability
// Decision 2). The route only reads the refresher's state; it starts no process of its own, and a
// read is shared by every browser. GET and HEAD only: the Usage page adds no write, and `nogg api
// usage` itself never probes a provider.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export default {
  name: 'usage',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/usage' ? {} : null),
  async handle(ctx) {
    const source = sourcesOf(ctx.deps).usage;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the usage page is not available' } });
      return;
    }
    // HEAD asks for headers only: it reads the state as it is, notes no look and starts nothing.
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, snapshotBody(source.snapshot(), 'nogg could not read the usage'));
      return;
    }
    ctx.sendJson(200, snapshotBody(await source.current(), 'nogg could not read the usage'));
  },
};
