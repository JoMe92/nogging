// TASK-CKP-005: the Cockpit's "Discoveries" page. Small (pure): the routing, the model, the filters,
// the page's nodes and its feed's pace. Medium (real server, fixed login, stub scripts/nogg): the
// read route answers GET and HEAD only and starts one process for many requests. The verb itself
// is tested in scripts/lib/console_api_discoveries_test.py.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { COCKPIT_PAGES, parseRoute } from '../web/router.js';
import {
  DEFAULT_FILTERS, NO_CHANGE, discoveryRows, filterOptions, groupCounts, pruneFilters, summaryText, ticketHref, unavailableText,
} from '../web/discoveries-model.js';
import { createDiscoveriesFeed } from '../web/discoveries-feed.js';
import { createDiscoveriesSource } from '../server/tickets-source.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { manualClock } from './helpers/clock.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

globalThis.fetch = () => { throw new Error('a pure test must not read'); };
globalThis.EventSource = class { constructor() { throw new Error('a pure test must not open a stream'); } };
const { cockpitMenu } = await import('../web/views/cockpit.js');
const { discoveriesNodes } = await import('../web/views/cockpit-discoveries.js');

const NOW = Date.parse('2026-12-11T12:00:00Z');
const example = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'discoveries.json'), 'utf8'));
const item = (fields) => ({
  id: 'SPEC-a', title: 'A discovery', status: 'open', group: 'open', change: 'board-filters', since: '2026-12-11T09:00:00Z',
  note: 'the latest note', note_cut: false, target: { kind: 'console', href: '#/ticket/SPEC-a' }, ...fields,
});
const counts = (items) => ({ blocked: items.filter((i) => i.group === 'blocked').length, open: items.filter((i) => i.group === 'open').length, closed: items.filter((i) => i.group === 'closed').length });
const data = (items) => ({ items, total: items.length, counts: counts(items), sections: { discoveries: { state: 'ok' } } });
const state = (body, extra = {}) => ({ reply: { fetched_at: '2026-12-11T11:59:30Z', stale: false, error: null, data: body }, failure: null, loggedOut: false, loaded: true, ...extra });
const page = (body, filters = DEFAULT_FILTERS, onFilter = () => {}) => discoveriesNodes(state(body), NOW, filters, onFilter);

// ---- routing --------------------------------------------------------------------------------

test('The Discoveries page is a landed sub-page of the submenu', () => {
  assert.deepEqual(parseRoute('#/cockpit/discoveries'), { view: 'cockpit', params: { page: 'discoveries' } });
  assert.ok(COCKPIT_PAGES.some((entry) => entry.page === 'discoveries' && entry.href === '#/cockpit/discoveries'));
  const links = findAll(cockpitMenu('discoveries'), (n) => n.tag === 'a');
  const current = links.filter((link) => link.getAttribute('aria-current') === 'page');
  assert.deepEqual(current.map(textOf), ['Erkenntnisse']);
  for (const hash of ['#/cockpit/discoveries/x', '#/cockpit/Discoveries']) assert.equal(parseRoute(hash).view, 'not-found', hash);
});

// ---- the model ------------------------------------------------------------------------------

test('Blocking discoveries come first, as the verb gave them, with the counts', () => {
  const items = [item({ id: 'SPEC-b1', group: 'blocked', status: 'blocked' }), item({ id: 'SPEC-b2', group: 'blocked', status: 'blocked' }),
    ...['c1', 'c2', 'c3', 'c4', 'c5'].map((n) => item({ id: `SPEC-${n}`, group: 'closed', status: 'closed' }))];
  const rows = discoveryRows(data(items), NOW);
  assert.deepEqual(rows.map((r) => r.id).slice(0, 2), ['SPEC-b1', 'SPEC-b2']);
  assert.deepEqual(rows.map((r) => r.groupText).slice(0, 3), ['Blockierend', 'Blockierend', 'Geschlossen, Prüfung ausstehend']);
  assert.deepEqual(groupCounts(data(items)), { blocked: 2, open: 0, closed: 5 });
  assert.match(summaryText(data(items)), /7 Erkenntnisse warten auf die nächste Planungssitzung: 2 blockierend, 0 offen, 5 geschlossen und Prüfung ausstehend\./);
});

test('The page says how many wait, or that none do', () => {
  assert.equal(summaryText(data([])), 'Keine Erkenntnis wartet auf die nächste Planungssitzung.');
  assert.match(summaryText(data([item({})])), /^1 Erkenntnis wartet auf die nächste Planungssitzung/);
  const cut = { ...data([item({})]), total: 230 };
  assert.match(summaryText(cut), /Die ersten 1 werden angezeigt\./);
  assert.match(unavailableText({ sections: { discoveries: { state: 'unavailable', error: 'beads_unavailable' } } }), /Erkenntnisse konnten nicht gelesen werden/);
  assert.equal(unavailableText(data([])), '');
  const nodes = page(data([]));
  assert.match(textOf(nodes), /Nichts wartet/);
  assert.equal(findAll(nodes, (n) => n.tag === 'table').length, 0);
});

test('The filters narrow by group and by change', () => {
  const body = data([item({ id: 'SPEC-1', group: 'blocked', change: 'a-change' }), item({ id: 'SPEC-2', group: 'open', change: 'a-change' }),
    item({ id: 'SPEC-3', group: 'open', change: 'b-change' }), item({ id: 'SPEC-4', group: 'closed', change: null })]);
  const ids = (filters) => discoveryRows(body, NOW, filters).map((r) => r.id);
  assert.deepEqual(ids({ group: '', change: '' }), ['SPEC-1', 'SPEC-2', 'SPEC-3', 'SPEC-4']);
  assert.deepEqual(ids({ group: 'open', change: '' }), ['SPEC-2', 'SPEC-3']);
  assert.deepEqual(ids({ group: '', change: 'a-change' }), ['SPEC-1', 'SPEC-2']);
  assert.deepEqual(ids({ group: 'open', change: 'a-change' }), ['SPEC-2']);
  assert.deepEqual(ids({ group: '', change: NO_CHANGE }), ['SPEC-4']);
  assert.deepEqual(filterOptions(body).changes, ['a-change', 'b-change']);
  assert.equal(filterOptions(body).hasUnassigned, true);
  // A filter for something the answer no longer lists is dropped.
  assert.deepEqual(pruneFilters({ group: 'nope', change: 'gone' }, body), { group: '', change: '' });
  assert.deepEqual(pruneFilters({ group: 'open', change: 'b-change' }, body), { group: 'open', change: 'b-change' });
  assert.deepEqual(pruneFilters({ group: '', change: NO_CHANGE }, data([item({})])), { group: '', change: '' });
});

test('The page filters through its two selects and says when nothing matches', () => {
  const body = data([item({ id: 'SPEC-1', group: 'blocked', change: 'a-change' }), item({ id: 'SPEC-2', group: 'open', change: 'b-change' })]);
  const changes = [];
  const nodes = page(body, DEFAULT_FILTERS, (next) => changes.push(next));
  const selects = findAll(nodes, (n) => n.tag === 'select');
  assert.deepEqual(selects.map((s) => s.getAttribute('name')), ['group', 'change']);
  assert.equal(findAll(nodes, (n) => n.tag === 'tr').length, 1 + 2);
  const group = selects[0];
  group.value = 'blocked';
  group.listeners.change[0]();
  assert.deepEqual(changes, [{ group: 'blocked', change: '' }]);
  const narrowed = page(body, { group: 'blocked', change: 'b-change' });
  assert.match(textOf(narrowed), /Keine aufgeführte Erkenntnis passt zu diesen Filtern\./);
  assert.equal(findAll(narrowed, (n) => n.tag === 'table').length, 0);
});

test('A row has the Bead as a ticket link, the change, the age and the note as text', () => {
  const body = data([item({ id: 'SPEC-x1', title: '<img src=x onerror=alert(1)>', note: '<b>bold</b>\nsecond line', note_cut: true, since: '2026-12-11T09:00:00Z' })]);
  const nodes = page(body);
  const link = find(nodes, (n) => n.tag === 'a');
  assert.equal(link.getAttribute('href'), '#/ticket/SPEC-x1');
  assert.equal(textOf(link), 'SPEC-x1');
  const text = textOf(nodes);
  assert.match(text, /<img src=x onerror=alert\(1\)>/);
  assert.match(text, /…<b>bold<\/b>\nsecond line/, 'a cut note is marked, and stays text');
  assert.match(text, /board-filters/);
  assert.match(text, /vor 3 h/);
  assert.equal(findAll(nodes, (n) => ['img', 'b', 'script'].includes(n.tag)).length, 0);
  assert.equal(ticketHref('SPEC-x1'), '#/ticket/SPEC-x1');
  for (const id of ['', '../x', 'a/b', '<x>', 'javascript:alert(1)', 7, null]) assert.equal(ticketHref(id), null, String(id));
  const unlinked = page(data([item({ id: '<x>' })]));
  assert.equal(findAll(unlinked, (n) => n.tag === 'a').length, 0);
});

test('Nothing is acknowledged from the Console', () => {
  const nodes = page(data([item({ group: 'blocked', status: 'blocked' }), item({ id: 'SPEC-2', group: 'closed', status: 'closed' })]));
  assert.equal(findAll(nodes, (n) => ['button', 'textarea'].includes(n.tag)).length, 0, 'no button');
  assert.equal(findAll(nodes, (n) => n.tag === 'input').length, 0, 'no input');
  assert.deepEqual(findAll(nodes, (n) => n.tag === 'form').map((n) => n.getAttribute('aria-label')), ['Erkenntnisfilter']);
  assert.equal(findAll(nodes, (n) => n.tag === 'form' && n.getAttribute('method') !== null).length, 0, 'the filters submit nothing');
  const words = textOf(nodes);
  assert.doesNotMatch(words, /\b(Acknowledge|Close|Edit|Dismiss|Resolve)\b/);
  assert.match(words, /\/discovery-review/, 'triage is named, not offered');
});

test('A failed or missing read is said in words, an unreadable source is not "0 wait"', () => {
  assert.match(textOf(discoveriesNodes({ reply: null, failure: null, loggedOut: false, loaded: false }, NOW)), /Erkenntnisse werden gelesen/);
  const failed = discoveriesNodes({ reply: null, failure: 'The Console did not answer.', loggedOut: false, loaded: true }, NOW);
  assert.match(textOf(failed), /Erkenntnisse sind nicht verfügbar/);
  assert.match(textOf(failed), /nogg api discoveries/);
  const unavailable = { items: [], total: 0, counts: { blocked: 0, open: 0, closed: 0 }, sections: { discoveries: { state: 'unavailable', error: 'beads_unavailable' } } };
  const nodes = page(unavailable);
  assert.match(textOf(nodes), /Erkenntnisse konnten nicht gelesen werden/);
  assert.doesNotMatch(textOf(nodes), /Keine Erkenntnis wartet|Nichts wartet/);
  const stale = state(data([item({})]));
  stale.reply.stale = true;
  assert.match(textOf(discoveriesNodes(stale, NOW)), /Die letzte Aktualisierung ist fehlgeschlagen/);
});

test('The published example renders', () => {
  const nodes = page(example().data);
  assert.equal(findAll(nodes, (n) => n.tag === 'tr').length, 1 + example().data.items.length);
  assert.ok(find(nodes, (n) => hasClass(n, 'ds-panel')));
  assert.match(textOf(nodes), /3 Erkenntnisse warten auf die nächste Planungssitzung: 1 blockierend, 1 offen, 1 geschlossen und Prüfung ausstehend\./);
});

// ---- the page's own reads ---------------------------------------------------------------------

test('The page reads once a minute and keeps the last answer', async () => {
  const time = manualClock(NOW);
  let reads = 0;
  const feed = createDiscoveriesFeed({
    read: async () => (reads++ === 1 ? { failure: 'The Console did not answer.', status: 0 } : { body: { fetched_at: '2026-12-11T12:00:00Z', stale: false, error: null, data: data([item({})]) }, status: 200 }),
    isVisible: () => true, timers: time.timers,
  });
  feed.start();
  await time.advance(1);
  assert.equal(reads, 1);
  await time.advance(30_000);
  assert.equal(reads, 1, 'not before a minute has passed');
  await time.advance(30_000);
  assert.equal(reads, 2);
  assert.equal(feed.state().reply.data.total, 1, 'a failed read keeps the last good answer');
  assert.equal(feed.state().failure, 'The Console did not answer.');
  feed.stop();
});

// ---- the server side ---------------------------------------------------------------------------

test('Browsers share one read of nogg api discoveries a minute', async () => {
  const time = manualClock(NOW);
  const calls = [];
  const nogg = { async call(verb) { calls.push(verb); return data([]); } };
  const source = createDiscoveriesSource({ nogg, now: time.now, timers: time.timers });
  for (let second = 0; second < 60; second += 10) {
    await Promise.all([source.current(), source.current(), source.current()]);
    await time.advance(second === 50 ? 9_000 : 10_000);
  }
  assert.ok(calls.length <= 1, `${calls.length} reads in the first minute`);
  assert.deepEqual([...new Set(calls)], ['discoveries']);
  await time.advance(5 * 60_000 + 60_000);
  const settled = calls.length;
  await time.advance(10 * 60_000);
  assert.equal(calls.length, settled, 'with no browser the refresher idles');
  source.stop();
});

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => { for (const fn of cleanups) await fn(); });

test('The discoveries route answers the verb through the shared read, and only reads are routed', async () => {
  const made = makeRoot({});
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => { await server.close(); made.remove(); });
  const get = (path, method = 'GET', headers = {}) => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}`, ...headers } });
  const first = await get('/api/v1/discoveries');
  assert.equal(first.status, 200);
  const body = JSON.parse(first.body);
  assert.equal(body.error, null);
  assert.equal(body.data.total, example().data.total);
  await get('/api/v1/discoveries');
  await get('/api/v1/discoveries');
  assert.deepEqual(made.calls(), ['api discoveries'], 'three requests, one process');
  const head = await get('/api/v1/discoveries', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const refused = await get('/api/v1/discoveries', method, { 'Content-Length': '0' });
    assert.ok([403, 404, 405].includes(refused.status), `${method} → ${refused.status}`);
  }
  assert.deepEqual(made.calls(), ['api discoveries'], 'a write method starts no process');
});
