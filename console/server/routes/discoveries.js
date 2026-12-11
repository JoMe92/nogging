// GET /api/v1/discoveries: the Cockpit's "Discoveries" page from its shared refresher
// (console-observability Decision 2). The route only reads the refresher's state; it starts no
// process, and a read is shared by every browser. GET and HEAD only: a discovery is acknowledged
// in a planning session (`/discovery-review`), never from the Console.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export default {
  name: 'discoveries',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/discoveries' ? {} : null),
  async handle(ctx) {
    const source = sourcesOf(ctx.deps).discoveries;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the list of discoveries is not available' } });
      return;
    }
    // HEAD asks for headers only: it reads the state as it is, notes no look and starts nothing.
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, snapshotBody(source.snapshot(), 'nogg could not read the discoveries'));
      return;
    }
    ctx.sendJson(200, snapshotBody(await source.current(), 'nogg could not read the discoveries'));
  },
};
