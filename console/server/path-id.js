import { BEAD_ID } from '../web/bead-id.js';

/**
 * Read the Bead id from a route's first capture. Match before decoding so
 * encoded separators cannot change the path shape, then validate the id.
 * @param {string} pathname
 * @param {RegExp} pattern
 * @returns {string | null}
 */
export function beadIdOfPath(pathname, pattern) {
  const found = pattern.exec(pathname);
  if (!found?.[1]) return null;
  let id;
  try {
    id = decodeURIComponent(found[1]);
  } catch {
    return null;
  }
  return BEAD_ID.test(id) ? id : null;
}
