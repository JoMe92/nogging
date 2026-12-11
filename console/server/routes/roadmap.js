// GET /api/v1/roadmap: the roadmap from the single refresher (TASK-TKT-002). The route only
// reads the refresher's state; it starts no process.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export default {
  name: 'roadmap',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/roadmap' ? {} : null),
  async handle(ctx) {
    const source = sourcesOf(ctx.deps).roadmap;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the roadmap is not available' } });
      return;
    }
    // HEAD asks for headers only: it reads the state as it is, notes no look and starts nothing.
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, snapshotBody(source.snapshot(), 'nogg could not read the roadmap'));
      return;
    }
    ctx.sendJson(200, snapshotBody(await source.current(), 'nogg could not read the roadmap'));
  },
};
