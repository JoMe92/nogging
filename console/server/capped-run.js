/**
 * One capped child-process run for the Console's systemctl and Tailscale runners
 * (architecture-improvements-38). This module starts no process itself: the caller's `start`
 * callback builds the child, so `nogg-client.js` stays the only module that spawns.
 *
 * Output past `maxBytes` (stdout and stderr together) is dropped while the run continues. A
 * throwing `start` or an `error` event resolves `status: null` with `cannot run <name>: <message>`;
 * a time-out kills the child with SIGKILL and appends `<command> gave no answer within <n> ms`.
 * The first outcome wins.
 * @param {{start: () => {kill: (signal: string) => unknown, on: Function, stdout: any, stderr: any}, name: string, command: string,
 *   timeoutMs: number, maxBytes: number}} options
 * @returns {Promise<{status: number | null, stdout: string, stderr: string}>}
 */
export function cappedRun({ start, name, command, timeoutMs, maxBytes }) {
  return new Promise((resolve) => {
    const out = { stdout: [], stderr: [] };
    let size = 0;
    let settled = false;
    let timer;
    const done = (status, extra = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const text = (stream) => Buffer.concat(out[stream]).toString('utf8');
      resolve({ status, stdout: text('stdout'), stderr: `${text('stderr')}${extra}` });
    };
    let child;
    try {
      child = start();
    } catch (error) {
      done(null, `cannot run ${name}: ${error.message}`);
      return;
    }
    timer = setTimeout(() => {
      child.kill('SIGKILL');
      done(null, `${command} gave no answer within ${timeoutMs} ms`);
    }, timeoutMs);
    for (const stream of ['stdout', 'stderr']) {
      child[stream].on('data', (chunk) => {
        size += chunk.length;
        if (size <= maxBytes) out[stream].push(chunk);
      });
    }
    child.on('error', (error) => done(null, `cannot run ${name}: ${error.message}`));
    child.on('close', (status) => done(status));
  });
}
