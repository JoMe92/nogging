// GET /api/v1/sessions: the grouped session list from the single refresher (TASK-CON-003).
// The route only reads the refresher's state; it starts no process.

/** What the operator is told for a failed read; the raw error text stays out of the page. */
const ERROR_TEXT = Object.freeze({
  timeout: 'nogg did not answer in time',
  spawn_failed: 'nogg could not be started',
  output_too_large: 'nogg printed more than the Console reads',
  bad_output: 'nogg did not print a valid answer',
  api_version_mismatch: 'nogg speaks another interface version than this Console',
});

/** @param {import('../sessions-source.js').SessionsSnapshot | null} snapshot */
export function sessionsBody(snapshot) {
  const error = snapshot?.error
    ? { code: snapshot.error.code, message: ERROR_TEXT[snapshot.error.code] ?? 'nogg could not list the sessions' }
    : null;
  return {
    fetched_at: snapshot?.at == null ? null : new Date(snapshot.at).toISOString(),
    stale: snapshot ? snapshot.stale : false,
    error,
    data: snapshot?.data ?? null,
  };
}

export default {
  name: 'sessions',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/sessions' ? {} : null),
  async handle(ctx) {
    // While the live stream delivers data the refresher is paused; a browser that polls
    // (before its stream is up, or after it failed) gets the same live state.
    const liveAnswer = ctx.deps.live?.answer?.();
    if (liveAnswer) {
      ctx.sendJson(200, liveAnswer);
      return;
    }
    const source = ctx.deps.sessionsSource;
    if (!source) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the session list is not available' } });
      return;
    }
    ctx.sendJson(200, sessionsBody(await source.current()));
  },
};
