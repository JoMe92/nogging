// GET /api/v1/build: which page, service and CLI are running, for the Settings diagnostics row
// (workspace-delivery-trust Decision 3). Signed in only. It answers from the digest taken at start
// and one cached `nogg api version`; it changes nothing, contacts nothing outside this host and
// names no path. GET and HEAD only.

export default {
  name: 'build',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/build' ? {} : null),
  async handle(ctx) {
    const build = ctx.deps.build;
    if (!build) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the build diagnostics are not available' } });
      return;
    }
    ctx.sendJson(200, { fetched_at: new Date().toISOString(), data: await build.current() });
  },
};
