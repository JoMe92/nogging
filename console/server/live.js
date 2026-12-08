// Live updates (TASK-CON-005 fills it): one `nogg api watch` child through nogg-client.js's
// stream(), restarted with capped backoff, its state pushed to browsers. Until then it starts
// nothing.

/**
 * @param {{nogg: ReturnType<typeof import('./nogg-client.js').createNoggClient>,
 *          sessionsSource: ReturnType<typeof import('./sessions-source.js').createSessionsSource>}} _deps
 */
export function createLive(_deps) {
  return {
    start() {},
    stop() {},
  };
}
