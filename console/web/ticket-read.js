// What the board, roadmap and ticket views share: reading one of the Console's JSON routes and
// the freshness line. The routes answer from the server's single refreshers, so a browser
// causes no process; this file only fetches.
import { formatAge } from './format.js';
import { message, relativeAgeText } from './messages.js';

/**
 * One GET of a Console route. Resolves with the route's body, or `{failure, status}` with a
 * sentence for the operator; it never rejects and never shows the raw error text of a server.
 * @param {string} path
 */
export async function readJson(path) {
  let response;
  try {
    response = await fetch(path, { headers: { Accept: 'application/json' } });
  } catch {
    return { failure: 'The Console did not answer.', status: 0 };
  }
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
