// GET /api/v1/tickets/<id>: one ticket in full (TASK-TKT-002).
import { beadIdOfPath } from '../path-id.js';
import { ERROR_TEXT } from '../tickets-source.js';
import { idRead } from './id-read.js';
export { MAX_IN_FLIGHT } from './id-read.js';
export { BEAD_ID } from '../../web/bead-id.js';

const PATH = /^\/api\/v1\/tickets\/([^/]+)$/;

/** The id a path names when it is a well-formed Bead id, else null. */
export function ticketIdOf(pathname) {
  return beadIdOfPath(pathname, PATH);
}

export default idRead({
  name: 'ticket', path: PATH, param: 'id', idOf: ticketIdOf, verb: 'ticket',
  unavailable: 'the ticket detail is not available',
  busy: 'too many detail reads at once; try again',
  failed: 'nogg could not read this ticket',
  notFound: {
    invalid: { error: { code: 'unknown_ticket', message: ERROR_TEXT.unknown_ticket } },
    fromError(value) {
      const code = typeof value === 'string' ? value : 'source_error';
      if (!Object.hasOwn(ERROR_TEXT, code)) return null;
      return {
        status: code === 'unknown_ticket' ? 404 : 502,
        body: { error: { code, message: ERROR_TEXT[code] } },
      };
    },
  },
});
