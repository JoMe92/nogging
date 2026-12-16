// TASK-NCW-023: the Inbox page (views/inbox.js). Medium: a phone deep link, defer and restore through
// the page's own controls, the words for a report that left the list, and the states of the page.
// The model is tested in workspace-inbox.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { safeHref } from '../web/cockpit-model.js';
import {
  buildInbox, defer, dismissHistory, emptyStore, findReport, reconcile, restore,
} from '../web/workspace-inbox.js';

let fetched = 0;
globalThis.fetch = () => { fetched += 1; throw new Error('the Inbox must not write or read here'); };
globalThis.EventSource = class { constructor() { throw new Error('a pure test must not open a stream'); } };
const { inboxNodes, reportCard, reportNodes } = await import('../web/views/inbox.js');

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


test('A phone deep link shows one report with its facts and a way back', () => {
  const [row] = rowsOf(buildInbox(reply([item()]), emptyStore(), NOW));
  assert.equal(safeHref({ kind: 'console', href: row.href }), row.href, 'the shell follows the link');
  const model = buildInbox(reply([item()]), emptyStore(), NOW);
  const nodes = reportNodes(model, { kind: 'ci-failing', ref: 'pr-12' }, NOW, {});
  assert.equal(findAll(nodes, (n) => n.tag === 'article').length, 1);
  assert.ok(find(nodes, (n) => n.tag === 'a' && n.getAttribute('href') === '#/inbox'), 'a way back to the list');
  assert.match(textOf(nodes), /Auswirkung.*Warum.*Empfehlung.*Betroffene Arbeit/);
});

test('A deep link to a report that left the list still shows it, in words, and one never seen says so', () => {
  let store = read(emptyStore(), reply([blocked()]), NOW - 3 * HOUR);
  store = read(store, reply([]), NOW);
  const model = buildInbox(reply([]), store, NOW);
  assert.equal(findReport(model, 'session-blocked', 'sf-lead-a').where, 'history');
  const nodes = reportNodes(model, { kind: 'session-blocked', ref: 'sf-lead-a' }, NOW, { onDismiss: () => {} });
  assert.match(textOf(nodes), /Dieser Bericht ist nicht mehr in der Liste/);
  assert.match(textOf(nodes), /Spätere Aktivität/);
  assert.match(textOf(nodes), /nicht als erledigt markiert/);
  assert.equal(findAll(nodes, (n) => n.tag === 'article').length, 0, 'nothing can be answered on a report that left the list');
  assert.equal(findReport(model, 'ci-failing', 'pr-99').where, 'unknown');
  assert.match(textOf(reportNodes(model, { kind: 'ci-failing', ref: 'pr-99' }, NOW, {})), /hier unbekannt/);
});

test('Defer and restore on the page change only the notes: no read, no write, no worker', () => {
  let store = read(emptyStore(), reply([blocked()]), NOW);
  const handlers = {
    onDefer: (key, choice) => { store = defer(store, key, choice, NOW); },
    onRestore: (key) => { store = restore(store, key); },
    onDismiss: (id) => { store = dismissHistory(store, id); },
  };
  const state = { reply: reply([blocked()]), failure: null, loggedOut: false, loaded: true };
  let nodes = inboxNodes(state, buildInbox(state.reply, store, NOW), NOW, handlers);
  const card = find(nodes, (n) => n.tag === 'article');
  const picker = find(card, (n) => n.tag === 'select');
  picker.value = '1h';
  const deferButton = findAll(card, (n) => n.tag === 'button').find((n) => textOf(n) === 'Zurückstellen');
  for (const listener of deferButton.listeners.click) listener({});
  assert.deepEqual(Object.keys(store.deferred), ['session-blocked/sf-lead-a']);
  assert.equal(store.deferred['session-blocked/sf-lead-a'].until, new Date(NOW + HOUR).toISOString());

  nodes = inboxNodes(state, buildInbox(state.reply, store, NOW), NOW, handlers);
  assert.match(textOf(find(nodes, (n) => n.getAttribute?.('aria-labelledby') === 'inbox-deferred')), /Zurückgestellt bis.*Zurückstellen blendet ihn nur hier aus\./);
  const restoreButton = findAll(nodes, (n) => n.tag === 'button').find((n) => textOf(n) === 'Wiederherstellen');
  for (const listener of restoreButton.listeners.click) listener({});
  assert.deepEqual(store.deferred, {});
  assert.equal(fetched, 0, 'nothing was read or written');
});

test('A history entry can be read and dismissed from the page', () => {
  let store = read(emptyStore(), reply([item()]), NOW - HOUR);
  store = read(store, reply([]), NOW);
  const handlers = { onDismiss: (id) => { store = dismissHistory(store, id); } };
  const state = { reply: reply([]), failure: null, loggedOut: false, loaded: true };
  const nodes = inboxNodes(state, buildInbox(state.reply, store, NOW), NOW, handlers);
  assert.match(textOf(nodes), /Erledigt/);
  assert.match(textOf(nodes), /Pull request #12 has failing checks/);
  for (const listener of findAll(nodes, (n) => n.tag === 'button').find((n) => textOf(n) === 'Ausblenden').listeners.click) listener({});
  assert.deepEqual(store.history, []);
});

test('A report card shows text, never markup, and its controls are named', () => {
  const [row] = rowsOf(buildInbox(reply([item({ title: '<img src=x onerror=alert(1)>', detail: '<b>bold</b>' })]), emptyStore(), NOW));
  const card = reportCard(row, { nowMs: NOW, onDefer: () => {}, onRestore: () => {} });
  assert.equal(findAll(card, (n) => n.tag === 'img' || n.tag === 'b').length, 0);
  assert.match(textOf(card), /<img src=x onerror=alert\(1\)>/);
  assert.ok(findAll(card, (n) => hasClass(n, 'ds-chip')).some((n) => textOf(n) === 'Hohes Risiko'));
  assert.match(find(card, (n) => n.tag === 'select').getAttribute('aria-label'), /^Defer .* for$/);
});

test('A stale report and a reminder say so on the card, and an operator instruction shows as code', () => {
  const stale = rowsOf(buildInbox(reply([item()], { stale: true }), emptyStore(), NOW))[0];
  assert.match(textOf(reportCard(stale, { nowMs: NOW })), /Die letzte Aktualisierung ist fehlgeschlagen\./);
  const credential = rowsOf(buildInbox(reply([blocked({ group: 'problem', resolution: { label: 'Operator instruction', target: null, instruction: './scripts/nogg doctor' } })]), emptyStore(), NOW))[0];
  const card = reportCard(credential, { nowMs: NOW });
  assert.equal(find(card, (n) => n.tag === 'code').textContent, './scripts/nogg doctor');
  assert.equal(findAll(card, (n) => n.tag === 'input' || n.tag === 'textarea').length, 0, 'no field takes a secret');
});

test('The page has the four groups, a history and the words for a missing or failed read', () => {
  const state = { reply: reply([item()]), failure: null, loggedOut: false, loaded: true };
  const nodes = inboxNodes(state, buildInbox(state.reply, emptyStore(), NOW), NOW, {});
  assert.deepEqual(findAll(nodes, (n) => n.tag === 'h2').map(textOf), ['Entscheidungen', 'Prüfungen', 'Betriebliche Probleme', 'Im Blick', 'History']);
  assert.match(textOf(nodes), /In diesem Browser ist bisher nichts aus der Liste verschwunden\./);
  const none = { reply: null, failure: null, loggedOut: false, loaded: false };
  assert.match(textOf(inboxNodes(none, buildInbox(null, emptyStore(), NOW, { loaded: false }), NOW, {})), /Posteingang wird gelesen/);
  const failed = { reply: null, failure: 'The Console did not answer.', loggedOut: false, loaded: true };
  const text = textOf(inboxNodes(failed, buildInbox(null, emptyStore(), NOW, { failure: failed.failure }), NOW, {}));
  assert.match(text, /Posteingang ist nicht verfügbar/);
  assert.match(text, /nogg api attention/);
  assert.match(textOf(inboxNodes(state, buildInbox(reply([]), emptyStore(), NOW), NOW, {})), /Nichts wartet auf dich\./);
});

test('A successful defer shows completion', () => {
  let store = read(emptyStore(), reply([blocked()]), NOW);
  const state = { reply: reply([blocked()]), failure: null, loggedOut: false, loaded: true };
  let deferredNow = null;
  const handlers = () => ({
    onDefer: (key, choice) => { store = defer(store, key, choice, NOW); deferredNow = key; },
    onRestore: () => {}, deferredNow,
  });
  let nodes = inboxNodes(state, buildInbox(state.reply, store, NOW), NOW, handlers());
  assert.equal(find(nodes, (n) => n.getAttribute?.('class')?.includes('ds-notice-success')), null, 'no completion before a deferral');
  const card = find(nodes, (n) => n.tag === 'article');
  find(card, (n) => n.tag === 'select').value = '1h';
  for (const listener of findAll(card, (n) => n.tag === 'button').find((n) => textOf(n) === 'Zurückstellen').listeners.click) listener({});
  nodes = inboxNodes(state, buildInbox(state.reply, store, NOW), NOW, handlers());
  const deferredCard = find(find(nodes, (n) => n.getAttribute?.('aria-labelledby') === 'inbox-deferred'), (n) => n.tag === 'article');
  assert.equal(deferredCard.getAttribute('data-report'), 'session-blocked/sf-lead-a', 'the completion sits on the deferred item');
  const done = find(deferredCard, (n) => n.getAttribute?.('class')?.includes('ds-notice-success'));
  assert.ok(done, 'a completion notice on the card');
  assert.equal(done.getAttribute('role'), 'status');
  assert.match(textOf(done), /Zurückgestellt.*ausgeblendet bis.*erscheint er wieder in seiner Gruppe/);
});
