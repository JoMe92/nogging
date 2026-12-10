// The Agents page (design Decision 8, read-only): the routing order per role, the default
// harness and backend, the model and effort per harness and tier with their source, and what
// each running session actually uses. It reads /api/v1/routing, which the server answers from
// one cached `nogg api routing` call, so a browser causes no process. Every string from the
// answer goes in as text (dom.js). The pure model functions are exported for the node tests.
import { registerView } from '../router.js';
import { el, clear, emptyState } from '../dom.js';
import { formatAge, harnessBadge, sessionHref } from '../format.js';

export const POLL_MS = 30_000;
export const TIERS = Object.freeze(['routine', 'standard', 'complex']);
const ROLE_ORDER = Object.freeze(['lead', 'specialist', 'planning']);
const HARNESS_ORDER = Object.freeze(['claude', 'codex', 'antigravity', 'pi']);

const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const asArray = (value) => (Array.isArray(value) ? value : []);

/** The line above the page: which routing file is in force, or that there is none. */
export function fileSummary(data) {
  const file = asObject(data?.routing_file);
  const fallback = data?.default_harness ?? 'claude';
  if (file.status === 'present') return { kind: 'present', text: `Routing file ${file.path ?? ''}`.trim() };
  if (file.status === 'invalid') {
    return { kind: 'invalid', text: `The routing file ${file.path ?? '(unknown)'} is invalid and is not used`, error: file.error ?? '' };
  }
  return { kind: 'absent', text: `No routing file: every launch uses ${fallback}.` };
}

/** One routing entry as display text, never markup. */
export function entryRow(entry, position) {
  const e = asObject(entry);
  const selections = Object.entries(asObject(e.models)).map(([tier, sel]) => {
    const s = asObject(sel);
    return `${tier}: ${[s.model, s.effort].filter(Boolean).join(' · ') || '—'}`;
  });
  const allow = asArray(e.allow).map((item) => {
    const efforts = asArray(item?.efforts);
    return `${item?.model ?? '?'}${efforts.length ? ` (${efforts.join(', ')})` : ''}`;
  });
  return {
    position,
    agent: e.agent ?? null,
    backend: e.backend ?? 'default',
    tiers: asArray(e.tiers).length ? e.tiers.join(', ') : 'all tiers',
    models: selections.join('; '),
    allow: allow.join('; '),
    onUnknown: e.on_unknown ?? '',
    note: e.note ?? '',
  };
}

/** The roles with entries, lead, specialist and planning first, in their written order. */
export function roleRows(roles) {
  const all = asObject(roles);
  const names = [...ROLE_ORDER.filter((name) => name in all), ...Object.keys(all).filter((name) => !ROLE_ORDER.includes(name)).sort()];
  return names.map((role) => ({ role, entries: asArray(all[role]).map((entry, index) => entryRow(entry, index + 1)) }));
}

/** The harness-by-tier table: a row per harness, a cell per tier (null when the table has none). */
export function modelTable(models) {
  const all = asObject(models);
  const harnesses = [...HARNESS_ORDER.filter((name) => name in all), ...Object.keys(all).filter((name) => !HARNESS_ORDER.includes(name)).sort()];
  return {
    tiers: TIERS,
    rows: harnesses.map((harness) => ({
      harness,
      cells: TIERS.map((tier) => {
        const cell = asObject(asObject(all[harness])[tier]);
        if (!cell.model && !cell.effort) return null;
        const project = cell.effort_source === 'project';
        return {
          model: cell.model ?? null,
          effort: cell.effort ?? null,
          source: project ? 'project' : 'table',
          sourceText: project ? `effort from project override (table: ${cell.table_effort ?? 'none'})` : 'from the model table',
        };
      }),
    })),
  };
}

/** What each running session uses; unrecorded values show as a dash, not a guess. */
export function sessionRows(sessions) {
  return asArray(sessions).map((s) => ({
    name: s?.name ?? '(unnamed)',
    harness: s?.harness ?? null,
    model: s?.model ?? '—',
    tier: s?.tier ?? '—',
    profile: s?.profile_label ?? '—',
  }));
}

function badge(harness) {
  const b = harnessBadge(harness);
  return el('span', { class: `badge badge-${b.key}` }, b.label);
}

function table(caption, headers, rows) {
  return el('div', { class: 'table-scroll' },
    el('table', { class: 'table' },
      el('caption', { class: 'table-caption' }, caption),
      el('thead', null, el('tr', null, headers.map((h) => el('th', { scope: 'col' }, h)))),
      el('tbody', null, rows)));
}

function rolesSection(data) {
  const roles = roleRows(data.roles);
  const summary = fileSummary(data);
  const body = [];
  if (summary.kind === 'invalid') {
    body.push(el('p', { class: 'routing-error', role: 'alert' }, summary.error || 'The file could not be read.'));
  }
  if (roles.length === 0) {
    body.push(el('p', { class: 'group-empty' }, summary.kind === 'absent' ? 'No role has a routing order.' : 'No role is routed.'));
  }
  for (const { role, entries } of roles) {
    body.push(table(`Role ${role}: tried in this order`, ['#', 'Agent', 'Backend', 'Tiers', 'Models', 'Allowed', 'On unknown', 'Note'],
      entries.map((e) => el('tr', null,
        el('td', null, String(e.position)),
        el('td', null, badge(e.agent)),
        el('td', null, e.backend),
        el('td', null, e.tiers),
        el('td', null, e.models || '—'),
        el('td', null, e.allow || '—'),
        el('td', null, e.onUnknown || '—'),
        el('td', null, e.note || '—')))));
  }
  return el('section', { class: 'group', 'aria-labelledby': 'agents-routing' },
    el('h2', { id: 'agents-routing', class: 'group-title' }, 'Routing order'),
    el('p', { class: summary.kind === 'invalid' ? 'freshness freshness-stale' : 'freshness' }, summary.text),
    body);
}

function defaultsSection(data) {
  return el('section', { class: 'group', 'aria-labelledby': 'agents-defaults' },
    el('h2', { id: 'agents-defaults', class: 'group-title' }, 'Defaults'),
    el('p', { class: 'card-facts' }, 'Used when a launch is not routed.'),
    el('p', null, 'Harness ', badge(data.default_harness), ' on ', el('strong', null, data.default_backend ?? 'tmux')));
}

function modelsSection(data) {
  const { tiers, rows } = modelTable(data.models);
  return el('section', { class: 'group', 'aria-labelledby': 'agents-models' },
    el('h2', { id: 'agents-models', class: 'group-title' }, 'Model and effort per tier'),
    rows.length === 0
      ? el('p', { class: 'group-empty' }, 'The model table is not available.')
      : table('Model and effort by harness and tier', ['Harness', ...tiers],
        rows.map((row) => el('tr', null,
          el('th', { scope: 'row' }, badge(row.harness)),
          row.cells.map((cell) => (cell === null
            ? el('td', null, '—')
            : el('td', null,
              el('span', { class: 'cell-model' }, cell.model ?? '—'),
              cell.effort ? el('span', { class: 'cell-effort' }, ` · ${cell.effort}`) : null,
              el('span', { class: `source source-${cell.source}`, title: cell.sourceText }, cell.source === 'project' ? ' project' : ' table'))))))));
}

function sessionsSection(data) {
  const rows = sessionRows(data.sessions);
  return el('section', { class: 'group', 'aria-labelledby': 'agents-sessions' },
    el('h2', { id: 'agents-sessions', class: 'group-title' }, 'Running sessions',
      el('span', { class: 'group-count' }, String(rows.length))),
    rows.length === 0
      ? el('p', { class: 'group-empty' }, 'No session is running.')
      : table('What each running session uses', ['Session', 'Harness', 'Model', 'Tier', 'Profile'],
        rows.map((r) => el('tr', null,
          el('th', { scope: 'row' }, el('a', { href: sessionHref(r.name) }, r.name)),
          el('td', null, badge(r.harness)),
          el('td', null, r.model),
          el('td', null, r.tier),
          el('td', null, r.profile)))));
}

/** The whole page for one answer of /api/v1/routing. */
export function agentsNodes(answer, nowMs) {
  if (answer.error && !answer.data) {
    return [emptyState({
      title: 'The routing view is not available',
      text: `${answer.error.message}. The Console tries again shortly.`,
      hint: 'nogg api routing',
    })];
  }
  const age = formatAge(answer.fetched_at, nowMs);
  const fresh = [age ? `Updated ${age === 'now' ? 'just now' : `${age} ago`}` : 'Not read yet'];
  if (answer.stale) fresh.push('the last refresh failed; showing the last good view');
  return [
    el('p', { class: answer.stale ? 'freshness freshness-stale' : 'freshness', role: 'status' }, fresh.join(' · ')),
    rolesSection(answer.data), defaultsSection(answer.data), modelsSection(answer.data), sessionsSection(answer.data),
  ];
}

let stopPolling = null;

registerView('agents', {
  title: 'Agents',
  render(container) {
    const body = el('div', { class: 'agents' });
    container.append(el('h1', { class: 'view-title' }, 'Agent routing'), body);
    let answer = null;
    let closed = false;

    const paint = () => {
      if (closed) return;
      clear(body);
      if (answer === null) body.appendChild(el('p', { class: 'freshness', role: 'status' }, 'Loading…'));
      else body.append(...agentsNodes(answer, Date.now()));
    };
    const load = async () => {
      if (closed || document.hidden) return;
      try {
        const response = await fetch('/api/v1/routing', { headers: { Accept: 'application/json' } });
        if (response.status === 401) {
          answer = { fetched_at: null, stale: false, data: null, error: { code: 'login', message: 'Your login has ended' } };
        } else if (response.ok) {
          answer = await response.json();
        } else {
          throw new Error(String(response.status));
        }
      } catch {
        answer = answer
          ? { ...answer, stale: true }
          : { fetched_at: null, stale: false, data: null, error: { code: 'network', message: 'The Console did not answer' } };
      }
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
