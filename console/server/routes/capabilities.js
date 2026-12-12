// GET /api/v1/capabilities: what a Lead of each agent may do under the default profile, for the
// Agents page (pi-primary-runtime TASK-PPR-001, design Decision 2), from its shared refresher. The
// route only reads the refresher's state; it starts no process, and one read every 60 seconds is
// shared by every browser. GET and HEAD only: `nogg api capabilities` changes nothing it reads.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export default {
  name: 'capabilities',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/capabilities' ? {} : null),
  async handle(ctx) {
    const source = sourcesOf(ctx.deps).capabilities;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the agent capabilities are not available' } });
      return;
    }
    // HEAD asks for headers only: it reads the state as it is, notes no look and starts nothing.
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, snapshotBody(source.snapshot(), 'nogg could not read the agent capabilities'));
      return;
    }
    ctx.sendJson(200, snapshotBody(await source.current(), 'nogg could not read the agent capabilities'));
  },
};
