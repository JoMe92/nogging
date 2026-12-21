// TASK-CKP-003: the Cockpit's "Usage" sub-page. Small (pure): the route and submenu entry, the
// window bars, unknown and stale in words, the token tables, "No currency", markup as text, the
// feed's 60-second pace. Small with an injected clock and medium (real server, stub scripts/nogg):
// the shared read of `nogg api usage` and a route that only reads.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { parseRoute } from '../web/router.js';
import { createUsageFeed } from '../web/usage-feed.js';
import { harnessViews, tokenRows, tokenText, topBeadRows, untilText, USAGE_POLL_MS, windowView } from '../web/usage-model.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { createUsageSource } from '../server/tickets-source.js';
import { manualClock } from './helpers/clock.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

globalThis.fetch = () => { throw new Error('a pure test must not read'); };
globalThis.EventSource = class { constructor() { throw new Error('a pure test must not open a stream'); } };
const { usageNodes } = await import('../web/views/cockpit.js');
const { deliveryTabs } = await import('../web/views/delivery.js');

const NOW = Date.parse('2026-12-11T12:00:00Z');
const example = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'usage.json'), 'utf8'));
const state = (data, extra = {}) => ({ reply: { fetched_at: '2026-12-11T11:59:30Z', stale: false, error: null, data }, failure: null, loggedOut: false, loaded: true, ...extra });
const harness = (data, name) => data.quota.harnesses.find((h) => h.harness === name);

// ---- the route and the submenu ---------------------------------------------------------------

test('Verbrauch is a tab of Mehr › Lieferung & Verbrauch, and the tabs keep range and grouping', () => {
  assert.deepEqual(parseRoute('#/more/usage?range=90d&group=week'), { view: 'delivery', params: { page: 'usage', range: '90d', group: 'week' } });
  const links = findAll(deliveryTabs('usage', '90d', 'week'), (n) => n.tag === 'a');
  assert.deepEqual(links.map((n) => [textOf(n), n.getAttribute('href'), n.getAttribute('aria-current')]), [
    ['Lieferung', '#/more/delivery?range=90d&group=week', null], ['Verbrauch', '#/more/usage?range=90d&group=week', 'page'],
    ['Release', '#/more/release', null], ['Zustand', '#/more/health', null]]);
  for (const link of links) assert.doesNotMatch(link.getAttribute('href'), /^#\/(cockpit|dashboard)/, 'no tab links a former address');
  assert.equal(parseRoute('#/cockpit/usage/x').view, 'not-found');
});

// ---- the windows -----------------------------------------------------------------------------

test('A window is shown with its share, its reset and the age of the reading', () => {
  const data = example().data;
  const codex = harnessViews(data, NOW).find((h) => h.key === 'codex');
  const weekly = codex.windows.find((w) => w.key === 'weekly');
  assert.deepEqual([weekly.known, weekly.bar, weekly.usedText, weekly.resetText], [true, 62, '62 % genutzt', 'Wird zurückgesetzt in 3 Tagen']);
  assert.match(weekly.note, /Gelesen vor 3 min/);
  const nodes = usageNodes(state(data), NOW);
  const bars = findAll(nodes, (n) => n.tag === 'progress');
  assert.deepEqual(bars.map((n) => n.getAttribute('value')), ['12.5', '62'], 'a bar per known window and no other');
  assert.ok(bars.every((n) => n.getAttribute('max') === '100' && /% genutzt/.test(n.getAttribute('aria-label'))));
  assert.match(textOf(nodes), /Weekly62 % genutzt · Wird zurückgesetzt in 3 Tagen/);
  assert.ok(find(nodes, (n) => n.tag === 'time' && n.getAttribute('datetime')), 'the reset is a time element');
  assert.equal(untilText('2026-12-11T12:30:00Z', NOW), 'in 30 Min.');
  assert.equal(untilText('2026-12-11T14:10:00Z', NOW), 'in 2 Std. 10 min');
  assert.equal(untilText('2026-12-11T11:00:00Z', NOW), 'jetzt');
});

test('Unknown is not zero', () => {
  const data = example().data;
  const claude = harnessViews(data, NOW).find((h) => h.key === 'claude');
  for (const window of claude.windows) {
    assert.deepEqual([window.known, window.bar, window.usedText], [false, null, 'Unbekannt']);
    assert.match(window.note, /Unbekannt: missing usage source/);
    assert.match(window.hint, /install-statusline/);
  }
  const text = textOf(usageNodes(state(data), NOW));
  assert.match(text, /Claude/);
  assert.match(text, /opt in with nogg usage install-statusline/);
  assert.doesNotMatch(text, /\b0 % genutzt/, 'no window reads as zero');
  // A window that claims a share but is not known never gets a bar.
  assert.equal(windowView({ state: 'stale', used_percent: 40, observed_at: '2026-12-11T09:00:00Z' }, NOW).bar, null);
  assert.equal(windowView({ state: 'unknown', used_percent: 0 }, NOW).bar, null);
  assert.equal(windowView({ state: 'known', used_percent: null }, NOW).known, false);
});

test('Pi is not sampled from the page: a stale or missing reading names its command', () => {
  const data = example().data;
  const views = harnessViews(data, NOW);
  const pi = views.find((h) => h.key === 'pi');
  assert.equal(pi.state, 'stale');
  assert.match(pi.windows[0].note, /^Veraltet: zuletzt vor 3 h gelesen, daher wird kein Anteil angezeigt/);
  assert.equal(pi.command, 'nogg usage --agent pi');
  const agy = views.find((h) => h.key === 'antigravity');
  assert.deepEqual([agy.state, agy.stateText, agy.command], ['not_sampled', 'Noch nicht erfasst', 'nogg usage --agent antigravity']);
  const nodes = usageNodes(state(data), NOW);
  const commands = findAll(nodes, (n) => n.tag === 'code').map(textOf);
  assert.ok(commands.includes('nogg usage --agent pi') && commands.includes('nogg usage --agent antigravity'));
  assert.match(textOf(nodes), /Die Console erfasst nichts/);
  // The page offers nothing to press: it is read-only.
  assert.equal(findAll(nodes, (n) => n.tag === 'button' || n.tag === 'form' || n.tag === 'input').length, 0);
});

test('A harness that could not be read is said, and the others still show', () => {
  const data = example().data;
  harness(data, 'codex').state = 'unavailable';
  harness(data, 'codex').windows = [];
  const text = textOf(usageNodes(state(data), NOW));
  assert.match(text, /Nicht lesbar/);
  assert.match(text, /Claude/);
});

// ---- the tokens ------------------------------------------------------------------------------

test('Tokens are tables per runtime and model, and the top Beads link to their tickets', () => {
  const data = example().data;
  const rows = tokenRows(data.tokens.week);
  assert.deepEqual(rows.map((r) => [r.runtime, r.model, r.total]), [
    ['claude', null, '10,000'], ['claude', 'claude-sonnet-5-5', '10,000'], ['codex', null, '1,100+'], ['codex', 'gpt-5', '1,100+']]);
  assert.equal(tokenText(1234567), '1,234,567');
  assert.equal(tokenText(-1), '0');
  assert.equal(tokenText('12'), '0');
  const beads = topBeadRows(data);
  assert.deepEqual(beads.map((b) => [b.bead, b.href, b.total, b.runtimes]), [
    ['SPEC-ab12', '#/ticket/SPEC-ab12', '6,400', 'claude'], ['SPEC-cd34', '#/ticket/SPEC-cd34', '1,100+', 'claude, codex']]);
  const nodes = usageNodes(state(data), NOW);
  assert.equal(findAll(nodes, (n) => n.tag === 'table').length, 3, 'today, 7 days, top Beads');
  assert.deepEqual(findAll(nodes, (n) => n.tag === 'a').map((n) => n.getAttribute('href')),
    ['#/ticket/SPEC-ab12', '#/ticket/SPEC-cd34']);
  assert.match(textOf(nodes), /ein Plus bedeutet mindestens diesen Wert/);
  assert.match(textOf(nodes), /docs\/usage-limits\.md und docs\/token-usage\.md/);
});

test('An empty window and an unreadable store are said in words', () => {
  const data = example().data;
  data.tokens.today = { ...data.tokens.today, runtimes: [] };
  data.tokens.top_beads = [];
  const text = textOf(usageNodes(state(data), NOW));
  assert.match(text, /Keine Tokens gezählt/);
  assert.match(text, /Kein Bead angegeben/);
  assert.match(textOf(usageNodes(state({ ...example().data, tokens: { state: 'unavailable', error: 'store_absent' } }), NOW)), /Auf diesem Host gibt es noch keinen Token-Speicher/);
  const failed = textOf(usageNodes(state({ ...example().data, tokens: { state: 'unavailable', error: 'source_error' } }), NOW));
  assert.match(failed, /Token-Speicher konnte gerade nicht gelesen werden/);
  assert.match(failed, /Kontingentfenster/, 'the quota panel still shows');
});

test('No currency', () => {
  const nodes = usageNodes(state(example().data), NOW);
  const text = textOf(nodes);
  assert.doesNotMatch(text, /[$€£¥]|\b(?:usd|eur|dollars?|euros?|price|cost|currency|billed)\b/i);
  assert.match(text, /tokens/i);
});

// ---- text, not markup ------------------------------------------------------------------------

test('Markup stays text and a hostile Bead id leaves no link', () => {
  const data = example().data;
  data.tokens.week.runtimes[0].models[0].model = '<img src=x onerror=alert(1)>';
  data.tokens.top_beads[0].bead = '"><script>alert(1)</script>';
  harness(data, 'claude').windows[0].reason = '<b>bold</b>';
  const nodes = usageNodes(state(data), NOW);
  assert.equal(findAll(nodes, (n) => ['img', 'script', 'b'].includes(n.tag)).length, 0);
  assert.match(textOf(nodes), /<img src=x onerror=alert\(1\)>/);
  assert.deepEqual(findAll(nodes, (n) => n.tag === 'a').map((n) => n.getAttribute('href')),
    ['#/ticket/SPEC-cd34']);
  assert.equal(topBeadRows(data)[0].href, null);
});

// ---- states and the feed ---------------------------------------------------------------------

test('A stale answer says so, and no answer yet is said in words', () => {
  const stale = state(example().data);
  stale.reply.stale = true;
  assert.match(textOf(usageNodes(stale, NOW)), /Letzte Aktualisierung fehlgeschlagen; letzter gültiger Stand wird angezeigt/);
  assert.match(textOf(usageNodes({ reply: null, failure: null, loggedOut: false, loaded: false }, NOW)), /Nutzung wird gelesen/);
  const failed = usageNodes({ reply: null, failure: 'The Console did not answer.', loggedOut: false, loaded: true }, NOW);
  assert.match(textOf(failed), /Nutzung ist nicht verfügbar/);
  assert.match(textOf(failed), /nogg api usage/);
});

test('The page reads once a minute and keeps the last answer on a failure', async () => {
  assert.equal(USAGE_POLL_MS, 60_000);
  const time = manualClock(NOW);
  const results = [{ body: { data: example().data, stale: false, error: null }, status: 200 }, { failure: 'The Console did not answer.', status: 0 }];
  let reads = 0;
  const feed = createUsageFeed({ read: async () => results[Math.min(reads++, 1)], isVisible: () => true, timers: time.timers });
  feed.start();
  await time.advance(1);
  assert.equal(reads, 1);
  await time.advance(59_000);
  assert.equal(reads, 1, 'nothing before the minute is out');
  await time.advance(2_000);
  assert.equal(reads, 2);
  assert.ok(feed.state().reply.data, 'a failed read keeps the last good answer');
  assert.equal(feed.state().failure, 'The Console did not answer.');
  feed.stop();
  assert.equal(time.pending(), 0);
});

// ---- the server's shared read ----------------------------------------------------------------

test('Browsers share one read of nogg api usage a minute', async () => {
  const time = manualClock(NOW);
  const calls = [];
  const nogg = { async call(verb) { calls.push(verb); return example().data; } };
  const source = createUsageSource({ nogg, now: time.now, timers: time.timers });
  for (let second = 0; second < 60; second += 10) {
    await Promise.all([source.current(), source.current(), source.current()]);
    await time.advance(second === 50 ? 9_000 : 10_000);
  }
  assert.ok(calls.length <= 2, `${calls.length} reads`);
  assert.deepEqual([...new Set(calls)], ['usage']);
  await time.advance(10 * 60_000);
  const settled = calls.length;
  await time.advance(10 * 60_000);
  assert.equal(calls.length, settled, 'with no browser the refresher idles');
  source.stop();
});

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => { for (const fn of cleanups) await fn(); });

test('The usage route answers through the shared read and only reads', async () => {
  const made = makeRoot({});
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => { await server.close(); made.remove(); });
  const get = (path, method = 'GET', headers = {}) => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}`, ...headers } });
  const first = await get('/api/v1/usage');
  assert.equal(first.status, 200);
  const body = JSON.parse(first.body);
  assert.equal(body.error, null);
  assert.equal(body.data.quota.harnesses.length, 4);
  await get('/api/v1/usage');
  await get('/api/v1/usage');
  assert.deepEqual(made.calls(), ['api usage'], 'three requests, one process');
  const head = await get('/api/v1/usage', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const refused = await get('/api/v1/usage', method, { 'Content-Length': '0' });
    assert.ok([403, 404, 405].includes(refused.status), `${method} → ${refused.status}`);
  }
  assert.deepEqual(made.calls(), ['api usage'], 'a write method starts no process');
});

test('The Usage page has no write', () => {
  const view = readFileSync(join(CONSOLE_DIR, 'web', 'views', 'cockpit.js'), 'utf8');
  assert.doesNotMatch(view, /method:\s*['"](?:POST|PUT|PATCH|DELETE)/);
  assert.ok(hasClass(find(usageNodes(state(example().data), NOW), (n) => hasClass(n, 'ds-panel')), 'ds-panel'));
});

// ---- TASK-NCW-005: whose limits these are, and what an unavailable provider says ----

test('The page says the limits are the account\'s and an unavailable provider is explained', () => {
  const data = example().data;
  const nodes = usageNodes(state(data), NOW);
  assert.match(textOf(nodes), /Anbieterkontingente gehören zum Konto/);
  const row = find(nodes, (n) => n.getAttribute('role') === 'status');
  assert.match(textOf(row), /Aktualisiert vor 30 s/);
  assert.match(textOf(row), /Erneuter Abruf alle 60 s/);
  for (const [harnessState, words] of [['unavailable', /Messwert konnte nicht erfasst werden/], ['not_sampled', /noch keinen lokalen Messwert/], ['unknown', /verfügbar ist, ist unbekannt/]]) {
    const views = harnessViews({ quota: { harnesses: [{ harness: 'claude', label: 'Claude', state: harnessState, windows: [] }] } }, NOW);
    assert.match(views[0].summary, words, harnessState);
  }
  const stale = usageNodes({ ...state(data), failure: 'the Console did not answer' }, NOW);
  assert.match(find(stale, (n) => n.getAttribute('role') === 'status').className, /ds-status-row-stale/);
  assert.match(textOf(stale), /Letzte Aktualisierung fehlgeschlagen; letzter gültiger Stand wird angezeigt/);
});

// ---- TASK-CS2-015: Verbrauch has no manual refresh; a failed read keeps "Erneut versuchen" ----

test('The Verbrauch tab has no refresh control or note, and a failed read offers a retry', async () => {
  const { getView } = await import('../web/router.js');
  const { FakeNode } = await import('./helpers/fake-dom.js');
  const view = getView('delivery');
  const oldFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (path) => { calls.push(String(path)); return { ok: false, status: 500, json: async () => ({ error: { message: 'kaputt' } }) }; };
  const container = new FakeNode('main');
  try {
    view.render(container, { page: 'usage' });
    for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r));
    const buttons = findAll(container, (n) => n.tag === 'button').map(textOf);
    assert.ok(!buttons.some((label) => /Jetzt aktualisieren/.test(label)), 'no manual refresh');
    assert.doesNotMatch(textOf(container), /Aktualisieren liest die lokalen Dateien/);
    assert.ok(calls.some((p) => p.includes('/api/v1/usage')), 'the polled feed still reads');
    const retry = find(container, (n) => n.tag === 'button' && /Erneut versuchen/.test(textOf(n)));
    assert.ok(retry, 'a failed read keeps the retry');
  } finally {
    view.leave();
    globalThis.fetch = oldFetch;
  }
});
