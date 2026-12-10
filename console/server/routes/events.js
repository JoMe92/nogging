// GET /api/v1/events: the authenticated Server-Sent Events stream (TASK-CON-005).
//
// On connect it sends the current state as a `snapshot` event, then every change the single
// `nogg api watch` reports (`change`) and its `heartbeat`s. Every STREAM_HEARTBEAT_MS it writes
// a comment line and asks the session check again, so a rotated secret or an expired session
// ends the stream within one heartbeat. Streams have a cap of their own, apart from the
// request cap, and a stream that cannot keep up is ended rather than buffered.
import { responseHeaders } from '../policy.js';

export const MAX_STREAMS = 8;
export const STREAM_HEARTBEAT_MS = 15_000;
const MAX_BACKLOG_BYTES = 1024 * 1024;

const iso = (ms) => new Date(ms).toISOString();

/** One Server-Sent Event frame. `data` is one line of JSON, so it never holds a newline. */
export function frame(name, value) {
  return `event: ${name}\ndata: ${JSON.stringify(value)}\n\n`;
}

/**
 * The frame of one live message, or null for a message that is not sent to browsers.
 * @param {import('../live.js').LiveMessage | {type: string}} message
 */
export function frameOf(message) {
  if (message.type === 'snapshot') {
    const { state } = /** @type {any} */ (message);
    return frame('snapshot', {
      at: iso(message.at),
      data: { groups: state.groups, unmanaged: state.unmanaged, herdr_down: state.herdr_down },
    });
  }
  if (message.type === 'change') return frame('change', { at: iso(message.at), event: /** @type {any} */ (message).event });
  if (message.type === 'heartbeat') return frame('heartbeat', { at: iso(message.at) });
  return null;
}

export default {
  name: 'events',
  auth: true,
  methods: ['GET'],
  match: (pathname) => (pathname === '/api/v1/events' ? {} : null),
  handle(ctx) {
    const live = ctx.deps.live;
    if (!live?.subscribe) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'live updates are not available' } });
      return Promise.resolve();
    }
    const limit = ctx.deps.streamLimit ?? MAX_STREAMS;
    if (live.streams >= limit) {
      ctx.sendJson(503, { error: { code: 'too_many_streams', message: `the Console serves at most ${limit} live streams` } },
        { 'Retry-After': '5' });
      return Promise.resolve();
    }
    const { req, res } = ctx;
    res.writeHead(200, responseHeaders(ctx.pathname, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    }));
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);
    res.write('retry: 3000\n\n');

    return new Promise((resolve) => {
      let ended = false;
      let unsubscribe = () => {};
      let timer = null;
      const end = () => {
        if (ended) return;
        ended = true;
        clearInterval(timer);
        unsubscribe();
        if (!res.writableEnded) res.end();
        resolve();
      };
      const write = (text) => {
        if (ended) return;
        if (res.writableLength > MAX_BACKLOG_BYTES) {
          res.destroy(); // a reader that does not read is cut off, not buffered
          end();
          return;
        }
        res.write(text);
      };
      res.on('close', end);
      timer = setInterval(() => {
        if (!ctx.checkSession().ok) {
          end();
          return;
        }
        write(': keepalive\n\n');
      }, ctx.deps.streamHeartbeatMs ?? STREAM_HEARTBEAT_MS);
      timer.unref?.();
      unsubscribe = live.subscribe((message) => {
        if (message.type === 'closed') {
          end();
          return;
        }
        const text = frameOf(message);
        if (text) write(text);
      });
      if (ended) unsubscribe();
    });
  },
};
