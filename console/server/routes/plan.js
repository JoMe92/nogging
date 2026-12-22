// GET /api/v1/plans/<change>: proposal, design, tasks and spec deltas from local develop.
import { idRead } from './id-read.js';
export { MAX_IN_FLIGHT } from './id-read.js';

const PATH = /^\/api\/v1\/plans\/([^/]+)$/;
/** A change name: kebab-case words, like `board-filters` or an archived `2026-09-02-x`. */
export const CHANGE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UNKNOWN = { error: { code: 'unknown_change', message: 'no change of that name is on local develop' } };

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

export default idRead({
  name: 'plan', path: PATH, param: 'change', idOf: changeOf, verb: 'plan',
  unavailable: 'the plan reader is not available',
  busy: 'too many plan reads at once; try again',
  failed: 'nogg could not read the plan',
  notFound: {
    invalid: UNKNOWN,
    fromError: (code) => code === 'unknown_change' && { status: 404, body: UNKNOWN },
  },
});
