// One-time login codes (TASK-CON-010 fills it): the hash of a fresh code written by the
// `login` command into `<console_state_dir>/login-codes/`, single use, valid for 10 minutes.
import { NotBuilt } from './not-built.js';

/** @param {string} _stateDir */
export function createLoginCode(_stateDir) {
  throw new NotBuilt('login codes');
}
