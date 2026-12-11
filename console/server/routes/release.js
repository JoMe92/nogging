// GET /api/v1/release: the Cockpit's "Release" page from its shared refresher
// (console-observability Decisions 2 and 10). The route only reads the refresher's state; it
// starts no process, and a read is shared by every browser. GET and HEAD only: the page is a
// checklist and offers no release action; a release is cut by the operator or the Orchestration Agent.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export default {
  name: 'release',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/release' ? {} : null),
  async handle(ctx) {
    const source = sourcesOf(ctx.deps).release;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the release checklist is not available' } });
      return;
    }
    // HEAD asks for headers only: it reads the state as it is, notes no look and starts nothing.
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, snapshotBody(source.snapshot(), 'nogg could not read the release checklist'));
      return;
    }
    ctx.sendJson(200, snapshotBody(await source.current(), 'nogg could not read the release checklist'));
  },
};
