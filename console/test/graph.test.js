// TASK-CFG-004: the Graph page. Small (pure, fake document): the map opens on the changes, a change
// opens into its Beads, a node leads to its ticket and is reached by keyboard, fit and zoom
// arithmetic, markup stays text, the SVG helper. Small with an injected clock and medium (real
// server, stub scripts/nogg): one shared read of `nogg api graph` and a route that only reads.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { svg } from '../web/dom.js';
import { parseRoute } from '../web/router.js';
import {
  MAX_FIT_SCALE, MIN_VIEW_WIDTH, centreOn, clusterEdges, edgePath, fitBox, mapView, panBox, panelOf, pinchBox,
  graphText, toMap, viewBoxText, wheelFactor, zoomBox,
} from '../web/graph-model.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { createGraphSource } from '../server/tickets-source.js';
import { manualClock } from './helpers/clock.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

globalThis.fetch = () => { throw new Error('a pure test must not read'); };
const { createGraphPage, graphNotes } = await import('../web/views/graph.js');

const example = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'graph.json'), 'utf8'));
const VIEWPORT = { width: 1000, height: 500 };

/** 30 changes with 800 Beads: each change a chain, and the first Bead of each waits on the last change's. */
function bigGraph() {
  const nodes = [];
  const edges = [];
  const clusters = [];
  for (let c = 0; c < 30; c += 1) {
    const id = `change:change-${c}`;
    const members = c < 20 ? 27 : 26;   // 20 × 27 + 10 × 26 = 800
    const counts = { open: 0, in_progress: 0, blocked: 0, deferred: 0, closed: 0 };
    for (let b = 0; b < members; b += 1) {
      const status = b % 3 === 0 ? 'closed' : 'open';
      counts[status] += 1;
      const bead = `SPEC-c${c}b${b}`;
      nodes.push({ id: bead, kind: 'execution', cluster: id, change: `change-${c}`, task_id: null, status, type: 'task', priority: 2,
        title: `Bead ${b} of change ${c}`, created_at: null, closed_at: null, layer: b, x: 112 + b * 216, y: 52 });
      if (b > 0) edges.push({ from: `SPEC-c${c}b${b - 1}`, to: bead, type: 'blocks' });
    }
    if (c > 0) edges.push({ from: `SPEC-c${c - 1}b0`, to: `SPEC-c${c}b0`, type: 'blocks' });
    clusters.push({ id, kind: 'change', label: `change-${c}`, change: `change-${c}`, total: members, counts,
      first_created_at: null, last_created_at: null, x: 136 + (c % 6) * 256, y: 84 + Math.floor(c / 6) * 152,
      width: 224 + (members - 1) * 216, height: 104 });
  }
  return { nodes, edges, clusters, layout: { width: 1552, height: 776, node: { width: 168, height: 44 }, cluster: { width: 208, height: 104 } },
    total: nodes.length, truncated: false };
}

const page = (data, options = {}) => {
  const made = createGraphPage({ viewport: () => VIEWPORT, ...options });
  made.show(data);
  return made;
};
const groups = (made) => findAll(made.root, (n) => hasClass(n, 'graph-group'));
const beads = (made) => findAll(made.root, (n) => hasClass(n, 'graph-bead'));
const press = (node, key) => node.listeners.keydown.forEach((listener) => listener({ key, preventDefault() {} }));
const panelOfPage = (made) => find(made.root, (n) => hasClass(n, 'graph-panel'));

// ---- the SVG helper ------------------------------------------------------------------------

test('The SVG helper builds namespaced elements and keeps every label as text', () => {
  const node = svg('text', { class: 'label', x: 4 }, '<b>bold</b>');
  assert.equal(node.namespaceURI, 'http://www.w3.org/2000/svg');
  assert.equal(node.tag, 'text');
  assert.equal(node.children[0].tag, '#text');
  assert.equal(textOf(node), '<b>bold</b>');
  assert.throws(() => svg('rect', { style: 'fill: red' }), /not allowed/);
  assert.throws(() => svg('rect', { onclick: 'x()' }), /not allowed/);
});

// ---- the map ---------------------------------------------------------------------------------

test('The map opens on the changes', () => {
  const data = bigGraph();
  const view = mapView(data);
  assert.equal(view.mode, 'clusters');
  assert.equal(view.items.length, 30);
  assert.equal(view.items[0].counts, '18 offen · 9 geschlossen');
  assert.deepEqual(clusterEdges(data).slice(0, 2), [{ from: 'change:change-0', to: 'change:change-1', count: 1 }, { from: 'change:change-1', to: 'change:change-2', count: 1 }]);
  assert.equal(view.edges.length, 29, 'the edges between the changes, not between their Beads');
  const made = page(data);
  assert.equal(groups(made).length, 30);
  assert.equal(beads(made).length, 0, 'no Bead is drawn until a change opens');
  assert.equal(groups(made)[0].getAttribute('aria-label'), 'change-0: 18 offen, 9 geschlossen');
  assert.match(textOf(groups(made)[0]), /18 offen · 9 geschlossen/);
  assert.equal(findAll(made.root, (n) => n.tag === 'path' && hasClass(n, 'graph-edge-between')).length, 29);
  assert.equal(made.state().open, null);
  assert.ok(find(made.root, (n) => hasClass(n, 'graph-back')).hasAttribute('hidden'), 'no way back from the start');
});

test('A change opens into its Beads', () => {
  const data = example().data;
  const made = page(data);
  press(groups(made)[0], 'Enter');
  assert.equal(made.state().open, 'change:board-filters');
  const drawn = beads(made);
  assert.deepEqual(drawn.map((n) => n.getAttribute('data-id')), ['SPEC-a', 'SPEC-b']);
  for (const node of drawn) {
    const source = data.nodes.find((item) => item.id === node.getAttribute('data-id'));
    assert.equal(node.getAttribute('transform'), `translate(${source.x} ${source.y})`, 'at its layered place');
  }
  const blocks = findAll(made.root, (n) => n.tag === 'path' && hasClass(n, 'graph-edge-blocks'));
  assert.equal(blocks.length, 1);
  const back = find(made.root, (n) => hasClass(n, 'graph-back'));
  assert.ok(!back.hasAttribute('hidden'));
  assert.match(textOf(back), /Zurück zu allen Änderungen/);
  back.listeners.click[0]();
  assert.equal(made.state().open, null);
  assert.equal(groups(made).length, data.clusters.length);
});

test('A node is reached by keyboard', () => {
  const made = page(example().data);
  press(groups(made)[0], ' ');
  const node = beads(made).find((n) => n.getAttribute('data-id') === 'SPEC-b');
  assert.equal(node.getAttribute('tabindex'), '0');
  assert.equal(node.getAttribute('role'), 'button');
  assert.equal(node.getAttribute('aria-label'), 'SPEC-b: A saved filter survives a reload');
  press(node, 'Enter');
  const panel = panelOfPage(made);
  assert.ok(panel, 'Enter opens the panel');
  const text = textOf(panel);
  for (const part of ['SPEC-b', 'A saved filter survives a reload', 'In Arbeit', 'Abhängig von', 'SPEC-a', '(blocks)', 'TASK-BRF-002']) {
    assert.ok(text.includes(part), `the panel shows ${part}`);
  }
  const edge = find(panel, (n) => n.tag === 'a' && textOf(n) === 'SPEC-a');
  assert.equal(edge.getAttribute('href'), '#/graph/SPEC-a', 'an edge is a link to the other Bead');
  assert.deepEqual(parseRoute(edge.getAttribute('href')), { view: 'graph', params: { node: 'SPEC-a' } });
  panel.listeners.keydown[0]({ key: 'Escape' });
  assert.equal(panelOfPage(made), null, 'Escape closes it');
});

test('A node leads to its ticket', () => {
  const made = page(example().data);
  made.select('SPEC-b');
  const link = find(panelOfPage(made), (n) => n.tag === 'a' && hasClass(n, 'graph-ticket-link'));
  assert.equal(link.getAttribute('href'), '#/ticket/SPEC-b');
  assert.deepEqual(parseRoute(link.getAttribute('href')), { view: 'ticket', params: { id: 'SPEC-b' } });
  assert.equal(panelOf(example().data, 'SPEC-c').href, '#/ticket/SPEC-c');
});

test('An address of one Bead opens on its cluster and panel', () => {
  const made = page(example().data, { selected: 'SPEC-a' });
  assert.deepEqual([made.state().open, made.state().selected], ['change:board-filters', 'SPEC-a']);
  assert.match(textOf(panelOfPage(made)), /Benötigt von/);
  const gone = page(example().data, { selected: 'SPEC-gone' });
  assert.deepEqual([gone.state().open, gone.state().selected], [null, null], 'an unknown Bead opens on the changes');
});

test('A refresh keeps the open change and the selection', () => {
  const made = page(example().data);
  made.select('SPEC-a');
  const box = made.state().box;
  made.show(example().data);
  assert.deepEqual([made.state().open, made.state().selected], ['change:board-filters', 'SPEC-a']);
  assert.deepEqual(made.state().box, box, 'the map does not move');
  const drawn = made.element('SPEC-a');
  made.show(example().data);
  assert.equal(made.element('SPEC-a'), drawn, 'an unchanged answer redraws nothing, so the focus stays');
  const without = example().data;
  without.nodes = without.nodes.filter((node) => node.cluster !== 'change:board-filters');
  without.clusters = without.clusters.filter((cluster) => cluster.id !== 'change:board-filters');
  made.show(without);
  assert.deepEqual([made.state().open, made.state().selected], [null, null]);
});

test('Markup stays text', () => {
  const data = example().data;
  const evil = '<img src=x onerror=alert(1)>';
  data.nodes[0].title = evil;
  data.clusters[0].label = `<script>${evil}</script>`;
  const made = page(data);
  assert.match(textOf(made.root), /<script><img src=x/);
  made.select(data.nodes[0].id);
  assert.equal(findAll(made.root, (n) => ['img', 'script'].includes(n.tag)).length, 0);
  assert.ok(textOf(panelOfPage(made)).includes(evil));
  assert.equal(beads(made)[0].getAttribute('aria-label'), `SPEC-a: ${evil}`);
});

test('A cut or empty graph says so in words', () => {
  const cut = { ...example().data, truncated: true, total: 6000 };
  assert.match(textOf(graphNotes(cut)), /3 von 6000 Beads: zuerst offene, dann die neuesten/);
  assert.deepEqual(graphNotes(example().data), []);
  assert.match(textOf(graphNotes({ ...example().data, nodes: [] })), /Der Graph ist leer/);
});

// ---- pointer, wheel, address and focus ------------------------------------------------------

const mapOf = (made) => find(made.root, (n) => n.tag === 'svg');
const fire = (node, type, event) => node.listeners[type].forEach((listener) => listener({ preventDefault() {}, ...event }));
const mouse = (id, x, y, buttons = 1) => ({ pointerId: id, pointerType: 'mouse', button: 0, buttons, clientX: x, clientY: y });
const touch = (id, x, y) => ({ pointerId: id, pointerType: 'touch', button: 0, buttons: 1, clientX: x, clientY: y });

test('A drag pans the map and is not a press on a node, a later press is', async () => {
  const made = page(example().data);
  const map = mapOf(made);
  const start = made.state().box;
  fire(map, 'pointerdown', mouse(1, 500, 250));
  fire(map, 'pointermove', mouse(1, 502, 250));
  assert.deepEqual(made.state().box, start, 'a move within the slop is still a click');
  fire(map, 'pointermove', mouse(1, 600, 250));
  assert.ok(made.state().box.x < start.x, 'dragging right shows what lies to the left');
  fire(map, 'pointerup', mouse(1, 600, 250, 0));
  fire(groups(made)[0], 'click', {});
  assert.equal(made.state().open, null, 'the click that ends a drag opens nothing');
  await new Promise((resolve) => setTimeout(resolve, 0));
  fire(groups(made)[0], 'click', {});
  assert.equal(made.state().open, 'change:board-filters', 'the next press does');
});

test('A mouse let go outside the map stops dragging it', () => {
  const made = page(example().data);
  const map = mapOf(made);
  fire(map, 'pointerdown', mouse(1, 500, 250));
  fire(map, 'pointermove', mouse(1, 520, 250));
  const dropped = made.state().box;
  fire(map, 'pointermove', mouse(1, 700, 250, 0));
  fire(map, 'pointermove', mouse(1, 900, 250, 1));
  assert.deepEqual(made.state().box, dropped, 'a hover after a lost release does not pan');
});

test('A pinch zooms, and lifting one of three fingers keeps pinching', () => {
  const made = page(example().data);
  const map = mapOf(made);
  const start = made.state().box;
  fire(map, 'pointerdown', touch(1, 400, 250));
  fire(map, 'pointerdown', touch(2, 600, 250));
  fire(map, 'pointerdown', touch(3, 500, 400));
  fire(map, 'pointerup', touch(3, 500, 400));
  fire(map, 'pointermove', touch(1, 300, 250));
  fire(map, 'pointermove', touch(2, 700, 250));
  assert.ok(Math.abs(made.state().box.width - start.width / 2) < 1e-6, 'fingers twice as far apart zoom twice as close');
});

test('The wheel and a Safari trackpad pinch zoom about the pointer', () => {
  const made = page(example().data);
  const map = mapOf(made);
  const start = made.state().box;
  fire(map, 'wheel', { deltaY: -100, deltaMode: 0, clientX: 250, clientY: 100 });
  assert.ok(Math.abs(made.state().box.width - start.width / 1.25) < 1e-6);
  assert.deepEqual(toMap(made.state().box, VIEWPORT, 250, 100), toMap(start, VIEWPORT, 250, 100));
  made.fit();
  fire(map, 'gesturestart', { clientX: 500, clientY: 250 });
  fire(map, 'gesturechange', { scale: 2, clientX: 500, clientY: 250 });
  assert.ok(Math.abs(made.state().box.width - start.width / 2) < 1e-6);
});

test('The address follows the panel, and an edge link selects in place', () => {
  const addresses = [];
  globalThis.history = { replaceState: (state, title, url) => addresses.push(url) };
  try {
    const made = page(example().data);
    made.select('SPEC-b', { focusPanel: true });
    assert.deepEqual(addresses, ['#/graph/SPEC-b']);
    let prevented = false;
    const link = find(panelOfPage(made), (n) => n.tag === 'a' && textOf(n) === 'SPEC-a');
    link.listeners.click[0]({ preventDefault() { prevented = true; } });
    assert.ok(prevented, 'the page does not reload the view');
    assert.equal(made.state().selected, 'SPEC-a');
    assert.equal(addresses.at(-1), '#/graph/SPEC-a');
    made.close();
    assert.equal(addresses.at(-1), '#/graph');
  } finally {
    delete globalThis.history;
  }
});

test('A refresh that leaves the panel as it was does not rebuild it', () => {
  const made = page(example().data);
  made.select('SPEC-b');
  const panel = panelOfPage(made);
  const changed = example().data;
  changed.nodes.find((node) => node.id === 'SPEC-c').title = 'A new title elsewhere';
  made.show(changed);
  assert.equal(panelOfPage(made), panel, 'its focus and scroll stay');
  changed.nodes.find((node) => node.id === 'SPEC-b').status = 'closed';
  made.show(JSON.parse(JSON.stringify(changed)));
  assert.notEqual(panelOfPage(made), panel);
  assert.match(textOf(panelOfPage(made)), /Geschlossen/);
});

test('A node the keyboard reaches outside the view is brought into it', () => {
  const made = page(example().data);
  made.open('change:board-filters');
  made.zoom(8);
  made.zoom(8);
  const node = beads(made).find((n) => n.getAttribute('data-id') === 'SPEC-b');
  fire(node, 'focus', {});
  const { box } = made.state();
  assert.ok(box.x <= 328 && 328 <= box.x + box.width && box.y <= 52 && 52 <= box.y + box.height, JSON.stringify(box));
});

// ---- fit and zoom arithmetic --------------------------------------------------------------

test('The model shows the clusters, or the Beads of one cluster with their edges, and a panel', () => {
  const data = example().data;
  const all = mapView(data);
  assert.deepEqual([all.mode, all.items.map((item) => item.id)], ['clusters', ['change:board-filters', 'tickets']]);
  assert.deepEqual(all.items.map((item) => item.counts), ['1 offen · 1 geschlossen', '1 offen · 0 geschlossen']);
  assert.deepEqual(all.frame, { width: data.layout.width, height: data.layout.height });
  const opened = mapView(data, 'change:board-filters');
  assert.deepEqual([opened.mode, opened.items.map((item) => [item.id, item.x, item.y])], ['beads', [['SPEC-a', 112, 52], ['SPEC-b', 328, 52]]]);
  assert.deepEqual(opened.edges.map((edge) => [edge.from, edge.to, edge.type]), [['SPEC-a', 'SPEC-b', 'blocks']]);
  assert.equal(mapView(data, 'change:gone').mode, 'clusters', 'an unknown cluster shows them all');
  const panel = panelOf(data, 'SPEC-a');
  assert.deepEqual(panel.neededBy, [{ id: 'SPEC-b', title: 'A saved filter survives a reload', type: 'blocks', href: '#/graph/SPEC-b' }]);
  assert.equal(panelOf(data, 'SPEC-gone'), null);
});

test('Fit shows the whole frame, centred, and never blows a small one up', () => {
  const box = fitBox({ width: 2000, height: 500 }, VIEWPORT);
  assert.deepEqual(box, { x: 0, y: -250, width: 2000, height: 1000 });
  const small = fitBox({ width: 224, height: 104 }, VIEWPORT);
  assert.equal(VIEWPORT.width / small.width, MAX_FIT_SCALE);
  assert.equal(small.x + small.width / 2, 112, 'centred');
  assert.equal(viewBoxText({ x: 0.04, y: -250, width: 2000.26, height: 1000 }), '0 -250 2000.3 1000');
});

test('Zoom keeps the point under the pointer and stops at its limits', () => {
  const box = { x: 0, y: 0, width: 1000, height: 500 };
  const zoomed = zoomBox(box, 2, { x: 250, y: 100 });
  assert.deepEqual(zoomed, { x: 125, y: 50, width: 500, height: 250 });
  assert.deepEqual(toMap(zoomed, VIEWPORT, 250, 100), { x: 250, y: 100 });
  assert.equal(zoomBox(box, 1000).width, MIN_VIEW_WIDTH);
  const huge = { x: 0, y: 0, width: 260_000, height: 130_000 };
  assert.equal(zoomBox(huge, 1 / 1.25).width, 260_000, 'past the widest box "−" stays put, never zooms in');
  assert.equal(zoomBox(huge, 1.25).width, 208_000);
  const tiny = { x: 0, y: 0, width: 100, height: 50 };
  assert.equal(zoomBox(tiny, 1.25).width, 100, 'past the narrowest box "+" stays put');
  assert.deepEqual(zoomBox(zoomBox(box, 1.25), 1 / 1.25), box, '"+" then "−" comes back');
  assert.equal(wheelFactor(-100), 1.25, 'a mouse notch towards the screen is one step closer');
  assert.equal(wheelFactor(3, 1), 1 / 1.25, 'three lines away is one step back');
  assert.ok(wheelFactor(-4) > 1 && wheelFactor(-4) < 1.01, 'a trackpad nudge zooms a little');
  assert.equal(wheelFactor(-100_000), 1.25 ** 3, 'one event zooms at most three steps');
  assert.equal(wheelFactor(Number.NaN), 1);
});

test('A drag moves the map with the pointer and a pinch zooms about its middle', () => {
  const box = { x: 0, y: 0, width: 2000, height: 1000 };   // two map units a pixel
  assert.deepEqual(panBox(box, VIEWPORT, 10, -5), { x: -20, y: 10, width: 2000, height: 1000 });
  const pinched = pinchBox(box, VIEWPORT, [{ x: 400, y: 250 }, { x: 600, y: 250 }], [{ x: 300, y: 250 }, { x: 700, y: 250 }]);
  assert.equal(pinched.width, 1000, 'fingers twice as far apart, twice as close');
  assert.deepEqual(toMap(pinched, VIEWPORT, 500, 250), toMap(box, VIEWPORT, 500, 250), 'the middle stays under the fingers');
  assert.deepEqual(centreOn(box, { x: 100, y: 100 }), { x: -900, y: -400, width: 2000, height: 1000 });
});

test('The buttons zoom and fit the drawn map', () => {
  const made = page(example().data);
  const fitted = made.state().box;
  const [plus, minus, fit] = findAll(made.root, (n) => n.tag === 'button' && ['Vergrößern', 'Verkleinern', 'Karte einpassen'].includes(n.getAttribute('aria-label')));
  plus.listeners.click[0]();
  assert.ok(made.state().box.width < fitted.width);
  minus.listeners.click[0]();
  minus.listeners.click[0]();
  assert.ok(made.state().box.width > fitted.width);
  fit.listeners.click[0]();
  assert.deepEqual(made.state().box, fitted);
  const map = find(made.root, (n) => n.tag === 'svg');
  assert.equal(map.getAttribute('viewBox'), viewBoxText(fitted));
});

test('An edge runs from the right of a box to the left of a later one', () => {
  const size = { width: 168, height: 44 };
  assert.equal(edgePath({ x: 112, y: 52 }, { x: 328, y: 116 }, size), 'M 196 52 C 220 52 220 116 244 116');
  assert.equal(edgePath({ x: 112, y: 52 }, { x: 112, y: 116 }, size), 'M 112 74 L 112 94');
});

// ---- the server's shared read ----------------------------------------------------------------

const NOW = Date.parse('2026-12-11T12:00:00Z');

test('Browsers share one read of nogg api graph a minute', async () => {
  const time = manualClock(NOW);
  const calls = [];
  const nogg = { async call(verb) { calls.push(verb); return example().data; } };
  const source = createGraphSource({ nogg, now: time.now, timers: time.timers });
  for (let second = 0; second < 60; second += 10) {
    await Promise.all([source.current(), source.current(), source.current()]);
    await time.advance(second === 50 ? 9_000 : 10_000);
  }
  assert.ok(calls.length <= 2, `${calls.length} reads`);
  assert.deepEqual([...new Set(calls)], ['graph']);
  source.stop();
});

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => { for (const fn of cleanups) await fn(); });

test('Only reads are routed', async () => {
  const made = makeRoot({});
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => { await server.close(); made.remove(); });
  const get = (path, method = 'GET', headers = {}) => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}`, ...headers } });
  const first = await get('/api/v1/graph');
  assert.equal(first.status, 200);
  const body = JSON.parse(first.body);
  assert.equal(body.error, null);
  assert.deepEqual(body.data.nodes.map((node) => node.id), ['SPEC-a', 'SPEC-b', 'SPEC-c']);
  await get('/api/v1/graph');
  await get('/api/v1/graph');
  assert.deepEqual(made.calls(), ['api graph'], 'three requests, one process');
  const head = await get('/api/v1/graph', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const refused = await get('/api/v1/graph', method, { 'Content-Length': '0' });
    assert.ok([403, 404, 405].includes(refused.status), `${method} → ${refused.status}`);
  }
  assert.deepEqual(made.calls(), ['api graph'], 'a write method starts no process');
});

test('The Graph page has no write', () => {
  for (const name of ['views/graph.js', 'graph-model.js']) {
    const text = readFileSync(join(CONSOLE_DIR, 'web', name), 'utf8');
    assert.doesNotMatch(text, /method:\s*['"](?:POST|PUT|PATCH|DELETE)/, name);
    assert.doesNotMatch(text, /\/api\/v1\/actions|csrf/i, name);
  }
});

// TASK-NCW-006: the graph and the roadmap are two views of the same work (small, pure, fake document).
test('The map in sentences names each group, its counts and what it waits on', () => {
  const data = example().data;
  const view = mapView(data);
  const text = graphText(view);
  assert.equal(text.summary, '2 Änderungen auf der Karte.');
  assert.equal(text.lines.length, view.items.length);
  assert.match(text.lines[0], /^change:board-filters|board-filters/);
  const beadsText = graphText(mapView(data, 'change:board-filters'));
  assert.match(beadsText.summary, /^2 Beads von /);
  assert.ok(beadsText.lines.some((line) => /^SPEC-b: .*; wartet auf SPEC-a\.$/.test(line)), beadsText.lines.join('|'));
  assert.ok(beadsText.lines.some((line) => /^SPEC-a: .*; wartet auf nichts Angezeigtes\.$/.test(line)));
  assert.deepEqual(graphText(null), { summary: '0 Änderungen auf der Karte.', lines: [] });
});

test('The page carries the text alternative and keeps it current', () => {
  const made = page(example().data);
  const details = find(made.root, (n) => n.tag === 'details' && hasClass(n, 'graph-text'));
  assert.ok(details);
  const items = () => findAll(details, (n) => n.tag === 'li').map(textOf);
  assert.equal(items().length, groups(made).length);
  press(groups(made)[0], 'Enter');
  assert.equal(items().length, beads(made).length, 'the text follows what the map shows');
  assert.match(textOf(find(details, (n) => hasClass(n, 'graph-text-summary'))), /Beads von/);
});

test('Phone Graph switches to the filtered text list', () => {
  const made = page(example().data, { width: 360 });
  const button = (label) => find(made.root, (n) => n.tag === 'button' && textOf(n) === label);
  const switcher = find(made.root, (n) => hasClass(n, 'graph-phone-view'));
  assert.equal(switcher.getAttribute('role'), 'group');
  assert.equal(switcher.getAttribute('aria-label'), 'Graphansicht');
  assert.equal(button('Kartenansicht').getAttribute('aria-pressed'), 'true');
  assert.equal(button('Listenansicht').getAttribute('aria-pressed'), 'false');
  const listIds = () => findAll(find(made.root, (n) => hasClass(n, 'graph-list')),
    (n) => n.tag === 'th' && n.getAttribute('scope') === 'row').map((n) => textOf(find(n, (child) => child.tag === 'a')));
  made.setFilter('change:board-filters');
  const beadIds = beads(made).map((node) => node.getAttribute('data-id'));
  assert.deepEqual(beadIds, ['SPEC-a', 'SPEC-b']);
  button('Listenansicht').listeners.click[0]();
  assert.equal(made.root.getAttribute('data-phone-view'), 'list');
  assert.equal(button('Listenansicht').getAttribute('aria-pressed'), 'true');
  assert.equal(button('Kartenansicht').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(listIds(), beadIds, 'the list follows the same filtered nodes as the map');
  made.setFilter('open');
  assert.deepEqual(listIds(), ['SPEC-b', 'SPEC-c'], 'changing the filter refreshes the phone list');
  assert.equal(made.state().phoneView, 'list');
});

test('Switching views preserves the selected node', () => {
  const made = page(example().data, { width: 360, selected: 'SPEC-b' });
  const button = (label) => find(made.root, (n) => n.tag === 'button' && textOf(n) === label);
  const box = made.state().box;
  const listIds = () => findAll(find(made.root, (n) => hasClass(n, 'graph-list')),
    (n) => n.tag === 'th' && n.getAttribute('scope') === 'row').map((n) => textOf(find(n, (child) => child.tag === 'a')));
  button('Listenansicht').listeners.click[0]();
  assert.equal(made.state().selected, 'SPEC-b');
  assert.ok(panelOfPage(made), 'the selected Bead panel remains available beside the list');
  assert.equal(button('Listenansicht').getAttribute('aria-pressed'), 'true');
  assert.ok(listIds().includes('SPEC-b'), 'the selected Bead remains in the list');
  assert.equal(textOf(find(made.root, (n) => hasClass(n, 'graph-list-selected'))), 'Auf der Karte ausgewählt');
  button('Kartenansicht').listeners.click[0]();
  assert.equal(made.state().selected, 'SPEC-b');
  assert.equal(button('Kartenansicht').getAttribute('aria-pressed'), 'true');
  assert.ok(hasClass(made.element('SPEC-b'), 'graph-selected'), 'the selected Bead remains marked on the map');
  assert.deepEqual(made.state().box, box, 'switching views keeps the map framing');
  made.setPhoneView('list');
  made.select('SPEC-c');
  assert.equal(made.state().selected, 'SPEC-c');
  assert.deepEqual(findAll(made.root, (n) => hasClass(n, 'graph-list-selected')).map(textOf), ['Auf der Karte ausgewählt'],
    'the list marker follows a new selection');
});

test('A phone Graph keeps its list choice and selected Bead on refresh', () => {
  const made = page(example().data, { width: 360, selected: 'SPEC-b' });
  const listButton = find(made.root, (n) => n.tag === 'button' && textOf(n) === 'Listenansicht');
  listButton.listeners.click[0]();
  const next = example().data;
  next.nodes.find((node) => node.id === 'SPEC-b').title = 'A refreshed selected Bead';
  made.show(next);
  assert.equal(made.state().phoneView, 'list');
  assert.equal(made.state().selected, 'SPEC-b');
  assert.equal(made.state().filter, 'open');
  assert.match(textOf(find(made.root, (n) => hasClass(n, 'graph-list'))), /A refreshed selected Bead/);
  assert.equal(textOf(find(made.root, (n) => hasClass(n, 'graph-list-selected'))), 'Auf der Karte ausgewählt');
});

test('A selected closed Bead stays available in the phone list', () => {
  const made = page(example().data, { width: 360, selected: 'SPEC-a' });
  const listButton = find(made.root, (n) => n.tag === 'button' && textOf(n) === 'Listenansicht');
  assert.equal(made.state().filter, 'all', 'the selected closed Bead is not lost to the phone Open only filter');
  listButton.listeners.click[0]();
  const selected = find(made.root, (n) => hasClass(n, 'graph-list-selected'));
  assert.equal(textOf(selected), 'Auf der Karte ausgewählt');
  const row = find(made.root, (n) => n.tag === 'th' && n.getAttribute('scope') === 'row'
    && find(n, (child) => hasClass(child, 'graph-list-selected')));
  const link = find(row, (n) => n.tag === 'a');
  assert.equal(textOf(link), 'SPEC-a');
  assert.equal(link.getAttribute('href'), '#/ticket/SPEC-a');
});

test('A change chosen on the roadmap opens its cluster and is marked in words', () => {
  const made = page(example().data, { change: 'board-filters' });
  assert.equal(made.state().open, 'change:board-filters');
  const link = find(made.root, (n) => hasClass(n, 'graph-roadmap-link'));
  assert.ok(!link.hasAttribute('hidden'));
  assert.equal(textOf(link), 'board-filters in der Roadmap anzeigen');
  assert.equal(link.getAttribute('href'), '#/roadmap');
  const closed = page(example().data, { change: 'unknown-change' });
  assert.equal(closed.state().open, null, 'an unknown change opens nothing');
  assert.ok(find(closed.root, (n) => hasClass(n, 'graph-roadmap-link')).hasAttribute('hidden'));
  const other = page(example().data, { change: 'board-filters', selected: 'SPEC-b' });
  assert.equal(other.state().selected, 'SPEC-b', 'a Bead address wins over the shared change');
});

test('Choosing a change or a Bead in the graph tells the roadmap, once', () => {
  const heard = [];
  const made = page(example().data, { onChange: (name) => heard.push(name) });
  const group = groups(made).find((node) => node.getAttribute('data-id') === 'change:board-filters');
  assert.doesNotMatch(group.getAttribute('aria-label'), /selected/);
  press(group, 'Enter');
  assert.deepEqual(heard, ['board-filters']);
  made.select('SPEC-a');
  assert.deepEqual(heard, ['board-filters'], 'a Bead of the same change is no new choice');
  made.back();
  const again = groups(made).find((node) => node.getAttribute('data-id') === 'change:board-filters');
  assert.match(again.getAttribute('aria-label'), /\(selected\)$/, 'the selection survives the way back, as words');
  assert.ok(hasClass(again, 'graph-selected'));
  // The other cluster of the example is not a change: opening it chooses nothing.
  press(groups(made).find((node) => node.getAttribute('data-id') === 'tickets'), 'Enter');
  assert.deepEqual(heard, ['board-filters']);
});
