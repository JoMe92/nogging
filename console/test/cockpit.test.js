// TASK-CKP-001: the Cockpit's browser side. Small (pure): the routing table, the navigation count,
// the "Needs you" model and view, and the shared feed. The server side is in cockpit-server.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { SECTIONS, COCKPIT_PAGES, getView, isCurrentNav, parseRoute } from '../web/router.js';
import { actCount, attentionRows, countLabel, countText, safeHref, summaryText, unavailableText } from '../web/cockpit-model.js';
import { createAttentionFeed } from '../web/attention-feed.js';
import { manualClock } from './helpers/clock.js';
import { REPO_DIR } from './helpers/root.js';

globalThis.fetch = () => { throw new Error('a pure test must not read'); };
globalThis.EventSource = class { constructor() { throw new Error('a pure test must not open a stream'); } };
const { needsYouNodes, cockpitMenu } = await import('../web/views/cockpit.js');
await import('../web/views/agents.js');

const NOW = Date.parse('2026-12-11T12:00:00Z');
const example = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'attention.json'), 'utf8'));
const item = (fields) => ({ kind: 'bead-blocked', level: 'watch', ref: 'SPEC-a', since: '2026-12-11T09:00:00Z', title: 'SPEC-a: blocked', detail: null,
  target: { kind: 'console', href: '#/ticket/SPEC-a' }, ...fields });
const state = (data, extra = {}) => ({ reply: { fetched_at: '2026-12-11T11:59:30Z', stale: false, error: null, data }, failure: null, loggedOut: false, loaded: true, ...extra });

// ---- routing and navigation ----------------------------------------------------------------

test('The start page is the Cockpit', () => {
  for (const hash of ['', '#', '#/', '#/cockpit']) assert.deepEqual(parseRoute(hash), { view: 'cockpit', params: { page: 'today' } }, hash);
  const marked = SECTIONS.filter((entry) => isCurrentNav(entry, parseRoute('#/')));
  assert.deepEqual(marked.map((entry) => entry.id), ['overview']);
  assert.deepEqual(SECTIONS.map((entry) => entry.id), ['overview', 'planner', 'features', 'queue', 'agents', 'delivery', 'settings']);
  assert.ok(getView('cockpit'), 'the Cockpit view is registered');
});

test('Both addresses open Agents', () => {
  for (const hash of ['#/overview', '#/agents']) {
    assert.deepEqual(parseRoute(hash), { view: 'agents', params: {} }, hash);
    assert.deepEqual(SECTIONS.filter((entry) => isCurrentNav(entry, parseRoute(hash))).map((entry) => entry.id), ['agents'], hash);
  }
  const agents = getView('agents');
  assert.equal(agents.title, 'Agents');
  assert.equal(typeof agents.render, 'function');
  assert.equal(getView('overview'), undefined, 'the old view name is gone; only the address stays');
});

test('An unknown sub-page is not found', () => {
  for (const hash of ['#/cockpit/unknown', '#/cockpit/today', '#/cockpit/stats', '#/cockpit/nothing', '#/cockpit/', '#/cockpit/a/b', '#/cockpit/%3Cimg%3E', '#/cockpit/..']) {
    assert.equal(parseRoute(hash).view, 'not-found', hash);
  }
});

test('The submenu lists only the landed sub-pages and marks the open one', () => {
  assert.deepEqual(COCKPIT_PAGES.map((entry) => entry.label), ['Today', 'Delivery', 'Discoveries', 'Usage', 'Release']);
  const menu = cockpitMenu('today');
  const links = findAll(menu, (n) => n.tag === 'a');
  assert.deepEqual(links.map(textOf), ['Today', 'Delivery', 'Discoveries', 'Usage', 'Release']);
  assert.deepEqual(links.map((link) => link.getAttribute('href')), ['#/cockpit', '#/cockpit/delivery', '#/cockpit/discoveries', '#/cockpit/usage', '#/cockpit/release']);
  assert.deepEqual(links.map((link) => link.getAttribute('aria-current')), ['page', null, null, null, null]);
  assert.ok(hasClass(menu, 'ds-tabs'), 'it is the shared submenu component');
  for (const entry of COCKPIT_PAGES) assert.equal(parseRoute(entry.href).view, 'cockpit', entry.href);
});

test('The navigation counts what needs the Product Owner', () => {
  const data = { items: [], total: 5, act: 3, watch: 2 };
  assert.equal(actCount({ data }), 3);
  assert.equal(countText(3), '3');
  assert.match(countLabel(3), /^3 items need you$/);
  assert.equal(countLabel(1), '1 item needs you');
  assert.equal(countText(250), '99+');
  for (const reply of [null, {}, { data: null }, { data: { act: 0 } }, { data: { act: -2 } }, { data: { act: '3' } }, { data: { act: 1.5 } }]) {
    assert.equal(actCount(reply), 0, JSON.stringify(reply));
  }
  assert.equal(countText(0), '', 'the count is hidden at zero');
  assert.equal(countLabel(0), '');
});

// ---- the "Needs you" list -------------------------------------------------------------------

test('Act items are listed with level, title, age and a link', () => {
  const data = { items: [item({ kind: 'plan-awaits-release', level: 'act', ref: 'SPEC-t', title: 'SPEC-t: plan waits for release', since: '2026-12-11T09:00:00Z' }), item({})],
    total: 2, act: 1, watch: 1, sections: {} };
  const rows = attentionRows(data, NOW);
  assert.deepEqual(rows.map((r) => [r.levelText, r.title, r.ageText, r.href]), [
    ['Act now', 'SPEC-t: plan waits for release', '3 h ago', '#/ticket/SPEC-a'],
    ['Watch', 'SPEC-a: blocked', '3 h ago', '#/ticket/SPEC-a'],
  ]);
  const nodes = needsYouNodes(state(data), NOW);
  const links = findAll(nodes, (n) => n.tag === 'a');
  assert.equal(links.length, 2);
  assert.ok(findAll(nodes, (n) => hasClass(n, 'ds-chip')).some((n) => textOf(n) === 'Act now'), 'the level is a chip with its text');
  assert.ok(findAll(nodes, (n) => hasClass(n, 'ds-table')).length === 1, 'the shared table');
  assert.match(textOf(nodes), /2 items wait for the Product Owner: 1 to act on now, 1 to watch\./);
});

test('Nothing waits', () => {
  const nodes = needsYouNodes(state({ items: [], total: 0, act: 0, watch: 0, sections: {} }), NOW);
  assert.match(textOf(nodes), /Nothing waits for the Product Owner right now\./);
  assert.equal(findAll(nodes, (n) => n.tag === 'table').length, 0);
  assert.equal(summaryText({ items: [], total: 0 }), 'Nothing waits for the Product Owner right now.');
});

test('A cut list says how many are shown, and an unreadable source is named', () => {
  const data = { items: [item({})], total: 140, act: 30, watch: 110, sections: { acceptance: { state: 'unavailable', error: 'source_error' }, sync: { state: 'ok' } } };
  assert.match(summaryText(data), /140 items wait/);
  assert.match(summaryText(data), /Showing the first 1\./);
  assert.match(unavailableText(data), /Could not read acceptance reports/);
  assert.equal(unavailableText({ sections: { sync: { state: 'ok' } } }), '');
  assert.match(textOf(needsYouNodes(state(data), NOW)), /Could not read acceptance reports/);
});

test('A stale list says so, and no answer yet is said in words', () => {
  const stale = state({ items: [item({})], total: 1, act: 0, watch: 1, sections: {} });
  stale.reply.stale = true;
  assert.match(textOf(needsYouNodes(stale, NOW)), /the last refresh failed; showing the last good list/);
  assert.match(textOf(needsYouNodes({ reply: null, failure: null, loggedOut: false, loaded: false }, NOW)), /Reading what needs you/);
  const failed = needsYouNodes({ reply: null, failure: 'The Console did not answer.', loggedOut: false, loaded: true }, NOW);
  assert.match(textOf(failed), /The list is not available/);
  assert.match(textOf(failed), /nogg api attention/);
});

test('Markup stays text and a link leaves nothing but a Console page', () => {
  const nodes = needsYouNodes(state({ items: [item({ title: '<img src=x onerror=alert(1)>', detail: '<b>bold</b>' })], total: 1, act: 0, watch: 1, sections: {} }), NOW);
  assert.equal(findAll(nodes, (n) => n.tag === 'img' || n.tag === 'b').length, 0);
  assert.match(textOf(nodes), /<img src=x onerror=alert\(1\)>/);
  for (const target of [null, 'x', { kind: 'console', href: 'https://example.org/x' }, { kind: 'console', href: '//example.org' }, { kind: 'console', href: 'javascript:alert(1)' },
    { kind: 'console', href: '#/login' }, { kind: 'console', href: '#/nowhere' }, { kind: 'console', href: '#/ticket/<x>' }, { kind: 'pull_request', href: '#/board' }]) {
    assert.equal(safeHref(target), null, JSON.stringify(target));
  }
  for (const href of ['#/cockpit', '#/ticket/SPEC-a', '#/session/sf-lead-a', '#/roadmap', '#/board']) assert.equal(safeHref({ kind: 'console', href }), href);
  const unlinked = needsYouNodes(state({ items: [item({ target: { kind: 'console', href: 'https://example.org' } })], total: 1, act: 0, watch: 1, sections: {} }), NOW);
  assert.equal(findAll(unlinked, (n) => n.tag === 'a').length, 0);
});

test('The published example renders', () => {
  const nodes = needsYouNodes(state(example().data), NOW);
  assert.equal(findAll(nodes, (n) => n.tag === 'tr').length, 1 + example().data.items.length);
  assert.ok(find(nodes, (n) => hasClass(n, 'ds-panel')));
});

// ---- the shared feed -------------------------------------------------------------------------

const answer = (act) => ({ body: { fetched_at: '2026-12-11T12:00:00Z', stale: false, error: null, data: { items: [], total: act, act, watch: 0, sections: {} } }, status: 200 });

test('The page shares one read per interval, keeps the last answer on a failure and stops at a login', async () => {
  const time = manualClock(NOW);
  const results = [answer(2), { failure: 'The Console did not answer.', status: 0 }, answer(4), { failure: 'Your login has ended.', status: 401 }, answer(1)];
  let reads = 0;
  const feed = createAttentionFeed({ read: async () => results[reads++], intervalMs: 30_000, isVisible: () => true, timers: time.timers });
  const seenA = [];
  const seenB = [];
  feed.subscribe((s) => seenA.push(actCount(s.reply)));
  feed.subscribe((s) => seenB.push(actCount(s.reply)));   // the shell and the page: one reader
  feed.start();
  await time.advance(1);
  assert.equal(reads, 1);
  await time.advance(30_000);
  assert.equal(reads, 2);
  assert.equal(actCount(feed.state().reply), 2, 'a failed read keeps the last good answer');
  assert.equal(feed.state().failure, 'The Console did not answer.');
  await time.advance(30_000);
  assert.equal(actCount(feed.state().reply), 4);
  assert.equal(feed.state().failure, null);
  await time.advance(30_000);
  assert.equal(feed.state().loggedOut, true);
  const stopped = reads;
  await time.advance(5 * 60_000);
  assert.equal(reads, stopped, 'a refused login stops the reads');
  feed.start();
  await time.advance(1);
  assert.equal(reads, stopped + 1, 'the page resumes after a login');
  assert.deepEqual(seenA, seenB);
  feed.stop();
  assert.equal(time.pending(), 0);
});

test('A hidden tab reads nothing', async () => {
  const time = manualClock(NOW);
  let reads = 0;
  let visible = false;
  const feed = createAttentionFeed({ read: async () => { reads++; return answer(0); }, intervalMs: 30_000, isVisible: () => visible, timers: time.timers });
  feed.start();
  await time.advance(120_000);
  assert.equal(reads, 0);
  visible = true;
  await time.advance(30_000);
  assert.ok(reads >= 1);
  feed.stop();
});

// ---- the capability lines of the Agents page (TASK-PPR-001) ----------------------------------

const { agentsNodes, capabilitiesSection } = await import('../web/views/agents.js');
const { capabilityLines, isolationText } = await import('../web/capabilities-model.js');
const capabilities = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'capabilities.json'), 'utf8')).data;

test('The Console says where isolation is missing', () => {
  const lines = capabilityLines(capabilities());
  assert.deepEqual(lines.map((line) => line.agent), ['claude', 'codex', 'pi', 'antigravity']);
  const pi = lines.find((line) => line.agent === 'pi');
  assert.equal(pi.isolation, 'Pi runs without OS isolation; its limits come from the guard and the launcher.');
  assert.deepEqual(pi.gaps.map((gap) => [gap.name, gap.answer, gap.control]),
    [['push', 'no', 'the guard'], ['open_pull_request', 'no', 'the guard'], ['in_process_specialists', 'unknown', 'nothing']]);
  const claude = lines.find((line) => line.agent === 'claude');
  assert.match(claude.isolation, /^Claude Code runs without OS isolation; its limits come from the permission profile and the launcher\.$/);
  const codex = lines.find((line) => line.agent === 'codex');
  assert.equal(codex.isolation, 'Codex runs inside an OS boundary, enforced by the OS sandbox.');
  assert.ok(codex.gaps.every((gap) => gap.control === 'the OS sandbox' || gap.control === 'nothing'));
  const agy = lines.find((line) => line.agent === 'antigravity');
  assert.equal(agy.isolation, null);
  assert.match(agy.error, /not readable/);
  assert.equal(isolationText('X', { answer: 'maybe' }), 'Whether X runs inside an OS boundary is not known.');
  assert.equal(isolationText('X', { answer: 'no', limited_by: ['root', 'none'] }), 'X runs without OS isolation.');
});

test('The Agents page shows each agent\'s line, and says when the answer is unavailable', () => {
  const sessions = { groups: { orchestrator: [], planning: [], execution: [], loop: [] }, unmanaged: [] };
  const answer = { fetched_at: '2026-12-11T11:59:30Z', stale: false, live: false, data: sessions, error: null, loops: { loops: [] } };
  const text = textOf(agentsNodes({ ...answer, capabilities: capabilities() }, NOW));
  assert.match(text, /What each agent may do/);
  assert.match(text, /Pi runs without OS isolation; its limits come from the guard/);
  assert.match(text, /Push: no, enforced by the guard/);
  assert.match(text, /never enforced/);
  assert.doesNotMatch(textOf(agentsNodes(answer, NOW)), /What each agent may do/, 'nothing before the first read');
  assert.match(textOf(capabilitiesSection(null)), /The agent capabilities are not available/);
  const hostile = capabilities();
  hostile.agents[2].capabilities.push.reason = '<img src=x onerror=alert(1)>';
  hostile.agents[2].profile = '<img src=x>';
  assert.equal(findAll(capabilitiesSection(hostile), (n) => n.tag === 'img').length, 0, 'every string stays text');
});
