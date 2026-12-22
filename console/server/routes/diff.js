// GET /api/v1/diffs/<bead>: changed files and unified diffs (TASK-CAX-005).
// No path or revision is taken from the request.
import { beadIdOfPath } from '../path-id.js';
import { idRead } from './id-read.js';
export { MAX_IN_FLIGHT } from './id-read.js';
export { BEAD_ID } from '../../web/bead-id.js';

const PATH = /^\/api\/v1\/diffs\/([^/]+)$/;
const NOT_FOUND = Object.freeze({
  invalid_bead: { error: { code: 'invalid_bead', message: 'that is no Bead id' } },
  no_work: { error: { code: 'no_work', message: 'no work of that Bead was found' } },
});

/** The Bead a path names when it is a well-formed Bead id, else null. */
export function beadOf(pathname) {
  return beadIdOfPath(pathname, PATH);
}

export default idRead({
  name: 'diff', path: PATH, param: 'bead', idOf: beadOf, verb: 'diff',
  unavailable: 'the diff reader is not available',
  busy: 'too many diff reads at once; try again',
  failed: 'nogg could not read the changes',
  notFound: {
    invalid: NOT_FOUND.invalid_bead,
    fromError(code) {
      const body = NOT_FOUND[code];
      return body && { status: 404, body };
    },
  },
});
