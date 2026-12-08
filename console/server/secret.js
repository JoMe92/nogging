// The Console secret (TASK-CON-010 fills it): 32 random bytes in `<console_state_dir>/secret`,
// created exclusively with mode 0600 in a 0700 directory.
import { NotBuilt } from './not-built.js';

/** @param {string} _stateDir */
export function readOrCreateSecret(_stateDir) {
  throw new NotBuilt('the Console secret');
}
