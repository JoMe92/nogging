// A small Server-Sent Events reader for the Console's tests: it opens GET /api/v1/events with
// exactly the given headers, parses the frames as they arrive and lets a test wait, with a
// bound, for the one it expects.
import { request } from 'node:http';

/**
 * @param {{port: number, headers?: object, path?: string}} options
 * @returns {Promise<{status: number, headers: object, frames: Array<{event: string, data: any}>,
 *   comments: number, waitFor: (match: (frame: {event: string, data: any}) => boolean, ms?: number) => Promise<any>,
 *   ended: Promise<void>, close: () => void}>}
 */
export function openStream({ port, headers = {}, path = '/api/v1/events' }) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', headers, setHost: false }, (res) => {
      const stream = {
        status: res.statusCode, headers: res.headers, frames: [], comments: 0,
        body: '',
        ended: new Promise((done) => res.on('close', done)),
        close: () => req.destroy(),
        waitFor(match, ms = 5000) {
          return new Promise((ok, fail) => {
            const timer = setTimeout(() => {
              waiters.delete(check);
              fail(new Error(`no matching frame in ${ms} ms; got ${JSON.stringify(stream.frames.map((f) => f.event))}`));
            }, ms);
            const check = () => {
              const found = stream.frames.find(match);
              if (!found) return false;
              clearTimeout(timer);
              ok(found);
              return true;
            };
            if (!check()) waiters.add(check);
          });
        },
      };
      const waiters = new Set();
      let buffered = '';
      res.setEncoding('utf8');
      res.on('data', (text) => {
        if (res.statusCode !== 200) stream.body += text;
        buffered += text;
        let end;
        while ((end = buffered.indexOf('\n\n')) >= 0) {
          const block = buffered.slice(0, end);
          buffered = buffered.slice(end + 2);
          if (block.startsWith(':')) {
            stream.comments += 1;
          } else {
            const event = /^event: (.*)$/m.exec(block)?.[1];
            const data = /^data: (.*)$/m.exec(block)?.[1];
            if (event) stream.frames.push({ event, data: data === undefined ? null : JSON.parse(data) });
          }
        }
        for (const check of [...waiters]) if (check()) waiters.delete(check);
      });
      res.on('error', () => {});
      resolve(stream);
    });
    req.on('error', reject);
    req.end();
  });
}
