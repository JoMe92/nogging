// GET /api/v1/tickets/<id>: one ticket in full (TASK-TKT-002). Read-only: GET and HEAD only.
// The id is checked against the Bead id pattern before any process starts, and the pattern's
// first character is never `-`, so an id can only ever be an id, never an option of `nogg api`.
// Detail reads are capped in flight, so a browser cannot fan out processes.
import { ERROR_TEXT } from '../tickets-source.js';

/** The Bead id pattern of `nogg api` (scripts/lib/console_api_tickets.py BEAD_ID). */
import { BEAD_ID } from '../../web/bead-id.js';
export { BEAD_ID };
const PATH = /^\/api\/v1\/tickets\/([^/]+)$/;
/** Detail reads running at once; more are told to try again. */
export const MAX_IN_FLIGHT = 4;

let inFlight = 0;

/** The id a path names when it is a well-formed Bead id, else null. */
export function ticketIdOf(pathname) {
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
  name: 'ticket',
  auth: true,
  methods: ['GET', 'HEAD'],
  // Any single segment under /api/v1/tickets/ is this route's; a malformed id is answered below
  // as an unknown ticket, before any process.
  match: (pathname) => (PATH.test(pathname) ? { id: ticketIdOf(pathname) } : null),
  async handle(ctx) {
    const { id } = ctx.params;
    if (id === null) {
      ctx.sendJson(404, { error: { code: 'unknown_ticket', message: ERROR_TEXT.unknown_ticket } });
      return;
    }
    const nogg = ctx.deps.nogg;
    if (!nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the ticket detail is not available' } });
      return;
    }
    // HEAD asks for headers only: a well-formed id is answered without reading the Bead.
    if (ctx.req.method === 'HEAD') {
      ctx.sendJson(200, {});
      return;
    }
    if (inFlight >= MAX_IN_FLIGHT) {
      ctx.sendJson(429, { error: { code: 'busy', message: 'too many detail reads at once; try again' } }, { 'Retry-After': '1' });
      return;
    }
    inFlight += 1;
    try {
      const data = await nogg.call('ticket', [id]);
      ctx.sendJson(200, { fetched_at: new Date().toISOString(), data });
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'source_error';
      const known = Object.hasOwn(ERROR_TEXT, code);
      ctx.sendJson(code === 'unknown_ticket' ? 404 : 502, {
        error: { code: known ? code : 'source_error', message: known ? ERROR_TEXT[code] : 'nogg could not read this ticket' },
      });
    } finally {
      inFlight -= 1;
    }
  },
};
