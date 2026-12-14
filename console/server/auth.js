// The session check (design Decisions 4 and 11). Every data route and event stream asks it
// before answering; server.js passes the request and gets a verdict back.
//
// A session is a signed cookie `nogg-console-<port>` (a name distinct from the dashboard's,
// since browsers do not scope cookies by port) holding `<expiry>.<random id>.<HMAC>`: the
// expiry in Unix seconds, 16 random bytes, and an HMAC-SHA256 under the Console secret over
// the cookie name, expiry and id. It is `HttpOnly`, `SameSite=Strict`, `Path=/` and lasts
// 30 days. A session starts only from a one-time login code (login-codes.js).
//
// The secret is re-read when its file changes (secret.js), so `nogg console login --rotate`
// refuses every cookie at once. An event stream calls `check(req)` again on every heartbeat
// and ends the stream when the verdict is no longer `ok`: that is how a rotation closes
// streams that are already open.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createSecretSource, readOrCreateSecret, secretPath } from './secret.js';
import { createFailureLimiter, redeemLoginCode } from './login-codes.js';

export const COOKIE_PREFIX = 'nogg-console-';
export const SESSION_TTL_S = 30 * 24 * 60 * 60;
const ID_BYTES = 16;
const VALUE_PATTERN = /^([0-9]{1,12})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;

/**
 * @typedef {{ok: true, session: {id: string}}
 *         | {ok: false, status: number, code: string, message: string}} SessionVerdict
 * @typedef {{check(req: import('node:http').IncomingMessage): SessionVerdict}} SessionCheck
 */

const LOGIN_REQUIRED = Object.freeze({
  ok: false, status: 401, code: 'login_required', message: 'log in with a link from `nogg console login`',
});

/**
 * The check a server without a login uses: it refuses every request, so no data leaves a
 * Console that was started without its state directory. Tests of data routes pass their own
 * check with a fixed session instead (createServer's `sessionCheck` option).
 * @returns {SessionCheck}
 */
export function createSessionCheck() {
  return { check: () => LOGIN_REQUIRED };
}

/** The cookie name for a Console on `port`. */
export function cookieName(port) {
  return `${COOKIE_PREFIX}${port}`;
}

function mac(secret, name, payload) {
  return createHmac('sha256', secret).update(`${name}\n${payload}`).digest('base64url');
}

/**
 * A fresh cookie value.
 * @param {{secret: Buffer, name: string, nowMs: number, id?: string}} options
 */
export function signCookie({ secret, name, nowMs, id = randomBytes(ID_BYTES).toString('base64url') }) {
  const payload = `${Math.floor(nowMs / 1000) + SESSION_TTL_S}.${id}`;
  return `${payload}.${mac(secret, name, payload)}`;
}

/**
 * The verdict on one cookie value: its shape, its HMAC under `secret` for this cookie name,
 * and its expiry. The HMAC is compared in constant time.
 * @param {string} value
 * @param {{secret: Buffer, name: string, nowMs: number}} options
 * @returns {{ok: true, id: string, expiresAt: number} | {ok: false, reason: string}}
 */
export function verifyCookie(value, { secret, name, nowMs }) {
  const parts = VALUE_PATTERN.exec(typeof value === 'string' ? value : '');
  if (!parts) return { ok: false, reason: 'malformed' };
  const [, expiry, id, given] = parts;
  const expected = Buffer.from(mac(secret, name, `${expiry}.${id}`));
  const actual = Buffer.from(given);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return { ok: false, reason: 'bad_signature' };
  const expiresAt = Number(expiry) * 1000;
  if (nowMs >= expiresAt) return { ok: false, reason: 'expired' };
  if (expiresAt - nowMs > (SESSION_TTL_S + 60) * 1000) return { ok: false, reason: 'too_long' };
  return { ok: true, id, expiresAt };
}

/** The `Set-Cookie` value that starts a session. */
export function sessionCookieHeader(name, value, secure = false) {
  return `${name}=${value}; Max-Age=${SESSION_TTL_S}; Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

/**
 * Every value a `Cookie` header gives `name` (a browser may send the same name twice).
 * @param {string | undefined} header
 * @param {string} name
 */
export function cookieValues(header, name) {
  if (typeof header !== 'string') return [];
  const found = [];
  for (const pair of header.split(';')) {
    const at = pair.indexOf('=');
    if (at > 0 && pair.slice(0, at).trim() === name) found.push(pair.slice(at + 1).trim());
  }
  return found.slice(0, 8);
}

/** The port a request reached: the cookie is named after it. */
function portOf(req) {
  return req.socket?.localPort;
}

/**
 * The real session check and the login it guards, for one Console state directory. It
 * creates the secret if there is none yet.
 * @param {object} options
 * @param {string} options.stateDir the `console_state_dir` that `nogg api version` reported
 * @param {() => number} [options.now] milliseconds; tests inject a clock
 * @param {ReturnType<typeof createFailureLimiter>} [options.limiter]
 * @param {(message: string) => void} [options.logError] operator diagnostic sink
 */
export function createAuth({ stateDir, now = Date.now, limiter = createFailureLimiter({ now }), logError = console.error,
  secureCookie = false }) {
  readOrCreateSecret(stateDir);
  const secrets = createSecretSource(stateDir);

  /** @type {SessionCheck['check']} */
  function check(req) {
    const secret = secrets.current();
    const port = portOf(req);
    if (!secret || !port) return LOGIN_REQUIRED;
    const name = cookieName(port);
    const nowMs = now();
    for (const value of cookieValues(req.headers.cookie, name)) {
      const verdict = verifyCookie(value, { secret, name, nowMs });
      if (verdict.ok) return { ok: true, session: { id: verdict.id } };
    }
    return LOGIN_REQUIRED;
  }

  /**
   * Redeem a login code for a session cookie.
   * @param {unknown} code
   * @param {import('node:http').IncomingMessage} req
   * @returns {{ok: true, setCookie: string}
   *         | {ok: false, status: number, code: string, message: string, retryAfterS?: number}}
   */
  function login(code, req) {
    const who = req.socket?.remoteAddress ?? 'unknown';
    const wait = limiter.retryAfter(who);
    if (wait > 0) {
      const retryAfterS = Math.ceil(wait / 1000);
      return { ok: false, status: 429, code: 'too_many_attempts', message: `too many failed logins; try again in ${retryAfterS} s`, retryAfterS };
    }
    const secret = secrets.current();
    const port = portOf(req);
    if (!secret || !port) {
      logError(!secret
        ? `nogg console: login unavailable: the Console secret at ${secretPath(stateDir)} is missing or unsafe; check its ownership, permissions and contents`
        : 'nogg console: login unavailable: the request has no local port');
      return { ok: false, status: 503, code: 'login_unavailable', message: 'login is temporarily unavailable' };
    }
    if (!redeemLoginCode(stateDir, code, { now })) {
      limiter.fail(who);
      return {
        ok: false, status: 401, code: 'bad_code',
        message: 'this login link was used, has expired or was never issued; run `nogg console login` for a new one',
      };
    }
    const name = cookieName(port);
    return { ok: true, setCookie: sessionCookieHeader(name, signCookie({ secret, name, nowMs: now() }), secureCookie) };
  }

  return { check, login };
}
