// Running a named action from the browser (console-tickets design Decision 4). The view that
// offers an action (the ticket view of TASK-TKT-004 and TKT-005) calls runAction() with the
// lines its confirmation shows. runAction asks first and sends nothing if the Product Owner
// declines (an act that starts no agent, such as a create, passes `confirm: false` and is
// sent at once; its own fields go in `fields`); then it fetches this session's CSRF token, posts the action once with a fresh
// idempotency key (so a second click on the same dialog cannot start it twice), and polls the
// action's state until it ends. It never throws: a failed request ends as a `network` error, and
// a status read that fails STATUS_RETRIES times in a row ends as `unknown`, naming the ticket,
// since the server may still be running the action (architecture-improvements-5 Decision 4). Every browser facility is passed in, so the flow is testable.

import { DEFAULT_LOCALE, message } from './messages.js';

export const ACTION_POLL_MS = 1500;
export const ACTION_POLL_LIMIT = 400;  // 10 minutes at 1.5 s: longer than the 300 s write call
export const STATUS_RETRIES = 3;

/**
 * The confirmation text: a title, then one line per fact, then the question.
 * @param {string} title
 * @param {string[]} lines
 * @param {string} [ask] the question; by default the page's "Start it now?"
 * @param {string} [locale]
 */
export function confirmationText(title, lines, ask = undefined, locale = DEFAULT_LOCALE) {
  ask ??= message('action.confirmAsk', {}, locale);
  return [title, '', ...lines.filter((line) => typeof line === 'string' && line), '', ask].join('\n');
}

/**
 * @typedef {object} ActionDeps
 * @property {(url: string, init?: object) => Promise<{status: number, json: () => Promise<any>}>} fetch
 * @property {(text: string) => boolean} confirm
 * @property {(text: string) => string | null} [prompt] asks for a line of text (a drop's reason)
 * @property {() => string} randomUUID
 * @property {(ms: number) => Promise<void>} wait
 * @property {(action: object) => void} [onProgress]
 */

/**
 * Confirm, send and follow one action.
 * @param {{name: string, ticket?: string | null, planCommit?: string | null, fields?: object,
 *          key?: string | null, confirm?: boolean, title?: string, lines?: string[]}} request
 *   `key` reuses an idempotency key (a retry of the same form); without it each call makes one;
 *   `path` posts elsewhere than `/api/v1/actions/<name>` (an owner action's planner path); polling is the same
 * @param {ActionDeps} deps
 * @returns {Promise<{state: 'cancelled'} | {state: 'error', code: string, message: string} | object>}
 *   the ended action (`done`, `refused` or `failed`), or why nothing ended
 */
export async function runAction({ name, ticket = null, planCommit = null, fields = {}, key = null, confirm = true, title = '', lines = [],
  ask = undefined, path = null }, deps) {
  try {
    return await follow({ name, ticket, planCommit, fields, key, confirm, title, lines, ask, path }, deps);
  } catch {
    return networkError();
  }
}

/** What an action that never reached the Console ends as. */
export function networkError() {
  return { state: 'error', code: 'network', message: message('action.network') };
}

// One request; a throw (the connection dropped) becomes null.
async function request(deps, url, init) {
  try {
    return await deps.fetch(url, init);
  } catch {
    return null;
  }
}

async function follow({ name, ticket, planCommit, fields, key, confirm, title, lines, ask, path }, deps) {
  if (confirm && !deps.confirm(confirmationText(title, lines, ask))) return { state: 'cancelled' };
  const tokenAnswer = await request(deps, '/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
  if (!tokenAnswer) return networkError();
  if (tokenAnswer.status !== 200) return errorOf(tokenAnswer, 'no_token');
  const { token } = await tokenAnswer.json();
  const body = { ...fields, ...(ticket ? { ticket } : {}), idempotency_key: (key ?? deps.randomUUID()).toLowerCase(),
    ...(planCommit ? { plan_commit: planCommit } : {}) };
  const posted = await request(deps, typeof path === 'string' && path ? path : `/api/v1/actions/${encodeURIComponent(name)}`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Nogg-Csrf': token },
    body: JSON.stringify(body),
  });
  if (!posted) return networkError();
  if (posted.status !== 202) return errorOf(posted, 'refused');
  let { action } = await posted.json();
  deps.onProgress?.(action);
  let failed = 0;
  for (let i = 0; action.state === 'running' && i < ACTION_POLL_LIMIT; i += 1) {
    await deps.wait(ACTION_POLL_MS);
    const answer = await request(deps, `/api/v1/actions/${encodeURIComponent(action.id)}`, { credentials: 'same-origin', cache: 'no-store' });
    let next = null;
    try {
      if (answer?.status === 200) next = (await answer.json())?.action ?? null;
    } catch {
      next = null;
    }
    if (!next) {
      failed += 1;
      if (failed >= STATUS_RETRIES) {
        return { state: 'error', code: 'unknown', id: action.id,
          message: message('action.unknown', { ticket: ticket ?? action.ticket ?? name }) };
      }
      continue;
    }
    failed = 0;
    action = next;
    deps.onProgress?.(action);
  }
  return action;
}

async function errorOf(answer, fallback) {
  let error = null;
  try {
    error = (await answer.json())?.error ?? null;
  } catch {
    // not a JSON answer
  }
  return { state: 'error', code: typeof error?.code === 'string' ? error.code : fallback,
    message: typeof error?.message === 'string' ? error.message : `the Console answered ${answer.status}` };
}

/** The browser's own facilities, for a view that runs an action. */
export function browserDeps(onProgress) {
  return {
    fetch: (url, init) => globalThis.fetch(url, init),
    confirm: (text) => globalThis.confirm(text),
    prompt: (text) => globalThis.prompt(text),
    randomUUID: () => globalThis.crypto.randomUUID(),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    onProgress,
  };
}
