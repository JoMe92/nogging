// GET /api/v1/graph: the Graph page's Beads graph and layout from its shared refresher
// (console-flow-and-graph Decisions 8 and 11). The route only reads the refresher's state; it starts
// no process of its own, and one read a minute serves every browser. GET and HEAD only: the Graph
// page changes nothing, and `nogg api graph` itself only reads Beads.
import { sourcesOf, snapshotBody } from '../tickets-source.js';

export default {
  name: 'graph',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/graph' ? {} : null),
  async handle(ctx) {
    const source = sourcesOf(ctx.deps).graph;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the graph is not available' } });
      return;
    }
    // HEAD asks for headers only: it reads the state as it is, notes no look and starts nothing.
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, snapshotBody(source.snapshot(), 'nogg could not read the graph'));
      return;
    }
    ctx.sendJson(200, snapshotBody(await source.current(), 'nogg could not read the graph'));
  },
};
