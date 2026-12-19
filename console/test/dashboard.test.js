// TASK-CDB-001: small Work page, chart, URL and server-refresher contracts.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chartPanel, CHART_STATES } from '../web/chart.js';
import { groupedSeries, dashboardHref, projectAgeText, statusHref } from '../web/dashboard-model.js';
import { dashboardNodes } from '../web/views/dashboard.js';
import { usageNodes, deliveryNodes } from '../web/views/cockpit.js';
import { matches } from '../web/ticket-format.js';
import { parseRoute, sectionOf } from '../web/router.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { createInsightsSource } from '../server/tickets-source.js';
import { findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { manualClock } from './helpers/clock.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const example = JSON.parse(readFileSync(join(REPO_DIR, 'schemas/console-api/v1/examples/insights.json'), 'utf8'));
const cleanups = [];
after(async () => { for (const close of cleanups) await close(); });

test('Dashboard navigation and range survive reload, and offer no 7-day range', () => {
  // TASK-CFS-002: the history lives under "Verlauf" on Lieferung and Verbrauch.
  assert.deepEqual(parseRoute('#/more/delivery?range=90d&group=week'), { view: 'delivery', params: { page: 'delivery', range: '90d', group: 'week' } });
  assert.deepEqual(parseRoute('#/more/usage?range=all&group=day'), { view: 'delivery', params: { page: 'usage', range: 'all', group: 'day' } });
  assert.deepEqual(parseRoute('#/more/delivery?range=7d&group=day').params, { page: 'delivery', range: '30d', group: 'day' });
  assert.equal(parseRoute('#/dashboard/unknown').view, 'not-found');
  assert.equal(sectionOf(parseRoute('#/more/delivery?range=30d&group=day')), 'more');
  assert.deepEqual(['30d', '90d', 'all'].map((range) => dashboardHref(range, 'day')), [
    '#/more/delivery?range=30d&group=day', '#/more/delivery?range=90d&group=day', '#/more/delivery?range=all&group=day',
  ]);
  assert.equal(dashboardHref('90d', 'week', 'usage'), '#/more/usage?range=90d&group=week');
  assert.ok(!dashboardNodes({ reply: { data: example.data }, loaded: true }, { range: '30d', group: 'day' })
    .some((node) => textOf(node).includes('7 days')));
});
test('a status tile opens the Board filtered to that status and every kind', () => {
  assert.equal(statusHref('blocked'), '#/board?status=blocked&kind=all');
  assert.deepEqual(parseRoute(statusHref('blocked')), { view: 'board', params: { status: 'blocked', kind: 'all' } });
  assert.equal(statusHref('invented'), '#/board');
  assert.equal(matches({ status: 'blocked', kind: 'execution' }, { kind: 'all', status: 'blocked' }), true);
  assert.equal(matches({ status: 'open', kind: 'ticket' }, { kind: 'all', status: 'blocked' }), false);
});

test('weekly activity keeps UTC weeks and source gaps', () => {
  assert.deepEqual(groupedSeries(['2026-11-01', '2026-11-02', '2026-11-03'], [null, 2, 1], 'week'), [
    { day: '2026-10-26', value: null }, { day: '2026-11-02', value: 3 },
  ]);
  assert.match(projectAgeText({ basis: 'first_bead', age_days: 9 }), /ersten Bead; Git ist nicht verfügbar/);
  const work = dashboardNodes({ reply: { data: example.data, fetched_at: '2026-12-14T12:00:00Z' }, loaded: true }, { page: 'work', group: 'week' });
  assert.match(textOf(work), /Erstellte Beads pro Woche/);
  assert.match(textOf(work), /Gestartete Sitzungen pro Woche/);
  assert.match(textOf(work), /Testläufe pro Woche/);
});

test('Usage history shows partial commit counts, and no page links in a circle', () => {
  const data = structuredClone(example.data);
  data.usage_history = {
    state: 'partial', sources: { sessions: { state: 'fresh', as_of: '2026-12-14T12:00:00Z' },
      tests: { state: 'fresh', as_of: '2026-12-14T12:00:00Z' }, git: { state: 'partial', as_of: '2026-12-14T12:00:00Z' },
      tokens: { state: 'fresh', as_of: '2026-12-14T12:00:00Z' } },
    activity: { days: [{ day: '2026-12-14', created: 1, closed: 1, commits: 1, sessions: 1, tests: 1 }] },
    sessions: { floor: '2026-12-14', running: 1, hours: 2, orchestrator_hours: 300, days: [{ day: '2026-12-14', hours: 2 }], agents: [] },
    tokens: { floors: {}, days: [], partial_runtimes: [], pending_batches: 0, models: {} },
    commits: { state: 'partial', counted: 1200, total: 3400, tokenless: 0, rows: [] },
    tests: { floor: null, stages: [{ stage: 'full', runs: 0, failures: 0, total_seconds: null, median_seconds: null }],
      periods: { '30d': { stages: [{ stage: 'full', runs: 0, failures: 0, total_seconds: null, median_seconds: null }] } }, days: [] },
  };
  const history = dashboardNodes({ reply: { data, fetched_at: '2026-12-14T12:00:00Z' }, loaded: true }, { page: 'usage' });
  assert.match(textOf(history), /1,200 von 3,400 Commits gezählt/);
  assert.match(textOf(history), /Kein Lauf/);
  const usage = usageNodes({ reply: { data: { quota: {}, tokens: {} }, fetched_at: '2026-12-14T12:00:00Z' }, loaded: true }, Date.now());
  const delivery = deliveryNodes({ reply: { data: { sections: {} }, fetched_at: '2026-12-14T12:00:00Z' }, loaded: true }, Date.now());
  for (const nodes of [history, usage, delivery]) assert.ok(!findAll(nodes, (node) => node.tag === 'a')
    .some((node) => /^#\/(cockpit|dashboard)/.test(node.getAttribute('href'))), 'present and history share a tab');
});

test('a host without session records keeps the other history panels available', () => {
  const data = structuredClone(example.data);
  data.usage_history = {
    state: 'fresh', sources: { sessions: { state: 'absent', as_of: null }, tests: { state: 'fresh', as_of: '2026-12-14T12:00:00Z' },
      git: { state: 'fresh', as_of: '2026-12-14T12:00:00Z' }, tokens: { state: 'absent', as_of: null } },
    activity: { floor: '2026-12-14', floors: { created: null, closed: null, commits: null, sessions: null, tests: '2026-12-14' },
      days: [{ day: '2026-12-14', created: null, closed: null, commits: null, sessions: null, tests: 1 }] },
    sessions: { floor: null, running: 0, hours: 0, orchestrator_hours: 0, days: [], agents: [] },
    tokens: { floors: {}, days: [], partial_runtimes: [], pending_batches: 0, models: {} },
    commits: { state: 'fresh', counted: 0, total: 0, tokenless: 0, rows: [] },
    tests: { floor: '2026-12-14', stages: [{ stage: 'changed', runs: 1, failures: 0, total_seconds: 4, median_seconds: 4 }],
      periods: { '30d': { stages: [{ stage: 'changed', runs: 1, failures: 0, total_seconds: 4, median_seconds: 4 }] } },
      days: [{ day: '2026-12-14', seconds: 4, runs: 1, failures: 0 }] },
  };
  const nodes = dashboardNodes({ reply: { data, fetched_at: '2026-12-14T12:00:00Z' }, loaded: true }, { page: 'usage' });
  assert.match(textOf(nodes), /Hier nicht verfügbar/);
  assert.match(textOf(nodes), /Testzeit nach Stufe/);
  assert.match(textOf(nodes), /2026-12-144/);
});

test('the chart has five states, a gap band, and a table with the same values', () => {
  assert.deepEqual([...CHART_STATES], ['fresh', 'stale', 'unavailable', 'absent', 'loading']);
  const gap = chartPanel({ title: 'Closed', rows: [{ day: '2026-11-01', value: null }, { day: '2026-11-20', value: 2 }], gapLabel: 'No data before 2026-11-20' });
  assert.match(textOf(gap), /No data before 2026-11-20/);
  assert.equal(findAll(gap, (node) => node.tag === 'pattern').length, 1);
  assert.equal(findAll(gap, (node) => hasClass(node, 'ds-chart-bar')).length, 1);
  const data = findAll(gap, (node) => hasClass(node, 'ds-table'))[0];
  assert.deepEqual(findAll(data, (node) => node.tag === 'tr').slice(1).map(textOf), ['2026-11-01No data before 2026-11-20', '2026-11-202']);
  const hostile = '<img src=x onerror=alert(1)>';
  const safe = chartPanel({ title: 'Subject', rows: [{ label: hostile, value: 1 }] });
  assert.equal(findAll(safe, (node) => node.tag === 'img').length, 0);
  for (const state of ['fresh', 'stale', 'unavailable', 'absent', 'loading']) {
    const node = chartPanel({ title: state, state, rows: [{ day: '2026-12-01', value: 1 }], freshnessText: state });
    assert.ok(textOf(node).includes(state));
  }
});

function serverWith(stub, { sessionCheck = { check: () => ({ ok: true, session: { id: 'test' } }) }, source = null } = {}) {
  const made = makeRoot(stub);
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const insightsSource = source ?? createInsightsSource({ nogg });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck,
    deps: { nogg, insightsSource } });
  const boundPromise = server.listen();
  const stop = async () => { await server.close(); made.remove(); };
  cleanups.push(stop);
  return boundPromise.then((bound) => ({
    get: (path, headers = {}, method = 'GET') => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}`, ...headers } }),
    calls: () => made.calls(),
  }));
}

test('the insights route is session-only and HEAD starts no read', async () => {
  const noSession = await serverWith({}, { sessionCheck: { check: () => ({ ok: false, status: 401, code: 'login_required', message: 'login required' }) } });
  assert.equal((await noSession.get('/api/v1/insights')).status, 401);
  assert.deepEqual(noSession.calls(), []);
  const signedIn = await serverWith({ insights: { stdout: JSON.stringify(example) } });
  const head = await signedIn.get('/api/v1/insights', {}, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  assert.deepEqual(signedIn.calls(), []);
});

test('ten Dashboard browsers share one read; no browser means no scheduled read', async () => {
  const ten = await serverWith({ insights: { stdout: JSON.stringify(example) } });
  const answers = await Promise.all(Array.from({ length: 10 }, () => ten.get('/api/v1/insights')));
  assert.ok(answers.every((answer) => answer.status === 200));
  assert.equal(ten.calls().filter((call) => call === 'api insights').length, 1);

  const time = manualClock();
  let reads = 0;
  const source = createInsightsSource({ nogg: { async call() { reads++; return example.data; } }, now: time.now, timers: time.timers });
  await time.advance(5 * 60_000);
  assert.equal(reads, 0);
  await source.current();
  assert.equal(reads, 1);
  await time.advance(5 * 60_000);
  assert.equal(reads, 2, 'the second read happens before the source becomes idle');
  source.stop();
});
