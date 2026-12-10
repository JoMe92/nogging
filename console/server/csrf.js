// The CSRF token of the named actions (console-tickets design Decision 4): the HMAC-SHA256 of
// the session id under the Console secret, base64url. It needs no storage: the server derives
// it again for every action and compares in constant time. Rotating the secret
// (`nogg console login --rotate`) changes every token along with every cookie.
//
// With `SameSite=Strict`, the Origin check and the JSON content type, the token is defence in
// depth: a cross-site page cannot read it, so it cannot send it.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const CSRF_HEADER = 'x-nogg-csrf';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * The token of one session.
 * @param {Buffer} secret the current Console secret
 * @param {string} sessionId the random id inside the session cookie
 */
export function csrfToken(secret, sessionId) {
  return createHmac('sha256', secret).update(`csrf\0${sessionId}`).digest('base64url');
}

/**
 * True when `given` is this session's token under the current secret. A missing secret, a
 * missing session or a malformed value is never a match.
 * @param {Buffer | null} secret
 * @param {string | undefined} sessionId
 * @param {unknown} given the header value
 */
export function csrfMatches(secret, sessionId, given) {
  if (!secret || typeof sessionId !== 'string' || !sessionId) return false;
  if (typeof given !== 'string' || !TOKEN_PATTERN.test(given)) return false;
  const expected = Buffer.from(csrfToken(secret, sessionId));
  const actual = Buffer.from(given);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
