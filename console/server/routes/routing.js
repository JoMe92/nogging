// GET /api/v1/routing: the read-only routing view for the Agents page (TASK-CON-007, design
// Decision 8). One `nogg api routing` call answers every browser for REFRESH_MS: the answer
// (or the failure) is kept, shared by concurrent requests, and a failed read falls back to the
// last good one marked stale. The route reads; it never changes routing.

export const REFRESH_MS = 15_000;

/** What the operator is told for a failed read; the raw error text stays out of the page. */
const ERROR_TEXT = Object.freeze({
  timeout: 'nogg did not answer in time',
  spawn_failed: 'nogg could not be started',
  output_too_large: 'nogg printed more than the Console reads',
  bad_output: 'nogg did not print a valid answer',
  api_version_mismatch: 'nogg speaks another interface version than this Console',
});

/**
 * One cached reader of `nogg api routing`.
 * @param {{call: (verb: string, args?: string[]) => Promise<unknown>}} nogg
 * @param {() => number} [now]
 * @param {number} [ttlMs]
 */
export function createRoutingReader(nogg, now = Date.now, ttlMs = REFRESH_MS) {
  let good = null;      // {at, data}
  let failure = null;   // {code}
  let attempted = null; // when the last read began
  let inflight = null;

  function read() {
    if (inflight) return inflight;
    attempted = now();
    inflight = Promise.resolve()
      .then(() => nogg.call('routing'))
      .then((data) => {
        good = { at: now(), data };
        failure = null;
      }, (error) => {
        failure = { code: typeof error?.code === 'string' ? error.code : 'failed' };
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  return {
    async current() {
      if (attempted === null || now() - attempted >= ttlMs) await read();
      else if (inflight) await inflight;
      return { at: good?.at ?? null, data: good?.data ?? null, stale: failure !== null, error: failure };
    },
  };
}

/** The route's JSON body for one snapshot of the reader. */
export function routingBody(snapshot) {
  const error = snapshot.error
    ? { code: snapshot.error.code, message: ERROR_TEXT[snapshot.error.code] ?? 'nogg could not read the routing' }
    : null;
  return {
    fetched_at: snapshot.at == null ? null : new Date(snapshot.at).toISOString(),
    stale: snapshot.stale,
    error,
    data: snapshot.data,
  };
}

const readers = new WeakMap();

export default {
  name: 'routing',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/routing' ? {} : null),
  async handle(ctx) {
    const nogg = ctx.deps.nogg;
    if (!nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the routing view is not available' } });
      return;
    }
    let reader = ctx.deps.routingReader ?? readers.get(nogg);
    if (!reader) {
      reader = createRoutingReader(nogg);
      readers.set(nogg, reader);
    }
    ctx.sendJson(200, routingBody(await reader.current()));
  },
};
