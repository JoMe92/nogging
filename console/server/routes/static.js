// GET / and the shell's assets: served from the fixed map server/assets.js built at start.
// No login is needed: the shell holds no data, and the login view itself is part of it.
// The page is never cached, so a release's new shell reaches every browser at once.

export default {
  name: 'static',
  auth: false,
  methods: ['GET', 'HEAD'],
  match: (pathname, assets) => (assets.has(pathname === '/' ? '/index.html' : pathname) ? {} : null),
  handle(ctx) {
    const asset = ctx.assets.get(ctx.pathname === '/' ? '/index.html' : ctx.pathname);
    ctx.send(200, asset.body, { 'Content-Type': asset.type, 'Cache-Control': 'no-cache' });
  },
};
