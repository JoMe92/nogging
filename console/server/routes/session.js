// GET /api/v1/sessions/<name>, /api/v1/sessions/<name>/output and /api/v1/sessions/<name>/question:
// one session's detail, its recent output as text (TASK-CON-006) and its current question with the
// receipt of its last answer (TASK-NCW-024). Read-only: GET and HEAD only, and no route sends
// anything to a session. The name is checked against the session-name pattern before any
// process starts, and the pattern's first character is never `-`, so a name can only ever be a
// name, never an option of `nogg api`.

const PATTERN = /^\/api\/v1\/sessions\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})(\/output|\/question)?$/;
/** Lines the detail view asks for (the API's own default). */
const OUTPUT_LINES = '200';
/** Detail reads running at once; more are told to try again, so a browser cannot fan out processes. */
const MAX_IN_FLIGHT = 4;

/** What the operator is told for a failed read; the raw error text stays out of the page. */
const ERROR_TEXT = Object.freeze({
  unknown_session: 'no managed session has that name',
  timeout: 'nogg did not answer in time',
  spawn_failed: 'nogg could not be started',
  output_too_large: 'nogg printed more than the Console reads',
  bad_output: 'nogg did not print a valid answer',
  api_version_mismatch: 'nogg speaks another interface version than this Console',
});

let inFlight = 0;

export default {
  name: 'session',
  auth: true,
  methods: ['GET', 'HEAD'],
  match(pathname) {
    const found = PATTERN.exec(pathname);
    if (!found) return null;
    return found[2] === '/question' ? { name: found[1], output: false, question: true } : { name: found[1], output: found[2] === '/output' };
  },
  async handle(ctx) {
    const nogg = ctx.deps.nogg;
    if (!nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the session detail is not available' } });
      return;
    }
    if (inFlight >= MAX_IN_FLIGHT) {
      ctx.sendJson(429, { error: { code: 'busy', message: 'too many detail reads at once; try again' } }, { 'Retry-After': '1' });
      return;
    }
    const { name, output, question } = ctx.params;
    inFlight += 1;
    try {
      const data = await (output ? nogg.call('output', [name, '--lines', OUTPUT_LINES])
        : question ? nogg.call('question', [name]) : nogg.call('session', [name]));
      ctx.sendJson(200, { fetched_at: new Date().toISOString(), data });
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'source_error';
      const known = Object.hasOwn(ERROR_TEXT, code);
      ctx.sendJson(code === 'unknown_session' ? 404 : 502, {
        error: { code: known ? code : 'source_error', message: known ? ERROR_TEXT[code] : 'nogg could not read this session' },
      });
    } finally {
      inFlight -= 1;
    }
  },
};
