// What the board, roadmap and ticket views share: reading one of the Console's JSON routes and
// the freshness line. The routes answer from the server's single refreshers, so a browser
// causes no process; this file only fetches.
import { formatAge } from './format.js';
import { message, relativeAgeText } from './messages.js';

/** A read gives up after 25 s, a little longer than `nogg`'s own 20 s limit (Decision 5). */
export const READ_TIMEOUT_MS = 25_000;

/**
 * TASK-HS6-005: run `work(signal)` and reject once `timeoutMs` passes without it settling; the
 * signal is aborted then, so a hung request (or its body) never holds its caller's lock.
 * @template T
 * @param {(signal: AbortSignal) => Promise<T>} work
 * @param {{timeoutMs?: number, timers?: {setTimeout: Function, clearTimeout: Function}}} [options]
 * @returns {Promise<T>}
 */
export function withReadTimeout(work, { timeoutMs = READ_TIMEOUT_MS, timers = globalThis } = {}) {
  const abort = new AbortController();
  let timer;
  const hung = new Promise((_, reject) => {
    timer = timers.setTimeout(() => {
      abort.abort();
      reject(new Error('timeout'));
    }, timeoutMs);
  });
  let started;
  try { started = Promise.resolve(work(abort.signal)); } catch (error) { started = Promise.reject(error); }
  return Promise.race([started, hung])
    .finally(() => timers.clearTimeout(timer));
}

/**
 * One GET of a Console route. Resolves with the route's body, or `{failure, status}` with a
 * sentence for the operator; it never rejects and never shows the raw error text of a server.
 * @param {string} path
 * @param {{timeoutMs?: number, timers?: {setTimeout: Function, clearTimeout: Function}}} [options]
 */
export async function readJson(path, { timeoutMs = READ_TIMEOUT_MS, timers = globalThis } = {}) {
  const noAnswer = { failure: message('refusal.unreachable'), status: 0 };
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
  if (response.status === 401) return { failure: message('refusal.login_required'), status: 401 };
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (response.ok && body && typeof body === 'object') return { body, status: response.status };
  return { failure: body?.error?.message ?? message('refusal.answered', { status: response.status }), status: response.status };
}

/** "Updated 40 s ago", with the stale note when the last refresh failed. */
export function freshnessText(body, nowMs, what) {
  const age = formatAge(body?.fetched_at, nowMs);
  const parts = [age ? message('work.updated', { age: relativeAgeText(age) }) : message('work.notRead')];
  if (body?.stale) parts.push(message('work.stale', { what }));
  return parts.join(' · ');
}
