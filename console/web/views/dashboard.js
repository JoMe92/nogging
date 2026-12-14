// Dashboard Work: history and status counts, from the one shared insights feed. Query changes only
// select data already in the document; they never make a client-side API call.
import { registerView } from '../router.js';
import { el, clear } from '../dom.js';
import { button, emptyState, errorState, loadingState, pageHeading, panel, select, table, tab, tabs } from '../components.js';
import { chartPanel } from '../chart.js';
import { dashboardFeed } from '../dashboard-feed.js';
import { DASHBOARD_GROUPS, DASHBOARD_RANGES, changeRows, dashboardHref, durationRows, freshnessLine, groupedSeries, projectAgeText, rangeLabel, statusHref } from '../dashboard-model.js';
import { freshnessText } from '../ticket-read.js';
import { message, statusMessage } from '../messages.js';

const STATUS_LABELS = Object.freeze(Object.fromEntries(['open', 'in_progress', 'blocked', 'deferred', 'closed'].map((status) => [status, statusMessage(status)])));
const groupLabel = (group) => message(group === 'day' ? 'dashboard.groupDay' : 'dashboard.groupWeek');

function dashboardTabs(page, range, group) {
  return tabs(message('dashboard.pages'), [
    tab({ label: message('dashboard.work'), href: dashboardHref(range, group), current: page === 'work' }),
    tab({ label: message('dashboard.usageHistory'), href: dashboardHref(range, group, 'usage'), current: page === 'usage' }),
  ]);
}

function tablePanel(title, rows, freshness, caption, summary = null, head = [message('dashboard.measure'), message('dashboard.value')]) {
  const data = table({ caption, head, rows });
  data.hidden = true;
  const visual = el('div', { class: 'dashboard-table-visual' }, summary);
  const toggle = button({ label: message('dashboard.table'), variant: 'secondary', class: 'ds-chart-toggle', 'aria-expanded': 'false' });
  toggle.addEventListener('click', () => {
    const show = data.hidden;
    data.hidden = !show;
    visual.hidden = show;
    toggle.textContent = show ? message('dashboard.summary') : message('dashboard.table');
    toggle.setAttribute('aria-expanded', String(show));
  });
  return panel({ title, class: 'dashboard-panel' }, el('p', { class: 'ds-chart-freshness', role: 'status' }, freshness), toggle, visual, data);
}

function statusesPanel(data, freshness) {
  const counts = data?.status?.counts;
  if (!counts) return tablePanel(message('dashboard.beadsStatus'), [[el('span', null, message('dashboard.beadCounts')), message('dashboard.notAvailable')]], freshness, message('dashboard.beadsStatus'));
  const rows = Object.entries(STATUS_LABELS).map(([key, label]) => [el('a', { href: statusHref(key), class: 'dashboard-status-link' }, label), String(counts[key] ?? 0)]);
  const tiles = el('div', { class: 'dashboard-statuses' }, Object.entries(STATUS_LABELS).map(([key, label]) =>
    el('a', { href: statusHref(key), class: `dashboard-status dashboard-status-${key}` },
      el('span', null, label), el('strong', null, String(counts[key] ?? 0)))));
  return tablePanel(message('dashboard.beadsStatus'), rows, freshness, message('dashboard.statusCaption'), tiles);
}

function projectPanel(project, freshness) {
  const rows = [
    [message('dashboard.rootCommit'), project?.root_commit_at ?? message('dashboard.notAvailable')],
    [message('dashboard.firstBead'), project?.first_bead_at ?? message('dashboard.notAvailable')],
    [message('dashboard.projectAge'), project?.age_days === null ? message('dashboard.notAvailable') : message('dashboard.days', { count: project.age_days })],
  ];
  return tablePanel(message('dashboard.projectAge'), rows, freshness, message('dashboard.projectAgeFacts'), el('p', { class: 'dashboard-summary' }, projectAgeText(project)));
}

function workNodes(data, range, group, freshness, stale) {
  const selected = data?.ranges?.[range];
  if (!selected) return [errorState({ title: message('dashboard.workUnavailable'), text: message('dashboard.rangeMissing'), hint: 'nogg api insights' })];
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
  const freshnessSuffix = stale ? ` · ${message('dashboard.stale')}` : '';
  const sourceLine = `${freshness}${freshnessSuffix}`;
  const cycleExcluded = selected.cycle?.excluded ?? {};
  const cycleWords = cycleExcluded.no_start || cycleExcluded.backwards
    ? message('dashboard.cycleExcluded', { noStart: cycleExcluded.no_start ?? 0, backwards: cycleExcluded.backwards ?? 0 }) : null;
  const cycle = selected.cycle;
  const lead = selected.lead;
  const activityDays = range === 'all' ? (data.activity?.days ?? []) : (data.activity?.days ?? []).slice(-(range === '30d' ? 30 : 90));
  const activityPanels = ['created', 'closed', 'commits', 'sessions', 'tests'].map((key) => {
    const label = message(({ created: 'dashboard.created', closed: 'dashboard.closed', commits: 'dashboard.commits', sessions: 'dashboard.sessionsStarted', tests: 'dashboard.testRuns' })[key]);
    return chartPanel({ title: message('dashboard.perGroup', { label, group: groupLabel(group) }), rows: groupedSeries(activityDays.map((row) => row.day), activityDays.map((row) => row[key]), group),
      state: stale ? 'stale' : activityDays.length ? 'fresh' : 'absent', freshnessText: sourceLine,
      caption: message('dashboard.utcPerGroup', { label, group: groupLabel(group) }), valueLabel: label });
  });
  const durationSummary = (block, words) => block?.state === 'absent' ? message('dashboard.noDataRange')
    : `${block?.median_seconds == null ? message('dashboard.noMedian') : `${message('dashboard.medianSeconds')} ${block.median_seconds} s`}; ${block?.p90_seconds == null ? message('dashboard.noP90') : `p90 ${block.p90_seconds} s`}.${words ? ` ${words}` : ''}`;
  return [
    statusesPanel(data, sourceLine),
    projectPanel(data.project, sourceLine),
    ...activityPanels,
    chartPanel({ title: message('dashboard.closedOverTime', { range: rangeLabel(range), group: groupLabel(group) }), rows: closedRows, state: selected.closed?.state === 'unavailable' ? 'unavailable' : selected.closed?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: message('dashboard.closedUtc', { group: groupLabel(group) }), valueLabel: message('dashboard.closed'), gapLabel: selected.closed?.floor ? message('dashboard.noDataBefore', { date: selected.closed.floor.slice(0, 10) }) : null }),
    chartPanel({ title: message('dashboard.closedByChange'), rows: changeRows(selected.by_change).map((row) => ({ label: row.label, value: row.value })), state: selected.by_change?.state === 'unavailable' ? 'unavailable' : selected.by_change?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: message('dashboard.closedByChangeCaption'), valueLabel: message('dashboard.closed') }),
    chartPanel({ title: message('dashboard.cycleTime', { range: rangeLabel(range) }), rows: durationRows(cycle), state: cycle?.state === 'unavailable' ? 'unavailable' : cycle?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: message('dashboard.cycleHistogram'), valueLabel: message('dashboard.beads'), summary: durationSummary(cycle, cycleWords), tableRows: [...durationRows(cycle).map((row) => [row.label, String(row.value)]), [message('dashboard.medianSeconds'), String(cycle?.median_seconds ?? message('dashboard.notAvailable'))], [message('dashboard.p90Seconds'), String(cycle?.p90_seconds ?? message('dashboard.notAvailable'))]] }),
    chartPanel({ title: message('dashboard.leadTime', { range: rangeLabel(range) }), rows: durationRows(lead), state: lead?.state === 'unavailable' ? 'unavailable' : lead?.state === 'absent' ? 'absent' : stale ? 'stale' : 'fresh', freshnessText: sourceLine, caption: message('dashboard.leadHistogram'), valueLabel: message('dashboard.beads'), summary: durationSummary(lead, null), tableRows: [...durationRows(lead).map((row) => [row.label, String(row.value)]), [message('dashboard.medianSeconds'), String(lead?.median_seconds ?? message('dashboard.notAvailable'))], [message('dashboard.p90Seconds'), String(lead?.p90_seconds ?? message('dashboard.notAvailable'))]] }),
  ];
}

const historyStatus = (name, sources, fallback, stale) => {
  const source = sources?.[name];
  if (!source) return fallback;
  if (source.state === 'absent') return message('dashboard.notAvailableHere');
  if (source.state === 'unavailable') return message('dashboard.notAvailableHere');
  if (source.state === 'stale' || stale) return message('dashboard.staleData', { at: source.as_of ?? message('common.unknown') });
  return message('dashboard.updated', { at: source.as_of ?? message('dashboard.notRecorded') });
};

function usageHistoryNodes(data, range, group, freshness, stale) {
  const history = data?.usage_history;
  if (!history || history.state === 'absent') return [emptyState({ title: message('dashboard.usageUnavailable'), text: message('dashboard.noUsage') })];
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
  panels.push(chartPanel({ title: message('dashboard.finishedHours', { group: groupLabel(group) }), rows: groupedSeries(sessionDays.map((row) => row.day), sessionDays.map((row) => row.hours), group),
    state: sessionState, freshnessText: `${historyStatus('sessions', sources, freshness, stale)} · ${message('dashboard.localSince', { date: sessions.floor ?? message('common.unknown') })}`,
    caption: message('dashboard.finishedSessionCaption', { group: groupLabel(group) }), valueLabel: message('dashboard.hours'),
    summary: message('dashboard.sessionsRunning', { hours: sessions.hours ?? 0, running: sessions.running ?? 0, orchestrator: sessions.orchestrator_hours ?? 0 }) }));
  const agentRows = (sessions.agents ?? []).map((item) => [item.agent, String(item.sessions), String(item.running), String(item.hours),
    (item.requested_models ?? []).map((model) => `${model.model} (${model.sessions})`).join(', ') || message('dashboard.notRecorded'),
    (item.tiers ?? []).map((tier) => `${tier.tier} (${tier.sessions})`).join(', ') || message('dashboard.notRecorded')]);
  panels.push(tablePanel(message('dashboard.agentsModels'), agentRows,
    historyStatus('sessions', sources, freshness, stale), message('dashboard.requestedModels'), null,
    ['dashboard.agent', 'dashboard.sessions', 'dashboard.running', 'dashboard.hours', 'dashboard.requestedModelsShort', 'dashboard.selectionTiers'].map((key) => message(key))));
  const runtimes = [...new Set((history.tokens?.days ?? []).flatMap((day) => day.runtimes.map((item) => item.runtime)))].sort();
  for (const runtime of runtimes) {
    const tokensByDay = daysInRange(history.tokens.days).map((day) => {
      const item = day.runtimes.find((entry) => entry.runtime === runtime);
      return { day: day.day, value: item ? item.known : null, unknown: item?.unknown, partial: item?.partial };
    });
    const grouped = groupedSeries(tokensByDay.map((item) => item.day), tokensByDay.map((item) => item.value), group);
    const known = tokensByDay.reduce((sum, item) => sum + (item.value ?? 0), 0);
    const hasUnknown = tokensByDay.some((item) => item.unknown);
    panels.push(chartPanel({ title: message('dashboard.runtimeTokensTitle', { runtime, group: groupLabel(group) }), rows: grouped, state: stateFor('tokens'),
      freshnessText: historyStatus('tokens', sources, freshness, stale), caption: message('dashboard.runtimeTokensCaption', { runtime, group: groupLabel(group) }), valueLabel: message('dashboard.knownTokens'),
      summary: message('dashboard.knownSummary', { count: known.toLocaleString('en-US'), unknown: hasUnknown ? ' +?' : '', suffix: hasUnknown ? message('dashboard.unknownCounters') : '' }) }));
  }
  if (!runtimes.length) panels.push(chartPanel({ title: message('dashboard.knownTokensByRuntime'), state: sources.tokens?.state === 'absent' ? 'unavailable' : 'loading',
    freshnessText: historyStatus('tokens', sources, freshness, stale) }));
  const observedModels = Object.entries(history.tokens?.models ?? {}).map(([name, counts]) => [name,
    String((counts.tokens?.input_tokens ?? 0) + (counts.tokens?.output_tokens ?? 0)),
    (counts.unknown_counters?.input_tokens || counts.unknown_counters?.output_tokens) ? message('dashboard.knownPartial') : message('dashboard.knownTokens')]);
  panels.push(tablePanel(message('dashboard.observedModels'), observedModels,
    historyStatus('tokens', sources, freshness, stale), message('dashboard.modelsStoredSeparate'), null,
    ['dashboard.observedModel', 'dashboard.knownInputOutput', 'dashboard.counters'].map((key) => message(key))));
  const tokenNote = `${(history.tokens?.partial_runtimes ?? []).length ? `${message('dashboard.partialRuntimes')}: ${history.tokens.partial_runtimes.join(', ')}. ` : ''}${message('dashboard.pendingBatches', { count: history.tokens?.pending_batches ?? 0 })}`;
  panels.push(el('p', { class: 'dashboard-summary' }, tokenNote));
  const commitState = history.commits?.state === 'partial' ? 'stale' : stateFor('git');
  const commitMessage = history.commits?.state === 'partial'
    ? message('dashboard.commitsCounted', { counted: Number(history.commits.counted).toLocaleString('en-US'), total: Number(history.commits.total).toLocaleString('en-US') })
    : message('dashboard.commitTokenCounts', { withTokens: history.commits?.rows?.length ?? 0, without: history.commits?.tokenless ?? 0 });
  const commitRows = (history.commits?.rows ?? []).filter((row) => row.beads?.length).map((row) => [row.at, row.subject,
    row.beads.join(', '), String(row.production_lines), String(row.test_lines)]);
  panels.push(tablePanel(message('dashboard.commitLines'), commitRows,
    `${historyStatus('git', sources, freshness, stale)} · ${commitMessage}`, message('dashboard.commitTokenNote'), null,
    ['dashboard.time', 'dashboard.subject', 'dashboard.beads', 'dashboard.productionLines', 'dashboard.testLines'].map((key) => message(key))));
  const stageRows = history.tests?.periods?.[range]?.stages ?? history.tests?.stages ?? [];
  panels.push(tablePanel(message('dashboard.testTime', { range: rangeLabel(range) }), stageRows.map((item) => [item.stage, String(item.runs), String(item.failures),
    item.runs ? String(item.total_seconds ?? 0) : message('dashboard.noRun'), item.runs ? String(item.median_seconds ?? message('dashboard.noRun')) : message('dashboard.noRun')]),
  historyStatus('tests', sources, freshness, stale), message('dashboard.testRowsNote'), null,
  ['dashboard.stage', 'dashboard.runs', 'dashboard.failures', 'dashboard.totalSeconds', 'dashboard.medianSeconds'].map((key) => message(key))));
  const testsByDay = daysInRange(history.tests?.days).map((item) => ({ day: item.day, value: item.runs ? item.seconds : 0 }));
  panels.push(chartPanel({ title: message('dashboard.testsUtc', { group: groupLabel(group) }), rows: groupedSeries(testsByDay.map((item) => item.day), testsByDay.map((item) => item.value), group),
    state: stateFor('tests'), freshnessText: historyStatus('tests', sources, freshness, stale),
    caption: message('dashboard.testsUtc', { group: groupLabel(group) }), valueLabel: message('dashboard.seconds') }));
  panels.push(el('p', { class: 'dashboard-links' }, el('a', { href: '#/cockpit/usage' }, message('dashboard.currentLinks')), ' · ',
    el('a', { href: '#/cockpit/delivery' }, message('dashboard.currentTests'))));
  return panels;
}

export function dashboardNodes(state, params = {}, nowMs = Date.now()) {
  const range = DASHBOARD_RANGES.includes(params.range) ? params.range : '30d';
  const group = DASHBOARD_GROUPS.includes(params.group) ? params.group : 'day';
  const page = params.page === 'usage' ? 'usage' : 'work';
  const nodes = [pageHeading(message('dashboard.title')), dashboardTabs(page, range, group)];
  nodes.push(el('div', { class: 'dashboard-controls' },
    select({ 'aria-label': message('dashboard.historyRange'), options: DASHBOARD_RANGES.map((value) => ({ value, label: rangeLabel(value) })), value: range,
      on: { change: (event) => { globalThis.location.hash = dashboardHref(event.target.value, group); } } }),
    select({ 'aria-label': message('dashboard.groupBy'), options: DASHBOARD_GROUPS.map((value) => ({ value, label: message(value === 'day' ? 'dashboard.byDay' : 'dashboard.byWeek') })), value: group,
      on: { change: (event) => { globalThis.location.hash = dashboardHref(range, event.target.value); } } })));
  const reply = state?.reply;
  if (!reply?.data) {
    nodes.push(state?.loaded
      ? errorState({ title: message('dashboard.unavailable'), text: `${state.failure ?? message('dashboard.readFailure')} ${message('dashboard.retry')}`, hint: 'nogg api insights' })
      : loadingState({ title: message('dashboard.loading'), text: message('dashboard.waiting'), hint: 'nogg api insights' }));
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
  title: message('dashboard.title'),
  render(container, params = {}) {
    const paint = (state) => { clear(container); container.append(...dashboardNodes(state, params)); };
    unsubscribe?.();
    unsubscribe = dashboardFeed.subscribe(paint);
  },
  leave() { unsubscribe?.(); unsubscribe = null; },
});
