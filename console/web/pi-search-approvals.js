// The owner's approval of a Pi public search (pi-planner-research TASK-PLR-001, design Decision 1;
// console-chat-first-stage-2 TASK-CST-001, design Decision 1: the requests are cards at the top of
// the Wartet list, counted in its badge, and pinned in the requesting planner's conversation).
// A trusted Pi planner cannot approve its own search; its host broker asks this Console, and the
// request waits in the server's memory until the logged-in owner decides here. The panel shows the
// requesting session and the exact query that would leave the host, and sends back exactly the
// displayed session and query with this session's CSRF token. One shared read of GET /api/v1/pi-search
// (searchFeed) runs at the attention feed's pace while the Console is open, and every few seconds while
// Wartet or a requesting planner's conversation holds it. Ablehnen… asks one confirmation that names
// the query, then posts {}. Nothing decides on a timer; a request expires on the host only. Every string from an
// answer goes in as text (dom.js).
import { el, clear } from './dom.js';
import { button, notice } from './components.js';
import { message as t } from './messages.js';
import { COUNT_POLL_MS } from './cockpit-model.js';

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

/**
 * The one reader of the waiting requests: `state()` gives `{rows, message}`, `subscribe` follows it,
 * `start` reads now and then every `slowMs`, and `hold()` reads every `fastMs` until its release.
 * `decide(row, verb)` posts one decision for a displayed row and reads again.
 */
export function createSearchFeed({ fetch: fetchFn, setInterval: every = globalThis.setInterval,
  clearInterval: stopEvery = globalThis.clearInterval, slowMs = COUNT_POLL_MS, fastMs = POLL_MS, now = Date.now } = {}) {
  let state = { rows: [], message: null };
  const listeners = new Set();
  let timer = null;
  let pace = null;
  let holds = 0;
  let running = false;
  const publish = (next) => {
    state = next;
    for (const listener of [...listeners]) listener(state);
  };
  const arm = () => {
    const want = holds > 0 ? fastMs : running ? slowMs : null;
    if (want === pace) return;
    if (timer !== null) stopEvery(timer);
    timer = want === null ? null : every(() => { read(); }, want);
    timer?.unref?.();
    pace = want;
  };
  async function read() {
    let next = [];
    try {
      const answer = await fetchFn('/api/v1/pi-search', { credentials: 'same-origin', cache: 'no-store' });
      next = answer.status === 200 ? approvalRows(await answer.json(), now()) : [];
    } catch {
      next = [];
    }
    // A request already on screen keeps its card's facts.
    const known = new Map(state.rows.map((row) => [row.id, row]));
    publish({ ...state, rows: next.map((row) => known.get(row.id) ?? row) });
  }
  return {
    state: () => state,
    count: () => state.rows.length,
    read,
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    start() {
      if (!running) { running = true; read(); }
      arm();
    },
    stop() { running = false; arm(); },
    hold() {
      holds += 1;
      read();
      arm();
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        holds -= 1;
        arm();
      };
    },
    async decide(row, verb) {
      const message = await decide(fetchFn, row, verb).catch(() => decisionText(verb, 0, { message: t('pisearch.unreachable') }));
      state = { ...state, message: { ...message, id: row.id, session: row.session } };
      await read();
    },
  };
}

/** The confirmation Ablehnen… asks: it names the query. */
export const declineQuestion = (row) => t('pisearch.declineConfirm', { query: row.query, session: row.session });

function requestCard(row, onDecide) {
  return el('li', { class: 'waiting-row pi-search-row' }, el('article', { class: 'ds-card inbox-report', 'aria-label': t('pisearch.cardLabel', { session: row.session }), 'data-pi-search': row.id },
    el('h3', { class: 'inbox-report-title' }, t('pisearch.requestedBy'), el('a', { href: `#/chat/${encodeURIComponent(row.session)}` }, row.session)),
    el('p', null, t('pisearch.query'), el('q', { class: 'pi-search-query' }, row.query)),
    el('p', { class: 'inbox-note' }, t('pisearch.scrubbed'),
      t('pisearch.local'),
      row.expiresAt === null ? '' : t('pisearch.expires', { time: new Date(row.expiresAt).toLocaleTimeString() })),
    el('div', { class: 'inbox-actions' },
      button({ label: t('pisearch.approve'), variant: 'primary', on: { click: () => onDecide(row, 'approve') } }),
      button({ label: t('pisearch.decline'), on: { click: () => onDecide(row, 'decline') } }))));
}

/** The card nodes for one reading and the last decision's message. */
export function approvalNodes(rows, message, onDecide) {
  if (rows.length === 0 && !message) return [];
  return [
    message ? notice({ kind: message.kind }, message.text) : null,
    rows.length === 0 ? null : el('ul', { class: 'waiting-list pi-search-list', 'aria-label': t('pisearch.title') }, ...rows.map((row) => requestCard(row, onDecide))),
  ].filter(Boolean);
}

/**
 * The cards of one place: all waiting requests (Wartet) or only those of `session` (its
 * conversation). It repaints only when the set of requests changes, and never while the pointer is
 * over it, so a card cannot move under the owner's click. `start` holds the feed at the fast pace,
 * `stop` releases it. Without a `feed` it reads through its own (tests, one panel alone).
 */
export function createApprovalPanel({ feed = null, session = null, confirm = (text) => globalThis.confirm(text), ...options } = {}) {
  const source = feed ?? createSearchFeed(options);
  const node = el('div', { class: 'pi-search-approvals' });
  let shown = null;
  let pointing = false;
  let release = null;
  node.addEventListener('pointerenter', () => { pointing = true; });
  node.addEventListener('pointerleave', () => { pointing = false; });
  const mine = (rows) => (session === null ? rows : rows.filter((row) => row.session === session));
  const paint = (force = false) => {
    const { rows, message } = source.state();
    const own = mine(rows);
    const said = message && (session === null || message.session === session) ? message : null;
    const key = JSON.stringify([own.map((row) => row.id), said?.text ?? null]);
    if (!force && (key === shown || pointing)) return;
    shown = key;
    clear(node);
    node.append(...approvalNodes(own, said, onDecide));
  };
  async function onDecide(row, verb) {
    if (verb === 'decline' && !confirm(declineQuestion(row))) return;
    await source.decide(row, verb);
    paint(true);
  }
  const unsubscribe = source.subscribe(() => paint());
  return {
    node,
    count: () => mine(source.state().rows).length,
    read: () => source.read(),
    start() { release ??= source.hold(); },
    stop() { release?.(); release = null; },
    dispose() { release?.(); release = null; unsubscribe(); },
  };
}

/** The feed the shell's count, Wartet and the conversations share. */
export const searchFeed = createSearchFeed({ fetch: typeof globalThis.fetch === 'function' ? (url, init) => globalThis.fetch(url, init) : async () => ({ status: 0 }) });
