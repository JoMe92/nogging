// The owner's approval of a Pi public search (pi-planner-research TASK-PLR-001, design Decision 1).
// A trusted Pi planner cannot approve its own search; its host broker asks this Console, and the
// request waits in the server's memory until the logged-in owner decides here. The panel shows the
// requesting session and the exact query that would leave the host, and sends back exactly the
// displayed session and query with this session's CSRF token. It reads GET /api/v1/pi-search every
// few seconds while the Inbox is open and shows nothing when no search waits. Every string from an
// answer goes in as text (dom.js).
import { el, clear } from './dom.js';
import { button, notice, panel } from './components.js';
import { message as t } from './messages.js';

export const POLL_MS = 3000;
const ID = /^[0-9a-f]{32}$/;

/** The rows a reading shows: only well-formed requests, in arrival order. `nowMs` fixes each
 * request's expiry as a clock time, so the card need not change while it is shown. */
export function approvalRows(reply, nowMs = Date.now()) {
  const requests = Array.isArray(reply?.requests) ? reply.requests : [];
  return requests.filter((row) => row && ID.test(row.id ?? '') && typeof row.session === 'string'
    && typeof row.query === 'string').map((row) => ({
    id: row.id, session: row.session, query: row.query,
    expiresAt: Number.isFinite(row.expires_in_s) ? nowMs + Math.max(0, row.expires_in_s) * 1000 : null,
  }));
}

/** The text a decision's answer leaves on the panel. */
export function decisionText(verb, status, error) {
  if (status === 200) return verb === 'approve'
    ? { kind: 'success', text: t('pisearch.approved') }
    : { kind: 'info', text: t('pisearch.declined') };
  if (status === 404) return { kind: 'info', text: t('pisearch.gone') };
  return { kind: 'warning', text: t('pisearch.notSent', { reason: error?.message ? error.message : t('pisearch.answered', { status }) }) };
}

/** Post one decision for a displayed row: the CSRF token first, then exactly that row's facts. */
export async function decide(fetchFn, row, verb) {
  const tokenAnswer = await fetchFn('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
  if (tokenAnswer.status !== 200) return decisionText(verb, tokenAnswer.status, null);
  const { token } = await tokenAnswer.json();
  const answer = await fetchFn(`/api/v1/planner/pi-search/${row.id}/${verb}`, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Nogg-Csrf': token },
    body: JSON.stringify(verb === 'approve' ? { session: row.session, query: row.query } : {}),
  });
  let error = null;
  if (answer.status !== 200) {
    try { error = (await answer.json())?.error ?? null; } catch { /* not JSON */ }
  }
  return decisionText(verb, answer.status, error);
}

function requestCard(row, onDecide) {
  return el('li', null, el('article', { class: 'ds-card inbox-report', 'aria-label': t('pisearch.cardLabel', { session: row.session }), 'data-pi-search': row.id },
    el('h3', { class: 'inbox-report-title' }, t('pisearch.requestedBy'), el('code', null, row.session)),
    el('p', null, t('pisearch.query'), el('q', { class: 'pi-search-query' }, row.query)),
    el('p', { class: 'inbox-note' }, t('pisearch.scrubbed'),
      t('pisearch.local'),
      row.expiresAt === null ? '' : t('pisearch.expires', { time: new Date(row.expiresAt).toLocaleTimeString() })),
    el('div', { class: 'inbox-actions' },
      button({ label: t('pisearch.approve'), variant: 'primary', on: { click: () => onDecide(row, 'approve') } }),
      button({ label: t('pisearch.decline'), on: { click: () => onDecide(row, 'decline') } }))));
}

/** The panel's nodes for one reading and the last decision's message. */
export function approvalNodes(rows, message, onDecide) {
  if (rows.length === 0 && !message) return [];
  return [panel({ title: t('pisearch.title'), id: 'inbox-pi-search' },
    message ? notice({ kind: message.kind }, message.text) : null,
    rows.length === 0 ? null : el('ul', { class: 'inbox-list' }, ...rows.map((row) => requestCard(row, onDecide))))];
}

/** One panel that reads and repaints itself; `start` and `stop` follow the view. It repaints only
 * when the set of waiting requests changes, and never while the pointer is over it, so a card
 * cannot move under the owner's click when another request appears or is withdrawn. */
export function createApprovalPanel({ fetch: fetchFn, setInterval: every = globalThis.setInterval, clearInterval: stopEvery = globalThis.clearInterval }) {
  const node = el('div', { class: 'pi-search-approvals' });
  let rows = [];
  let shown = null;
  let message = null;
  let timer = null;
  let pointing = false;
  node.addEventListener('pointerenter', () => { pointing = true; });
  node.addEventListener('pointerleave', () => { pointing = false; });
  const paint = (force = false) => {
    const key = JSON.stringify([rows.map((row) => row.id), message?.text ?? null]);
    if (!force && (key === shown || pointing)) return;
    shown = key;
    clear(node);
    node.append(...approvalNodes(rows, message, onDecide));
  };
  async function read({ force = false } = {}) {
    let next = [];
    try {
      const answer = await fetchFn('/api/v1/pi-search', { credentials: 'same-origin', cache: 'no-store' });
      next = answer.status === 200 ? approvalRows(await answer.json()) : [];
    } catch {
      next = [];
    }
    // A request already on screen keeps its card's facts.
    const known = new Map(rows.map((row) => [row.id, row]));
    rows = next.map((row) => known.get(row.id) ?? row);
    paint(force);
  }
  async function onDecide(row, verb) {
    message = await decide(fetchFn, row, verb).catch(() => decisionText(verb, 0, { message: t('pisearch.unreachable') }));
    await read({ force: true });
  }
  return {
    node,
    read,
    start() {
      read();
      timer = every(read, POLL_MS);
    },
    stop() {
      if (timer !== null) stopEvery(timer);
      timer = null;
    },
  };
}
