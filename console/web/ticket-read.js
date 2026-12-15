// What the board, roadmap and ticket views share: reading one of the Console's JSON routes and
// the freshness line. The routes answer from the server's single refreshers, so a browser
// causes no process; this file only fetches.
import { formatAge } from './format.js';
import { message, relativeAgeText } from './messages.js';

/** A read gives up after 25 s, a little longer than `nogg`'s own 20 s limit (Decision 5). */
export const READ_TIMEOUT_MS = 25_000;

/**
 * One GET of a Console route. Resolves with the route's body, or `{failure, status}` with a
 * sentence for the operator; it never rejects and never shows the raw error text of a server.
 * @param {string} path
 * @param {{timeoutMs?: number, timers?: {setTimeout: Function, clearTimeout: Function}}} [options]
 */
export async function readJson(path, { timeoutMs = READ_TIMEOUT_MS, timers = globalThis } = {}) {
  const noAnswer = { failure: 'The Console did not answer.', status: 0 };
  const abort = new AbortController();
  let timer;
  const hung = new Promise((resolve) => {
    timer = timers.setTimeout(() => {
      abort.abort();
      resolve(null);
    }, timeoutMs);
  });
  let response;
  try {
    response = await Promise.race([fetch(path, { headers: { Accept: 'application/json' }, signal: abort.signal }), hung]);
  } catch {
    response = null;
  } finally {
    timers.clearTimeout(timer);
  }
  if (!response) return noAnswer;
  if (response.status === 401) return { failure: 'Your login has ended. Log in again with a new link from `nogg console login`.', status: 401 };
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (response.ok && body && typeof body === 'object') return { body, status: response.status };
  return { failure: body?.error?.message ?? `The Console answered ${response.status}.`, status: response.status };
}

/** "Updated 40 s ago", with the stale note when the last refresh failed. */
export function freshnessText(body, nowMs, what) {
  const age = formatAge(body?.fetched_at, nowMs);
  const parts = [age ? message('work.updated', { age: relativeAgeText(age) }) : message('work.notRead')];
  if (body?.stale) parts.push(message('work.stale', { what }));
  return parts.join(' · ');
}
