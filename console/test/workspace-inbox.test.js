// TASK-NCW-023: the Inbox's pure model and notes. Small: normalising, dedupe, age, urgency, stale
// sources and history. Medium: the phone deep link route, defer, restore and the reconciliation of
// a fact that was resolved, a worker that moved on and a read that went stale. The page is tested
// in workspace-inbox-view.test.js, the server fields in scripts/lib/console_api_attention_test.py.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute } from '../web/router.js';
import { safeHref } from '../web/cockpit-model.js';
import { createAttentionFeed } from '../web/attention-feed.js';
import { manualClock } from './helpers/clock.js';
import {
  DEFER_CHOICES, HISTORY_KEEP_MS, HISTORY_LIMIT, URGENT_AFTER_MS, buildInbox, defer, dismissHistory, emptyStore, findReport,
  normalizeItem, observationKey, reconcile, restore,
} from '../web/workspace-inbox.js';
import { INBOX_KEY, loadStore, parseStore, saveStore } from '../web/workspace-inbox-store.js';

let fetched = 0;
globalThis.fetch = () => { fetched += 1; throw new Error('the Inbox must not write or read here'); };
globalThis.EventSource = class { constructor() { throw new Error('a pure test must not open a stream'); } };

const NOW = Date.parse('2026-12-12T12:00:00Z');
const HOUR = 3_600_000;
const ago = (hours) => new Date(NOW - hours * HOUR).toISOString();

const SECTIONS_OK = { sessions: { state: 'ok' }, tickets: { state: 'ok' }, beads: { state: 'ok' }, acceptance: { state: 'ok' }, sync: { state: 'ok' }, ci: { state: 'ok' } };
const item = (fields = {}) => ({
  kind: 'ci-failing', level: 'act', ref: 'pr-12', since: ago(2), title: 'Pull request #12 has failing checks', detail: null,
  target: { kind: 'pull_request', href: 'https://github.com/o/r/pull/12' },
  group: 'problem', source: 'ci', risk: 'high', instance: null, observation: ago(2),
  impact: 'The pull request cannot merge while its checks fail.', explanation: 'A check of the pull request failed.',
  recommendation: 'Read the failing check, then have the Lead repair it.',
  affected: [{ label: 'SPEC-ab12', href: '#/ticket/SPEC-ab12' }],
  resolution: { label: 'Open delivery', target: { kind: 'console', href: '#/cockpit/delivery' }, instruction: null },
  ...fields,
});
const blocked = (fields = {}) => item({
  kind: 'session-blocked', ref: 'sf-lead-a', group: 'decision', source: 'sessions', title: 'sf-lead-a signalled blocked (SPEC-ab12)', detail: 'need a decision',
  target: { kind: 'console', href: '#/session/sf-lead-a' }, instance: ago(10), observation: ago(6), since: ago(6),
  resolution: { label: 'Open the session', target: { kind: 'console', href: '#/session/sf-lead-a' }, instruction: null }, ...fields,
});
const reply = (items, extra = {}, data = {}) => ({
  fetched_at: new Date(NOW - 30_000).toISOString(), stale: false, error: null,
  data: { items, total: items.length, act: items.length, watch: 0, sections: { ...SECTIONS_OK }, ...data }, ...extra,
});
const rowsOf = (model) => model.groups.flatMap((group) => group.rows);
const read = (store, body, at = NOW, failure = null) => reconcile(store, body, at, failure);

// ---- small: shape, dedupe, age and urgency -----------------------------------------------------------------

test('An item is checked field by field, and the check is idempotent', () => {
  assert.equal(normalizeItem(null), null);
  assert.equal(normalizeItem({ kind: 'x' }), null);
  const report = normalizeItem(item());
  assert.equal(report.key, 'ci-failing/pr-12');
  assert.deepEqual(normalizeItem(report), report);
  const bare = normalizeItem({ kind: 'bead-blocked', level: 'watch', ref: 'SPEC-a', since: 'not a time', title: 'SPEC-a: blocked' });
  assert.equal(bare.group, 'watch', 'an older server has no group: the level decides');
  assert.equal(bare.since, null);
  assert.equal(normalizeItem({ kind: 'k', ref: 'r', level: 'act', group: 'nonsense', risk: 'nonsense' }).group, 'decision');
  assert.equal(normalizeItem({ kind: 'k', ref: 'r', level: 'act', risk: 'nonsense' }).risk, 'medium');
});

test('A report listed twice is one report, and groups hold what the server grouped', () => {
  const model = buildInbox(reply([item(), item(), blocked(), item({ kind: 'bead-blocked', ref: 'SPEC-w', group: 'watch', risk: 'low', level: 'watch' })]), emptyStore(), NOW);
  assert.deepEqual(model.groups.map((group) => [group.id, group.rows.length]), [['decision', 1], ['review', 0], ['problem', 1], ['watch', 1]]);
  assert.equal(model.groups[1].empty, 'Nichts wartet auf deine Prüfung.');
  assert.match(model.summary, /^Wartet auf dich: 1 Entscheidung, 1 Problem, 1 zum Beobachten\.$/);
});

test('Age comes from the evidence; with none it comes from the first reading; with neither it is unknown', () => {
  const store = read(emptyStore(), reply([item({ since: null, observation: '' })]), NOW - 3 * HOUR);
  const [row] = rowsOf(buildInbox(reply([item({ since: null, observation: '' })]), store, NOW));
  assert.equal(row.ageText, 'zuerst gesehen vor 3 h');
  assert.equal(rowsOf(buildInbox(reply([item({ since: null, observation: '' })]), emptyStore(), NOW))[0].ageText, 'unbekannt');
  assert.equal(rowsOf(buildInbox(reply([item({ since: ago(2) })]), emptyStore(), NOW))[0].ageText, 'vor 2 h');
});

test('An old report is one step more urgent, a high one and a watch item are not, and the order is urgency then age', () => {
  const medium = (ref, hours, extra = {}) => item({ kind: 'plan-awaits-release', ref, group: 'decision', risk: 'medium', since: ago(hours), observation: ago(hours), ...extra });
  const model = buildInbox(reply([
    medium('SPEC-new', 2), medium('SPEC-old', URGENT_AFTER_MS / HOUR + 1), medium('SPEC-mid', 10), medium('SPEC-none', 1, { since: null, observation: '' }),
    item({ kind: 'bead-blocked', ref: 'SPEC-w', group: 'watch', risk: 'low', since: ago(500), observation: 'w' }),
  ]), emptyStore(), NOW);
  const decisions = model.groups[0].rows;
  assert.deepEqual(decisions.map((row) => [row.key.split('/')[1], row.urgency]), [['SPEC-old', 'high'], ['SPEC-mid', 'medium'], ['SPEC-new', 'medium'], ['SPEC-none', 'medium']]);
  assert.equal(decisions[0].urgencyText, 'Hohes Risiko');
  assert.equal(decisions[0].riskText, 'Mittleres Risiko', 'its own risk is still told');
  assert.equal(model.groups[3].rows[0].urgency, 'low');
});

test('Each report names source, impact, explanation, recommendation, affected work and safe actions', () => {
  const [row] = rowsOf(buildInbox(reply([item()]), emptyStore(), NOW));
  assert.equal(row.sourceText, 'Pull-Request-Prüfungen');
  assert.deepEqual(row.affected, [{ label: 'SPEC-ab12', href: '#/ticket/SPEC-ab12' }]);
  assert.deepEqual(row.actions, [{ label: 'Open delivery', href: '#/cockpit/delivery' }, { label: 'Pull Request öffnen', href: 'https://github.com/o/r/pull/12' }]);
  const unsafe = rowsOf(buildInbox(reply([item({ target: { kind: 'console', href: 'javascript:alert(1)' }, resolution: { label: 'Go', target: { kind: 'console', href: '//evil.example/x' }, instruction: null },
    affected: [{ label: 'X', href: 'https://evil.example' }] })]), emptyStore(), NOW))[0];
  assert.deepEqual(unsafe.actions, []);
  assert.equal(unsafe.affected[0].href, null, 'a link that is not a Console page is dropped, its label stays text');
});

test('A credential problem names an operator instruction and offers no Console action', () => {
  const [row] = rowsOf(buildInbox(reply([blocked({ group: 'problem', resolution: { label: 'Operator instruction', target: null, instruction: './scripts/nogg doctor' },
    target: { kind: 'console', href: '#/session/sf-lead-a' } })]), emptyStore(), NOW));
  assert.equal(row.instruction, './scripts/nogg doctor');
  assert.deepEqual(row.actions.map((action) => action.href), ['#/session/sf-lead-a'], 'only the session page, never a field for a secret');
  assert.equal(row.group, 'problem');
});

// ---- small: stale sources -----------------------------------------------------------------------------------

test('A source that cannot be read keeps its last known report, marked stale, and resolves nothing', () => {
  let store = read(emptyStore(), reply([item(), blocked()]), NOW - 2 * HOUR);
  const down = reply([item()], {}, { sections: { ...SECTIONS_OK, sessions: { state: 'unavailable', error: 'source_error' } } });
  store = read(store, down);
  assert.deepEqual(store.history, [], 'an unread source is unknown, not resolved');
  const model = buildInbox(down, store, NOW);
  const kept = rowsOf(model).find((row) => row.kind === 'session-blocked');
  assert.equal(kept.stale, true);
  assert.match(kept.staleText, /Sitzungen konnten nicht gelesen werden\. Zuletzt bekannt vor 2 h; das ist nicht bestätigt\./);
  assert.equal(rowsOf(model).find((row) => row.kind === 'ci-failing').stale, false);
  assert.match(model.unavailable, /Sitzungen konnten nicht gelesen werden; ihre Berichte bleiben auf dem letzten Stand und sind als veraltet markiert\./);
});

test('A stale or failed feed marks every report and changes no state; a cut-off list changes none either', () => {
  const first = read(emptyStore(), reply([item(), blocked()]), NOW - HOUR);
  for (const [body, failure] of [[reply([], { stale: true }), null], [reply([]), 'The Console did not answer.']]) {
    assert.deepEqual(read(first, body, NOW, failure).history, []);
  }
  const model = buildInbox(reply([item()], { stale: true }), first, NOW);
  assert.ok(rowsOf(model).every((row) => row.stale), 'the last good list is shown as stale');
  assert.match(model.freshness.text, /die letzte Aktualisierung ist fehlgeschlagen/);
  const cut = reply([item()], {}, { total: 5 });
  assert.deepEqual(read(first, cut).history, [], 'an item missing from a cut-off list is not resolved');
  assert.match(rowsOf(buildInbox(cut, read(first, cut), NOW)).find((row) => row.kind === 'session-blocked').staleText, /Die Liste wurde abgeschnitten\./);
  assert.equal(buildInbox(null, first, NOW).rows.length, 2, 'no reading at all still shows what was last known');
  assert.match(buildInbox(null, first, NOW).rows[0].staleText, /wurde noch nicht gelesen/);
});

// ---- small: history -----------------------------------------------------------------------------------------

test('A fact its source stops reporting is resolved, a worker that moved on is later activity, a new observation supersedes', () => {
  let store = read(emptyStore(), reply([item(), blocked()]), NOW - 5 * HOUR);
  store = read(store, reply([]), NOW - HOUR);
  assert.deepEqual(store.history.map((entry) => [entry.report.kind, entry.state]).sort(), [['ci-failing', 'resolved'], ['session-blocked', 'activity']]);
  assert.deepEqual(store.seen, {});

  let again = read(emptyStore(), reply([item()]), NOW - 5 * HOUR);
  again = read(again, reply([item({ observation: ago(1), since: ago(1) })]), NOW - HOUR);
  assert.deepEqual(again.history.map((entry) => entry.state), ['superseded']);
  assert.equal(again.history[0].replacedBy, ago(1));
  assert.equal(again.seen['ci-failing/pr-12'].firstSeen, new Date(NOW - HOUR).toISOString(), 'the new observation is a new report');
  const entries = buildInbox(reply([]), store, NOW).history;
  assert.deepEqual(entries.map((entry) => entry.stateText).sort(), ['Erledigt', 'Spätere Aktivität']);
  assert.match(entries.find((entry) => entry.state === 'activity').note, /nicht als erledigt markiert/);
  assert.match(entries.find((entry) => entry.state === 'resolved').note, /nichts beantwortet/);
});

test('Reading the same list again changes nothing and the history is bounded', () => {
  const body = reply([item()]);
  const once = read(emptyStore(), body, NOW);
  assert.deepEqual(read(once, body, NOW), once);
  let store = emptyStore();
  for (let index = 0; index < HISTORY_LIMIT + 10; index += 1) {
    store = read(store, reply([item({ ref: `pr-${index}` })]), NOW - 1000 + index);
    store = read(store, reply([]), NOW - 1000 + index + 1);
  }
  assert.equal(store.history.length, HISTORY_LIMIT);
  const old = { ...store, history: store.history.map((entry) => ({ ...entry, at: new Date(NOW - HISTORY_KEEP_MS - 1).toISOString() })) };
  assert.deepEqual(read(old, reply([]), NOW).history, [], 'entries older than the keep window go');
  assert.equal(dismissHistory(store, store.history[0].id).history.length, HISTORY_LIMIT - 1);
  assert.equal(dismissHistory(store, 'nope'), store);
});

// ---- small: defer and restore -------------------------------------------------------------------------------

test('Deferring hides a report until its time, then it comes back as a reminder; restoring ends it at once', () => {
  let store = read(emptyStore(), reply([item(), blocked()]), NOW);
  const same = store;
  assert.equal(defer(store, 'nope/none', '1h', NOW), same, 'only a known report can be deferred');
  assert.equal(defer(store, 'ci-failing/pr-12', '99h', NOW), same, 'only a offered time');
  store = defer(store, 'ci-failing/pr-12', '4h', NOW);
  assert.deepEqual(DEFER_CHOICES.map((choice) => choice.id), ['1h', '4h', '1d']);
  let model = buildInbox(reply([item(), blocked()]), store, NOW + HOUR);
  assert.deepEqual(model.deferred.map((row) => row.key), ['ci-failing/pr-12']);
  assert.equal(model.deferred[0].deferredUntil, new Date(NOW + 4 * HOUR).toISOString());
  assert.equal(model.counts.problem, 0);
  assert.match(model.summary, /1 Bericht ist zurückgestellt\./);
  model = buildInbox(reply([item(), blocked()]), store, NOW + 5 * HOUR);
  assert.deepEqual(model.deferred, []);
  const back = rowsOf(model).find((row) => row.key === 'ci-failing/pr-12');
  assert.equal(back.reminder, true);
  assert.match(back.reminderText, /die Zeit ist um/);
  store = restore(defer(read(emptyStore(), reply([item()]), NOW), 'ci-failing/pr-12', '1d', NOW), 'ci-failing/pr-12');
  assert.deepEqual(store.deferred, {});
  assert.equal(restore(store, 'ci-failing/pr-12'), store);
});

test('A deferral applies to one observation: new evidence ends it', () => {
  let store = defer(read(emptyStore(), reply([item()]), NOW), 'ci-failing/pr-12', '1d', NOW);
  const next = reply([item({ observation: ago(0.5), since: ago(0.5) })]);
  store = read(store, next, NOW + 60_000);
  assert.deepEqual(store.deferred, {});
  assert.equal(buildInbox(next, store, NOW + 60_000).deferred.length, 0);
  assert.equal(rowsOf(buildInbox(next, store, NOW + 60_000)).length, 1);
  assert.notEqual(observationKey(normalizeItem(item())), observationKey(normalizeItem(item({ instance: 'other' }))), 'another worker is another report');
});

// ---- small: the notes in this browser -----------------------------------------------------------------------

test('The notes survive storage, and storage that is blocked, full or hostile costs only the notes', () => {
  const store = defer(read(emptyStore(), reply([item(), blocked()]), NOW), 'ci-failing/pr-12', '1h', NOW);
  const bag = new Map();
  const storage = { getItem: (key) => bag.get(key) ?? null, setItem: (key, value) => bag.set(key, value) };
  assert.equal(saveStore(store, storage), true);
  assert.deepEqual(loadStore(storage), store);
  assert.deepEqual(loadStore({ getItem: () => { throw new Error('blocked'); } }), emptyStore());
  assert.equal(saveStore(store, { setItem: () => { throw new Error('full'); } }), false);
  assert.deepEqual(loadStore({ getItem: () => 'not json' }), emptyStore());
  assert.deepEqual(parseStore('{"version":2}'), emptyStore());
  assert.ok(bag.has(INBOX_KEY));
  const hostile = JSON.stringify({ version: 1, seen: { 'a/b': { report: { kind: 'x', ref: 'other' }, firstSeen: 'x', lastSeen: 'y' }, 'ci-failing/pr-12': { report: item({ target: { kind: 'console', href: 'javascript:alert(1)' } }), firstSeen: ago(1), lastSeen: ago(1) } },
    deferred: { 'gone/none': { observation: 'o', at: ago(1), until: ago(0) } }, history: [{ id: 'h', state: 'exploded', at: ago(1), report: item() }] });
  const parsed = parseStore(hostile);
  assert.deepEqual(Object.keys(parsed.seen), ['ci-failing/pr-12'], 'a report under the wrong key or time is dropped');
  assert.deepEqual(parsed.deferred, {});
  assert.deepEqual(parsed.history, []);
  assert.deepEqual(rowsOf(buildInbox(null, parsed, NOW))[0].actions.map((action) => action.href), ['#/cockpit/delivery'], 'a stored link is checked again');
});

// ---- medium: the phone deep link ---------------------------------------------------------------------------

test('A phone deep link opens one report, and the link is one the shell follows', () => {
  // Since TASK-CAX-001 the old addresses open "Wartet auf dich" with the report's row expanded.
  assert.deepEqual(parseRoute('#/inbox'), { view: 'cockpit', params: { page: 'today', focus: 'inbox' } });
  assert.deepEqual(parseRoute('#/inbox/ci-failing/pr-12'), { view: 'cockpit', params: { page: 'today', focus: 'inbox', kind: 'ci-failing', ref: 'pr-12' } });
  assert.deepEqual(parseRoute('#/inbox/acceptance-unsigned/2026-12-11-board-filters.md').params.ref, '2026-12-11-board-filters.md');
  for (const hash of ['#/inbox/ci-failing', '#/inbox/Bad/pr-1', '#/inbox/ci-failing/a%2Fb', '#/inbox/ci-failing/%E0%A4%A', '#/inbox/ci-failing/pr-1/extra']) {
    assert.equal(parseRoute(hash).view, 'not-found', hash);
  }
  const [row] = rowsOf(buildInbox(reply([item()]), emptyStore(), NOW));
  assert.equal(row.href, '#/inbox/ci-failing/pr-12');
  assert.equal(safeHref({ kind: 'console', href: row.href }), row.href);

});

test('A resolved fact is reconciled: a stale read first resolves nothing, the next good read moves it to history', () => {
  let store = read(emptyStore(), reply([item()]), NOW - 2 * HOUR);
  const staleRead = reply([], { stale: true });
  store = read(store, staleRead, NOW - HOUR);
  assert.equal(buildInbox(staleRead, store, NOW).history.length, 0);
  assert.equal(rowsOf(buildInbox(staleRead, store, NOW)).length, 1, 'still listed, as stale, while its source is unconfirmed');
  const good = reply([]);
  store = read(store, good, NOW);
  const model = buildInbox(good, store, NOW);
  assert.equal(rowsOf(model).length, 0);
  assert.deepEqual(model.history.map((entry) => entry.stateText), ['Erledigt']);
});

test('A session that becomes active after a blocker keeps its report inspectable; the CI read is stale; deferring changes no worker state', () => {
  let store = read(emptyStore(), reply([blocked(), item()]), NOW - 4 * HOUR);
  // The session works again (its blocked report leaves) while the pull request read is stale.
  const body = reply([], {}, { sections: { ...SECTIONS_OK, ci: { state: 'unavailable', error: 'not_read' } } });
  store = read(store, body, NOW);
  const model = buildInbox(body, store, NOW);
  assert.deepEqual(model.history.map((entry) => [entry.key, entry.stateText]), [['session-blocked/sf-lead-a', 'Spätere Aktivität']]);
  const stale = rowsOf(model).find((row) => row.kind === 'ci-failing');
  assert.equal(stale.stale, true);
  assert.match(stale.staleText, /Pull-Request-Prüfungen konnten nicht gelesen werden/);
  store = defer(store, 'ci-failing/pr-12', '1h', NOW);
  assert.equal(findReport(buildInbox(body, store, NOW), 'ci-failing', 'pr-12').where, 'deferred', 'a deferred report is still inspectable');
  assert.equal(findReport(buildInbox(body, store, NOW), 'session-blocked', 'sf-lead-a').where, 'history');
  assert.equal(fetched, 0);
});

// ---- the card and the page ---------------------------------------------------------------------------------

test('The shared feed keeps the last good answer and the Inbox shows it as stale', async () => {
  const clock = manualClock();
  const good = reply([item()]);
  let answer = { body: good };
  const feed = createAttentionFeed({ read: async () => answer, isVisible: () => true, timers: clock.timers });
  await feed.refresh();
  answer = { failure: 'The Console did not answer.', status: 502 };
  await feed.refresh();
  const state = feed.state();
  assert.equal(state.failure, 'The Console did not answer.');
  const model = buildInbox(state.reply, read(emptyStore(), state.reply, NOW, state.failure), NOW, { failure: state.failure });
  assert.ok(rowsOf(model).every((row) => row.stale));
  assert.match(model.freshness.text, /die letzte Aktualisierung ist fehlgeschlagen/);
});

// ---- TASK-NCW-024: answering a blocked Lead from its report ----
// Small: only a blocked Lead's report gets the panel, beside its defer control; the read never
// throws. Medium: a repaint keeps the panel (and its unsent text), an unreadable question offers no
// send, and the panel reads the question of exactly the reported session.
const { find, findAll, textOf } = await import('./helpers/fake-dom.js');
const { inboxNodes, reportCard } = await import('../web/views/inbox.js');
const { readQuestion } = await import('../web/worker-answer.js');
const { createDraftStore, createQuestionSlots } = await import('../web/question-card.js');

const QUESTION = {
  session: 'sf-lead-a', instance: '0123456789abcdef', role: 'lead', agent: 'claude', bead: 'SPEC-ab12', task: 'TASK-X-001',
  question: { observation: '0123456789abcdef01234567', kind: 'blocked', notification: null, asked_at: ago(6),
    text: 'need a decision: 1. ship 2. wait', options: ['ship', 'wait'] },
  answerable: true, reason: null, receipt: null, limits: { answer_bytes: 4096, options: 4 },
  discussion: { href: '#/planner', label: 'Discuss this in a new private draft' },
};
const settle = () => new Promise((resolve) => setImmediate(resolve));
const answerSlots = (read) => createQuestionSlots({ read, drafts: createDraftStore(), run: async () => ({ state: 'cancelled' }), randomUUID: () => '0f8fad5b-d9cb-469f-a165-70867728950e' });
const noop = () => {};

test('a blocked Lead\'s report carries the answer panel beside its defer control, and no other report does', async () => {
  const reads = [];
  const slots = answerSlots(async (name) => { reads.push(name); return { data: QUESTION }; });
  const model = buildInbox(reply([blocked(), item()]), emptyStore(), NOW);
  const rows = model.groups.flatMap((group) => group.rows);
  const cards = rows.map((row) => reportCard(row, { nowMs: NOW, onDefer: noop, onRestore: noop, answerFor: slots.nodeFor }));
  await settle();
  const [lead, ci] = [rows.findIndex((row) => row.kind === 'session-blocked'), rows.findIndex((row) => row.kind === 'ci-failing')];
  assert.deepEqual(reads, ['sf-lead-a'], 'the panel reads the reported session only');
  assert.ok(find(cards[lead], (n) => n.attrs.class === 'question-card'));
  assert.equal(findAll(cards[lead], (n) => n.tag === 'button' && /question-chip/.test(n.attrs.class ?? '')).length, 2);
  assert.ok(find(cards[lead], (n) => n.tag === 'button' && textOf(n) === 'Zurückstellen'), 'defer stays the report\'s own control');
  assert.equal(find(cards[ci], (n) => n.attrs.class === 'question-card'), null);
  assert.equal(find(reportCard(rows[ci], { nowMs: NOW, onDefer: noop, onRestore: noop }), (n) => n.attrs.class === 'question-card'), null,
    'a card without the hook stays as it was');
});

test('a repaint of the Inbox keeps the same answer panel and its unsent text', async () => {
  const slots = answerSlots(async () => ({ data: QUESTION }));
  const model = buildInbox(reply([blocked()]), emptyStore(), NOW);
  const handlers = { onDefer: noop, onRestore: noop, onDismiss: noop, answerFor: slots.nodeFor };
  const first = inboxNodes({ loaded: true }, model, NOW, handlers);
  await settle();
  const panel = find(first, (n) => n.attrs.class === 'question-card');
  find(panel, (n) => n.tag === 'button' && textOf(n) === 'Antworten…').listeners.click[0]();
  const area = find(panel, (n) => n.tag === 'textarea');
  area.value = 'ship it on Monday';
  area.listeners.input[0]();
  const again = inboxNodes({ loaded: true }, buildInbox(reply([blocked()]), emptyStore(), NOW), NOW, handlers);
  assert.equal(find(again, (n) => n.attrs.class === 'question-card'), panel);
  assert.equal(find(panel, (n) => n.tag === 'textarea').value, 'ship it on Monday');
});

test('an unreadable question offers nothing to send, and the read never throws', async () => {
  const slots = answerSlots(async () => ({ failure: 'timeout' }));
  const [row] = buildInbox(reply([blocked()]), emptyStore(), NOW).groups.flatMap((group) => group.rows);
  const node = slots.nodeFor(row);
  await settle();
  assert.equal(find(node, (n) => n.tag === 'button' || n.tag === 'textarea'), null);
  assert.match(textOf(node), /ließ sich gerade nicht lesen/);
  const urls = [];
  const ok = await readQuestion('sf-lead-a', async (url) => { urls.push(url); return { ok: true, status: 200, json: async () => ({ data: QUESTION }) }; });
  assert.deepEqual([urls, ok], [['/api/v1/sessions/sf-lead-a/question'], { data: QUESTION }]);
  assert.deepEqual(await readQuestion('x', async () => ({ ok: false, status: 404, json: async () => ({ error: { code: 'unknown_session' } }) })),
    { failure: 'unknown_session' });
  assert.deepEqual(await readQuestion('x', async () => ({ ok: false, status: 502, json: async () => { throw new Error('html'); } })),
    { failure: 'status_502' });
  assert.deepEqual(await readQuestion('x', async () => { throw new Error('offline'); }), { failure: 'unreachable' });
});

// ---- TASK-AIL-003: a dismissal that could not be saved never stays hidden ----------------------
const { createDismissals } = await import('../web/waiting-dismiss.js');

/** A store whose owner read answers `reads` in turn and whose save answers `saveStatus`. */
async function ownerStore(reads, saveStatus = 500) {
  const fetchFn = async (url, init = {}) => {
    if (url === '/api/v1/csrf') return { ok: true, json: async () => ({ token: 't' }) };
    if (init.method === 'POST') return { ok: false, status: saveStatus, json: async () => ({ error: { message: 'kaputt' } }) };
    const { status, entries } = reads.shift();
    return { ok: status === 200, status, json: async () => ({ entries }) };
  };
  const store = createDismissals({ storage: null, fetch: fetchFn });
  await store.sync();
  return store;
}
const ROW = { key: 'bead:SPEC-a', revision: 'r1' };

test('a failed save with a failed read-back shows the row again with the warning', async () => {
  const store = await ownerStore([{ status: 200, entries: [] }, { status: 503, entries: null }]);
  await store.dismiss(ROW);
  assert.equal(store.current().has(ROW.key), false, 'the row shows again');
  assert.equal(store.failure(), 'kaputt');
  assert.equal(store.mode(), 'owner');
});

test('a failed save with a good read-back shows the host entries', async () => {
  const host = [{ key: 'bead:SPEC-b', revision: 'r', until: null }];
  const store = await ownerStore([{ status: 200, entries: [] }, { status: 200, entries: host }]);
  await store.dismiss(ROW);
  assert.deepEqual([...store.current().keys()], ['bead:SPEC-b']);
});

test('a revoked device turns to this browser list and says so', async () => {
  const store = await ownerStore([{ status: 200, entries: [] }, { status: 403, entries: null }], 403);
  await store.dismiss(ROW);
  assert.equal(store.mode(), 'local');
  assert.ok(store.failure());
});
