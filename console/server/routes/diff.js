// GET /api/v1/diffs/<bead>: a Bead's changed files with +/− counts and plain-text unified diffs,
// from `nogg api diff <bead>` (console-agentic-ux TASK-CAX-005). Read-only: GET and HEAD only. The
// Bead id is checked before any process starts, no path or revision is taken from the request, and
// at most four reads run at once; more are told to try again.
const PATH = /^\/api\/v1\/diffs\/([^/]+)$/;
/** A Bead id as the ticket routes take it. */
import { BEAD_ID } from '../../web/bead-id.js';
export { BEAD_ID };
/** Diff reads running at once; more are told to try again. */
export const MAX_IN_FLIGHT = 4;
const NOT_FOUND = Object.freeze({
  invalid_bead: { error: { code: 'invalid_bead', message: 'that is no Bead id' } },
  no_work: { error: { code: 'no_work', message: 'no work of that Bead was found' } },
});

let inFlight = 0;

/** The Bead a path names when it is a well-formed Bead id, else null. */
export function beadOf(pathname) {
  const found = PATH.exec(pathname);
  if (!found) return null;
  let id;
  try {
    id = decodeURIComponent(found[1]);
  } catch {
    return null;
  }
  return BEAD_ID.test(id) ? id : null;
}

export default {
  name: 'diff',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (PATH.test(pathname) ? { bead: beadOf(pathname) } : null),
  async handle(ctx) {
    const { bead } = ctx.params;
    if (bead === null) {
      ctx.sendJson(404, NOT_FOUND.invalid_bead);
      return;
    }
    const nogg = ctx.deps.nogg;
    if (!nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the diff reader is not available' } });
      return;
    }
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, {});
      return;
    }
    if (inFlight >= MAX_IN_FLIGHT) {
      ctx.sendJson(429, { error: { code: 'busy', message: 'too many diff reads at once; try again' } }, { 'Retry-After': '1' });
      return;
    }
    inFlight += 1;
    try {
      const data = await nogg.call('diff', [bead]);
      ctx.sendJson(200, { fetched_at: new Date().toISOString(), data });
    } catch (error) {
      const known = NOT_FOUND[error?.code];
      if (known) ctx.sendJson(404, known);
      else ctx.sendJson(502, { error: { code: 'source_error', message: 'nogg could not read the changes' } });
    } finally {
      inFlight -= 1;
    }
  },
};
