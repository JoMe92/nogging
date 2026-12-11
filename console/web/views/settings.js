// The Settings area (design Decision 2, read-only): three sub-pages under one submenu. "Models per
// tier" shows the model and effort of each harness and tier with where each comes from; "Routing"
// the routing order, the file status and what each running session uses; "Defaults" the default
// harness and backend, the Lead cap and the Lead access. It reads /api/v1/routing (and the board
// answer for the two Console settings), which the server answers from cached refreshers, so a
// browser causes no process. Every string from an answer goes in as text (dom.js); the pure model
// is settings-model.js.
import { registerView } from '../router.js';
import { el, clear } from '../dom.js';
import { chip, emptyState, errorState, loadingState, notice, pageHeading, submenu as submenuNav, tab, table as dsTable } from '../components.js';
import { formatAge, harnessBadge, sessionHref } from '../format.js';
import { readJson } from '../ticket-read.js';
import {
  SETTINGS_PAGES, defaultsRows, fileSummary, modelTable, overrideSummary, roleRows, sessionRows,
} from '../settings-model.js';

export const POLL_MS = 30_000;

function badge(harness) {
  const b = harnessBadge(harness);
  return chip({ kind: 'agent', value: b.key, text: b.label });
}

/** The shared table; `rows` are arrays of cells (a cell is text or a node), the first one a row heading when `rowHeader`. */
const table = (caption, head, rows, rowHeader = false) => dsTable({ caption, head, rows, rowHeader });

/** Where a value comes from ("table", "project, table: …"): a chip; a project override stands out. */
function sourceChip(cell) {
  const node = cell.source === 'project' ? chip({ kind: 'status', value: 'in_progress', text: cell.sourceText }) : chip({ kind: 'neutral', text: cell.sourceText });
  node.setAttribute('title', cell.sourceText);
  return node;
}

function section(id, title, ...children) {
  return el('section', { class: 'group', 'aria-labelledby': id }, el('h2', { id, class: 'group-title' }, title), children);
}

/** The submenu: tabs on a desktop, a stacked list on a phone (settings.css); the open page is current. */
export function submenu(page) {
  return submenuNav('Settings', SETTINGS_PAGES.map((entry) => tab({ label: entry.label, href: entry.href, current: entry.page === page })));
}

function modelsPage(data) {
  const { tiers, rows } = modelTable(data.models);
  return section('settings-models', 'Model and effort per tier',
    el('p', { class: 'card-facts' }, overrideSummary(data.models)),
    rows.length === 0
      ? emptyState({ title: 'No model table', text: 'The model table is not available here. It is read from nogg models; the Console shows nothing it cannot read.' })
      : table('Model and effort by harness and tier', ['Harness', ...tiers],
        rows.map((row) => [
          badge(row.harness),
          ...row.cells.map((cell) => (cell === null
            ? '—'
            : [
              el('span', { class: 'cell-model' }, cell.model ?? '—'),
              cell.effort ? el('span', { class: 'cell-effort' }, ` · ${cell.effort}`) : null,
              el('div', null, sourceChip(cell)),
            ])),
        ]), true));
}

function routingPage(data) {
  const roles = roleRows(data.roles);
  const summary = fileSummary(data);
  const body = [];
  if (summary.kind === 'invalid') {
    body.push(notice({ kind: 'warning', class: 'routing-error' }, summary.error || 'The file could not be read.'));
  }
  if (roles.length === 0) {
    body.push(emptyState({
      title: 'No routing order',
      text: summary.kind === 'absent'
        ? `No role has a routing order, so every launch uses ${data.default_harness ?? 'claude'}. An order is set in the agent routing file (agent_routing_file).`
        : 'No role is routed. The order is set in the routing file.',
    }));
  }
  for (const { role, entries } of roles) {
    body.push(table(`Role ${role}: tried in this order`, ['#', 'Agent', 'Backend', 'Tiers', 'Models', 'Allowed', 'On unknown', 'Note'],
      entries.map((e) => [
        String(e.position), badge(e.agent), e.backend, e.tiers, e.models || '—', e.allow || '—', e.onUnknown || '—', e.note || '—',
      ])));
  }
  const sessions = sessionRows(data.sessions);
  return [
    section('settings-routing', 'Routing order',
      el('p', { class: summary.kind === 'invalid' ? 'freshness freshness-stale' : 'freshness' }, summary.text), body),
    section('settings-sessions', 'What each running session uses', sessions.length === 0
      ? emptyState({ title: 'No running session', text: 'No session is running. A session appears here with the model and tier its record holds.' })
      : table('What each running session uses', ['Session', 'Harness', 'Model', 'Tier', 'Profile'],
        sessions.map((r) => [el('a', { href: sessionHref(r.name) }, r.name), badge(r.harness), r.model, r.tier, r.profile]), true)),
  ];
}

function defaultsPage(data, board) {
  const rows = defaultsRows(data, board);
  return section('settings-defaults', 'Defaults',
    el('p', { class: 'card-facts' }, 'Read-only: what is in force and where it is set. A launch that is not routed uses the default harness and backend.'),
    table('Defaults and where each is set', ['Setting', 'In force', 'Set in'],
      rows.map((row) => [row.label, row.value, row.where]), true));
}

/** The nodes of one sub-page for one answer of /api/v1/routing (and, for Defaults, of the board). */
export function settingsNodes(page, answer, nowMs, board = null) {
  if (answer.error && !answer.data) {
    return [errorState({
      title: 'The settings are not available',
      text: `${answer.error.message}. The Console tries again shortly.`,
      hint: 'nogg api routing',
    })];
  }
  const age = formatAge(answer.fetched_at, nowMs);
  const fresh = [age ? `Updated ${age === 'now' ? 'just now' : `${age} ago`}` : 'Not read yet'];
  if (answer.stale) fresh.push('the last refresh failed; showing the last good view');
  const body = page === 'routing' ? routingPage(answer.data) : page === 'defaults' ? defaultsPage(answer.data, board) : modelsPage(answer.data);
  return [el('p', { class: answer.stale ? 'freshness freshness-stale' : 'freshness', role: 'status' }, fresh.join(' · ')), body];
}

let stopPolling = null;

registerView('settings', {
  title: 'Settings',
  render(container, params) {
    const page = SETTINGS_PAGES.some((entry) => entry.page === params.page) ? params.page : 'models';
    const body = el('div', { class: 'settings' });
    container.append(pageHeading('Settings'), submenu(page), body);
    let answer = null;
    let board = null;
    let closed = false;

    const paint = () => {
      if (closed) return;
      clear(body);
      if (answer === null) body.appendChild(loadingState({ title: 'Loading…', text: 'Reading the settings.' }));
      else body.append(...settingsNodes(page, answer, Date.now(), board));
    };
    const load = async () => {
      if (closed || document.hidden) return;
      const [routing, tickets] = await Promise.all([readJson('/api/v1/routing'), page === 'defaults' ? readJson('/api/v1/tickets') : null]);
      if (routing.failure) {
        answer = answer
          ? { ...answer, stale: true }
          : { fetched_at: null, stale: false, data: null, error: { code: routing.status === 401 ? 'login' : 'network', message: routing.failure } };
      } else {
        answer = routing.body;
      }
      if (tickets && !tickets.failure) board = tickets.body.data ?? null;
      paint();
    };
    paint();
    load();
    const timer = setInterval(load, POLL_MS);
    stopPolling = () => {
      closed = true;
      clearInterval(timer);
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
