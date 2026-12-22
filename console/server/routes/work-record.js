// GET /api/v1/tickets/<id>/work-record (TASK-CDB-003). Read separately so a slow
// token store never holds back the ticket itself.
import { beadIdOfPath } from '../path-id.js';
import { idRead } from './id-read.js';
export { MAX_IN_FLIGHT } from './id-read.js';

const PATH = /^\/api\/v1\/tickets\/([^/]+)\/work-record$/;
const UNKNOWN = { error: { code: 'unknown_ticket', message: 'no ticket has that id' } };

/** The id a path names when it is a well-formed Bead id, else null. */
export function workRecordIdOf(pathname) {
  return beadIdOfPath(pathname, PATH);
}

export default idRead({
  name: 'work-record', path: PATH, param: 'id', idOf: workRecordIdOf, verb: 'work-record',
  unavailable: 'the work record is not available',
  busy: 'too many work-record reads at once; try again',
  failed: 'nogg could not read the work record',
  notFound: {
    invalid: UNKNOWN,
    fromError: (code) => code === 'unknown_ticket' && { status: 404, body: UNKNOWN },
  },
});
