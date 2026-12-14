// Dashboard Work: history and status counts, from the one shared insights feed. Query changes only
// select data already in the document; they never make a client-side API call.
import { registerView } from '../router.js';
import { el, clear } from '../dom.js';
import { button, emptyState, errorState, loadingState, pageHeading, panel, select, table, tab, tabs } from '../components.js';
import { chartPanel } from '../chart.js';
import { dashboardFeed } from '../dashboard-feed.js';
import { DASHBOARD_GROUPS, DASHBOARD_RANGES, changeRows, dashboardHref, durationRows, freshnessLine, groupedSeries, projectAgeText, rangeLabel, statusHref } from '../dashboard-model.js';
import { freshnessText } from '../ticket-read.js';

const STATUS_LABELS = Object.freeze({ open: 'Open', in_progress: 'In progress', blocked: 'Blocked', deferred: 'Deferred', closed: 'Closed' });

function dashboardTabs(page, range, group) {
  return tabs('Dashboard pages', [
    tab({ label: 'Work', href: dashboardHref(range, group), current: page === 'work' }),
    tab({ label: 'Usage history', href: dashboardHref(range, group, 'usage'), current: page === 'usage' }),
  ]);
}

function tablePanel(title, rows, freshness, caption, summary = null, head = ['Measure', 'Value']) {
  const data = table({ caption, head, rows });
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
  const activityDays = range === 'all' ? (data.activity?.days ?? []) : (data.activity?.days ?? []).slice(-(range === '30d' ? 30 : 90));
  const activityPanels = ['created', 'closed', 'commits', 'sessions', 'tests'].map((key) => {
    const label = ({ created: 'Beads created', closed: 'Beads closed', commits: 'Commits', sessions: 'Sessions started', tests: 'Test runs' })[key];
    return chartPanel({ title: `${label} per ${group}`, rows: groupedSeries(activityDays.map((row) => row.day), activityDays.map((row) => row[key]), group),
      state: stale ? 'stale' : activityDays.length ? 'fresh' : 'absent', freshnessText: sourceLine,
      caption: `${label} per UTC ${group}`, valueLabel: label });
  });
  const durationSummary = (block, words) => block?.state === 'absent' ? 'No data for this range.'
    : `${block?.median_seconds == null ? 'No median' : `Median ${block.median_seconds} s`}; ${block?.p90_seconds == null ? 'no p90' : `p90 ${block.p90_seconds} s`}.${words ? ` ${words}` : ''}`;
  return [
    statusesPanel(data, sourceLine),
    projectPanel(data.project, sourceLine),
    ...activityPanels,
    chartPanel({ title: `Closed over time · ${rangeLabel(range)} by ${group}`, rows: closedRows, state: selected.closed?.state === 'unavailable' ? 'unavailable' : selected.closed?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: `Closed Beads per UTC ${group}`, valueLabel: 'Closed Beads', gapLabel: selected.closed?.floor ? `No data before ${selected.closed.floor.slice(0, 10)}` : null }),
    chartPanel({ title: 'Closed by change', rows: changeRows(selected.by_change).map((row) => ({ label: row.label, value: row.value })), state: selected.by_change?.state === 'unavailable' ? 'unavailable' : selected.by_change?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: 'Closed Beads by change', valueLabel: 'Closed Beads' }),
    chartPanel({ title: `Cycle time · ${rangeLabel(range)}`, rows: durationRows(cycle), state: cycle?.state === 'unavailable' ? 'unavailable' : cycle?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: 'Cycle time histogram', valueLabel: 'Beads', summary: durationSummary(cycle, cycleWords), tableRows: [...durationRows(cycle).map((row) => [row.label, String(row.value)]), ['Median seconds', String(cycle?.median_seconds ?? 'No data')], ['P90 seconds', String(cycle?.p90_seconds ?? 'No data')]] }),
    chartPanel({ title: `Lead time · ${rangeLabel(range)}`, rows: durationRows(lead), state: lead?.state === 'unavailable' ? 'unavailable' : lead?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: 'Lead time histogram', valueLabel: 'Beads', summary: durationSummary(lead, null), tableRows: [...durationRows(lead).map((row) => [row.label, String(row.value)]), ['Median seconds', String(lead?.median_seconds ?? 'No data')], ['P90 seconds', String(lead?.p90_seconds ?? 'No data')]] }),
  ];
}

const historyStatus = (name, sources, fallback, stale) => {
  const source = sources?.[name];
  if (!source) return fallback;
  if (source.state === 'absent') return 'Not available here';
  if (source.state === 'unavailable') return 'Not available here';
  if (source.state === 'stale' || stale) return `Data may be stale · last updated ${source.as_of ?? 'unknown'}`;
  return `Updated ${source.as_of ?? 'not recorded'}`;
};

function usageHistoryNodes(data, range, group, freshness, stale) {
  const history = data?.usage_history;
  if (!history || history.state === 'absent') return [emptyState({ title: 'Usage history is not available here', text: 'No local usage history sources have records yet.' })];
  const sources = history.sources ?? {};
  const rows = (items, key = 'value') => groupedSeries((items ?? []).map((item) => item.day),
    (items ?? []).map((item) => item[key]), group);
  const daysInRange = (items) => {
    if (range === 'all') return items ?? [];
    const count = range === '30d' ? 30 : 90;
    return (items ?? []).slice(-count);
  };
  const panels = [];
  const stateFor = (name) => sources[name]?.state === 'absent' || sources[name]?.state === 'unavailable' ? 'unavailable'
    : sources[name]?.state === 'stale' || stale ? 'stale' : 'fresh';
  const sessions = history.sessions ?? {};
  const sessionState = stateFor('sessions');
  const sessionDays = daysInRange(sessions.days);
  panels.push(chartPanel({ title: `Finished agent hours per ${group}`, rows: groupedSeries(sessionDays.map((row) => row.day), sessionDays.map((row) => row.hours), group),
    state: sessionState, freshnessText: `${historyStatus('sessions', sources, freshness, stale)} · records local to this host since ${sessions.floor ?? 'unknown'}`,
    caption: `Finished session hours per UTC ${group}`, valueLabel: 'Hours',
    summary: `${sessions.hours ?? 0} finished agent hours; ${sessions.running ?? 0} sessions running. Orchestrator: ${sessions.orchestrator_hours ?? 0} hours, shown separately.` }));
  const agentRows = (sessions.agents ?? []).map((item) => [item.agent, String(item.sessions), String(item.running), String(item.hours),
    (item.requested_models ?? []).map((model) => `${model.model} (${model.sessions})`).join(', ') || 'Not recorded',
    (item.tiers ?? []).map((tier) => `${tier.tier} (${tier.sessions})`).join(', ') || 'Not recorded']);
  panels.push(tablePanel('Agents and requested models', agentRows,
    historyStatus('sessions', sources, freshness, stale), 'Requested launch model and selection tier per agent', null,
    ['Agent', 'Sessions', 'Running', 'Hours', 'Requested models', 'Selection tiers']));
  const runtimes = [...new Set((history.tokens?.days ?? []).flatMap((day) => day.runtimes.map((item) => item.runtime)))].sort();
  for (const runtime of runtimes) {
    const tokensByDay = daysInRange(history.tokens.days).map((day) => {
      const item = day.runtimes.find((entry) => entry.runtime === runtime);
      return { day: day.day, value: item ? item.known : null, unknown: item?.unknown, partial: item?.partial };
    });
    const grouped = groupedSeries(tokensByDay.map((item) => item.day), tokensByDay.map((item) => item.value), group);
    const known = tokensByDay.reduce((sum, item) => sum + (item.value ?? 0), 0);
    const hasUnknown = tokensByDay.some((item) => item.unknown);
    panels.push(chartPanel({ title: `${runtime} known tokens per ${group}`, rows: grouped, state: stateFor('tokens'),
      freshnessText: historyStatus('tokens', sources, freshness, stale), caption: `Known input plus output tokens for ${runtime} per UTC ${group}`, valueLabel: 'Known tokens',
      summary: `Known: ${known.toLocaleString('en-US')}${hasUnknown ? ' +?' : ''}${hasUnknown ? ' (unknown counters)' : ''}` }));
  }
  if (!runtimes.length) panels.push(chartPanel({ title: 'Known tokens by runtime', state: sources.tokens?.state === 'absent' ? 'unavailable' : 'loading',
    freshnessText: historyStatus('tokens', sources, freshness, stale) }));
  const observedModels = Object.entries(history.tokens?.models ?? {}).map(([name, counts]) => [name,
    String((counts.tokens?.input_tokens ?? 0) + (counts.tokens?.output_tokens ?? 0)),
    (counts.unknown_counters?.input_tokens || counts.unknown_counters?.output_tokens) ? 'Known +?' : 'Known']);
  panels.push(tablePanel('Observed models and known tokens', observedModels,
    historyStatus('tokens', sources, freshness, stale), 'Models seen in the usage store, kept separate from requested launch models', null,
    ['Observed model', 'Known input plus output', 'Counters']));
  const tokenNote = `${(history.tokens?.partial_runtimes ?? []).length ? `Partial runtimes: ${history.tokens.partial_runtimes.join(', ')}. ` : ''}${history.tokens?.pending_batches ?? 0} batches waiting in the spool are not in the numbers.`;
  panels.push(el('p', { class: 'dashboard-summary' }, tokenNote));
  const commitState = history.commits?.state === 'partial' ? 'stale' : stateFor('git');
  const commitMessage = history.commits?.state === 'partial'
    ? `Commits still being counted: counted ${Number(history.commits.counted).toLocaleString('en-US')} of ${Number(history.commits.total).toLocaleString('en-US')} commits.`
    : `${history.commits?.rows?.length ?? 0} commits with Bead tokens; ${history.commits?.tokenless ?? 0} without a token.`;
  const commitRows = (history.commits?.rows ?? []).filter((row) => row.beads?.length).map((row) => [row.at, row.subject,
    row.beads.join(', '), String(row.production_lines), String(row.test_lines)]);
  panels.push(tablePanel('Commits and changed lines', commitRows,
    `${historyStatus('git', sources, freshness, stale)} · ${commitMessage}`, 'Commits carrying a Bead token; no author is stored', null,
    ['Time', 'Subject', 'Beads', 'Production lines', 'Test lines']));
  const stageRows = history.tests?.periods?.[range]?.stages ?? history.tests?.stages ?? [];
  panels.push(tablePanel(`Test time by stage · ${rangeLabel(range)}`, stageRows.map((item) => [item.stage, String(item.runs), String(item.failures),
    item.runs ? String(item.total_seconds ?? 0) : 'No run', item.runs ? String(item.median_seconds ?? 'No run') : 'No run']),
  historyStatus('tests', sources, freshness, stale), 'nogg test runs, failures, total and median seconds per stage', null,
  ['Stage', 'Runs', 'Failures', 'Total seconds', 'Median seconds']));
  const testsByDay = daysInRange(history.tests?.days).map((item) => ({ day: item.day, value: item.runs ? item.seconds : 0 }));
  panels.push(chartPanel({ title: `Test seconds per ${group}`, rows: groupedSeries(testsByDay.map((item) => item.day), testsByDay.map((item) => item.value), group),
    state: stateFor('tests'), freshnessText: historyStatus('tests', sources, freshness, stale),
    caption: `Test seconds per UTC ${group}`, valueLabel: 'Seconds' }));
  panels.push(el('p', { class: 'dashboard-links' }, el('a', { href: '#/cockpit/usage' }, 'Current quota windows and last 7 days'), ' · ',
    el('a', { href: '#/cockpit/delivery' }, 'Current test runs')));
  return panels;
}

export function dashboardNodes(state, params = {}, nowMs = Date.now()) {
  const range = DASHBOARD_RANGES.includes(params.range) ? params.range : '30d';
  const group = DASHBOARD_GROUPS.includes(params.group) ? params.group : 'day';
  const page = params.page === 'usage' ? 'usage' : 'work';
  const nodes = [pageHeading('Dashboard'), dashboardTabs(page, range, group)];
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
  if (page === 'usage') {
    nodes.push(...usageHistoryNodes(reply.data, range, group, freshness, stale));
    return nodes;
  }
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
