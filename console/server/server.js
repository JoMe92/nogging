// The Console's HTTP server, on the Node standard library only. Every request passes the
// checks of policy.js in a fixed order before a route sees it:
//   header count -> request path -> Host and Origin -> method -> route -> session check -> body.
// A route is one file under routes/; this module owns no page or data of its own.
import { createServer } from 'node:http';
import {
  BASE_HEADERS, LIMITS, checkHostAndOrigin, checkMethod, errorBody, expectedHost, requestPath,
  responseHeaders, tooManyHeaders,
} from './policy.js';
import { ROUTES } from './routes/index.js';
import { createSessionCheck } from './auth.js';

/**
 * @typedef {object} RouteContext
 * @property {import('node:http').IncomingMessage} req
 * @property {import('node:http').ServerResponse} res
 * @property {string} pathname
 * @property {object} params what the route's match() returned
 * @property {{id: string} | null} session the session check's session, on an `auth` route
 * @property {Buffer | null} body the request body of a POST, already bounded
 * @property {Map<string, {body: Buffer, type: string}>} assets
 * @property {object} deps whatever serve() hands the routes (the nogg client, sources)
 * @property {() => import('./auth.js').SessionVerdict} checkSession the session check again, for a stream that stays open
 * @property {(status: number, body: string | Buffer, headers?: object) => void} send
 * @property {(status: number, value: unknown, headers?: object) => void} sendJson
 */

/**
 * @param {object} options
 * @param {string} options.address the literal address to bind
 * @param {number} options.port 0 picks a free port (tests)
 * @param {Map<string, {body: Buffer, type: string}>} options.assets from assets.js
 * @param {import('./auth.js').SessionCheck} [options.sessionCheck]
 * @param {ReadonlyArray<object>} [options.routes]
 * @param {object} [options.deps]
 */
export function createConsoleServer({ address, port, assets, sessionCheck = createSessionCheck(), routes = ROUTES, deps = {},
  expectedHost: configuredHost = null, secureCookie = false }) {
  let host = configuredHost ?? expectedHost(address, port);
  /** What a route's start(deps) hook returned, called when the server closes. */
  const stoppers = [];
  const server = createServer({
    maxHeaderSize: LIMITS.maxHeaderBytes,
    // Node checks the header and request timeouts on this interval (30 s by default), so
    // without it a slow client would hold a connection for 30 s, not headersTimeoutMs.
    connectionsCheckingInterval: LIMITS.checkIntervalMs,
  }, (req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500, responseHeaders('/api/', { 'Content-Type': 'application/json' }));
        res.end(errorBody('internal', 'the Console failed to answer this request'));
      } else {
        res.destroy();
      }
    });
  });
  server.maxHeadersCount = LIMITS.maxHeaderCount;
  server.maxConnections = LIMITS.maxConnections;
  server.headersTimeout = LIMITS.headersTimeoutMs;
  server.requestTimeout = LIMITS.requestTimeoutMs;
  server.keepAliveTimeout = LIMITS.keepAliveTimeoutMs;
  // The answers Node would write itself (a parse error, a timeout, oversized headers) carry
  // the policy headers too.
  server.on('clientError', (error, socket) => {
    if (!socket.writable || error.code === 'ECONNRESET') {
      socket.destroy();
      return;
    }
    const [status, reason] = CLIENT_ERRORS[error.code] ?? [400, 'Bad Request'];
    const headers = { ...BASE_HEADERS, 'Cache-Control': 'no-store', 'Content-Length': '0', Connection: 'close' };
    socket.end(`HTTP/1.1 ${status} ${reason}\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
  });

  async function handle(req, res) {
    const method = req.method || '';
    const reply = (status, pathname, body, headers = {}) => {
      res.writeHead(status, responseHeaders(pathname, headers));
      res.end(method === 'HEAD' ? undefined : body);
    };
    const refuse = (status, pathname, code, message, headers = {}) =>
      reply(status, pathname, errorBody(code, message),
        { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });

    if (tooManyHeaders(req.rawHeaders)) return refuse(431, '/api/', 'too_many_headers', 'too many header lines');
    const pathname = requestPath(req.url);
    if (pathname === null) return refuse(400, '/api/', 'bad_path', 'the request path is not allowed');

    const where = checkHostAndOrigin(req.headers, host, secureCookie ? 'https:' : 'http:');
    if (!where.ok) return refuse(where.status, pathname, where.code, where.message);

    const how = checkMethod(method, pathname, req.headers);
    if (!how.ok) return refuse(how.status, pathname, how.code, how.message, how.allow ? { Allow: how.allow } : {});

    let route = null;
    let params = null;
    for (const candidate of routes) {
      params = candidate.match(pathname, assets);
      if (params) {
        route = candidate;
        break;
      }
    }
    if (!route) return refuse(404, pathname, 'not_found', 'nothing is served here');
    if (!route.methods.includes(method)) {
      return refuse(405, pathname, 'method_not_allowed', `${method} is not allowed here`, { Allow: route.methods.join(', ') });
    }

    let session = null;
    if (route.auth) {
      const verdict = sessionCheck.check(req);
      if (!verdict.ok) return refuse(verdict.status, pathname, verdict.code, verdict.message);
      session = verdict.session;
    }

    let body = null;
    if (method === 'POST') {
      const limit = route.maxBodyBytes ?? LIMITS.maxBodyBytes;
      body = await readBody(req, limit);
      if (body === null) {
        return refuse(413, pathname, 'too_large', `a request body holds at most ${limit} bytes`,
          { Connection: 'close' });
      }
    } else if (hasBody(req)) {
      return refuse(400, pathname, 'unexpected_body', `${method} takes no body`);
    }

    /** @type {RouteContext} */
    const ctx = {
      req, res, pathname, params, session, body, assets, deps, secureCookie,
      checkSession: () => sessionCheck.check(req),
      send: (status, payload, headers = {}) => reply(status, pathname, payload, headers),
      sendJson: (status, value, headers = {}) =>
        reply(status, pathname, JSON.stringify(value), { 'Content-Type': 'application/json', ...headers }),
    };
    await route.handle(ctx);
  }

  return {
    server,
    /** @returns {Promise<{address: string, port: number}>} */
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen({ host: address, port, exclusive: true }, () => {
          server.off('error', reject);
          const bound = server.address();
          host = configuredHost ?? expectedHost(address, bound.port);
          // A route may keep housekeeping of its own while the server listens (the action
          // route sweeps expired grants); it starts here and stops on close().
          for (const route of routes) {
            if (typeof route.start === 'function') stoppers.push(route.start(deps));
          }
          resolve({ address, port: bound.port });
        });
      });
    },
    close() {
      for (const stop of stoppers.splice(0)) if (typeof stop === 'function') stop();
      return new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}

const CLIENT_ERRORS = {
  ERR_HTTP_REQUEST_TIMEOUT: [408, 'Request Timeout'],
  HPE_HEADER_OVERFLOW: [431, 'Request Header Fields Too Large'],
};

function hasBody(req) {
  const length = req.headers['content-length'];
  return req.headers['transfer-encoding'] !== undefined || (length !== undefined && length !== '0');
}

/** The body, or null once it passes the size limit (the rest is not read). */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      resolve(null);
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        req.pause();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
