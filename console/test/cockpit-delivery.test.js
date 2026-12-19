// TASK-CKP-004: the Delivery sub-page. Small (pure): the routing entry, the page model and view on the
// published example, "Markup stays text" for a title, the failing pull request in "Needs you", the
// feed's pace. Medium (real server, fixed login, stub scripts/nogg): the read route shares one
// process for many requests and answers GET and HEAD only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { DELIVERY_TABS, parseRoute } from '../web/router.js';
import {
  CI_TEXT, DELIVERY_POLL_MS, attentionRows, developCi, mergedRows, pullHref, pullRows, pullSummary, safeHref, syncSentence,
  testRows, testSummary, ticketHref, unavailableText,
} from '../web/cockpit-model.js';
import { createFeed } from '../web/attention-feed.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { attentionClient, createAttentionSource, createDeliverySource } from '../server/tickets-source.js';
import { manualClock } from './helpers/clock.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

globalThis.fetch = () => { throw new Error('a pure test must not read'); };
globalThis.EventSource = class { constructor() { throw new Error('a pure test must not open a stream'); } };
const { deliveryNodes } = await import('../web/views/cockpit.js');

const NOW = Date.parse('2026-12-11T12:00:00Z');
const example = (name = 'delivery') => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', `${name}.json`), 'utf8'));
const state = (data, extra = {}) => ({ reply: { fetched_at: '2026-12-11T11:59:30Z', stale: false, error: null, data }, failure: null, loggedOut: false, loaded: true, ...extra });
const withSection = (name, section) => {
  const data = example().data;
  data.sections[name] = section;
  return data;
};

// ---- routing -------------------------------------------------------------------------------------

test('Lieferung is the first tab of Mehr › Lieferung & Verbrauch, and the old address redirects', () => {
  assert.equal(DELIVERY_TABS[0].href, '#/more/delivery');
  assert.deepEqual(parseRoute('#/more/delivery'), { view: 'delivery', params: { page: 'delivery', range: '30d', group: 'day' } });
  assert.deepEqual(parseRoute('#/cockpit/delivery'), { view: 'redirect', params: { to: '#/more/delivery' } });
  for (const hash of ['#/cockpit/nothing', '#/cockpit/delivery/x', '#/cockpit/Delivery', '#/more/delivery/x', '#/more/Delivery']) assert.equal(parseRoute(hash).view, 'not-found', hash);
});

// ---- the model ----------------------------------------------------------------------------------

test('Open pull requests with their checks', () => {
  const rows = pullRows(example().data, NOW);
  assert.deepEqual(rows.map((row) => [row.numberText, row.ci, row.ciText, row.bead, row.beadHref]), [
    ['#123', 'failing', CI_TEXT.failing, 'SPEC-ab12', '#/ticket/SPEC-ab12'],
    ['#124', 'passing', CI_TEXT.passing, 'SPEC-cd34', '#/ticket/SPEC-cd34'],
  ]);
  assert.equal(rows[0].url, 'https://github.com/example-org/example-repo/pull/123');
  assert.match(pullSummary(example().data), /2 Pull Requests sind gegen develop offen; bei 1 sind Prüfungen fehlgeschlagen\./);
  assert.equal(pullSummary(withSection('pulls', { state: 'ok', total: 0, items: [] })), 'Kein Pull Request ist gegen develop offen.');
});

test('Merges, develop CI, the trend and the sync read from the example', () => {
  const data = example().data;
  assert.deepEqual(mergedRows(data, NOW).map((row) => [row.numberText, row.bead]), [['#120', 'SPEC-ef56']]);
  const develop = developCi(data, NOW);
  assert.equal(develop.ci, 'passing');
  assert.match(develop.line, /Commit 1a2b3c4/);
  assert.deepEqual(testRows(data).map((row) => [row.stage, row.runs, row.failures]), [['changed', 30, 1], ['commit', 11, 2]]);
  assert.match(testRows(data)[0].waitText, /4 Läufe warteten insgesamt 96\.5 s; längste Wartezeit 41 s/);
  assert.equal(testRows(data)[1].waitText, 'keine Wartezeit');
  assert.equal(testSummary(data), '41 Testläufe in den letzten 7 Tagen, 3 fehlgeschlagen.');
  assert.match(syncSentence(data), /0 Commits voraus und 2 Commits zurück origin\/develop/);
});

test('A link is followed only when it is one pull request, and a Bead only when it is a Bead id', () => {
  assert.equal(pullHref('https://github.com/o/r/pull/7'), 'https://github.com/o/r/pull/7');
  for (const url of ['http://github.com/o/r/pull/7', 'javascript:alert(1)', 'https://user:pw@github.com/o/r/pull/7', 'https://github.com/o/r/pull/7?x=1',
    'https://github.com:8443/o/r/pull/7', 'https://github.com/o/r/issues/7', '//github.com/o/r/pull/7', 'https://localhost/o/r/pull/7', null, 7]) {
    assert.equal(pullHref(url), null, String(url));
  }
  assert.equal(ticketHref('SPEC-ab12'), '#/ticket/SPEC-ab12');
  for (const bead of ['<x>', '', 'a b', '../x', null]) assert.equal(ticketHref(bead), null, String(bead));
  assert.equal(safeHref({ kind: 'pull_request', href: 'https://github.com/o/r/pull/7' }), 'https://github.com/o/r/pull/7');
  assert.equal(safeHref({ kind: 'pull_request', href: 'https://github.com/o/r/pull/7?x' }), null);
});

test('A failing pull request is an act item of Needs you, linked to the pull request', () => {
  const rows = attentionRows(example('attention').data, NOW);
  const failing = rows.find((row) => row.key === 'ci-failing:pr-123');
  assert.equal(failing.level, 'act');
  assert.equal(failing.href, 'https://github.com/example-org/example-repo/pull/123');
  assert.match(failing.title, /failing checks/); // the owner facing title is source evidence, kept verbatim.
  assert.match(unavailableText({ sections: { ci: { state: 'unavailable', error: 'not_read' } } }), /Pull-Request-Prüfungen konnten nicht gelesen werden/);
});

// ---- the view -----------------------------------------------------------------------------------

test('The table: pull requests with check chips and ticket links', () => {
  const nodes = deliveryNodes(state(example().data), NOW);
  const pulls = find(nodes, (n) => n.attrs?.['aria-labelledby'] === 'delivery-pulls');
  const rows = findAll(pulls, (n) => n.tag === 'tr');
  assert.equal(rows.length, 1 + 2, 'the heading and two pull requests');
  assert.match(textOf(rows[1]), /#123 fix\(loop\): keep the slot \[SPEC-ab12\]/);
  assert.match(textOf(rows[1]), /Prüfungen fehlgeschlagen/);
  const links = findAll(rows[1], (n) => n.tag === 'a').map((a) => a.getAttribute('href'));
  assert.deepEqual(links, ['https://github.com/example-org/example-repo/pull/123', '#/ticket/SPEC-ab12']);
  assert.ok(findAll(rows[1], (n) => hasClass(n, 'ds-chip-ci-failing')).length === 1);
  assert.ok(findAll(rows[2], (n) => hasClass(n, 'ds-chip-ci-passing')).length === 1);
  const text = textOf(nodes);
  for (const heading of ['Offene Pull Requests', 'Kürzlich integriert', 'CI auf develop', 'Tests, letzte 7 Tage', 'Develop']) assert.ok(text.includes(heading), heading);
  assert.match(text, /Testläufe pro Stufe der letzten 7 Tage/);
  assert.ok(!findAll(nodes, (n) => n.tag === 'a').some((a) => /^#\/(dashboard|cockpit)/.test(a.getAttribute('href'))), 'the history is on the same tab, not a link away');
  for (const a of findAll(nodes, (n) => n.tag === 'a' && /^https:/.test(n.getAttribute('href') ?? ''))) assert.equal(a.getAttribute('rel'), 'noopener noreferrer');
});

test('Markup stays text', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const data = example().data;
  data.sections.pulls.items[0].title = hostile;
  data.sections.pulls.items[0].branch = '<b>x</b>';
  data.sections.merged.items[0].title = hostile;
  const nodes = deliveryNodes(state(data), NOW);
  assert.equal(findAll(nodes, (n) => n.tag === 'img' || n.tag === 'b').length, 0);
  assert.ok(textOf(nodes).includes(`#123 ${hostile}`));
});

test('One failing source does not fail the page', () => {
  const data = example().data;
  for (const name of ['pulls', 'merged', 'develop_ci']) data.sections[name] = { state: 'unavailable', error: 'gh_unavailable' };
  const nodes = deliveryNodes(state(data), NOW);
  const text = textOf(nodes);
  assert.equal((text.match(/`gh` ist nicht installiert oder nicht angemeldet/g) ?? []).length, 3, 'each GitHub section says so');
  assert.ok(find(nodes, (n) => n.attrs?.['aria-labelledby'] === 'delivery-tests'), 'the test trend still shows');
  assert.ok(find(nodes, (n) => n.attrs?.['aria-labelledby'] === 'delivery-sync'), 'and so does develop');
  assert.equal(findAll(nodes, (n) => n.tag === 'table').length, 1);
});

test('Nothing open and nothing merged are said in words', () => {
  const data = example().data;
  data.sections.pulls = { state: 'ok', total: 0, items: [] };
  data.sections.merged = { state: 'ok', items: [] };
  data.sections.develop_ci = { state: 'ok', ci: 'none', at: null, commit: null, runs: 0 };
  data.sections.tests = { state: 'ok', days: 7, runs: 0, failures: 0, stages: [], daily: [] };
  const text = textOf(deliveryNodes(state(data), NOW));
  assert.match(text, /Kein Pull Request ist gegen develop offen\./);
  assert.match(text, /Nichts integriert/);
  assert.match(text, /Kein Lauf auf develop gefunden\./);
  assert.match(text, /In den letzten 7 Tagen wurde kein Testlauf aufgezeichnet\./);
});

test('A stale answer says so, and no answer yet is said in words', () => {
  const stale = state(example().data);
  stale.reply.stale = true;
  assert.match(textOf(deliveryNodes(stale, NOW)), /Letzte Aktualisierung fehlgeschlagen; letzter gültiger Stand wird angezeigt/);
  assert.match(textOf(deliveryNodes({ reply: null, failure: null, loggedOut: false, loaded: false }, NOW)), /Auslieferung wird gelesen/);
  const failed = deliveryNodes({ reply: null, failure: 'The Console did not answer.', loggedOut: false, loaded: true }, NOW);
  assert.match(textOf(failed), /Auslieferung ist nicht verfügbar/);
  assert.match(textOf(failed), /nogg api delivery/);
});

test('The page has no control that changes anything', () => {
  const nodes = deliveryNodes(state(example().data), NOW);
  assert.equal(findAll(nodes, (n) => ['button', 'form', 'input', 'select', 'textarea'].includes(n.tag)).length, 0);
});

// ---- the feed and the server ----------------------------------------------------------------------

test('The page reads once a minute', async () => {
  assert.equal(DELIVERY_POLL_MS, 60_000);
  const time = manualClock(NOW);
  let reads = 0;
  const feed = createFeed({ read: async () => { reads++; return { body: { fetched_at: '2026-12-11T12:00:00Z', stale: false, error: null, data: example().data }, status: 200 }; }, intervalMs: DELIVERY_POLL_MS, isVisible: () => true, timers: time.timers });
  feed.subscribe(() => {});
  feed.start();
  await time.advance(1);
  await time.advance(59_000);
  assert.equal(reads, 1);
  await time.advance(2_000);
  assert.equal(reads, 2);
  feed.stop();
});

function fakeNogg(result) {
  const calls = [];
  return { calls, async call(verb) { calls.push(verb); return result; } };
}

test('Many browsers, one read', async () => {
  const time = manualClock(NOW);
  const nogg = fakeNogg({ pr_host: 'github.com', sections: {} });
  const source = createDeliverySource({ nogg, now: time.now, timers: time.timers });
  for (let second = 0; second < 60; second += 10) {
    await Promise.all([source.current(), source.current(), source.current()]);
    await time.advance(second === 50 ? 9_000 : 10_000);
  }
  assert.ok(nogg.calls.length <= 2, `${nogg.calls.length} reads`);
  assert.deepEqual([...new Set(nogg.calls)], ['delivery']);
  await time.advance(5 * 60_000 + 60_000);
  const settled = nogg.calls.length;
  await time.advance(10 * 60_000);
  assert.equal(nogg.calls.length, settled, 'with no browser the refresher idles');
  source.stop();
});

test('The attention read asks the delivery read first, and survives its failure', async () => {
  const order = [];
  const nogg = { async call(verb) { order.push(verb); return { items: [] }; } };
  const failing = { async current() { order.push('delivery-current'); throw new Error('boom'); } };
  const client = attentionClient(nogg, failing);
  assert.deepEqual(await client.call('attention'), { items: [] });
  assert.deepEqual(order, ['delivery-current', 'attention']);
  const time = manualClock(NOW);
  const real = fakeNogg({ items: [], total: 0, act: 0, watch: 0, sections: {} });
  const delivery = createDeliverySource({ nogg: real, now: time.now, timers: time.timers });
  const source = createAttentionSource({ nogg: attentionClient(real, delivery), now: time.now, timers: time.timers });
  await source.current();
  await source.current();
  assert.deepEqual(real.calls, ['delivery', 'attention'], 'one delivery read and one attention read for many requests');
  source.stop();
  delivery.stop();
});

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => { for (const fn of cleanups) await fn(); });

test('The delivery route answers through the shared read, and only reads are routed', async () => {
  const made = makeRoot({});
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => { await server.close(); made.remove(); });
  const get = (path, method = 'GET', headers = {}) => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}`, ...headers } });
  const first = await get('/api/v1/delivery');
  assert.equal(first.status, 200);
  const body = JSON.parse(first.body);
  assert.equal(body.error, null);
  assert.equal(body.data.pr_host, example().data.pr_host);
  await get('/api/v1/delivery');
  await get('/api/v1/delivery');
  assert.deepEqual(made.calls(), ['api delivery'], 'three requests, one process');
  const head = await get('/api/v1/delivery', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const refused = await get('/api/v1/delivery', method, { 'Content-Length': '0' });
    assert.ok([403, 404, 405].includes(refused.status), `${method} → ${refused.status}`);
  }
  assert.deepEqual(made.calls(), ['api delivery'], 'a write method starts no process');
});
