// The request and response policy of design Decision 4, as pure functions: which Host and
// Origin a request may carry, which methods a path takes, the limits, and the headers every
// answer carries. server.js applies them; nothing here touches a socket or a clock.

/** The limits of one Console process. Event streams get their own cap (server/live.js). */
export const LIMITS = Object.freeze({
  maxBodyBytes: 16 * 1024,      // the login POST and an action POST, a few dozen bytes each
  maxUrlBytes: 2048,
  maxHeaderBytes: 8 * 1024,     // node:http maxHeaderSize
  maxHeaderCount: 48,
  maxConnections: 32,
  headersTimeoutMs: 10_000,
  requestTimeoutMs: 15_000,
  keepAliveTimeoutMs: 5_000,
  checkIntervalMs: 1_000,       // how often node:http enforces the two timeouts above
});

export const LOGIN_PATH = '/api/v1/login';
/** A named action: `/api/v1/actions/<name>`, a dotted lower-case name (console-tickets Decision 4). */
export const ACTION_PATH = /^\/api\/v1\/actions\/[a-z]+(?:\.[a-z]+)+$/;
/** A private planner change (console-product-workspace TASK-NCW-007): routes/planner.js names each one. */
export const PLANNER_PATH = /^\/api\/v1\/planner\/[a-z0-9/-]{1,96}$/;
/** Starting or stopping a Console-started Planner session (TASK-CIM-005), below the owner cookie's path. */
export const OWNER_ACTION_PATH = /^\/api\/v1\/planner\/actions\/session\.(?:start|stop)$/;
/** The owner's decision on one Pi public search request (TASK-PLR-001), below the owner cookie's
 * path since TASK-CFS-004 so that only an enrolled device decides. */
export const PI_SEARCH_PATH = /^\/api\/v1\/planner\/pi-search\/[0-9a-f]{32}\/(?:approve|decline)$/;
/** The old decision address: still a POST, so that it answers owner_required and decides nothing. */
export const OLD_PI_SEARCH_PATH = /^\/api\/v1\/pi-search\/[0-9a-f]{32}\/(?:approve|decline)$/;

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
].join('; ');

/** Headers on every answer, page, asset, API and error alike. */
export const BASE_HEADERS = Object.freeze({
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
});

/** Extra headers on an API answer: nothing under /api/ is ever cached. */
export const API_HEADERS = Object.freeze({ 'Cache-Control': 'no-store' });

/**
 * The one Host value the Console answers: the bound literal address and port. An IPv6
 * address is bracketed, as a browser sends it.
 * @param {string} address
 * @param {number} port
 */
export function expectedHost(address, port) {
  // A link-local scope identifies the local interface, not the HTTP authority.
  const literal = address.includes(':') ? address.split('%', 1)[0] : address;
  return literal.includes(':') ? `[${literal}]:${port}` : `${literal}:${port}`;
}

/**
 * The verdict on a request's Host and Origin, before anything else is looked at.
 * @param {{host?: string, origin?: string}} headers lower-case header values
 * @param {string} host the expectedHost() value
 * @returns {{ok: true} | {ok: false, status: number, code: string, message: string}}
 */
export function checkHostAndOrigin(headers, host, scheme = 'http:') {
  const given = headers.host;
  if (typeof given !== 'string' || given === '') {
    return refuse(400, 'bad_host', 'the request names no Host');
  }
  if (given !== host) {
    // A DNS-rebinding page reaches this socket under its own name; 421 says "not this server".
    return refuse(421, 'wrong_host', 'this Console answers only its own address');
  }
  const origin = headers.origin;
  if (origin !== undefined && origin !== `${scheme}//${host}`) {
    return refuse(403, 'wrong_origin', 'a request from another origin is refused');
  }
  return { ok: true };
}

/**
 * Method rules: GET and HEAD everywhere; POST only on the login path and on a named action
 * path, with a JSON body and an Origin that names this Console (checkHostAndOrigin already
 * compared its value). The action route itself asks for the session and the CSRF token.
 * @param {string} method
 * @param {string} pathname
 * @param {{origin?: string, 'content-type'?: string}} headers
 * @returns {{ok: true} | {ok: false, status: number, code: string, message: string, allow?: string}}
 */
export function checkMethod(method, pathname, headers) {
  if (method === 'GET' || method === 'HEAD') return { ok: true };
  const action = ACTION_PATH.test(pathname) || PLANNER_PATH.test(pathname) || OWNER_ACTION_PATH.test(pathname) || PI_SEARCH_PATH.test(pathname)
    || OLD_PI_SEARCH_PATH.test(pathname);
  if (method === 'POST' && (pathname === LOGIN_PATH || action)) {
    const what = action ? 'an action' : 'a login';
    if (headers.origin === undefined) {
      return refuse(403, 'origin_required', `${what} needs an Origin header`);
    }
    if (!isJson(headers['content-type'])) {
      return refuse(415, 'json_required', `${what} takes a JSON body`);
    }
    return { ok: true };
  }
  const allow = pathname === LOGIN_PATH ? 'POST' : action ? 'POST' : 'GET, HEAD';
  return { ...refuse(405, 'method_not_allowed', `${method} is not allowed here`), allow };
}

/** True for `application/json`, with or without parameters. */
export function isJson(contentType) {
  if (typeof contentType !== 'string') return false;
  return contentType.split(';')[0].trim().toLowerCase() === 'application/json';
}

/**
 * The request target's path, or null when it is not a plain absolute path of bounded size:
 * no absolute-form URL, no `..` segment, no backslash, no NUL.
 * @param {string} url
 */
export function requestPath(url) {
  if (typeof url !== 'string' || url.length === 0 || url.length > LIMITS.maxUrlBytes) return null;
  if (!url.startsWith('/') || url.startsWith('//')) return null;
  const pathname = url.split(/[?#]/, 1)[0];
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (/[\\\0]/.test(decoded) || decoded.split('/').includes('..')) return null;
  return pathname;
}

/** True when a request carries more header lines than the Console reads. */
export function tooManyHeaders(rawHeaders) {
  return rawHeaders.length / 2 > LIMITS.maxHeaderCount;
}

/** The headers of an answer: the base set, plus no-store under /api/. */
export function responseHeaders(pathname, extra = {}) {
  const api = pathname === '/api' || pathname.startsWith('/api/');
  return { ...BASE_HEADERS, ...(api ? API_HEADERS : {}), ...extra };
}

/** The JSON body of a refusal or an error. */
export function errorBody(code, message) {
  return JSON.stringify({ error: { code, message } });
}

function refuse(status, code, message) {
  return { ok: false, status, code, message };
}
