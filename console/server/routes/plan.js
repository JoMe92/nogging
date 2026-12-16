// GET /api/v1/plans/<change>: a change's proposal, design, tasks and spec deltas as plain text, from
// `nogg api plan <change>` (console-agentic-ux Decision 6), read from local `develop`'s Git objects
// with the commit read. Read-only: GET and HEAD only. The name is checked as kebab case before any
// process starts, and at most four reads run at once; more are told to try again.
const PATH = /^\/api\/v1\/plans\/([^/]+)$/;
/** A change name: kebab-case words, like `board-filters` or an archived `2026-09-02-x`. */
export const CHANGE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Plan reads running at once; more are told to try again. */
export const MAX_IN_FLIGHT = 4;
const UNKNOWN = { error: { code: 'unknown_change', message: 'no change of that name is on local develop' } };

let inFlight = 0;

/** The change a path names when it is a well-formed change name, else null. */
export function changeOf(pathname) {
  const found = PATH.exec(pathname);
  if (!found) return null;
  let name;
  try {
    name = decodeURIComponent(found[1]);
  } catch {
    return null;
  }
  return CHANGE_NAME.test(name) && name !== 'archive' && name.length <= 120 ? name : null;
}

export default {
  name: 'plan',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (PATH.test(pathname) ? { change: changeOf(pathname) } : null),
  async handle(ctx) {
    const { change } = ctx.params;
    if (change === null) {
      ctx.sendJson(404, UNKNOWN);
      return;
    }
    const nogg = ctx.deps.nogg;
    if (!nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the plan reader is not available' } });
      return;
    }
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, {});
      return;
    }
    if (inFlight >= MAX_IN_FLIGHT) {
      ctx.sendJson(429, { error: { code: 'busy', message: 'too many plan reads at once; try again' } }, { 'Retry-After': '1' });
      return;
    }
    inFlight += 1;
    try {
      const data = await nogg.call('plan', [change]);
      ctx.sendJson(200, { fetched_at: new Date().toISOString(), data });
    } catch (error) {
      if (error?.code === 'unknown_change') ctx.sendJson(404, UNKNOWN);
      else ctx.sendJson(502, { error: { code: 'source_error', message: 'nogg could not read the plan' } });
    } finally {
      inFlight -= 1;
    }
  },
};
