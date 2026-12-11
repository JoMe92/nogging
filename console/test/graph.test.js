// TASK-CFG-004: the Graph page. Small (pure, fake document): the SVG helper, fit and zoom
// arithmetic, the edge paths. Small with an injected clock and medium (real server, stub
// scripts/nogg): one shared read of `nogg api graph` and a route that only reads.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { textOf } from './helpers/fake-dom.js';
import { svg } from '../web/dom.js';
import {
  MAX_FIT_SCALE, MIN_VIEW_WIDTH, centreOn, edgePath, fitBox, mapView, panBox, panelOf, pinchBox, toMap, viewBoxText, zoomBox,
} from '../web/graph-model.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { createGraphSource } from '../server/tickets-source.js';
import { manualClock } from './helpers/clock.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

const example = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'graph.json'), 'utf8'));
const VIEWPORT = { width: 1000, height: 500 };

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

// ---- fit and zoom arithmetic --------------------------------------------------------------

test('The model shows the clusters, or the Beads of one cluster with their edges, and a panel', () => {
  const data = example().data;
  const all = mapView(data);
  assert.deepEqual([all.mode, all.items.map((item) => item.id)], ['clusters', ['change:board-filters', 'tickets']]);
  assert.deepEqual(all.items.map((item) => item.counts), ['1 open · 1 closed', '1 open · 0 closed']);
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
  assert.deepEqual(zoomBox(zoomBox(box, 1.25), 1 / 1.25), box, '"+" then "−" comes back');
});

test('A drag moves the map with the pointer and a pinch zooms about its middle', () => {
  const box = { x: 0, y: 0, width: 2000, height: 1000 };   // two map units a pixel
  assert.deepEqual(panBox(box, VIEWPORT, 10, -5), { x: -20, y: 10, width: 2000, height: 1000 });
  const pinched = pinchBox(box, VIEWPORT, [{ x: 400, y: 250 }, { x: 600, y: 250 }], [{ x: 300, y: 250 }, { x: 700, y: 250 }]);
  assert.equal(pinched.width, 1000, 'fingers twice as far apart, twice as close');
  assert.deepEqual(toMap(pinched, VIEWPORT, 500, 250), toMap(box, VIEWPORT, 500, 250), 'the middle stays under the fingers');
  assert.deepEqual(centreOn(box, { x: 100, y: 100 }), { x: -900, y: -400, width: 2000, height: 1000 });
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
