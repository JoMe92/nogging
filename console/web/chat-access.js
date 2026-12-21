// Why the owner cannot read or reply in Chat, and the safe next step (console-chat-ux Decision 2,
// TASK-CCU-009). Pure helpers: they classify an answer the Console already gave and keep the
// selected Chat route across a login. Nothing here changes login, cookies or a send check.
import { parseRoute } from './router.js';
import { el } from './dom.js';
import { button, notice } from './components.js';
import { message as msg } from './messages.js';
import { sessionState } from './format.js';

export const RETURN_KEY = 'nogging-console-return:v1';

/** The access and read states the Chat view keeps apart. */
export const CHAT_STATES = Object.freeze(['login', 'https-required', 'enroll', 'none', 'stale', 'offline', 'unavailable']);

/** Hosts that stay usable over plain HTTP: this machine only. */
export function isLoopbackHost(hostname) {
  const host = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host);
}

/** A non-loopback page over plain HTTP: phone access needs the operator's Tailscale HTTPS Serve setup. */
export function needsHttps(location) {
  return location?.protocol === 'http:' && !isLoopbackHost(location?.hostname);
}

/**
 * The state of a failed Chat read or reply step, by HTTP status and error code.
 * `offline` is a request that did not reach the Console at all.
 * @param {{status?: number, code?: string, offline?: boolean}} answer
 * @returns {typeof CHAT_STATES[number]}
 */
export function chatAccessState({ status, code, offline } = {}) {
  if (offline) return 'offline';
  if (code === 'login_required' || (status === 401 && code !== 'bad_code')) return 'login';
  if (code === 'owner_required') return 'enroll';
  if (code === 'unknown_session' || code === 'transcript_missing' || status === 404) return 'none';
  if (code === 'bad_cursor') return 'stale';
  return 'unavailable';
}

// TASK-HS3-003 (stage-3 Decision 2): the read failures of a runtime that has not written its
// transcript or identity yet. A session open and started under 10 minutes ago waits instead.
export const STARTING_CODES = Object.freeze(['transcript_missing', 'transcript_unavailable', 'pi_identity_unverified']);
export const STARTING_WINDOW_MS = 10 * 60 * 1000;

/** Whether a failed read with `code` belongs to a session that is still starting (open, under 10 minutes old). */
export function sessionStarting(code, session, now = Date.now()) {
  if (!STARTING_CODES.includes(code) || !session || sessionState(session) === 'ended') return false;
  const age = now - Date.parse(session.started_at ?? '');
  return Number.isFinite(age) && age >= 0 && age < STARTING_WINDOW_MS;
}

/** The one compact line of a starting session; it clears itself with the first good read. */
export function chatStartingLine() {
  return el('div', { class: 'chat-state chat-state-compact chat-state-starting', 'data-chat-state': 'starting', role: 'status' },
    el('span', { class: 'chat-state-line' }, msg('chat.starting')));
}

/** Whether a state offers Retry (a plain re-read) or cursor recovery; the others need the owner elsewhere. */
export function chatRetryable(state) {
  return state === 'offline' || state === 'unavailable' || state === 'stale';
}

/** Only a Chat route is ever remembered or restored, so a stored value cannot send the owner elsewhere. */
export function safeChatReturn(hash) {
  const value = String(hash ?? '');
  if (!/^#\/chat(\/[A-Za-z0-9._%-]{1,400})?$/.test(value)) return null;
  return parseRoute(value).view === 'chat' ? value : null;
}

export function rememberChatReturn(storage, hash) {
  const value = safeChatReturn(hash);
  if (!value) return false;
  try { storage?.setItem(RETURN_KEY, value); return true; } catch { return false; }
}

/** The remembered Chat route, read once and removed. */
export function takeChatReturn(storage) {
  try {
    const value = storage?.getItem(RETURN_KEY) ?? null;
    storage?.removeItem(RETURN_KEY);
    return safeChatReturn(value);
  } catch { return null; }
}

const STATE_TEXT = Object.freeze({
  login: ['warning', 'chat.loginTitle', 'chat.loginText'],
  'https-required': ['warning', 'chat.httpsTitle', 'chat.httpsText'],
  enroll: ['warning', 'chat.enrollTitle', 'chat.enrollText'],
  none: ['info', 'chat.noneTitle', 'chat.noneText'],
  stale: ['warning', 'chat.staleTitle', 'chat.staleText'],
  offline: ['danger', 'chat.offlineTitle', 'chat.refreshOffline'],
  unavailable: ['danger', 'chat.unavailable', 'chat.readFailure'],
});

/**
 * One distinct notice per state, with its single safe next step: a link to login or Devices, or
 * Retry / Reload from latest where a plain re-read is safe. `detail` is the server's bounded text.
 * @param {typeof CHAT_STATES[number]} state
 * @param {{onRetry?: () => void, detail?: string}} [options]
 */
export function chatStateNotice(state, { onRetry, detail, compact = false } = {}) {
  const [kind, title, text] = STATE_TEXT[state] ?? STATE_TEXT.unavailable;
  const known = Object.hasOwn(STATE_TEXT, state) ? state : 'unavailable';
  // TASK-CERCHAT-001: over a loaded transcript a transient read failure is one quiet line, never an
  // alert box over the conversation; it clears itself once a read succeeds.
  if (compact && chatRetryable(known)) {
    return el('div', { class: 'chat-state chat-state-compact chat-state-' + known, 'data-chat-state': known, role: 'status' },
      el('span', { class: 'chat-state-line' }, msg(title) + (detail ? ' – ' + String(detail) : '')),
      onRetry ? button({ label: msg(known === 'stale' ? 'chat.staleAction' : 'chat.retry'), variant: 'quiet',
        class: 'chat-state-action', on: { click: () => onRetry() } }) : null);
  }
  const action = known === 'login' ? el('a', { class: 'ds-btn ds-btn-primary chat-state-action', href: '#/login' }, msg('chat.loginAction'))
    : known === 'enroll' ? el('a', { class: 'ds-btn ds-btn-secondary chat-state-action', href: '#/devices' }, msg('chat.enrollAction'))
      // TASK-CS2-008: a transcript that does not exist leaves the way back to the conversation list.
      : known === 'none' ? el('a', { class: 'ds-btn ds-btn-secondary chat-state-list', href: '#/chat' }, msg('chat.toList'))
      : chatRetryable(known) && onRetry ? button({ label: msg(known === 'stale' ? 'chat.staleAction' : 'chat.retry'),
        variant: 'secondary', class: 'chat-state-action', on: { click: () => onRetry() } }) : null;
  return notice({ kind, title: msg(title), class: 'chat-state chat-state-' + known, 'data-chat-state': known },
    el('p', null, msg(text)), detail ? el('p', { class: 'chat-state-detail' }, String(detail)) : null,
    // The host command for a new login link stays inside the collapsed "Im Terminal" detail.
    known === 'login' ? el('details', { class: 'ds-state-hint' }, el('summary', null, msg('state.terminal')), el('code', null, 'nogg console login')) : null,
    action);
}
