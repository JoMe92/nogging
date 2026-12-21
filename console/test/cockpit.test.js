// TASK-CKP-001: the Cockpit's browser side. Small (pure): the routing table, the navigation count,
// the "Needs you" model and view, and the shared feed. The server side is in cockpit-server.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { SECTIONS, getView, isCurrentNav, parseRoute } from '../web/router.js';
import { actCount, attentionRows, countLabel, countText, safeHref, summaryText, unavailableText } from '../web/cockpit-model.js';
import { createAttentionFeed } from '../web/attention-feed.js';
import { manualClock } from './helpers/clock.js';
import { REPO_DIR } from './helpers/root.js';

globalThis.fetch = () => { throw new Error('a pure test must not read'); };
globalThis.EventSource = class { constructor() { throw new Error('a pure test must not open a stream'); } };
const { needsYouNodes } = await import('../web/views/cockpit.js');
const cockpitOverview = await import('../web/views/cockpit-overview.js');
const { developmentNodes, eligibleNodes, resultNodes } = cockpitOverview;
const { attentionFeed, deliveryFeed, healthFeed, roadmapFeed, ticketsFeed } = await import('../web/attention-feed.js');
const overviewModel = await import('../web/overview-model.js');
await import('../web/views/agents.js');

const NOW = Date.parse('2026-12-11T12:00:00Z');
const example = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'attention.json'), 'utf8'));
const item = (fields) => ({ kind: 'bead-blocked', level: 'watch', ref: 'SPEC-a', since: '2026-12-11T09:00:00Z', title: 'SPEC-a: blocked', detail: null,
  target: { kind: 'console', href: '#/ticket/SPEC-a' }, ...fields });
const state = (data, extra = {}) => ({ reply: { fetched_at: '2026-12-11T11:59:30Z', stale: false, error: null, data }, failure: null, loggedOut: false, loaded: true, ...extra });

// ---- routing and navigation ----------------------------------------------------------------

test('The root opens Chat and the Cockpit remains at its named route', () => {
  for (const hash of ['', '#', '#/']) assert.deepEqual(parseRoute(hash), { view: 'chat', params: { default: '1' } }, hash);
  assert.deepEqual(parseRoute('#/cockpit'), { view: 'cockpit', params: { page: 'today' } });
  const marked = SECTIONS.filter((entry) => isCurrentNav(entry, parseRoute('#/')));
  assert.deepEqual(marked.map((entry) => entry.id), ['chat']);
  assert.ok(SECTIONS.some((entry) => entry.id === 'attention' && entry.href === '#/cockpit'));
  assert.ok(getView('cockpit'), 'the Cockpit view is registered');
});

test('Both addresses open Agents', () => {
  for (const hash of ['#/overview', '#/agents']) {
    assert.deepEqual(parseRoute(hash), { view: 'agents', params: {} }, hash);
    assert.deepEqual(SECTIONS.filter((entry) => isCurrentNav(entry, parseRoute(hash))).map((entry) => entry.id), ['work'], hash);
  }
  const agents = getView('agents');
  assert.equal(agents.title, 'Agenten');
  assert.equal(typeof agents.render, 'function');
  assert.equal(getView('overview'), undefined, 'the old view name is gone; only the address stays');
});

test('An unknown sub-page is not found', () => {
  for (const hash of ['#/cockpit/unknown', '#/cockpit/today', '#/cockpit/stats', '#/cockpit/nothing', '#/cockpit/', '#/cockpit/a/b', '#/cockpit/%3Cimg%3E', '#/cockpit/..']) {
    assert.equal(parseRoute(hash).view, 'not-found', hash);
  }
});

test('Wartet auf dich has its own heading and no submenu (TASK-CFS-002)', async () => {
  const view = getView('cockpit');
  assert.equal(view.title, 'Wartet auf dich');
  const cockpit = await import('../web/views/cockpit.js');
  assert.equal(cockpit.cockpitMenu, undefined, 'the submenu is gone');
  assert.equal(cockpitOverview.deepLinkNodes, undefined, 'the deep-link block is gone');
  assert.deepEqual(parseRoute('#/cockpit'), { view: 'cockpit', params: { page: 'today' } });
});

test('The navigation counts what needs the Product Owner', () => {
  const data = { items: [], total: 5, act: 3, watch: 2 };
  assert.equal(actCount({ data }), 3);
  assert.equal(countText(3), '3');
  assert.equal(countLabel(3), '3 Einträge warten auf dich');
  assert.equal(countLabel(1), '1 Eintrag wartet auf dich');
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
    ['Jetzt handeln', 'SPEC-t: plan waits for release', 'vor 3 h', '#/ticket/SPEC-a'],
    ['Beobachten', 'SPEC-a: blocked', 'vor 3 h', '#/ticket/SPEC-a'],
  ]);
  const nodes = needsYouNodes(state(data), NOW);
  const links = findAll(nodes, (n) => n.tag === 'a');
  assert.equal(links.length, 2);
  assert.ok(findAll(nodes, (n) => hasClass(n, 'ds-chip')).some((n) => textOf(n) === 'Jetzt handeln'), 'the level is a chip with its text');
  assert.ok(findAll(nodes, (n) => hasClass(n, 'ds-table')).length === 1, 'the shared table');
  assert.match(textOf(nodes), /2 Einträge warten auf die Product Owner: 1 sofort zu erledigen, 1 im Blick behalten\./);
});

test('Nothing waits', () => {
  const nodes = needsYouNodes(state({ items: [], total: 0, act: 0, watch: 0, sections: {} }), NOW);
  assert.match(textOf(nodes), /Im Moment wartet nichts auf die Product Owner\./);
  assert.equal(findAll(nodes, (n) => n.tag === 'table').length, 0);
  assert.equal(summaryText({ items: [], total: 0 }), 'Im Moment wartet nichts auf die Product Owner.');
});

test('A cut list says how many are shown, and an unreadable source is named', () => {
  const data = { items: [item({})], total: 140, act: 30, watch: 110, sections: { acceptance: { state: 'unavailable', error: 'source_error' }, sync: { state: 'ok' } } };
  assert.match(summaryText(data), /140 Einträge warten/);
  assert.match(summaryText(data), /Die ersten 1 werden angezeigt/);
  assert.match(unavailableText(data), /Abnahmeberichte konnten nicht gelesen werden/);
  assert.equal(unavailableText({ sections: { sync: { state: 'ok' } } }), '');
  assert.match(textOf(needsYouNodes(state(data), NOW)), /Abnahmeberichte konnten nicht gelesen werden/);
});

test('A stale list says so, and no answer yet is said in words', () => {
  const stale = state({ items: [item({})], total: 1, act: 0, watch: 1, sections: {} });
  stale.reply.stale = true;
  assert.match(textOf(needsYouNodes(stale, NOW)), /letzte Aktualisierung ist fehlgeschlagen/);
  assert.match(textOf(needsYouNodes({ reply: null, failure: null, loggedOut: false, loaded: false }, NOW)), /Prüfe, was deine Aufmerksamkeit braucht/);
  const failed = needsYouNodes({ reply: null, failure: 'The Console did not answer.', loggedOut: false, loaded: true }, NOW);
  assert.match(textOf(failed), /Die Liste ist nicht verfügbar/);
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

const { agentsNodes } = await import('../web/views/agents.js');
const { capabilitiesSection } = await import('../web/views/settings.js');
const { capabilityLines, isolationText } = await import('../web/capabilities-model.js');
const capabilities = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'capabilities.json'), 'utf8')).data;

test('The Console says where isolation is missing', () => {
  const lines = capabilityLines(capabilities());
  assert.deepEqual(lines.map((line) => line.agent), ['claude', 'codex', 'pi', 'antigravity']);
  const pi = lines.find((line) => line.agent === 'pi');
  assert.equal(pi.isolation, 'Pi läuft ohne OS-Isolation; Grenzen setzen: Guard und Starter.');
  assert.deepEqual(pi.gaps.map((gap) => [gap.name, gap.answer, gap.control]),
    [['push', 'no', 'Guard'], ['open_pull_request', 'no', 'Guard'], ['in_process_specialists', 'unknown', 'nichts']]);
  const claude = lines.find((line) => line.agent === 'claude');
  assert.match(claude.isolation, /^Claude Code läuft ohne OS-Isolation; Grenzen setzen: Berechtigungsprofil und Starter\.$/);
  const codex = lines.find((line) => line.agent === 'codex');
  assert.equal(codex.isolation, 'Codex läuft innerhalb einer OS-Grenze (durchgesetzt von: OS-Sandbox).');
  assert.ok(codex.gaps.every((gap) => gap.control === 'OS-Sandbox' || gap.control === 'nichts'));
  const agy = lines.find((line) => line.agent === 'antigravity');
  assert.equal(agy.isolation, null);
  assert.match(agy.error, /not readable/);
  assert.equal(isolationText('X', { answer: 'maybe' }), 'Ob X innerhalb einer OS-Grenze läuft, ist nicht bekannt.');
  assert.equal(isolationText('X', { answer: 'no', limited_by: ['root', 'none'] }), 'X läuft ohne OS-Isolation.');
});

test('Einstellungen › Fähigkeiten shows each agent\'s line, and says when the answer is unavailable', () => {
  const sessions = { groups: { orchestrator: [], planning: [], execution: [], loop: [] }, unmanaged: [] };
  const answer = { fetched_at: '2026-12-11T11:59:30Z', stale: false, live: false, data: sessions, error: null, loops: { loops: [] } };
  const text = textOf(capabilitiesSection(capabilities()));
  assert.match(text, /Was die einzelnen Agenten dürfen/);
  assert.match(text, /Pi läuft ohne OS-Isolation; Grenzen setzen: Guard/);
  assert.match(text, /Pushen: nein, durchgesetzt von: Guard/);
  assert.match(text, /nicht erzwungen/);
  assert.equal(capabilitiesSection(undefined), null, 'nothing before the first read');
  assert.doesNotMatch(textOf(agentsNodes({ ...answer, capabilities: capabilities() }, NOW)), /Was die einzelnen Agenten dürfen/, 'TASK-CFT-002: no longer on the Agents page');
  assert.match(textOf(capabilitiesSection(null)), /Die Agentenfunktionen sind nicht verfügbar/);
  const hostile = capabilities();
  hostile.agents[2].capabilities.push.reason = '<img src=x onerror=alert(1)>';
  hostile.agents[2].profile = '<img src=x>';
  assert.equal(findAll(capabilitiesSection(hostile), (n) => n.tag === 'img').length, 0, 'every string stays text');
});

// ---- the Overview sections (TASK-NCW-003) ---------------------------------------------------------

const exampleOf = (name) => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', `${name}.json`), 'utf8'));
const change = (name, tasks, extra = {}) => ({ name, summary: `About ${name}.`, state: 'open', tasks_done: 0, tasks_total: tasks.length, tasks, in_work: 0, ready: 0, blocked: 0, waiting: 0, closed: 0, ...extra });
const task = (id, extra = {}) => ({ id, done: false, text: `Task ${id}.`, size: 600, bead_id: `SPEC-${id.toLowerCase()}`, bead_status: 'open', ready: false, blockers: [], ...extra });

test('Running work is grouped by change, most progressed first, with a link per running task', () => {
  const data = { changes: [
    change('alpha', [task('A1', { done: true, bead_status: 'closed' }), task('A2', { bead_status: 'in_progress' }), task('A3')], { tasks_done: 1, in_work: 1 }),
    change('beta', [task('B1', { bead_status: 'in_progress' }), task('B2')], { in_work: 1 }),
    change('idle', [task('C1', { ready: true })]),
    change('shipped', [task('D1', { bead_status: 'in_progress' })], { state: 'archived', in_work: 1 }),
  ] };
  const rows = overviewModel.developmentRows(data);
  assert.deepEqual(rows.map((row) => [row.name, row.progressText, row.percent]), [['alpha', '1 von 3 Aufgaben erledigt', 33], ['beta', '0 von 2 Aufgaben erledigt', 0]]);
  assert.deepEqual(rows[0].running.map((entry) => entry.href), ['#/ticket/SPEC-a2']);
  assert.match(overviewModel.developmentSummary(rows), /^In Arbeit: 2 Aufgaben in 2 Änderungen\.$/);
  const nodes = developmentNodes({ reply: { fetched_at: '2026-12-11T11:59:00Z', stale: false, data }, failure: null, loaded: true }, NOW);
  assert.match(textOf(nodes), /Roadmap gelesen vor 1 min/);
  assert.deepEqual(findAll(nodes, (n) => n.tag === 'a').map((a) => a.getAttribute('href')), ['#/roadmap', '#/ticket/SPEC-a2', '#/roadmap', '#/ticket/SPEC-b1']);
});

test('Nothing running says so and points at the next work', () => {
  const data = { changes: [change('idle', [task('C1', { ready: true })])] };
  assert.deepEqual(overviewModel.developmentRows(data), []);
  const text = textOf(developmentNodes({ reply: { fetched_at: '2026-12-11T11:59:50Z', data }, failure: null, loaded: true }, NOW));
  assert.match(text, /Gerade läuft in keiner Änderung Arbeit\./);
  assert.match(text, /Gerade läuft nichts/);
});

test('Next work keeps the roadmap order, skips blocked and finished tasks and explains an empty list', () => {
  const data = { changes: [
    change('alpha', [task('A1', { ready: true }), task('A2', { ready: true, blockers: ['SPEC-a1'] }), task('A3', { ready: true, done: true })]),
    change('beta', [task('B1', { ready: true, size: null, bead_id: null })]),
  ] };
  const rows = overviewModel.eligibleRows(data);
  assert.deepEqual(rows.map((row) => [row.change, row.id, row.href, row.sizeText]), [
    ['alpha', 'A1', '#/ticket/SPEC-a1', 'etwa 600 Zeilen'], ['beta', 'B1', '#/roadmap', 'Größe nicht bekannt']]);
  assert.match(overviewModel.eligibleSummary(data, rows), /^Startbereit: 2 Aufgaben\.$/);
  const waiting = { changes: [change('alpha', [task('A1')], { waiting: 2, blocked: 1 })] };
  assert.match(overviewModel.eligibleSummary(waiting, []), /Nichts ist bereit: 3 Aufgaben warten auf eine andere Aufgabe oder eine Entscheidung\./);
  assert.equal(overviewModel.eligibleSummary({ changes: [] }, []), 'Keine Änderung ist geplant.');
  const text = textOf(eligibleNodes({ reply: { fetched_at: '2026-12-11T11:59:50Z', data: waiting }, failure: null, loaded: true }, NOW));
  assert.match(text, /Nichts ist bereit/);
  const many = { changes: [change('big', Array.from({ length: 8 }, (_, i) => task(`T${i}`, { ready: true })))] };
  assert.equal(findAll(eligibleNodes({ reply: { data: many }, failure: null, loaded: true }, NOW), (n) => n.tag === 'tr').length, 1 + overviewModel.SECTION_LIMIT, 'the head and at most five rows');
});

test('A stale or missing roadmap is dated or named, never shown as empty', () => {
  const data = { changes: [change('alpha', [task('A1', { bead_status: 'in_progress' })], { in_work: 1 })] };
  const kept = { reply: { fetched_at: '2026-12-11T11:50:00Z', stale: false, data }, failure: 'The Console did not answer.', loaded: true };
  for (const build of [developmentNodes, eligibleNodes]) {
    assert.match(textOf(build(kept, NOW)), /Roadmap gelesen vor 10 min · die letzte Aktualisierung ist fehlgeschlagen; gezeigt wird der letzte gute Stand/);
  }
  assert.match(textOf(developmentNodes({ reply: null, failure: null, loaded: false }, NOW)), /Lese, was gerade in Entwicklung ist/);
  const failed = textOf(eligibleNodes({ reply: null, failure: 'The Console did not answer.', loaded: true }, NOW));
  assert.match(failed, /Die nächste Arbeit ist nicht verfügbar/);
  assert.match(failed, /nogg api roadmap/);
});

test('Recent results come from the merged pull requests, and an unreadable source is unknown', () => {
  const delivery = exampleOf('delivery').data;
  const reply = { fetched_at: '2026-12-11T11:59:00Z', stale: false, data: delivery };
  const nodes = resultNodes({ reply, failure: null, loaded: true }, { reply: { data: { flow: { closed_7d: 5 } } } }, NOW);
  assert.match(textOf(nodes), /In den letzten 7 Tagen geschlossen: 5 Aufgaben\./);
  assert.deepEqual(findAll(nodes, (n) => n.tag === 'a').map((a) => a.getAttribute('href')), ['https://github.com/example-org/example-repo/pull/120', '#/ticket/SPEC-ef56']);
  const broken = { ...delivery, sections: { ...delivery.sections, merged: { state: 'unavailable', error: 'gh_unavailable' } } };
  const text = textOf(resultNodes({ reply: { ...reply, data: broken }, failure: null, loaded: true }, null, NOW));
  assert.match(text, /Ergebnisse sind unbekannt/);
  assert.match(text, /`gh` ist nicht installiert/);
});

// ---- the page: shared reads, one failing source, and the way to a decision (medium) ----------------

test('Wartet shows no In development, Next or Results section and its count equals the visible rows', async () => {
  const calls = [];
  const bodies = {
    '/api/v1/attention': exampleOf('attention'),
    '/api/v1/roadmap': { data: { changes: [change('alpha', [task('A1', { bead_status: 'in_progress' }), task('A2', { ready: true })], { in_work: 1 })], flow: { closed_7d: 2 } } },
    '/api/v1/delivery': exampleOf('delivery'),
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (path) => {
    calls.push(path);
    if (path === '/api/v1/health') return { ok: false, status: 502, json: async () => ({ error: { message: 'The health source failed.' } }) };
    return { ok: true, status: 200, json: async () => ({ ...bodies[path], fetched_at: new Date(Date.now() - 30_000).toISOString(), stale: false, error: null }) };
  };
  const view = getView('cockpit');
  const container = { children: [], append(...nodes) { this.children.push(...nodes); } };
  try {
    view.render(container, { page: 'today' });
    for (let tick = 0; tick < 10; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    const text = textOf(container.children);
    assert.match(text, /Wartet auf dich/);
    // console-chat-first-stage-3 Decision 2: the overview sections moved to Arbeit › Aufgaben.
    for (const heading of ['In Entwicklung', 'Als Nächstes', 'Letzte Ergebnisse']) assert.doesNotMatch(text, new RegExp(heading), heading);
    for (const box of ['cockpit-development', 'cockpit-next', 'cockpit-results']) assert.equal(findAll(container.children, (n) => hasClass(n, box)).length, 0, box);
    assert.doesNotMatch(text, /Mehr Details/, 'no deep-link block');
    assert.equal(findAll(container.children, (n) => n.tag === 'nav' || hasClass(n, 'ds-tabs')).length, 0, 'no submenu');
    assert.match(text, /Systemzustand nicht gelesen/, 'the failing source is said in words, in one row');
    assert.equal(findAll(container.children, (n) => n.tag === 'table' && /Systemzustand/.test(textOf(n))).length, 0, 'the health table stays on Zustand');
    // TASK-CAX-001: the review-stage tickets, the Pi search approvals and the owner's dismissals join the list.
    const sources = ['/api/v1/attention', '/api/v1/delivery', '/api/v1/health', '/api/v1/pi-search', '/api/v1/planner/owner/waiting', '/api/v1/tickets'];
    assert.deepEqual(sources, [...new Set(calls)].sort(), 'one read per source');
    assert.equal(calls.length, sources.length, 'one read each, shared by every section');
    // TASK-CS2-006: the row's title is its one way into the ticket, shown once the row is open.
    const head = findAll(container.children, (n) => hasClass(n, 'waiting-title') && textOf(n) === 'SPEC-cd34')[0];
    assert.ok(head, 'the decision row is listed');
    for (const listener of head.listeners.click ?? []) listener({ target: head });
    for (let tick = 0; tick < 3; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    const decision = findAll(container.children, (n) => n.tag === 'a').map((a) => a.getAttribute('href')).find((href) => href === '#/ticket/SPEC-cd34');
    assert.equal(parseRoute(decision).view, 'ticket', 'a decision opens its ticket');
    assert.deepEqual(parseRoute(decision).params, { id: 'SPEC-cd34' });
    // TASK-CFS-002: the Wartet count equals the visible rows.
    const model = await import('../web/waiting-model.js');
    const { dismissals } = await import('../web/waiting-dismiss.js');
    const shown = findAll(container.children, (n) => hasClass(n, 'waiting-row')).length;
    assert.ok(shown > 0, 'the example has waiting rows');
    assert.equal(model.waitingCount(attentionFeed.state().reply.data, deliveryFeed.state().reply?.data ?? null, dismissals.current(), Date.now(), ticketsFeed.state().reply?.data ?? null), shown);
  } finally {
    view.leave();
    attentionFeed.stop();
    ticketsFeed.stop();
    for (const feed of [deliveryFeed, healthFeed]) assert.ok(feed.state().loaded, 'the feed finished its read');
    globalThis.fetch = realFetch;
  }
});

// ---- Wartet auf dich (TASK-CMF-002): owner rows only, one per Bead, dismissed locally ----------

const { waitingRows, visibleRows, waitingCount, shortLabel, roleLabel } = await import('../web/waiting-model.js');
const { createDismissals, STORAGE_KEY } = await import('../web/waiting-dismiss.js');

const owner = (fields) => ({
  kind: 'session-blocked', level: 'act', group: 'decision', ref: 'sf-lead-spec-a-20261211t090000-aa11', since: '2026-12-11T09:00:00Z',
  title: 'sf-lead-spec-a-20261211t090000-aa11 signalled blocked (SPEC-a)', detail: 'Needs a decision on the API shape',
  target: { kind: 'console', href: '#/session/sf-lead-spec-a-20261211t090000-aa11' }, instance: '2026-12-11T09:00:00Z',
  observation: '2026-12-11T09:00:00Z', affected: [{ label: 'SPEC-a', href: '#/ticket/SPEC-a' }], ...fields,
});
const memoryStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, v) };
};

test('Only current owner decisions, reviews and failures are eligible', () => {
  const items = [
    owner({}),
    owner({ kind: 'session-limit', group: 'problem', level: 'watch', ref: 'sf-lead-spec-b-1', affected: [{ label: 'SPEC-b' }] }),
    owner({ kind: 'bead-blocked', group: 'watch', level: 'watch', ref: 'SPEC-c', affected: [{ label: 'SPEC-c' }] }),
    owner({ ref: 'sf-lead-spec-d-1', detail: 'Allocation only: session signalled blocked so it can be restarted in the worktree',
      affected: [{ label: 'SPEC-d' }] }),
    owner({ kind: 'result-awaits-review', group: 'review', ref: 'SPEC-e', title: 'SPEC-e: result awaits review', instance: null, affected: [{ label: 'SPEC-e' }] }),
    owner({ kind: 'ci-failing', group: 'problem', ref: 'pr-7', title: 'Pull request #7 has failing checks', instance: null, affected: [] }),
    owner({ kind: 'ci-failing', group: 'problem', ref: 'pr-8', title: 'Pull request #8 has failing checks', instance: null, affected: [] }),
    owner({ kind: 'result-awaits-review', group: 'review', ref: 'SPEC-f', title: 'SPEC-f: result awaits review', instance: null, affected: [{ label: 'SPEC-f' }] }),
  ];
  const delivery = { sections: { pulls: { state: 'ok', items: [{ number: 7 }] }, merged: { state: 'ok', items: [{ number: 3, bead: 'SPEC-f' }] } } };
  const keys = waitingRows({ items }, delivery, NOW).map((row) => row.key);
  assert.deepEqual(keys, ['bead:SPEC-a', 'bead:SPEC-e', 'ci-failing:pr-7'], 'limit, watch, restart step, closed PR and merged work are hidden');
  assert.equal(waitingRows({ items }, null, NOW).length, 5, 'without a delivery read nothing is assumed resolved');
});

test('Repeated records of one Bead are one row that keeps each distinct owner action', () => {
  const items = [
    owner({}),
    owner({}),
    owner({ kind: 'discovery-blocking', ref: 'SPEC-a', title: 'SPEC-a: blocking discovery', instance: null }),
    owner({ ref: 'sf-lead-spec-a-20261210t080000-bb22', instance: '2026-12-10T08:00:00Z', detail: 'old reason' }),
  ];
  const rows = waitingRows({ items }, null, NOW);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'SPEC-a');
  assert.equal(rows[0].href, '#/ticket/SPEC-a');
  assert.deepEqual(rows[0].actions.map((action) => action.kind), ['session-blocked', 'discovery-blocking'],
    'the duplicate and the superseded older session are gone');
  assert.equal(rows[0].label, 'Lead · Erkenntnis');
  assert.ok(rows[0].actions.every((action) => !action.text.includes('sf-lead')), 'no session id in the words');
});

test('Row keys are stable across reads and orders, the revision follows the source', () => {
  const one = waitingRows({ items: [owner({}), owner({ kind: 'result-awaits-review', group: 'review', ref: 'SPEC-e', affected: [{ label: 'SPEC-e' }] })] }, null, NOW);
  const two = waitingRows({ items: [owner({ kind: 'result-awaits-review', group: 'review', ref: 'SPEC-e', affected: [{ label: 'SPEC-e' }] }), owner({})] }, null, NOW + 60_000);
  assert.deepEqual(one.map((row) => row.key).sort(), two.map((row) => row.key).sort());
  assert.deepEqual(one.map((row) => row.revision).sort(), two.map((row) => row.revision).sort());
  const changed = waitingRows({ items: [owner({ observation: '2026-12-11T10:00:00Z' })] }, null, NOW);
  assert.equal(changed[0].key, one.find((row) => row.key === 'bead:SPEC-a').key);
  assert.notEqual(changed[0].revision, one.find((row) => row.key === 'bead:SPEC-a').revision);
});

test('Labels are short roles or purposes, never session ids', () => {
  assert.equal(roleLabel('sf-lead-spec-a-20261211t090000-aa11'), 'Lead');
  assert.equal(roleLabel('sf-planner-x'), 'Planner');
  assert.equal(roleLabel('nogg-orchestrator-nogging'), 'Orchestrator');
  assert.equal(roleLabel('my-own-name'), null);
  assert.equal(shortLabel({ kind: 'session-needs-input', ref: 'odd-name' }), 'Agent');
  assert.equal(shortLabel({ kind: 'ci-failing', ref: 'pr-1' }), 'Prüfungen fehlgeschlagen');
  assert.equal(shortLabel({ kind: 'result-awaits-review', ref: 'SPEC-e' }), 'Prüfung');
});

test('A dismissal hides a row until its revision changes, and the count follows the visible rows', () => {
  const storage = memoryStorage();
  const store = createDismissals({ storage });
  const data = { items: [owner({}), owner({ kind: 'result-awaits-review', group: 'review', ref: 'SPEC-e', affected: [{ label: 'SPEC-e' }] })] };
  const rows = waitingRows(data, null, NOW);
  assert.equal(waitingCount(data, null, store.current(), NOW), 2);
  store.dismiss(rows[0]);
  assert.deepEqual(visibleRows(waitingRows(data, null, NOW), store.current()).map((row) => row.key), ['bead:SPEC-e']);
  assert.equal(waitingCount(data, null, store.current(), NOW), 1);
  assert.deepEqual(JSON.parse(storage.data.get(STORAGE_KEY)), { [rows[0].key]: rows[0].revision }, 'kept in this browser only');
  const again = createDismissals({ storage });
  assert.equal(waitingCount(data, null, again.current(), NOW), 1, 'a reload keeps the dismissal');
  const newer = { items: [owner({ observation: '2026-12-11T11:00:00Z' }), data.items[1]] };
  assert.equal(waitingCount(newer, null, again.current(), NOW), 2, 'a changed source shows the row again');
  again.prune(waitingRows(newer, null, NOW));
  assert.deepEqual(JSON.parse(storage.data.get(STORAGE_KEY)), {}, 'an outdated dismissal is forgotten');
  assert.equal(createDismissals({ storage: memoryStorage({ [STORAGE_KEY]: 'not json' }) }).current().size, 0);
});

test('A refresh with active and stopped sessions keeps one row per Bead, the count equal to the rows, and a dismissal across reloads', async () => {
  const { waitingNodes } = await import('../web/views/cockpit.js');
  const { bindWaitingCount } = await import('../web/waiting-dismiss.js');
  const stopped = owner({ ref: 'sf-lead-spec-a-20261210t080000-bb22', instance: '2026-12-10T08:00:00Z',
    detail: 'Allocation only: claimed, session signalled blocked so it can be restarted in the worktree' });
  const stoppedOld = owner({ ref: 'sf-lead-spec-a-20261209t080000-cc33', instance: '2026-12-09T08:00:00Z', detail: 'An older question' });
  const active = owner({ kind: 'session-needs-input', title: 'x waits for input (SPEC-a)', detail: null });
  const pull = owner({ kind: 'ci-failing', group: 'problem', ref: 'pr-9', title: 'Pull request #9 has failing checks — fix [SPEC-a]', instance: null,
    target: { kind: 'pull_request', href: 'https://github.com/o/r/pull/9' } });
  const review = owner({ kind: 'result-awaits-review', group: 'review', ref: 'SPEC-e', title: 'SPEC-e: result awaits review', instance: null, affected: [{ label: 'SPEC-e' }] });
  const reads = [];
  const replies = [
    { items: [stopped, stoppedOld], sections: {} },
    { items: [stopped, stoppedOld, active, pull, review], sections: {} },
    { items: [stopped, stoppedOld, active, pull, review], sections: {} },
  ];
  let n = 0;
  const time = manualClock(NOW);
  const attention = createAttentionFeed({ read: async () => { reads.push('GET /api/v1/attention'); return { body: { data: replies[Math.min(n++, 2)], fetched_at: '2026-12-11T11:59:30Z' } }; }, timers: time.timers, isVisible: () => true });
  const delivery = createAttentionFeed({ read: async () => { reads.push('GET /api/v1/delivery'); return { body: { data: { sections: { pulls: { state: 'ok', items: [{ number: 9 }] }, merged: { state: 'ok', items: [] } } } } }; }, timers: time.timers, isVisible: () => true });
  const storage = memoryStorage();
  const store = createDismissals({ storage });
  const counts = [];
  const stop = bindWaitingCount({ attention, delivery, store, setCount: (count) => counts.push(count), now: () => NOW });
  await attention.refresh();
  assert.equal(counts.at(-1), 0, 'a stopped session that only reported a restart step is not shown');
  await delivery.refresh();
  await attention.refresh();
  let nodes = waitingNodes(attention.state(), delivery.state(), store, NOW);
  let rows = findAll(nodes, (node) => hasClass(node, 'waiting-row'));
  assert.deepEqual(rows.map((row) => row.getAttribute('data-key')), ['bead:SPEC-a', 'bead:SPEC-e']);
  assert.equal(counts.at(-1), rows.length, 'the phone count matches the visible rows');
  const beadA = textOf(rows[0]);
  assert.match(beadA, /Lead wartet auf deine Antwort/);
  assert.match(beadA, /Pull request #9 has failing checks/);
  assert.doesNotMatch(beadA, /older question|restarted in the worktree|sf-lead-/, 'superseded and internal records and session ids stay out');
  const dismiss = find(rows[1], (node) => hasClass(node, 'waiting-done'));
  dismiss.listeners.click[0]();
  assert.equal(counts.at(-1), 1, 'dismissing recounts at once');
  const reloaded = createDismissals({ storage });
  await attention.refresh();
  nodes = waitingNodes(attention.state(), delivery.state(), reloaded, NOW);
  rows = findAll(nodes, (node) => hasClass(node, 'waiting-row'));
  assert.deepEqual(rows.map((row) => row.getAttribute('data-key')), ['bead:SPEC-a'], 'the dismissal survives a refresh and a reload');
  assert.match(textOf(nodes), /1 in diesem Browser ausgeblendet/);
  assert.ok(reads.every((read) => read.startsWith('GET ')), 'only reads of the existing sources');
  assert.deepEqual([...new Set(reads)].sort(), ['GET /api/v1/attention', 'GET /api/v1/delivery']);
  stop();
  attention.stop();
  delivery.stop();
});

test('TASK-SNC-009: Später defers one day with no choice, the title opens the details, a new revision returns the row', async () => {
  const { waitingNodes } = await import('../web/views/cockpit.js');
  const store = createDismissals({ storage: memoryStorage() });
  const data = { items: [owner({})] };
  const toggles = [];
  const view = { expanded: new Set(), onToggle: (key, open) => toggles.push([key, open]), detailFor: () => document.createElement('aside') };
  const [row] = findAll(waitingNodes(state(data), null, store, NOW, view), (node) => hasClass(node, 'waiting-row'));
  assert.equal(find(row, (node) => node.tag === 'select'), null, 'no duration select');
  assert.equal(find(row, (node) => node.tag === 'details' || node.tag === 'summary'), null, 'no separate Details control');
  assert.equal(find(row, (node) => node.tag === 'aside'), null, 'details closed at first');
  find(row, (node) => hasClass(node, 'waiting-title')).listeners.click[0]();
  assert.deepEqual(toggles, [['bead:SPEC-a', true]], 'the title opens the details');
  view.expanded.add('bead:SPEC-a');
  const [open] = findAll(waitingNodes(state(data), null, store, NOW, view), (node) => hasClass(node, 'waiting-row'));
  assert.ok(find(open, (node) => node.tag === 'aside'), 'an open row shows its details');
  find(open, (node) => hasClass(node, 'waiting-later')).listeners.click[0]();
  assert.equal(waitingCount(data, null, store.current(), NOW + 86_399_000), 0, 'hidden within the day');
  assert.equal(waitingCount(data, null, store.current(), NOW + 86_400_001), 1, 'back after one day');
  store.dismiss(waitingRows(data, null, NOW)[0]);
  assert.equal(waitingCount(data, null, store.current(), NOW), 0, 'Erledigt hides it');
  assert.equal(waitingCount({ items: [owner({ observation: '2026-12-11T11:00:00Z' })] }, null, store.current(), NOW), 1, 'a new revision returns it');
});

// ---- Wartet auf dich as the one list (TASK-CAX-001) ---------------------------------------------

const reviewTicket = (id, fields = {}) => ({ id, kind: 'ticket', status: 'open', stage: 'review', title: `Feature ${id}`, updated_at: '2026-12-11T08:00:00Z', ...fields });

test('repeated attention records, a review-stage ticket and a worker question make one row each', () => {
  const question = owner({ kind: 'session-needs-input', ref: 'sf-lead-spec-q-20261211t090000-dd44', title: 'waits for input (SPEC-q)', affected: [{ label: 'SPEC-q' }] });
  const items = [owner({}), owner({}), owner({ kind: 'discovery-blocking', ref: 'SPEC-a', instance: null }), question,
    owner({ kind: 'result-awaits-review', group: 'review', ref: 'SPEC-r', instance: null, affected: [{ label: 'SPEC-r' }] })];
  const board = { tickets: [reviewTicket('SPEC-r'), reviewTicket('SPEC-t'), reviewTicket('SPEC-x', { stage: 'in-work' }), reviewTicket('SPEC-c', { status: 'closed' })] };
  const rows = waitingRows({ items }, null, NOW, board);
  assert.deepEqual(rows.map((row) => row.key), ['bead:SPEC-a', 'bead:SPEC-q', 'bead:SPEC-r', 'bead:SPEC-t']);
  assert.deepEqual(rows.find((row) => row.key === 'bead:SPEC-r').actions.map((action) => action.kind), ['result-awaits-review', 'ticket-review'],
    'the attention record and the review-stage ticket of one Bead are one row');
  assert.equal(rows.find((row) => row.key === 'bead:SPEC-t').label, 'Prüfung');
  assert.ok(rows.every((row) => !/[\x00-\x1f]/.test(row.revision)), 'a revision the host may store has no control character');
  assert.equal(waitingCount({ items }, null, new Map(), NOW, board), 4, 'the count equals the rows');
});

test('TASK-CS2-006: an expanded review row links its ticket once, from its title', async () => {
  const { waitingNodes, waitingDetail, questionCards } = await import('../web/views/cockpit.js');
  const { createReviewSlots } = await import('../web/review-card.js');
  const { reviewEvidence } = await import('../web/workspace-review.js');
  const items = [owner({ kind: 'result-awaits-review', group: 'review', ref: 'SPEC-r', instance: null, affected: [{ label: 'SPEC-r', href: '#/ticket/SPEC-r' }],
    target: { kind: 'console', href: '#/ticket/SPEC-r' } })];
  const board = { tickets: [reviewTicket('SPEC-r')] };
  const reviews = createReviewSlots({ run: async () => ({ state: 'done' }), randomUUID: () => 'k' });
  for (const results of [undefined, { beads: [{ bead_id: 'SPEC-b1', checks: { technical: { stages: [] } } }] }]) {
    const shown = reviewTicket('SPEC-r', results ? { results } : {});
    const read = { state: 'ok', ticket: shown, evidence: reviewEvidence(shown) };
    const view = { expanded: new Set(['bead:SPEC-r']), tickets: state(board),
      cardsFor: (row) => questionCards(row, () => null, null, (id) => reviews.nodeFor(id, read)),
      detailFor: (row) => waitingDetail(row, { nowMs: NOW, report: () => null, evidence: () => read }) };
    const [row] = findAll(waitingNodes(state({ items }), null, createDismissals({ storage: memoryStorage() }), NOW, view), (node) => hasClass(node, 'waiting-row'));
    const links = findAll(row, (node) => node.tag === 'a' && node.getAttribute('href') === '#/ticket/SPEC-r');
    assert.equal(links.length, 1, 'one link to the ticket');
    assert.equal(find(row, (node) => hasClass(node, 'review-open')), null, 'no second way in');
    assert.equal(textOf(links[0]), 'SPEC-r', 'from its title');
  }
});

test('a dismissal hides a row until its source revision changes and a deferral until its time', () => {
  const storage = memoryStorage();
  const store = createDismissals({ storage });
  const board = { tickets: [reviewTicket('SPEC-t')] };
  const data = { items: [owner({})] };
  const [rowA, rowT] = waitingRows(data, null, NOW, board);
  store.dismiss(rowA);
  store.dismiss(rowT, new Date(NOW + 3_600_000).toISOString());
  assert.equal(waitingCount(data, null, store.current(), NOW, board), 0);
  assert.equal(waitingCount(data, null, store.current(), NOW + 3_600_001, board), 1, 'the deferred row returns at its time');
  const moved = { tickets: [reviewTicket('SPEC-t', { updated_at: '2026-12-11T09:00:00Z' })] };
  assert.equal(waitingCount(data, null, store.current(), NOW, moved), 1, 'a deferred row returns early when its source changes');
  const newer = { items: [owner({ observation: '2026-12-11T11:00:00Z' })] };
  assert.equal(waitingCount(newer, null, store.current(), NOW, board), 1, 'the dismissed row returns when its source changes');
  store.restore(rowT.key);
  assert.equal(waitingCount(data, null, store.current(), NOW, board), 1, 'a restore shows the row again');
});

test('an old Inbox or Reviews address selects the matching row', async () => {
  const { expandedKey } = await import('../web/waiting-model.js');
  const items = [owner({}), owner({ kind: 'ci-failing', group: 'problem', ref: 'pr-7', instance: null, affected: [] })];
  const rows = waitingRows({ items }, null, NOW, { tickets: [reviewTicket('SPEC-t')] });
  const open = (hash) => expandedKey(rows, parseRoute(hash).params);
  assert.equal(open('#/inbox/ci-failing/pr-7'), 'ci-failing:pr-7');
  assert.equal(open('#/inbox/session-blocked/sf-lead-spec-a-20261211t090000-aa11'), 'bead:SPEC-a');
  assert.equal(open('#/reviews'), 'bead:SPEC-t');
  assert.equal(open('#/inbox'), null, 'the plain Inbox address opens the list without a row expanded');
  assert.equal(open('#/inbox/ci-failing/pr-99'), null, 'a row that is gone opens nothing');
  for (const hash of ['#/inbox', '#/reviews', '#/inbox/ci-failing/pr-7']) {
    assert.equal(parseRoute(hash).view, 'cockpit', hash);
    assert.deepEqual(SECTIONS.filter((entry) => isCurrentNav(entry, parseRoute(hash))).map((entry) => entry.id), ['attention'], `${hash} marks Wartet auf dich`);
  }
});

/** A fake Console for the dismissal store: the owner read answers `status`, a POST is recorded. */
function ownerConsole(status, entries = []) {
  const posts = [];
  const fetch = async (url, init = {}) => {
    if (url === '/api/v1/csrf') return { ok: true, status: 200, json: async () => ({ token: 'tok' }) };
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      posts.push({ url, body, csrf: init.headers['X-Nogg-Csrf'] });
      entries = url.endsWith('/restore') ? entries.filter((e) => e.key !== body.key)
        : [...entries.filter((e) => e.key !== body.key), { key: body.key, revision: body.revision, until: body.until ?? null, at: 'now' }];
      return { ok: true, status: 200, json: async () => ({ entries }) };
    }
    return status === 200 ? { ok: true, status, json: async () => ({ entries }) }
      : { ok: false, status, json: async () => ({ error: { code: 'owner_required', message: 'enrol first' } }) };
  };
  return { fetch, posts };
}

test('a device that is not enrolled keeps dismissals in its browser and shows the enrol hint', async () => {
  const { waitingNodes } = await import('../web/views/cockpit.js');
  const consoleSide = ownerConsole(403);
  const storage = memoryStorage();
  const store = createDismissals({ storage, fetch: consoleSide.fetch });
  await store.sync();
  assert.equal(store.mode(), 'local');
  const data = { items: [owner({})] };
  const nodes = () => waitingNodes(state(data), null, store, NOW);
  const link = find(nodes(), (node) => node.tag === 'a' && node.getAttribute('href') === '#/devices');
  assert.ok(link, 'an enrol link');
  assert.match(textOf(nodes()), /nur in diesem Browser/);
  await find(nodes(), (node) => hasClass(node, 'waiting-done')).listeners.click[0]();
  assert.equal(consoleSide.posts.length, 0, 'nothing is sent to the Console');
  assert.ok(storage.data.get(STORAGE_KEY).includes('bead:SPEC-a'), 'kept in this browser');
  assert.match(textOf(nodes()), /1 in diesem Browser ausgeblendet/);

  const enrolled = ownerConsole(200, [{ key: 'bead:SPEC-a', revision: waitingRows(data, null, NOW)[0].revision, until: null, at: 'x' }]);
  const held = createDismissals({ storage: memoryStorage(), fetch: enrolled.fetch });
  await held.sync();
  assert.equal(held.mode(), 'owner');
  assert.equal(waitingCount(data, null, held.current(), NOW), 0, 'a paired device sees the owner\'s dismissal');
  assert.match(textOf(waitingNodes(state(data), null, held, NOW)), /jedem gekoppelten Gerät/);
  await held.restore('bead:SPEC-a');
  assert.deepEqual(enrolled.posts.map((post) => [post.url, post.csrf]), [['/api/v1/planner/owner/waiting/restore', 'tok']]);
  assert.equal(waitingCount(data, null, held.current(), NOW), 1);
});

test('a dismissal made before the device is known to be enrolled still reaches the owner record', async () => {
  const enrolled = ownerConsole(200);
  const store = createDismissals({ storage: memoryStorage(), fetch: enrolled.fetch });
  const data = { items: [owner({})] };
  await store.dismiss(waitingRows(data, null, NOW)[0]);
  assert.equal(store.mode(), 'owner');
  assert.deepEqual(enrolled.posts.map((post) => post.url), ['/api/v1/planner/owner/waiting/dismiss']);
  assert.equal(waitingCount(data, null, store.current(), NOW), 0);
});

// ---- Pi search and question cards on Wartet (console-chat-first-stage-2 TASK-CST-001) ------------

test('a waiting search shows as the first card and counts in the badge', async () => {
  const { waitingNodes } = await import('../web/views/cockpit.js');
  const { bindWaitingCount } = await import('../web/waiting-dismiss.js');
  const { createApprovalPanel, createSearchFeed } = await import('../web/pi-search-approvals.js');
  const request = { id: 'a'.repeat(32), session: 'sf-planner-pi-1', query: 'node test runner', expires_in_s: 90 };
  let waiting = [request];
  const feed = createSearchFeed({ fetch: async () => ({ status: 200, json: async () => ({ requests: waiting }) }), setInterval: () => 1, clearInterval: () => {} });
  const panel = createApprovalPanel({ feed });
  await feed.read();
  const time = manualClock(NOW);
  const attention = createAttentionFeed({ read: async () => ({ body: { data: { items: [owner({})], sections: {} } } }), timers: time.timers, isVisible: () => true });
  const delivery = createAttentionFeed({ read: async () => ({ body: { data: null } }), timers: time.timers, isVisible: () => true });
  const store = createDismissals({ storage: memoryStorage() });
  const counts = [];
  const stop = bindWaitingCount({ attention, delivery, store, searches: feed, setCount: (count) => counts.push(count), now: () => NOW });
  await attention.refresh();
  const nodes = waitingNodes(attention.state(), delivery.state(), store, NOW, { searches: panel });
  const rows = findAll(nodes, (node) => hasClass(node, 'waiting-row'));
  assert.ok(hasClass(rows[0], 'pi-search-row'), 'the search is the first card');
  assert.match(textOf(rows[0]), /node test runner/);
  assert.equal(find(rows[0], (node) => node.tag === 'a').getAttribute('href'), '#/chat/sf-planner-pi-1', 'the session links its conversation');
  assert.equal(rows.length, 2);
  assert.equal(counts.at(-1), 2, 'the badge counts the search card and the attention row');
  assert.match(textOf(nodes), /2 /);
  waiting = [];
  await feed.read();
  assert.equal(counts.at(-1), 1, 'a gone request leaves the count');
  stop();
  attention.stop();
});

test('a blocked Lead\'s question card stands open on its row, and a terminal dialog keeps its line', async () => {
  const { waitingNodes, questionCards } = await import('../web/views/cockpit.js');
  const { buildInbox, emptyStore } = await import('../web/workspace-inbox.js');
  const { createDraftStore, createQuestionSlots } = await import('../web/question-card.js');
  const name = 'sf-lead-spec-a-20261211t090000-aa11';
  const reads = [];
  const slots = createQuestionSlots({ drafts: createDraftStore(), run: async () => ({ state: 'cancelled' }), randomUUID: () => 'k',
    read: async (session) => { reads.push(session); return { data: { session, instance: 'i', bead: 'SPEC-a', task: 'T', answerable: true,
      question: { observation: 'o', text: 'Which API shape?', options: ['REST', 'RPC'] } } }; } });
  const data = { items: [owner({}), owner({ kind: 'session-needs-input', ref: 'sf-lead-spec-b-1', title: 'b waits (SPEC-b)', affected: [{ label: 'SPEC-b' }] })], sections: {} };
  const inbox = buildInbox(state(data).reply, emptyStore(), NOW);
  const report = (key) => inbox.rows.find((entry) => entry.key === key) ?? null;
  const view = { cardsFor: (row) => questionCards(row, report, slots) };
  waitingNodes(state(data), null, createDismissals({ storage: memoryStorage() }), NOW, view);
  await new Promise((resolve) => setImmediate(resolve));
  const nodes = waitingNodes(state(data), null, createDismissals({ storage: memoryStorage() }), NOW, view);
  const [blocked, dialog] = findAll(nodes, (node) => hasClass(node, 'waiting-row'));
  const card = find(blocked, (node) => hasClass(node, 'question-card'));
  assert.ok(card, 'the card is on the row');
  assert.equal(find(blocked, (node) => node.tag === 'details' && find(node, (inner) => inner === card)), null, 'not inside Details');
  assert.match(textOf(card), /Which API shape\?/);
  assert.deepEqual(reads, [name]);
  assert.ok(find(blocked, (node) => hasClass(node, 'waiting-later')) && find(blocked, (node) => hasClass(node, 'waiting-done')), 'Später and Erledigt stay');
  assert.equal(find(dialog, (node) => hasClass(node, 'question-card')), null);
  assert.match(textOf(dialog), /am Terminal/);
});

test('TASK-CST-002: a review-stage row carries its review card outside Details', async () => {
  const { questionCards } = await import('../web/views/cockpit.js');
  const seen = [];
  const card = { tag: 'section', marker: 'review' };
  const row = { actions: [{ key: 'ticket-review:SPEC-a1', kind: 'ticket-review' }] };
  assert.deepEqual(questionCards(row, () => null, { nodeFor: () => null }, (id) => { seen.push(id); return card; }), [card]);
  assert.deepEqual(seen, ['SPEC-a1']);
  assert.deepEqual(questionCards(row, () => null, { nodeFor: () => null }), [], 'without review slots nothing is added');
});

// ---- A waiting notification lands on the newest card (console-chat-first-stage-2 Decision 6) ----

test('card=newest opens and scrolls to the newest visible card; other card values are ignored', async () => {
  const { expandedKey, newestKey } = await import('../web/waiting-model.js');
  const { waitingNodes } = await import('../web/views/cockpit.js');
  assert.deepEqual(parseRoute('#/cockpit?card=newest'), { view: 'cockpit', params: { page: 'today', card: 'newest' } });
  for (const hash of ['#/cockpit?card=oldest', '#/cockpit?card=SPEC-a', '#/cockpit?card=']) {
    assert.deepEqual(parseRoute(hash), { view: 'cockpit', params: { page: 'today' } }, hash);
  }
  const items = [
    owner({ since: '2026-12-11T08:00:00Z' }),
    owner({ kind: 'result-awaits-review', group: 'review', ref: 'SPEC-e', since: '2026-12-11T11:00:00Z', instance: null, affected: [{ label: 'SPEC-e' }] }),
    owner({ kind: 'ci-failing', group: 'problem', ref: 'pr-7', since: '2026-12-11T10:00:00Z', instance: null, affected: [] }),
  ];
  const rows = waitingRows({ items }, null, NOW);
  assert.equal(newestKey(rows), 'bead:SPEC-e', 'the newest by its since time, not the first');
  assert.equal(expandedKey(rows, { card: 'newest' }), 'bead:SPEC-e');
  const shown = visibleRows(rows, new Map([['bead:SPEC-e', rows.find((row) => row.key === 'bead:SPEC-e').revision]]), NOW);
  assert.equal(newestKey(shown), 'ci-failing:pr-7', 'a dismissed card is not visible, so the next newest is chosen');
  assert.equal(expandedKey(rows, { card: 'oldest' }), null);
  assert.equal(newestKey([]), null);
  const store = { current: () => new Map(), dismiss() {} };
  const nodes = waitingNodes({ loaded: true, reply: { data: { items }, fetched_at: new Date(NOW).toISOString() } }, null, store, NOW,
    { expanded: new Set(['bead:SPEC-e']), current: 'bead:SPEC-e' });
  const marked = nodes.flatMap((node) => findAll(node, (n) => n.attrs?.['aria-current'] === 'true'));
  assert.deepEqual(marked.map((n) => n.attrs['data-key']), ['bead:SPEC-e'], 'only the newest card is marked current');
});

test('A 401 on Wartet, Verbrauch, Lieferung and Zustand gives the login link and no retry promise (TASK-CS2-014)', async () => {
  const { waitingNodes, usageNodes, deliveryNodes, healthNodes } = await import('../web/views/cockpit.js');
  const { createDismissals } = await import('../web/waiting-dismiss.js');
  const store = createDismissals({ storage: memoryStorage() });
  const failed = (extra) => ({ reply: null, failure: 'HTTP 401', loaded: true, ...extra });
  const pages = {
    wartet: (state) => waitingNodes(state, null, store, NOW),
    verbrauch: (state) => usageNodes(state, NOW),
    lieferung: (state) => deliveryNodes(state, NOW),
    zustand: (state) => healthNodes(state, NOW),
  };
  for (const [name, nodes] of Object.entries(pages)) {
    const [login] = nodes(failed({ loggedOut: true, retry: () => {} }));
    assert.equal(textOf(find(login, (n) => n.tag === 'a')), 'Zur Anmeldung', name);
    assert.equal(find(login, (n) => n.tag === 'button'), null, name);
    assert.doesNotMatch(textOf(login), /versucht es|erneut/i, `${name}: no retry promise`);
    let retried = 0;
    const [other] = nodes(failed({ failure: 'HTTP 500', loggedOut: false, retry: () => { retried += 1; } }));
    const button = find(other, (n) => n.tag === 'button');
    assert.equal(textOf(button), 'Erneut versuchen', name);
    button.listeners.click.forEach((fn) => fn());
    assert.equal(retried, 1, name);
    const outside = other.children.filter((n) => n?.tag !== 'details');
    assert.doesNotMatch(outside.map(textOf).join(' '), /nogg/, `${name}: no command outside the detail`);
  }
});
