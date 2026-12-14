// GET /api/v1/insights: the Dashboard's Work history from its one shared five-minute refresher.
// The route starts no process itself, and HEAD reads the published state without noting a look.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export default {
  name: 'insights',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/insights' ? {} : null),
  async handle(ctx) {
    const source = sourcesOf(ctx.deps).insights;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the Dashboard is not available' } });
      return;
    }
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, snapshotBody(source.snapshot(), 'nogg could not read the Dashboard'));
      return;
    }
    ctx.sendJson(200, snapshotBody(await source.current(), 'nogg could not read the Dashboard'));
  },
};
