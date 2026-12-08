// The pluggable session check (design Decisions 4 and 11). Every data route and event stream
// asks it before answering; server.js passes the request and gets a verdict back.
//
// This is the stub of phase (a)'s first step: it refuses every request, so no data leaves the
// Console before the login of TASK-CON-010 exists. Tests of data routes pass their own check
// with a fixed session instead of this one (createServer's `sessionCheck` option).

/**
 * @typedef {{ok: true, session: {id: string}}
 *         | {ok: false, status: number, code: string, message: string}} SessionVerdict
 * @typedef {{check(req: import('node:http').IncomingMessage): SessionVerdict}} SessionCheck
 */

/** @returns {SessionCheck} */
export function createSessionCheck() {
  return {
    check() {
      return { ok: false, status: 401, code: 'login_required', message: 'log in with a link from `nogg console login`' };
    },
  };
}
