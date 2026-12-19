// TASK-CKP-007: the Cockpit's "Release" page. Small (pure): the routing, the checklist model and its
// levels, "N of M checks pass", the page's nodes (no verdict, no release control, markup as text)
// and its feed's pace. Medium (real server, fixed login, stub scripts/nogg): the read route answers
// GET and HEAD only and starts one process for many requests. The verb itself is tested in
// scripts/lib/console_api_release_test.py.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { parseRoute } from '../web/router.js';
import { acceptanceRows, changelogLines, checks, summaryText, tally } from '../web/release-model.js';
import { createReleaseFeed } from '../web/release-feed.js';
import { createReleaseSource } from '../server/tickets-source.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { manualClock } from './helpers/clock.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

globalThis.fetch = () => { throw new Error('a pure test must not read'); };
globalThis.EventSource = class { constructor() { throw new Error('a pure test must not open a stream'); } };
const { deliveryTabs } = await import('../web/views/delivery.js');
const { releaseNodes } = await import('../web/views/cockpit-release.js');

const NOW = Date.parse('2026-12-11T12:00:00Z');
const example = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'release.json'), 'utf8')).data;
const state = (data, extra = {}) => ({ reply: { fetched_at: '2026-12-11T11:59:30Z', stale: false, error: null, data }, failure: null, loggedOut: false, loaded: true, ...extra });
const withSection = (name, section) => {
  const data = example();
  data.sections[name] = section;
  return data;
};
const levels = (data) => Object.fromEntries(checks(data, NOW).map((check) => [check.key, check.level]));

// ---- routing --------------------------------------------------------------------------------

test('Release is a tab of Mehr › Lieferung & Verbrauch, and the old address redirects', () => {
  assert.deepEqual(parseRoute('#/more/release'), { view: 'delivery', params: { page: 'release', range: '30d', group: 'day' } });
  assert.deepEqual(parseRoute('#/cockpit/release'), { view: 'redirect', params: { to: '#/more/release' } });
  const current = findAll(deliveryTabs('release', '30d', 'day'), (n) => n.tag === 'a').filter((link) => link.getAttribute('aria-current') === 'page');
  assert.deepEqual(current.map(textOf), ['Release']);
  assert.deepEqual(current.map((link) => link.getAttribute('href')), ['#/more/release']);
  for (const hash of ['#/cockpit/release/x', '#/cockpit/Release']) assert.equal(parseRoute(hash).view, 'not-found', hash);
});

// ---- the model ------------------------------------------------------------------------------

test('The checklist counts the checks that pass', () => {
  // The example: tag with commits and unreleased entries (ok), one change ready to archive (watch),
  // one unsigned report (watch), CI on develop passing (ok), develop 2 behind (watch).
  const list = checks(example(), NOW);
  assert.deepEqual(list.map((check) => check.key), ['tag', 'changelog', 'archive', 'acceptance', 'develop_ci', 'sync']);
  assert.deepEqual(levels(example()), { tag: 'ok', changelog: 'ok', archive: 'watch', acceptance: 'watch', develop_ci: 'ok', sync: 'watch' });
  assert.deepEqual(tally(list), { pass: 3, total: 6, unknown: 0 });
  assert.equal(summaryText(list), '3 von 6 Prüfungen bestanden.');
});

test('An unsigned report is a check needing attention while the others still count', () => {
  const data = example();
  data.sections.archive = { state: 'ok', total: 0, ready: [] };
  data.sections.sync = { state: 'ok', ahead: 0, behind: 0 };
  const list = checks(data, NOW);
  assert.equal(list.find((check) => check.key === 'acceptance').level, 'watch');
  assert.equal(list.find((check) => check.key === 'acceptance').levelText, 'Aufmerksamkeit nötig');
  assert.match(list.find((check) => check.key === 'acceptance').text, /1 aktive Änderung hat einen nicht unterschriebenen Abnahmebericht: board-filters\./);
  assert.equal(summaryText(list), '5 von 6 Prüfungen bestanden.');
});

test('Every check has its words and the levels follow the facts', () => {
  const data = example();
  data.sections.develop_ci = { state: 'ok', ci: 'failing', at: '2026-12-11T11:00:00Z', commit: '1a2b3c4', runs: 1 };
  assert.equal(levels(data).develop_ci, 'act');
  assert.match(checks(data, NOW).find((c) => c.key === 'develop_ci').text, /Commit 1a2b3c4, vor 1 h: Prüfungen fehlgeschlagen/);
  data.sections.develop_ci = { state: 'ok', ci: 'pending', at: null, commit: null, runs: 0 };
  assert.equal(levels(data).develop_ci, 'watch');
  data.sections.tag = { state: 'ok', tag: null, date: null, commits: 0, feat: 0, fix: 0, other: 0 };
  assert.equal(checks(data, NOW)[0].text, 'Es gibt noch keinen Versions-Tag.');
  data.sections.tag = { state: 'ok', tag: 'v3.9.0', date: null, commits: 0, feat: 0, fix: 0, other: 0 };
  assert.equal(checks(data, NOW)[0].level, 'watch');
  data.sections.changelog = { state: 'ok', entries: 0, truncated: false, lines: [] };
  assert.equal(levels(data).changelog, 'watch');
  assert.match(checks(example(), NOW)[0].text, /^42 Commits auf develop seit v3\.9\.0: 9 Funktionen, 14 Fehlerbehebungen, 19 sonstige\.$/);
});

test('A section that could not be read is a check of unknown level that says why', () => {
  const data = example();
  data.sections.develop_ci = { state: 'unavailable', error: 'gh_unavailable' };
  data.sections.tag = { state: 'unavailable', error: 'source_error' };
  const list = checks(data, NOW);
  assert.deepEqual([list[0].level, list[4].level], ['unknown', 'unknown']);
  assert.match(list[4].text, /`gh` ist nicht installiert oder nicht angemeldet/);
  assert.equal(list[0].text, 'Die Quelle konnte nicht gelesen werden.');
  assert.equal(summaryText(list), '1 von 6 Prüfungen bestanden. 2 Prüfungen konnten nicht gelesen werden.');
});

test('The changelog and acceptance rows keep only what is text and a known shape', () => {
  const data = example();
  data.sections.changelog.lines.push({ kind: 'script', text: 'dropped' }, { kind: 'entry', text: 3 });
  const lines = changelogLines(data);
  assert.deepEqual(lines.map((line) => [line.heading, line.text]).slice(0, 2), [[true, 'Added'], [false, 'The Cockpit has a Release page. (SPEC-ab12)']]);
  assert.equal(lines.length, 4);
  data.sections.acceptance.items.push({ change: '../x', state: 'signed', report: null }, { change: 'odd', state: 'weird', report: 5 });
  const rows = acceptanceRows(data);
  assert.deepEqual(rows.map((row) => [row.change, row.stateText, row.report]), [
    ['board-filters', 'Nicht unterschrieben', '2026-12-05-board-filters.md'],
    ['console-observability', 'Unterschrieben', '2026-12-09-console-observability.md'],
    ['roadmap-view', 'Kein Bericht', null],
    ['odd', 'Kein Bericht', null],
  ]);
});

// ---- the page -------------------------------------------------------------------------------

test('The page shows each check with its level and "N of M checks pass", and decides nothing', () => {
  const nodes = releaseNodes(state(example()), NOW);
  const text = textOf(nodes);
  assert.match(text, /3 von 6 Prüfungen bestanden\./);
  for (const title of ['Commits seit dem letzten Tag', 'Unveröffentlichte Änderungen', 'Änderungen bereit zur Archivierung', 'Abnahmeberichte', 'CI auf develop', 'Develop im Vergleich zu origin']) assert.match(text, new RegExp(title));
  assert.match(text, /Aufmerksamkeit nötig/);
  assert.match(text, /entscheidet nichts/);
  assert.doesNotMatch(text, /ready to release|release is ready|safe to release/i);
  const chips = findAll(nodes, (n) => hasClass(n, 'ds-chip'));
  assert.equal(chips.length, 6, 'one chip with words per check');
});

test('The page has no control that tags, cuts or publishes a release', () => {
  const nodes = releaseNodes(state(example()), NOW);
  assert.equal(findAll(nodes, (n) => ['button', 'form', 'input', 'select', 'textarea'].includes(n.tag)).length, 0);
  assert.equal(findAll(nodes, (n) => n.tag === 'a').length, 0);
});

test('Markup in a changelog line stays text', () => {
  const data = example();
  data.sections.changelog.lines.push({ kind: 'entry', text: '<img src=x onerror=alert(1)>' });
  const nodes = releaseNodes(state(data), NOW);
  assert.match(textOf(nodes), /<img src=x onerror=alert\(1\)>/);
  assert.equal(findAll(nodes, (n) => n.tag === 'img').length, 0);
});

test('The page says so while loading, when nothing could be read, and when the last refresh failed', () => {
  assert.match(textOf(releaseNodes({ reply: null, loaded: false, failure: null }, NOW)), /Prüfungen für die Veröffentlichung werden gelesen/);
  const failed = textOf(releaseNodes({ reply: null, loaded: true, failure: 'The Console did not answer' }, NOW));
  assert.match(failed, /nicht verfügbar/);
  assert.match(failed, /nogg api release/);
  const stale = releaseNodes(state(example(), { failure: 'The Console did not answer' }), NOW);
  assert.match(textOf(stale), /Die letzte Aktualisierung ist fehlgeschlagen/);
  assert.ok(find(stale, (n) => hasClass(n, 'freshness-stale')));
  const down = example();
  for (const name of Object.keys(down.sections)) down.sections[name] = { state: 'unavailable', error: 'source_error' };
  assert.match(textOf(releaseNodes(state(down), NOW)), /0 von 6 Prüfungen bestanden\. 6 Prüfungen konnten nicht gelesen werden\./);
});

// ---- the page's own reads -------------------------------------------------------------------

test('The page reads every two minutes and keeps the last answer', async () => {
  const time = manualClock(NOW);
  let reads = 0;
  const feed = createReleaseFeed({
    read: async () => (reads++ === 1 ? { failure: 'The Console did not answer.', status: 0 } : { body: { fetched_at: '2026-12-11T12:00:00Z', stale: false, error: null, data: example() }, status: 200 }),
    isVisible: () => true, timers: time.timers,
  });
  feed.start();
  await time.advance(1);
  assert.equal(reads, 1);
  await time.advance(60_000);
  assert.equal(reads, 1, 'not before two minutes have passed');
  await time.advance(60_000);
  assert.equal(reads, 2);
  assert.equal(feed.state().reply.data.sections.tag.tag, 'v3.9.0', 'a failed read keeps the last good answer');
  assert.equal(feed.state().failure, 'The Console did not answer.');
  feed.stop();
});

// ---- the server side ------------------------------------------------------------------------

test('Browsers share one read of nogg api release every two minutes', async () => {
  const time = manualClock(NOW);
  const calls = [];
  const nogg = { async call(verb) { calls.push(verb); return example(); } };
  const source = createReleaseSource({ nogg, now: time.now, timers: time.timers });
  for (let second = 0; second < 110; second += 10) {
    await Promise.all([source.current(), source.current(), source.current()]);
    await time.advance(10_000);
  }
  assert.ok(calls.length <= 1, `${calls.length} reads in the first two minutes`);
  assert.deepEqual([...new Set(calls)], ['release']);
  await time.advance(5 * 60_000 + 120_000);
  const settled = calls.length;
  await time.advance(10 * 60_000);
  assert.equal(calls.length, settled, 'with no browser the refresher idles');
  source.stop();
});

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => { for (const fn of cleanups) await fn(); });

test('The release route answers the verb through the shared read, and only reads are routed', async () => {
  const made = makeRoot({});
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => { await server.close(); made.remove(); });
  const get = (path, method = 'GET', headers = {}) => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}`, ...headers } });
  const first = await get('/api/v1/release');
  assert.equal(first.status, 200);
  const body = JSON.parse(first.body);
  assert.equal(body.error, null);
  assert.equal(body.data.sections.tag.tag, example().sections.tag.tag);
  await get('/api/v1/release');
  await get('/api/v1/release');
  assert.deepEqual(made.calls(), ['api release'], 'three requests, one process');
  const head = await get('/api/v1/release', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const refused = await get('/api/v1/release', method, { 'Content-Length': '0' });
    assert.ok([403, 404, 405].includes(refused.status), `${method} → ${refused.status}`);
  }
  assert.deepEqual(made.calls(), ['api release'], 'a write method starts no process');
});
