// TASK-CFG-005: the Graph page's history, filters and list view. Small (pure, injected clock, fake
// document): the past is shown, the map does not jump, the list matches the map, the week steps at
// both ends of the range, a phone opens on open work, an empty filter result is said in words, and
// markup stays text in the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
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

globalThis.fetch = () => { throw new Error('a pure test must not read'); };
const { HISTORY_NOTE, createGraphPage } = await import('../web/views/graph.js');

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
  assert.deepEqual(all.items.map((item) => [item.id, item.counts]), [['change:alpha', '2 offen · 1 geschlossen'], ['tickets', '0 offen · 1 geschlossen']],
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
  assert.deepEqual([panel.status, panel.statusText, panel.closed], ['open', 'Offen', null], 'not closed yet that day');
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

test('The filters are "Nur offene", "Alle" and each change', () => {
  const data = historyGraph();
  assert.deepEqual(filterChoices(data), [
    { value: 'open', label: 'Nur offene' }, { value: 'all', label: 'Alle' },
    { value: 'change:alpha', label: 'Änderung alpha' }, { value: 'change:beta', label: 'Änderung beta' },
  ]);
  assert.equal(knownFilter(data, 'change:beta'), 'change:beta');
  assert.equal(knownFilter(data, 'tickets'), FILTER_ALL, 'only a change is a filter');
  assert.equal(knownFilter(data, 'change:gone'), FILTER_ALL);
  const open = historyOf(data, { filter: FILTER_OPEN });
  assert.deepEqual([...open.shown], ['SPEC-h3', 'SPEC-h4', 'SPEC-b1']);
  assert.deepEqual(ids(mapView(data, null, open).items), ['change:alpha', 'change:beta'], 'a group with nothing open is not shown');
  assert.equal(mapView(data, null, open).items[0].counts, '2 offen · 2 geschlossen', 'its counts still say what is closed');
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
    [['SPEC-h1', 'Geschlossen', '2026-09-28T17:00:00Z'], ['SPEC-h2', 'Offen', null], ['SPEC-h3', 'Offen', null]], 'a closing time only once closed');
  assert.deepEqual([past[0].change, past[0].href, past[0].created], ['alpha', '#/ticket/SPEC-h1', '2026-09-20T09:00:00Z']);
});

test('An empty filter result is said in words', () => {
  assert.equal(emptyText({ filter: FILTER_OPEN, day: dayNumber('2026-09-29') }), 'Nichts anzuzeigen: Kein Bead war am 2026-09-29 offen.');
  assert.equal(emptyText({ filter: FILTER_OPEN, day: null, cluster: 'alpha' }), 'Nichts anzuzeigen: Kein Bead in alpha war jetzt offen.');
  assert.equal(emptyText({ filter: 'change:beta', day: dayNumber('2026-10-01'), cluster: 'beta' }), 'Nichts anzuzeigen: Bis zum 2026-10-01 wurde kein Bead in beta erstellt.');
  assert.equal(emptyText({ filter: FILTER_ALL, day: null }), 'Nichts anzuzeigen: Kein Bead.');
  const data = historyGraph();
  const history = historyOf(data, { day: dayNumber('2026-10-01'), filter: 'change:beta' });
  assert.deepEqual([mapView(data, null, history).items, mapView(data, 'change:beta', history).items, listRows(data, history, 'change:beta')], [[], [], []],
    'a change before its first Bead');
});

// ---- the page ----------------------------------------------------------------------------

const VIEWPORT = { width: 1000, height: 500 };
const page = (data, options = {}) => {
  const made = createGraphPage({ viewport: () => VIEWPORT, now: () => NOW, width: 1280, ...options });
  made.show(data);
  return made;
};
const byLabel = (made, label) => find(made.root, (n) => n.tag === 'button' && textOf(n) === label);
const click = (node) => node.listeners.click.forEach((listener) => listener({ preventDefault() {} }));
const slider = (made) => find(made.root, (n) => n.tag === 'input' && n.getAttribute('type') === 'range');
const filterSelect = (made) => find(made.root, (n) => n.tag === 'select');
const drawnBeads = (made) => findAll(made.root, (n) => hasClass(n, 'graph-bead'));
const drawnIds = (made) => drawnBeads(made).map((n) => n.getAttribute('data-id'));
const listTable = (made) => find(made.root, (n) => hasClass(n, 'graph-list'));
const listIds = (made) => findAll(listTable(made), (n) => n.tag === 'th' && n.getAttribute('scope') === 'row').map((n) => textOf(n));
const moveTo = (made, date) => {
  const range = slider(made);
  range.value = String(dayNumber(date) - dayNumber('2026-09-20'));
  range.listeners.input.forEach((listener) => listener({}));
};
const choose = (made, value) => {
  const control = filterSelect(made);
  control.value = value;
  control.listeners.change.forEach((listener) => listener({}));
};

test('The page replays the past on its timeline and says what a past day shows', () => {
  const made = page(historyGraph());
  const range = slider(made);
  assert.deepEqual([range.getAttribute('min'), range.getAttribute('max'), range.value], ['0', String(dayNumber('2026-12-11') - dayNumber('2026-09-20')), String(dayNumber('2026-12-11') - dayNumber('2026-09-20'))]);
  assert.equal(range.getAttribute('aria-valuetext'), 'Heute, 2026-12-11');
  assert.ok(textOf(made.root).includes(HISTORY_NOTE), 'the page says a Bead shows as open between creation and closing');
  assert.match(HISTORY_NOTE, /gilt ab seiner Erstellung bis zum Schließen als offen/);
  const hint = find(made.root, (n) => n.getAttribute('id') === range.getAttribute('aria-describedby'));
  assert.equal(textOf(hint), HISTORY_NOTE, 'the sentence describes the timeline');
  made.open('change:alpha');
  moveTo(made, '2026-10-01');
  assert.equal(made.state().day, dayNumber('2026-10-01'));
  const shown = find(made.root, (n) => n.tag === 'time' && hasClass(n, 'ds-time') === false && n.getAttribute('datetime') === '2026-10-01');
  assert.ok(shown, 'the date is a <time> element');
  assert.equal(range.getAttribute('aria-valuetext'), '2026-10-01');
  assert.deepEqual(drawnIds(made), ['SPEC-h1', 'SPEC-h2', 'SPEC-h3'], 'Beads created later are hidden');
  assert.deepEqual(drawnBeads(made).map((n) => hasClass(n, 'graph-status-closed')), [true, false, false], 'Beads closed by then are marked closed');
  assert.match(textOf(find(made.root, (n) => hasClass(n, 'graph-where'))), /alpha · 2 offen · 1 geschlossen/);
  click(byLabel(made, 'Heute'));
  assert.equal(made.state().day, null);
  assert.ok(hasClass(made.element('SPEC-h3'), 'graph-status-in_progress'), 'today shows the present status');
});

test('The map does not jump while the timeline moves', () => {
  const made = page(historyGraph());
  made.open('change:alpha');
  const box = made.state().box;
  const places = () => new Map(drawnBeads(made).map((n) => [n.getAttribute('data-id'), n.getAttribute('transform')]));
  let before = places();
  for (let step = 0; step < 14; step += 1) {
    click(byLabel(made, 'Eine Woche zurück'));
    const now = places();
    for (const [id, place] of now) assert.equal(place, before.get(id) ?? place, `${id} keeps its place`);
    assert.deepEqual(made.state().box, box, 'the view stays where it is');
    before = new Map([...before, ...now]);
  }
  assert.equal(made.state().day, dayNumber('2026-09-20'), 'the steps stop at the first day');
  assert.equal(slider(made).value, '0');
  click(byLabel(made, 'Eine Woche vor'));
  assert.equal(made.state().day, dayNumber('2026-09-27'));
  for (let step = 0; step < 20; step += 1) click(byLabel(made, 'Eine Woche vor'));
  assert.equal(made.state().day, null, 'and at today');
  assert.deepEqual(made.state().box, box);
});

test('A phone opens on open work', () => {
  const phone = page(historyGraph(), { width: 360 });
  assert.equal(phone.state().filter, 'open');
  assert.equal(filterSelect(phone).value, 'open');
  assert.deepEqual(findAll(filterSelect(phone), (n) => n.tag === 'option').map((n) => [n.getAttribute('value'), textOf(n)]),
    [['open', 'Nur offene'], ['all', 'Alle'], ['change:alpha', 'Änderung alpha'], ['change:beta', 'Änderung beta']]);
  assert.deepEqual(findAll(phone.root, (n) => hasClass(n, 'graph-group')).map((n) => n.getAttribute('data-id')), ['change:alpha', 'change:beta'],
    'the tickets, all closed, are not shown');
  assert.deepEqual(listIds(phone), ['SPEC-h3', 'SPEC-h4', 'SPEC-b1']);
  assert.equal(page(historyGraph(), { width: 1280 }).state().filter, 'all');
});

test('The list matches the map', () => {
  const made = page(historyGraph());
  choose(made, 'change:alpha');
  assert.equal(made.state().open, 'change:alpha', 'one change opens its Beads');
  assert.deepEqual(listIds(made), drawnIds(made));
  assert.deepEqual(listIds(made), ['SPEC-h1', 'SPEC-h2', 'SPEC-h3', 'SPEC-h4']);
  const row = find(listTable(made), (n) => n.tag === 'tr' && textOf(n).startsWith('SPEC-h1'));
  const link = find(row, (n) => n.tag === 'a');
  assert.equal(link.getAttribute('href'), '#/ticket/SPEC-h1', 'each Bead is linked');
  assert.deepEqual(findAll(listTable(made), (n) => n.tag === 'th' && n.getAttribute('scope') === 'col').map(textOf),
    ['ID', 'Titel', 'Änderung', 'Status', 'Erstellt', 'Geschlossen']);
  moveTo(made, '2026-10-01');
  assert.deepEqual(listIds(made), drawnIds(made), 'and on a past day');
  assert.match(textOf(listTable(made)), /3 Beads am 2026-10-01, wie auf der Karte/);
  click(byLabel(made, 'Zurück zu allen Änderungen'));
  assert.deepEqual([made.state().open, made.state().filter], [null, 'all'], 'back from one change is back to the broad filter');
  assert.deepEqual(listIds(made), ['SPEC-h1', 'SPEC-h2', 'SPEC-h3', 'SPEC-t1']);
  choose(made, 'open');
  assert.deepEqual(listIds(made), ['SPEC-h2', 'SPEC-h3']);
  made.open('change:alpha');
  choose(made, 'all');
  assert.equal(made.state().open, 'change:alpha', 'between "Open only" and "All" the open change stays');
});

test('An empty filter result is said in words on the map and in the list', () => {
  const made = page(historyGraph());
  choose(made, 'change:beta');
  moveTo(made, '2026-10-01');
  const words = 'Nichts anzuzeigen: Bis zum 2026-10-01 wurde kein Bead in beta erstellt.';
  const empty = find(made.root, (n) => hasClass(n, 'graph-empty'));
  assert.equal(textOf(empty), words);
  assert.ok(!empty.hasAttribute('hidden'));
  assert.equal(drawnBeads(made).length, 0);
  assert.ok(textOf(listTable(made)).includes(words));
  assert.equal(findAll(listTable(made), (n) => n.tag === 'table').length, 0, 'no empty table');
  click(byLabel(made, 'Heute'));
  assert.ok(find(made.root, (n) => hasClass(n, 'graph-empty')).hasAttribute('hidden'));
});

test('A Bead the filter or the day hides is shown when it is asked for', () => {
  const phone = page(historyGraph(), { width: 360, selected: 'SPEC-h1' });
  assert.deepEqual([phone.state().filter, phone.state().open, phone.state().selected], ['all', 'change:alpha', 'SPEC-h1'],
    'the address of a closed Bead on a phone turns the filter to "All"');
  assert.ok(find(phone.root, (n) => hasClass(n, 'graph-panel')));
  const made = page(historyGraph());
  made.select('SPEC-h3');
  moveTo(made, '2026-10-01');
  assert.ok(find(made.root, (n) => hasClass(n, 'graph-panel')), 'SPEC-h3 exists that evening');
  moveTo(made, '2026-09-27');
  assert.equal(find(made.root, (n) => hasClass(n, 'graph-panel')), null, 'a Bead not created yet has no panel');
  made.select('SPEC-h4');
  assert.deepEqual([made.state().day, made.state().selected], [null, 'SPEC-h4'], 'selecting it brings the timeline to today');
  choose(made, 'change:beta');
  assert.equal(made.state().selected, null, 'another change drops the selection');
  made.select('SPEC-h2');
  assert.deepEqual([made.state().filter, made.state().open], ['change:alpha', 'change:alpha'], 'one change follows to the Bead\'s change');
});

test('Markup stays text in the list', () => {
  const data = historyGraph();
  const evil = '<img src=x onerror=alert(1)>';
  data.nodes[0].title = evil;
  data.nodes[0].change = `<script>${evil}</script>`;
  const made = page(data);
  assert.ok(textOf(listTable(made)).includes(evil));
  assert.ok(textOf(listTable(made)).includes(`<script>${evil}</script>`));
  assert.equal(findAll(made.root, (n) => ['img', 'script'].includes(n.tag)).length, 0);
});
