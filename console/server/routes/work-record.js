// GET /api/v1/tickets/<id>/work-record: one Bead's Work record (TASK-CDB-003): its commits,
// sessions on this host, known tokens and test time, from `nogg api work-record <id>`. Read-only:
// GET and HEAD only. The id is checked against the Bead id pattern before any process starts, and
// at most four reads run at once; more are told to try again. The ticket page reads it separately,
// so a slow token store never holds back the ticket itself.
import { BEAD_ID } from './ticket.js';

const PATH = /^\/api\/v1\/tickets\/([^/]+)\/work-record$/;
/** Work-record reads running at once; more are told to try again. */
export const MAX_IN_FLIGHT = 4;
const UNKNOWN = { error: { code: 'unknown_ticket', message: 'no ticket has that id' } };

let inFlight = 0;

/** The id a path names when it is a well-formed Bead id, else null. */
export function workRecordIdOf(pathname) {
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
  name: 'work-record',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (PATH.test(pathname) ? { id: workRecordIdOf(pathname) } : null),
  async handle(ctx) {
    const { id } = ctx.params;
    if (id === null) {
      ctx.sendJson(404, UNKNOWN);
      return;
    }
    const nogg = ctx.deps.nogg;
    if (!nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the work record is not available' } });
      return;
    }
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, {});
      return;
    }
    if (inFlight >= MAX_IN_FLIGHT) {
      ctx.sendJson(429, { error: { code: 'busy', message: 'too many work-record reads at once; try again' } }, { 'Retry-After': '1' });
      return;
    }
    inFlight += 1;
    try {
      const data = await nogg.call('work-record', [id]);
      ctx.sendJson(200, { fetched_at: new Date().toISOString(), data });
    } catch (error) {
      if (error?.code === 'unknown_ticket') ctx.sendJson(404, UNKNOWN);
      else ctx.sendJson(502, { error: { code: 'source_error', message: 'nogg could not read the work record' } });
    } finally {
      inFlight -= 1;
    }
  },
};
