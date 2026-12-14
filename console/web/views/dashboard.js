// Dashboard Work: history and status counts, from the one shared insights feed. Query changes only
// select data already in the document; they never make a client-side API call.
import { registerView } from '../router.js';
import { el, clear } from '../dom.js';
import { button, emptyState, errorState, loadingState, pageHeading, panel, select, table, tab, tabs } from '../components.js';
import { chartPanel } from '../chart.js';
import { dashboardFeed } from '../dashboard-feed.js';
import { DASHBOARD_GROUPS, DASHBOARD_RANGES, changeRows, dashboardHref, durationRows, freshnessLine, projectAgeText, rangeLabel, statusHref } from '../dashboard-model.js';
import { freshnessText } from '../ticket-read.js';

const STATUS_LABELS = Object.freeze({ open: 'Open', in_progress: 'In progress', blocked: 'Blocked', deferred: 'Deferred', closed: 'Closed' });

function dashboardTabs(page, range, group) {
  return tabs('Dashboard pages', [
    tab({ label: 'Work', href: dashboardHref(range, group), current: page === 'work' }),
    tab({ label: 'Usage history', href: dashboardHref(range, group, 'usage'), current: page === 'usage' }),
  ]);
}

function tablePanel(title, rows, freshness, caption, summary = null) {
  const data = table({ caption, head: ['Measure', 'Value'], rows });
  data.hidden = true;
  const visual = el('div', { class: 'dashboard-table-visual' }, summary);
  const toggle = button({ label: 'Table', variant: 'secondary', class: 'ds-chart-toggle', 'aria-expanded': 'false' });
  toggle.addEventListener('click', () => {
    const show = data.hidden;
    data.hidden = !show;
    visual.hidden = show;
    toggle.textContent = show ? 'Summary' : 'Table';
    toggle.setAttribute('aria-expanded', String(show));
  });
  return panel({ title, class: 'dashboard-panel' }, el('p', { class: 'ds-chart-freshness', role: 'status' }, freshness), toggle, visual, data);
}

function statusesPanel(data, freshness) {
  const counts = data?.status?.counts;
  if (!counts) return tablePanel('Beads by status', [[el('span', null, 'Bead counts'), 'Not available']], freshness, 'Beads by status');
  const rows = Object.entries(STATUS_LABELS).map(([key, label]) => [el('a', { href: statusHref(key), class: 'dashboard-status-link' }, label), String(counts[key] ?? 0)]);
  const tiles = el('div', { class: 'dashboard-statuses' }, Object.entries(STATUS_LABELS).map(([key, label]) =>
    el('a', { href: statusHref(key), class: `dashboard-status dashboard-status-${key}` },
      el('span', null, label), el('strong', null, String(counts[key] ?? 0)))));
  return tablePanel('Beads by status', rows, freshness, 'Beads by status; each status links to all kinds on the Board', tiles);
}

function projectPanel(project, freshness) {
  const rows = [
    ['Root commit', project?.root_commit_at ?? 'Not available'],
    ['First Bead', project?.first_bead_at ?? 'Not available'],
    ['Project age', project?.age_days === null ? 'Not available' : `${project.age_days} days`],
  ];
  return tablePanel('Project age', rows, freshness, 'Project age facts', el('p', { class: 'dashboard-summary' }, projectAgeText(project)));
}

function workNodes(data, range, group, freshness, stale) {
  const selected = data?.ranges?.[range];
  if (!selected) return [errorState({ title: 'The Work history is not available', text: 'The insights document did not include this range.', hint: 'nogg api insights' })];
  const days = selected.closed?.days ?? [];
  const closedRows = group === 'week'
    ? days.reduce((weeks, row) => {
      const date = new Date(`${row.day}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
      const key = date.toISOString().slice(0, 10);
      const prior = weeks.at(-1);
      if (prior?.day === key) {
        if (row.value !== null) prior.value = (prior.value ?? 0) + row.value;
      } else weeks.push({ day: key, value: row.value });
      return weeks;
    }, []) : days;
  const freshnessSuffix = stale ? ' · Last good answer; refresh failed' : '';
  const sourceLine = `${freshness}${freshnessSuffix}`;
  const cycleExcluded = selected.cycle?.excluded ?? {};
  const cycleWords = cycleExcluded.no_start || cycleExcluded.backwards
    ? `${cycleExcluded.no_start ?? 0} closed Beads have no start time; ${cycleExcluded.backwards ?? 0} closed before start.` : null;
  const cycle = selected.cycle;
  const lead = selected.lead;
  const durationSummary = (block, words) => block?.state === 'absent' ? 'No data for this range.'
    : `${block?.median_seconds == null ? 'No median' : `Median ${block.median_seconds} s`}; ${block?.p90_seconds == null ? 'no p90' : `p90 ${block.p90_seconds} s`}.${words ? ` ${words}` : ''}`;
  return [
    statusesPanel(data, sourceLine),
    projectPanel(data.project, sourceLine),
    chartPanel({ title: `Closed over time · ${rangeLabel(range)} by ${group}`, rows: closedRows, state: selected.closed?.state === 'unavailable' ? 'unavailable' : selected.closed?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: `Closed Beads per UTC ${group}`, valueLabel: 'Closed Beads', gapLabel: selected.closed?.floor ? `No data before ${selected.closed.floor.slice(0, 10)}` : null }),
    chartPanel({ title: 'Closed by change', rows: changeRows(selected.by_change).map((row) => ({ label: row.label, value: row.value })), state: selected.by_change?.state === 'unavailable' ? 'unavailable' : selected.by_change?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: 'Closed Beads by change', valueLabel: 'Closed Beads' }),
    chartPanel({ title: `Cycle time · ${rangeLabel(range)}`, rows: durationRows(cycle), state: cycle?.state === 'unavailable' ? 'unavailable' : cycle?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: 'Cycle time histogram', valueLabel: 'Beads', summary: durationSummary(cycle, cycleWords), tableRows: [...durationRows(cycle).map((row) => [row.label, String(row.value)]), ['Median seconds', String(cycle?.median_seconds ?? 'No data')], ['P90 seconds', String(cycle?.p90_seconds ?? 'No data')]] }),
    chartPanel({ title: `Lead time · ${rangeLabel(range)}`, rows: durationRows(lead), state: lead?.state === 'unavailable' ? 'unavailable' : lead?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: 'Lead time histogram', valueLabel: 'Beads', summary: durationSummary(lead, null), tableRows: [...durationRows(lead).map((row) => [row.label, String(row.value)]), ['Median seconds', String(lead?.median_seconds ?? 'No data')], ['P90 seconds', String(lead?.p90_seconds ?? 'No data')]] }),
  ];
}

export function dashboardNodes(state, params = {}, nowMs = Date.now()) {
  const range = DASHBOARD_RANGES.includes(params.range) ? params.range : '30d';
  const group = DASHBOARD_GROUPS.includes(params.group) ? params.group : 'day';
  const page = params.page === 'usage' ? 'usage' : 'work';
  const nodes = [pageHeading('Dashboard'), dashboardTabs(page, range, group)];
  if (page === 'usage') {
    nodes.push(emptyState({ title: 'Usage history is not available yet', text: 'This page will show usage history when its source is connected.' }));
    return nodes;
  }
  nodes.push(el('div', { class: 'dashboard-controls' },
    select({ 'aria-label': 'History range', options: DASHBOARD_RANGES.map((value) => ({ value, label: rangeLabel(value) })), value: range,
      on: { change: (event) => { globalThis.location.hash = dashboardHref(event.target.value, group); } } }),
    select({ 'aria-label': 'Group by', options: DASHBOARD_GROUPS.map((value) => ({ value, label: value === 'day' ? 'By day' : 'By week' })), value: group,
      on: { change: (event) => { globalThis.location.hash = dashboardHref(range, event.target.value); } } })));
  const reply = state?.reply;
  if (!reply?.data) {
    nodes.push(state?.loaded
      ? errorState({ title: 'The Dashboard is not available', text: `${state.failure ?? 'The Console could not read insights.'} The page tries again shortly.`, hint: 'nogg api insights' })
      : loadingState({ title: 'Reading Work history…', text: 'Waiting for the shared insights read.', hint: 'nogg api insights' }));
    return nodes;
  }
  const freshness = freshnessText(reply, nowMs, 'insights');
  const stale = Boolean(reply.stale || state.failure);
  nodes.push(el('p', { class: `dashboard-freshness${stale ? ' is-stale' : ''}`, role: 'status' }, `${freshness} · ${freshnessLine(reply.data.work, reply.fetched_at, stale)}`));
  nodes.push(...workNodes(reply.data.work, range, group, freshness, stale));
  return nodes;
}

let unsubscribe = null;
registerView('dashboard', {
  title: 'Dashboard',
  render(container, params = {}) {
    const paint = (state) => { clear(container); container.append(...dashboardNodes(state, params)); };
    unsubscribe?.();
    unsubscribe = dashboardFeed.subscribe(paint);
  },
  leave() { unsubscribe?.(); unsubscribe = null; },
});
