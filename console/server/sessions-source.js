// The single refresher of the session list (TASK-CON-003 fills it): one `nogg api sessions`
// call at most every 15 s while a browser looked recently, the last good snapshot kept, and a
// pause and resume for the live stream. Until then it holds nothing and calls nothing.

/**
 * @param {{nogg: ReturnType<typeof import('./nogg-client.js').createNoggClient>, now?: () => number}} _deps
 */
export function createSessionsSource(_deps) {
  return {
    /** @returns {{at: number, data: unknown} | null} */
    snapshot: () => null,
    pause() {},
    resume() {},
    stop() {},
  };
}
