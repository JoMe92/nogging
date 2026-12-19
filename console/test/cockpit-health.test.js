// TASK-CKP-002: the health panel on the Cockpit's "Today" page. Small (pure): the panel's lines and
// levels on the published example, unknown sections in words, the pause with its end, session
// counts per group, "A failed read keeps the last answer", markup as text. Small with an injected
// clock and medium (real server, stub scripts/nogg): the shared 15-second read of `nogg api
// health` and a route that only reads.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { find, findAll, textOf } from './helpers/fake-dom.js';
import { HEALTH_POLL_MS, healthLines, healthSummary } from '../web/health-model.js';
import { createFeed } from '../web/attention-feed.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { HEALTH_MS, createHealthSource } from '../server/tickets-source.js';
import { manualClock } from './helpers/clock.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

globalThis.fetch = () => { throw new Error('a pure test must not read'); };
globalThis.EventSource = class { constructor() { throw new Error('a pure test must not open a stream'); } };
const { healthNodes } = await import('../web/views/cockpit.js');

const NOW = Date.parse('2026-12-11T12:00:00Z');
const example = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'health.json'), 'utf8'));
const state = (data, extra = {}) => ({ reply: { fetched_at: '2026-12-11T11:59:50Z', stale: false, error: null, data }, failure: null, loggedOut: false, loaded: true, ...extra });
const byKey = (lines) => Object.fromEntries(lines.map((line) => [line.key, line]));

// ---- the lines and their levels ----------------------------------------------------------------

test('The panel has one line per section with its level, in a fixed order', () => {
  const lines = healthLines(example().data, NOW, 'UTC');
  assert.deepEqual(lines.map((line) => [line.label, line.level]),
    [['Host', 'watch'], ['Tests', 'ok'], ['Schleifen', 'watch'], ['Pause', 'ok'], ['Sitzungen', 'ok'], ['Develop', 'unknown']]);
  assert.deepEqual(lines.map((line) => line.levelText), ['Beobachten', 'OK', 'Beobachten', 'OK', 'OK', 'Unbekannt']);
  assert.equal(healthSummary(lines), '2 Bereiche beobachten; 1 konnten nicht gelesen werden.');
  assert.equal(healthSummary(lines.map((line) => ({ ...line, level: 'ok' }))), 'Nichts zu beobachten.');
});

test('A busy host is marked', () => {
  const { host } = byKey(healthLines(example().data, NOW, 'UTC'));
  assert.equal(host.level, 'watch');
  assert.equal(host.text, 'Auslastung 6.00 auf 4 Kerne (5 Min. 3.52, 15 Min. 2.10). Speicher zu 61 % belegt. Hohe Last: über der Kernanzahl.');
});

test('Slot holders are named by stage, with the queue and the nightly run', () => {
  const { tests } = byKey(healthLines(example().data, NOW, 'UTC'));
  assert.equal(tests.text, '1 von 2 Testplätzen belegt: bead · vor 3 min; 2 Läufe warten auf einen Platz. Der letzte nächtliche Lauf war erfolgreich vor 6 h (5084e1e0c3a9).');
  const data = example().data;
  data.sections.tests = { state: 'ok', level: 'watch', slots: 2, held: [], queue: 0, nightly: { status: 'failed', at: '2026-12-11T05:00:00Z', head: null } };
  const line = byKey(healthLines(data, NOW, 'UTC')).tests;
  assert.equal(line.level, 'watch');
  assert.equal(line.text, 'Kein intensiver Testplatz belegt; Kein Lauf wartet. Der letzte nächtliche Lauf war fehlgeschlagen vor 7 h.');
});

test('Loops are counted with the next run and the latest failure', () => {
  const { loops } = byKey(healthLines(example().data, NOW, 'UTC'));
  assert.equal(loops.text, '3 Schleifen: 1 aktiv, 1 pausiert, 1 inaktiv. Als Nächstes: morning-digest in 19 Std. Zuletzt fehlgeschlagen: weekly-sweep (fehlgeschlagen, vor 14 h).');
  const data = example().data;
  data.sections.loops = { state: 'ok', level: 'ok', total: 0, active: 0, paused: 0, suspended: 0, inactive: 0, next: null, failing: [], last_failed: null };
  assert.equal(byKey(healthLines(data, NOW, 'UTC')).loops.text, 'Keine Schleife definiert.');
});

test('A pause is shown with its end', () => {
  const { pause } = byKey(healthLines(example().data, NOW, 'UTC'));
  assert.equal(pause.text, 'Pausiert bis 2026-12-14 08:00:00; aktiv bleiben: morning-digest.');
  const data = example().data;
  data.sections.pause = { state: 'ok', level: 'watch', paused: false, until: null, keep_loops: [], problem: 'not valid JSON' };
  const broken = byKey(healthLines(data, NOW, 'UTC')).pause;
  assert.deepEqual([broken.level, broken.text], ['watch', 'Nicht pausiert: Die Pausendatei kann nicht verwendet werden (not valid JSON) und hält daher nichts an.']);
  data.sections.pause = { state: 'ok', level: 'ok', paused: false, until: null, keep_loops: [], problem: null };
  assert.equal(byKey(healthLines(data, NOW, 'UTC')).pause.text, 'Nicht pausiert.');
});

test('Sessions are counted per group as the Agents page badge says it', () => {
  const { sessions } = byKey(healthLines(example().data, NOW, 'UTC'));
  assert.equal(sessions.text, 'Orchestrator 1 untätig; Planning nichts aktiv; Execution 2 aktiv · 1 untätig; Loops nichts aktiv. 4 beendet in den letzten 24 Stunden.');
});

test('Develop against origin/develop, with the last fetch', () => {
  const data = example().data;
  const line = (sync) => {
    data.sections.sync = { state: 'ok', level: sync.ahead && sync.behind ? 'watch' : 'ok', fetched_at: '2026-12-11T11:30:00Z', ...sync };
    return byKey(healthLines(data, NOW, 'UTC')).sync;
  };
  assert.deepEqual([line({ ahead: 4, behind: 19 }).level, line({ ahead: 4, behind: 19 }).text],
    ['watch', 'Lokales develop ist abgewichen: 4 Commits voraus und 19 Commits zurück; zuletzt abgerufen vor 30 min.']);
  assert.equal(line({ ahead: 0, behind: 1 }).text, 'Lokales develop ist 1 Commit zurück; zuletzt abgerufen vor 30 min.');
  assert.equal(line({ ahead: 0, behind: 0, fetched_at: null }).text, 'Lokales develop ist auf Stand von origin/develop; noch nie abgerufen.');
});

test('An unknown or unreadable section is said in words, never as OK', () => {
  const data = { sections: { host: { state: 'ok', level: 'surprise', load: [1, 1, 1], cores: 4 }, tests: { state: 'unavailable', error: 'source_error' } } };
  const lines = byKey(healthLines(data, NOW, 'UTC'));
  assert.equal(lines.host.level, 'unknown');
  for (const key of ['tests', 'loops', 'pause', 'sessions', 'sync']) {
    assert.equal(lines[key].level, 'unknown', key);
    assert.equal(lines[key].text, 'Konnte nicht gelesen werden; die Console versucht es gleich erneut.');
  }
  assert.equal(healthLines(null, NOW).length, 6);
});

// ---- the panel -----------------------------------------------------------------------------------

test('The panel shows each line with its level in words', () => {
  const nodes = healthNodes(state(example().data), NOW, 'UTC');
  assert.ok(find(nodes, (n) => n.getAttribute?.('id') === 'cockpit-health'), 'the Health panel');
  const rows = findAll(nodes, (n) => n.tag === 'tr');
  assert.equal(rows.length, 1 + 6);
  assert.match(textOf(rows[1]), /^BeobachtenHostAuslastung 6\.00 auf 4 Kerne/);
  assert.match(textOf(rows[6]), /^UnbekanntDevelopKonnte nicht gelesen werden/);
  assert.match(textOf(nodes), /Systemzustand gelesen vor 10 s/);
});

test('A failed read keeps the last answer', async () => {
  const time = manualClock(NOW);
  const good = { body: { fetched_at: '2026-12-11T12:00:00Z', stale: false, error: null, data: example().data }, status: 200 };
  const results = [good, { failure: 'The Console did not answer.', status: 0 }];
  let reads = 0;
  const feed = createFeed({ read: async () => results[reads++], intervalMs: HEALTH_POLL_MS, isVisible: () => true, timers: time.timers });
  feed.start();
  await time.advance(1);
  await time.advance(HEALTH_POLL_MS);
  assert.equal(reads, 2);
  const kept = feed.state();
  assert.equal(kept.reply, good.body, 'the last good answer stays');
  assert.equal(kept.failure, 'The Console did not answer.');
  const text = textOf(healthNodes(kept, NOW + 60_000, 'UTC'));
  assert.match(text, /Systemzustand gelesen vor 1 min · Letzte Aktualisierung fehlgeschlagen; letzter gültiger Stand wird angezeigt/);
  assert.match(text, /Auslastung 6\.00 auf 4 Kerne/);
  feed.stop();
  assert.equal(time.pending(), 0);
});

test('No answer yet is said in words, with the command to try', () => {
  assert.match(textOf(healthNodes({ reply: null, failure: null, loggedOut: false, loaded: false }, NOW)), /Systemzustand wird gelesen/);
  const failed = textOf(healthNodes({ reply: null, failure: 'The Console did not answer.', loggedOut: false, loaded: true }, NOW));
  assert.match(failed, /Systemzustand ist nicht verfügbar/);
  assert.match(failed, /nogg api health/);
});

test('Markup stays text', () => {
  const data = example().data;
  data.sections.loops.next.loop = '<img src=x onerror=alert(1)>';
  data.sections.pause.keep_loops = ['<b>bold</b>'];
  const nodes = healthNodes(state(data), NOW, 'UTC');
  assert.equal(findAll(nodes, (n) => n.tag === 'img' || n.tag === 'b').length, 0);
  assert.match(textOf(nodes), /Als Nächstes: <img src=x onerror=alert\(1\)>/);
  assert.match(textOf(nodes), /aktiv bleiben: <b>bold<\/b>/);
});

// ---- the shared server read and the route ----------------------------------------------------------

test('Browsers share one read every 15 seconds', async () => {
  const time = manualClock(NOW);
  const calls = [];
  const source = createHealthSource({ nogg: { async call(verb) { calls.push(verb); return example().data; } }, now: time.now, timers: time.timers });
  assert.equal(HEALTH_MS, 15_000);
  // Three browsers show "Today" for one minute, each asking every 5 seconds.
  for (let second = 0; second < 60; second += 5) {
    await Promise.all([source.current(), source.current(), source.current()]);
    await time.advance(5_000);
  }
  assert.ok(calls.length >= 4 && calls.length <= 5, `${calls.length} reads`);
  assert.deepEqual([...new Set(calls)], ['health']);
  await time.advance(5 * 60_000 + 15_000);
  const settled = calls.length;
  await time.advance(10 * 60_000);
  assert.equal(calls.length, settled, 'with no browser the refresher idles');
  source.stop();
});

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => { for (const fn of cleanups) await fn(); });

test('The health route answers the verb through the shared read, and only reads are routed', async () => {
  const made = makeRoot({});
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => { await server.close(); made.remove(); });
  const get = (path, method = 'GET', headers = {}) => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}`, ...headers } });
  const first = await get('/api/v1/health');
  assert.equal(first.status, 200);
  const body = JSON.parse(first.body);
  assert.equal(body.error, null);
  assert.deepEqual(body.data, example().data);
  await get('/api/v1/health');
  assert.deepEqual(made.calls(), ['api health'], 'two requests, one process');
  const head = await get('/api/v1/health', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const refused = await get('/api/v1/health', method, { 'Content-Length': '0' });
    assert.ok([403, 404, 405].includes(refused.status), `${method} → ${refused.status}`);
  }
  assert.deepEqual(made.calls(), ['api health'], 'a write method starts no process');
});

// ---- TASK-CFS-002: one row on Wartet auf dich, the full table on Zustand ------------------------

const { healthRowNodes, healthRowWords } = await import('../web/views/cockpit.js');

test('Wartet shows at most one health row, worded from the line levels, and links to Zustand', () => {
  const linkOf = (nodes) => findAll(nodes, (n) => n.tag === 'a');
  const mixed = healthRowNodes(state(example().data), NOW, 'UTC');
  assert.equal(mixed.length, 1, 'one row');
  assert.equal(findAll(mixed, (n) => n.tag === 'table' || n.tag === 'tr').length, 0, 'no table');
  assert.deepEqual(linkOf(mixed).map((a) => [textOf(a), a.getAttribute('href')]), [['3 Hinweise ›', '#/more/health']], 'two at watch and one unknown');
  const lines = (...levels) => levels.map((level, index) => ({ key: String(index), level }));
  assert.deepEqual(healthRowWords(lines('ok', 'ok', 'ok')), { text: 'System ok', status: 'ready' });
  assert.deepEqual(healthRowWords(lines('ok', 'watch')), { text: '1 Hinweis ›', status: 'in_progress' });
  assert.deepEqual(healthRowWords(lines('act', 'unknown', 'ok')), { text: '2 Hinweise ›', status: 'blocked' });
  for (const [loaded, words] of [[false, /Lese den Systemzustand/], [true, /Systemzustand nicht gelesen/]]) {
    const nodes = healthRowNodes({ reply: null, failure: loaded ? 'x' : null, loaded }, NOW);
    assert.equal(nodes.length, 1);
    assert.match(textOf(nodes), words);
    assert.equal(linkOf(nodes)[0].getAttribute('href'), '#/more/health');
  }
});

test('the Zustand tab shows the unchanged health table', async () => {
  await import('../web/views/delivery.js');
  const { getView, parseRoute } = await import('../web/router.js');
  const route = parseRoute('#/more/health');
  assert.deepEqual(route, { view: 'delivery', params: { page: 'health', range: '30d', group: 'day' } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ...example(), fetched_at: new Date().toISOString(), stale: false, error: null }) });
  const view = getView(route.view);
  const container = { children: [], append(...nodes) { this.children.push(...nodes); } };
  try {
    view.render(container, route.params);
    for (let tick = 0; tick < 10; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    const table = find(container.children, (n) => n.tag === 'table');
    assert.ok(table, 'the full table');
    const expected = find(healthNodes(state(example().data), NOW, 'UTC'), (n) => n.tag === 'table');
    assert.equal(findAll(table, (n) => n.tag === 'tr').length, findAll(expected, (n) => n.tag === 'tr').length);
    assert.match(textOf(container.children), /Zustand/);
  } finally {
    view.leave();
    globalThis.fetch = realFetch;
  }
});
