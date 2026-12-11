// TASK-CFG-005: the Graph page's history, filters and list view. Small (pure, injected clock, fake
// document): the past is shown, the map does not jump, the list matches the map, the week steps at
// both ends of the range, a phone opens on open work, an empty filter result is said in words, and
// markup stays text in the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/fake-dom.js';
import {
  DAY_MS, FILTER_ALL, FILTER_OPEN, WEEK_DAYS, clampDay, dayText, defaultFilter, emptyText, filterChoices, historyOf,
  instantOf, knownFilter, listRows, mapView, panelOf, stepWeek, timelineOf,
} from '../web/graph-model.js';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const dayNumber = (date) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS);

/**
 * Two changes and the tickets, created from 2026-09-20 on. On 2026-10-01: SPEC-h1 is closed,
 * SPEC-h2 open (closed later), SPEC-h3 open (created that evening, in progress today), SPEC-h4 and
 * the whole beta change not yet created, and the ticket SPEC-t1 closed that morning.
 */
function historyGraph() {
  const node = (id, cluster, change, x, status, created, closed = null) => ({
    id, kind: cluster === 'tickets' ? 'ticket' : 'execution', cluster, change, task_id: null, status, type: 'task', priority: 2,
    title: `Bead ${id}`, created_at: created, closed_at: closed, layer: 0, x, y: 52,
  });
  const nodes = [
    node('SPEC-h1', 'change:alpha', 'alpha', 112, 'closed', '2026-09-20T09:00:00Z', '2026-09-28T17:00:00Z'),
    node('SPEC-h2', 'change:alpha', 'alpha', 328, 'closed', '2026-09-25T09:00:00Z', '2026-10-05T17:00:00Z'),
    node('SPEC-h3', 'change:alpha', 'alpha', 544, 'in_progress', '2026-10-01T18:00:00Z'),
    node('SPEC-h4', 'change:alpha', 'alpha', 760, 'open', '2026-10-02T09:00:00Z'),
    node('SPEC-b1', 'change:beta', 'beta', 112, 'open', '2026-10-10T09:00:00Z'),
    node('SPEC-t1', 'tickets', 'alpha', 112, 'closed', '2026-09-30T09:00:00Z', '2026-10-01T08:00:00Z'),
  ];
  const edges = [
    { from: 'SPEC-h1', to: 'SPEC-h2', type: 'blocks' },
    { from: 'SPEC-h2', to: 'SPEC-h3', type: 'blocks' },
    { from: 'SPEC-h3', to: 'SPEC-h4', type: 'blocks' },
    { from: 'SPEC-h4', to: 'SPEC-b1', type: 'blocks' },
    { from: 'SPEC-t1', to: 'SPEC-h2', type: 'discovered-from' },
  ];
  const cluster = (id, kind, label, x, total) => ({
    id, kind, label, change: kind === 'change' ? label : null, total, counts: {}, first_created_at: null, last_created_at: null,
    x, y: 84, width: 224 + (total - 1) * 216, height: 104,
  });
  const clusters = [cluster('change:alpha', 'change', 'alpha', 136, 4), cluster('tickets', 'tickets', 'Tickets', 392, 1), cluster('change:beta', 'change', 'beta', 648, 1)];
  return { nodes, edges, clusters, layout: { width: 784, height: 168, node: { width: 168, height: 44 }, cluster: { width: 208, height: 104 } }, total: 6, truncated: false };
}

const ids = (items) => items.map((item) => item.id);
const places = (view) => new Map(view.items.map((item) => [item.id, [item.x, item.y]]));

// ---- history -----------------------------------------------------------------------------

test('The past is shown', () => {
  const data = historyGraph();
  const day = dayNumber('2026-10-01');
  const past = historyOf(data, { day });
  assert.deepEqual([...past.status], [['SPEC-h1', 'closed'], ['SPEC-h2', 'open'], ['SPEC-h3', 'open'], ['SPEC-t1', 'closed']],
    'Beads created later are hidden, and those closed by then are marked closed; the rest show as open');
  const alpha = mapView(data, 'change:alpha', past);
  assert.deepEqual(alpha.items.map((item) => [item.id, item.status]), [['SPEC-h1', 'closed'], ['SPEC-h2', 'open'], ['SPEC-h3', 'open']]);
  assert.deepEqual(alpha.edges.map((edge) => [edge.from, edge.to]), [['SPEC-h1', 'SPEC-h2'], ['SPEC-h2', 'SPEC-h3']], 'an edge needs both ends shown');
  const all = mapView(data, null, past);
  assert.deepEqual(all.items.map((item) => [item.id, item.counts]), [['change:alpha', '2 open · 1 closed'], ['tickets', '0 open · 1 closed']],
    'a change with no Bead yet is not on the map, and the counts are those of the day');
  assert.deepEqual(all.edges.map((edge) => [edge.from, edge.to]), [['tickets', 'change:alpha']]);
  const today = historyOf(data);
  assert.equal(today.status.get('SPEC-h3'), 'in_progress', 'today shows the present status');
  assert.equal(today.status.size, 6);
  assert.equal(historyOf(data, { day: dayNumber('2026-09-30') }).status.get('SPEC-t1'), 'open', 'the day before its closing it was open');
});

test('A node with no creation time is there from the start, and a day ends at its last millisecond', () => {
  const data = historyGraph();
  data.nodes[4].created_at = null;
  assert.ok(historyOf(data, { day: dayNumber('2026-09-20') }).status.has('SPEC-b1'));
  assert.equal(instantOf(dayNumber('2026-10-01')), Date.parse('2026-10-01T23:59:59.999Z'));
  assert.equal(dayText(dayNumber('2026-10-01')), '2026-10-01');
});

test('The panel shows a Bead as it was on the day', () => {
  const data = historyGraph();
  const past = historyOf(data, { day: dayNumber('2026-10-01') });
  const panel = panelOf(data, 'SPEC-h2', past);
  assert.deepEqual([panel.status, panel.statusText, panel.closed], ['open', 'Open', null], 'not closed yet that day');
  assert.deepEqual(panel.neededBy.map((entry) => entry.id), ['SPEC-h3']);
  assert.equal(panelOf(data, 'SPEC-h4', past), null, 'a Bead not created yet has no panel');
  assert.equal(panelOf(data, 'SPEC-h2').closed, '2026-10-05T17:00:00Z');
});

// ---- the timeline ------------------------------------------------------------------------

test('The timeline runs from the first Bead\'s day to today', () => {
  const line = timelineOf(historyGraph(), NOW);
  assert.deepEqual(line, { first: dayNumber('2026-09-20'), today: dayNumber('2026-12-11') });
  assert.deepEqual(timelineOf({ nodes: [] }, NOW), { first: line.today, today: line.today }, 'an empty graph is only today');
});

test('The week steps at both ends of the range', () => {
  const line = timelineOf(historyGraph(), NOW);
  assert.equal(stepWeek(line, null, -1), line.today - WEEK_DAYS, '"A week back" from today');
  assert.equal(stepWeek(line, line.first + 3, -1), line.first, 'a week back near the start stops at the first day');
  assert.equal(stepWeek(line, line.first, -1), line.first, 'and stays there');
  assert.equal(stepWeek(line, line.first, 1), line.first + WEEK_DAYS);
  assert.equal(stepWeek(line, line.today - 3, 1), null, 'a week forward near the end is today');
  assert.equal(stepWeek(line, null, 1), null, 'and stays today');
  assert.equal(clampDay(line, line.first - 40), line.first);
  assert.equal(clampDay(line, line.today), null, 'today is "Today"');
  assert.equal(clampDay(line, Number.NaN), null);
});

test('The map does not jump', () => {
  const data = historyGraph();
  const line = timelineOf(data, NOW);
  for (const [open, filter] of [[null, FILTER_ALL], ['change:alpha', FILTER_ALL], [null, FILTER_OPEN], ['change:alpha', 'change:alpha']]) {
    let before = null;
    let frame = null;
    for (let day = line.first; day !== null; day = stepWeek(line, day, 1)) {
      const view = mapView(data, open, historyOf(data, { day, filter }));
      frame ??= view.frame;
      assert.deepEqual(view.frame, frame, 'the frame stays');
      const now = places(view);
      if (before) for (const [id, place] of now) if (before.has(id)) assert.deepEqual(place, before.get(id), `${id} keeps its place`);
      before = now;
    }
    const today = places(mapView(data, open, historyOf(data, { filter })));
    for (const [id, place] of today) if (before.has(id)) assert.deepEqual(place, before.get(id), `${id} keeps its place at today`);
  }
});

// ---- filters and the list ----------------------------------------------------------------

test('A phone opens on open work', () => {
  assert.equal(defaultFilter(360), FILTER_OPEN);
  assert.equal(defaultFilter(767), FILTER_OPEN);
  assert.equal(defaultFilter(768), FILTER_ALL);
  assert.equal(defaultFilter(1280), FILTER_ALL);
  assert.equal(defaultFilter(undefined), FILTER_ALL, 'an unknown width is not a phone');
});

test('The filters are "Open only", "All" and each change', () => {
  const data = historyGraph();
  assert.deepEqual(filterChoices(data), [
    { value: 'open', label: 'Open only' }, { value: 'all', label: 'All' },
    { value: 'change:alpha', label: 'Change alpha' }, { value: 'change:beta', label: 'Change beta' },
  ]);
  assert.equal(knownFilter(data, 'change:beta'), 'change:beta');
  assert.equal(knownFilter(data, 'tickets'), FILTER_ALL, 'only a change is a filter');
  assert.equal(knownFilter(data, 'change:gone'), FILTER_ALL);
  const open = historyOf(data, { filter: FILTER_OPEN });
  assert.deepEqual([...open.shown], ['SPEC-h3', 'SPEC-h4', 'SPEC-b1']);
  assert.deepEqual(ids(mapView(data, null, open).items), ['change:alpha', 'change:beta'], 'a group with nothing open is not shown');
  assert.equal(mapView(data, null, open).items[0].counts, '2 open · 2 closed', 'its counts still say what is closed');
  assert.deepEqual([...historyOf(data, { filter: 'change:beta' }).shown], ['SPEC-b1']);
});

test('The list matches the map', () => {
  const data = historyGraph();
  const line = timelineOf(data, NOW);
  const today = historyOf(data, { filter: 'change:alpha' });
  const map = mapView(data, 'change:alpha', today);
  const rows = listRows(data, today, 'change:alpha');
  assert.deepEqual(ids(rows), ids(map.items), 'one change, today: the list lists exactly the nodes the map shows');
  assert.deepEqual(ids(rows), ['SPEC-h1', 'SPEC-h2', 'SPEC-h3', 'SPEC-h4']);
  assert.deepEqual(rows.map((row) => row.status), map.items.map((item) => item.status));
  for (const filter of [FILTER_ALL, FILTER_OPEN, 'change:beta']) {
    for (const day of [line.first, dayNumber('2026-10-01'), dayNumber('2026-10-10'), null]) {
      const history = historyOf(data, { day, filter });
      const groups = new Set(ids(mapView(data, null, history).items));
      const listed = listRows(data, history);
      assert.ok(listed.every((row) => groups.has(data.nodes.find((node) => node.id === row.id).cluster)), 'every listed Bead is in a group on the map');
      assert.deepEqual(ids(listed).sort(), [...history.shown].sort(), `${filter} on ${day}: the list holds every shown Bead`);
      for (const group of groups) {
        assert.deepEqual(ids(listRows(data, history, group)), ids(mapView(data, group, history).items), `${group} opened`);
      }
    }
  }
  const past = listRows(data, historyOf(data, { day: dayNumber('2026-10-01') }), 'change:alpha');
  assert.deepEqual(past.map((row) => [row.id, row.statusText, row.closed]),
    [['SPEC-h1', 'Closed', '2026-09-28T17:00:00Z'], ['SPEC-h2', 'Open', null], ['SPEC-h3', 'Open', null]], 'a closing time only once closed');
  assert.deepEqual([past[0].change, past[0].href, past[0].created], ['alpha', '#/ticket/SPEC-h1', '2026-09-20T09:00:00Z']);
});

test('An empty filter result is said in words', () => {
  assert.equal(emptyText({ filter: FILTER_OPEN, day: dayNumber('2026-09-29') }), 'Nothing to show: no Bead was open on 2026-09-29.');
  assert.equal(emptyText({ filter: FILTER_OPEN, day: null, cluster: 'alpha' }), 'Nothing to show: no Bead in alpha was open now.');
  assert.equal(emptyText({ filter: 'change:beta', day: dayNumber('2026-10-01'), cluster: 'beta' }), 'Nothing to show: no Bead in beta had been created by 2026-10-01.');
  assert.equal(emptyText({ filter: FILTER_ALL, day: null }), 'Nothing to show: no Bead.');
  const data = historyGraph();
  const history = historyOf(data, { day: dayNumber('2026-10-01'), filter: 'change:beta' });
  assert.deepEqual([mapView(data, null, history).items, mapView(data, 'change:beta', history).items, listRows(data, history, 'change:beta')], [[], [], []],
    'a change before its first Bead');
});
