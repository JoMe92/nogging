// Console-owned approval of Pi public search (pi-planner-research TASK-PLR-001, design Decision 1).
//
// A trusted Pi planning session cannot grant its own consent: the model controls the Pi process,
// and any same-UID caller can reach its socket or write its files. So the host search broker that
// the launcher starts beside Pi submits each request here, over a private Unix socket in the Console
// state directory, and holds that connection open. The request lives only in this process's memory,
// bound to the supervised session, the exact normalized, secret-scrubbed query, a short expiry and one
// use. The owner sees it in the authenticated Console and approves or declines it with a
// CSRF-protected action (routes/pi-search.js). Only then does the broker read a decision on its
// connection; no grant file and no approval token ever reaches Pi.
//
// The socket only transports requests: a caller that reaches it can ask, never approve. A decision
// is delivered on the connection that asked, so it cannot be replayed or moved to another one.
import { createServer } from 'node:net';
import { chmodSync, lstatSync, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { validateQuery, ResearchRefused } from './planner/public-research.js';
import { ensurePrivateDir } from './secret.js';
import { hasHidden } from '../web/hidden-chars.js';
import { SESSION_NAME } from '../web/session-name.js';

export const LIMITS = Object.freeze({ requestBytes: 4096, readMs: 5_000, ttlMs: 120_000, pending: 8, perSession: 2 });
export const SOCKET_NAME = 'pi-search.sock';
export const PROTOCOL = 1;
const SESSION = SESSION_NAME;
// The model writes this query, so nothing in it may be invisible to the owner who approves it:
// no control, format (zero-width, bidi), private-use, surrogate or unassigned character, and no
// whitespace but the plain space: the one Console rule (console/web/hidden-chars.js) and, on top of
// it, private-use, surrogate, unassigned and non-space whitespace characters.
const STRICTER = /[\p{Co}\p{Cs}\p{Cn}]|[^\S ]/u;
const HIDDEN = { test: (text) => hasHidden(text) || STRICTER.test(text) };

export class ApprovalRefused extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const GONE = () => new ApprovalRefused(404, 'request_gone', 'This search request expired, was cancelled or was already decided.');

/**
 * The one request shape a broker may send: `{"v":1,"session":"<name>","query":"<text>"}`. The query
 * must already be in its normalized form, so what the owner sees is byte for byte what was asked.
 * @param {unknown} doc
 * @returns {{session: string, query: string}}
 */
export function parseSubmission(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new ApprovalRefused(400, 'bad_request', 'not a search request');
  const keys = Object.keys(doc).sort();
  if (keys.join(',') !== 'query,session,v' || doc.v !== PROTOCOL) throw new ApprovalRefused(400, 'bad_request', 'not a search request');
  if (typeof doc.session !== 'string' || !SESSION.test(doc.session)) throw new ApprovalRefused(400, 'bad_session', 'not a session name');
  let query;
  try { query = validateQuery(doc.query); } catch (error) {
    if (error instanceof ResearchRefused) throw new ApprovalRefused(400, 'bad_query', error.message);
    throw error;
  }
  if (query !== doc.query) throw new ApprovalRefused(400, 'bad_query', 'the query is not in its normalized form');
  if (HIDDEN.test(query)) throw new ApprovalRefused(400, 'bad_query', 'the query holds invisible or control characters');
  return { session: doc.session, query };
}

/**
 * The in-memory approvals of one Console. `submit` keeps a request with its delivery callback; the
 * owner's `approve` or `decline`, its expiry, or `closeAll` settles it exactly once.
 */
export function createApprovals({ now = Date.now, ttlMs = LIMITS.ttlMs, maxPending = LIMITS.pending, perSession = LIMITS.perSession,
  setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  /** @type {Map<string, {id: string, session: string, query: string, expires: number, deliver: Function, timer: any}>} */
  const pending = new Map();

  function settle(id, decision) {
    const entry = pending.get(id);
    if (!entry) return false;
    pending.delete(id);
    clearTimer(entry.timer);
    if (decision) entry.deliver(decision);
    return true;
  }

  function live(id) {
    const entry = typeof id === 'string' ? pending.get(id) : undefined;
    if (!entry) return null;
    if (entry.expires <= now()) {
      settle(id, { decision: 'expired' });
      return null;
    }
    return entry;
  }

  return {
    submit({ session, query }, deliver) {
      for (const id of [...pending.keys()]) live(id);
      if (pending.size >= maxPending) throw new ApprovalRefused(503, 'busy', 'Too many search requests wait for approval.');
      if ([...pending.values()].filter((entry) => entry.session === session).length >= perSession) {
        throw new ApprovalRefused(503, 'busy', 'This session already has search requests waiting for approval.');
      }
      const id = randomBytes(16).toString('hex');
      const timer = setTimer(() => settle(id, { decision: 'expired' }), ttlMs);
      timer?.unref?.();
      pending.set(id, { id, session, query, expires: now() + ttlMs, deliver, timer });
      // The broker went away: the request is withdrawn and nothing is delivered.
      return { id, cancel: () => settle(id, null) };
    },
    list() {
      return [...pending.keys()].map(live).filter(Boolean).map(({ id, session, query, expires }) => ({
        id, session, query, provider: 'brave', leaves_host: true,
        expires_in_s: Math.max(0, Math.ceil((expires - now()) / 1000)),
      }));
    },
    /** The owner repeats the displayed session and query; anything else leaves the request waiting. */
    approve(id, { session, query } = {}) {
      const entry = live(id);
      if (!entry) throw GONE();
      if (session !== entry.session || query !== entry.query) {
        throw new ApprovalRefused(409, 'request_mismatch', 'Approve exactly the displayed session and query.');
      }
      settle(id, { decision: 'approved' });
      return { id, decision: 'approved' };
    },
    decline(id) {
      if (!live(id)) throw GONE();
      settle(id, { decision: 'declined' });
      return { id, decision: 'declined' };
    },
    closeAll() {
      for (const id of [...pending.keys()]) settle(id, { decision: 'unavailable' });
    },
    size: () => pending.size,
  };
}

/**
 * Whether `name` is a supervised Pi planning session that has not ended, by the Console's own
 * reading of `nogg api sessions`. A request under any other name is refused, so the per-session
 * cap is a cap per live planner's broker; an unreadable session list refuses every request.
 * @param {{current: () => Promise<{data?: any} | null>} | undefined} sessionsSource
 * @returns {(name: string) => Promise<boolean>}
 */
export function livePiPlanner(sessionsSource) {
  return async (name) => {
    if (!sessionsSource || typeof sessionsSource.current !== 'function') return false;
    const planners = (await sessionsSource.current())?.data?.groups?.planning;
    return Array.isArray(planners) && planners.some((entry) => entry?.name === name && entry?.role === 'planning'
      && entry?.harness === 'pi' && entry?.state !== 'ended');
  };
}

/**
 * Serve broker submissions on `<stateDir>/pi-search.sock` (0600 in the 0700 state directory). One
 * line of at most 4 KiB within 5 seconds, or the connection is refused and closed.
 * @returns {Promise<{path: string, close: () => void}>}
 */
export async function listenApprovals(approvals, stateDir, { readMs = LIMITS.readMs, requestBytes = LIMITS.requestBytes,
  isLiveSession = async () => false } = {}) {
  // Every refusal here rejects the promise; none may throw into the server's listen callback.
  ensurePrivateDir(stateDir);
  const path = join(stateDir, SOCKET_NAME);
  removeStaleSocket(path);
  const connections = new Set();
  const server = createServer((conn) => {
    connections.add(conn);
    let buffer = Buffer.alloc(0);
    let ticket = null;
    let done = false;
    const finish = (reply) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      conn.end(`${JSON.stringify(reply)}\n`);
    };
    const refuse = (code) => finish({ decision: 'refused', code });
    const timer = setTimeout(() => (ticket ? null : refuse('timeout')), readMs);
    conn.on('data', (chunk) => {
      if (done) return;
      if (ticket) {
        // One request per connection: anything more withdraws it.
        ticket.cancel();
        return refuse('bad_request');
      }
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf(10);
      if (end < 0 ? buffer.length > requestBytes : end > requestBytes) return refuse('too_large');
      if (end < 0) return;
      clearTimeout(timer);
      if (end !== buffer.length - 1) return refuse('bad_request');
      let request;
      try {
        request = parseSubmission(JSON.parse(buffer.subarray(0, end).toString('utf8')));
      } catch (error) {
        return refuse(error instanceof ApprovalRefused ? error.code : 'bad_request');
      }
      // Hold further data as a protocol error while the session is checked.
      ticket = { cancel: () => {} };
      Promise.resolve().then(() => isLiveSession(request.session)).then((live) => {
        if (done) return;
        if (!live) return refuse('unknown_session');
        try {
          ticket = approvals.submit(request, finish);
        } catch (error) {
          refuse(error instanceof ApprovalRefused ? error.code : 'bad_request');
        }
      }, () => refuse('unknown_session'));
    });
    const gone = () => {
      connections.delete(conn);
      clearTimeout(timer);
      if (!done) ticket?.cancel();
      done = true;
    };
    conn.on('close', gone);
    conn.on('error', gone);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      server.off('error', reject);
      let inode;
      try {
        chmodSync(path, 0o600);
        inode = lstatSync(path).ino;
      } catch (error) {
        server.close();
        return reject(error);
      }
      resolve({
        path,
        close() {
          approvals.closeAll();
          for (const conn of connections) conn.destroy();
          server.close();
          // Node unlinks the path on close; remove it here only if it is still this listener's socket.
          try { if (lstatSync(path).ino === inode) removeStaleSocket(path); } catch { /* already gone */ }
        },
      });
    });
  });
}

/** Remove a socket this user left behind; any other kind of file at the path is refused. */
function removeStaleSocket(path) {
  let stat;
  try { stat = lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (!stat.isSocket() || (typeof process.getuid === 'function' && stat.uid !== process.getuid())) {
    throw new Error(`${path} is not this user's search approval socket`);
  }
  unlinkSync(path);
}
