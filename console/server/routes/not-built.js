// The shared answer of a route whose task has not landed yet: 501 with an error document.

/** @param {import('../server.js').RouteContext} ctx */
export function notBuilt(ctx) {
  ctx.sendJson(501, { error: { code: 'not_implemented', message: 'this part of the Console is not built yet' } });
}
