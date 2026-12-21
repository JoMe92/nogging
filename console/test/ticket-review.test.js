// TASK-BRD-003: the `ticket.accept` and `ticket.reject` actions, their body rules, grants and
// audit lines, and the review panel of the ticket view. Small (pure): the nogg client is a fake
// that records its argument vector and reads the grant it is given; the view runs on a fake DOM.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { grantsDir } from '../server/grants.js';
import { createConsoleServer } from '../server/server.js';
import { createNoggClient } from '../server/nogg-client.js';
import { loadAssets } from '../server/assets.js';
import { readOrCreateSecret } from '../server/secret.js';
import { CONSOLE_DIR, makeRoot, send, stubEnv } from './helpers/root.js';
import { createActions, parseActionBody, stateAudit } from '../server/actions.js';
import { reviewHandler, reviewMessage } from '../server/actions/review.js';
import { runAction } from '../web/actions.js';
import {
  NOTE_MAX_BYTES, NOT_SIGNED, acceptConfirmation, noteFacts, rejectConfirmation, reviewPanel, reviewProgress, roundLines,
} from '../web/ticket-review.js';

class FakeNode {
  constructor(tag, text = null) {
    this.tag = tag;
    this.text = text;
    this.attrs = {};
    this.children = [];
    this.listeners = {};
    this.value = '';
    this.disabled = false;
    this.textContent = text ?? '';
  }

  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  appendChild(child) { this.children.push(child); return child; }
  append(...nodes) { this.children.push(...nodes.filter((n) => n !== null && n !== undefined)); }
  fire(type, event = {}) { for (const listener of this.listeners[type] ?? []) listener({ target: this, ...event }); }
}
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => new FakeNode('#text', text),
};
const { reviewSection, ticketNodes } = await import('../web/views/ticket.js');
const { reviewsNodes } = await import('../web/views/reviews.js');
const { reviewEvidence } = await import('../web/workspace-review.js');

const NOW = Date.parse('2026-12-11T09:30:00Z');
const KEY = '11111111-2222-4333-8444-555555555555';
const cleanups = [];
after(() => {
  for (const fn of cleanups) fn();
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'nogg-review-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const body = (doc) => Buffer.from(JSON.stringify(doc));
const walk = (node, visit) => {
  if (!node) return;
  visit(node);
  for (const child of node.children) walk(child, visit);
};
const find = (root, predicate) => {
  const found = [];
  walk(root, (n) => predicate(n) && found.push(n));
  return found;
};
const textOf = (root) => find(root, (n) => n.tag === '#text').map((n) => n.text).join(' ');

function fakeNogg(stateDir, answer) {
  const calls = [];
  return {
    calls,
    ticket: async (verb, args) => {
      const grant = args[args.indexOf('--grant') + 1];
      calls.push({ verb, args, grant: JSON.parse(readFileSync(join(grantsDir(stateDir), `${grant}.json`), 'utf8')) });
      return answer;
    },
  };
}

const ticket = (stage, extra = {}) => ({ id: 'SPEC-ab12', kind: 'ticket', status: 'open', stage,
  plan: { change: 'board-filters' }, review: { rounds: [] }, ...extra });

test('accept takes only its ticket, reject needs a note within its limit', () => {
  assert.deepEqual(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY }), 'ticket.accept'),
    { ok: true, ticket: 'SPEC-ab12', key: KEY, planCommit: null, params: {} });
  assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, note: 'x' }), 'ticket.accept').ok, false,
    'an accept carries no note');
  assert.deepEqual(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, note: 'Wrong colour' }), 'ticket.reject').params,
    { note: 'Wrong colour' });
  assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, note: 'x', return_path: 'shell' }), 'ticket.reject').ok, false);
  for (const note of [undefined, '', '  \n', 'x'.repeat(NOTE_MAX_BYTES + 1), 'é'.repeat(2049), 'bidi\u202e', 'cr\r', 'bell\x07', 'sep\u2028', 7]) {
    assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, note }), 'ticket.reject').ok, false, String(note));
  }
  assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, note: 'é'.repeat(2048) }), 'ticket.reject').ok, true);
  assert.equal(parseActionBody(body({ idempotency_key: KEY, note: 'x' }), 'ticket.reject').ok, false, 'a reject names its ticket');
  assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, title: 'x' }), 'ticket.reject').ok, false);
});

test('the reject note travels in the grant, never on the command line', async () => {
  const stateDir = tempDir();
  const nogg = fakeNogg(stateDir, { outcome: 'rejected', ticket: 'SPEC-ab12', stage: 'rejected', round: 2 });
  const note = '--help $(touch /tmp/x)\nsecond line';
  const outcome = await reviewHandler('reject', { nogg, stateDir, now: () => NOW })(
    { ticket: 'SPEC-ab12', params: { note }, actionId: 'a1', sessionHash: '0123456789abcdef' });
  const [{ verb, args, grant }] = nogg.calls;
  assert.deepEqual([verb, args.slice(0, -1)], ['reject', ['SPEC-ab12', '--grant']]);
  assert.deepEqual([grant.action, grant.ticket, grant.params, grant.session_hash],
    ['ticket.reject', 'SPEC-ab12', { note, return_path: 'later' }, '0123456789abcdef']);
  assert.deepEqual([outcome.state, outcome.message],
    ['done', 'rejected the result of SPEC-ab12 (round 2); the note is on the ticket and it stays open']);
  assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is removed after the call');
});

test('a reject grant carries the action key with its note', async () => {
  const stateDir = tempDir();
  const nogg = fakeNogg(stateDir, { outcome: 'rejected', ticket: 'SPEC-ab12', round: 1 });
  await reviewHandler('reject', { nogg, stateDir, now: () => NOW })(
    { ticket: 'SPEC-ab12', params: { note: 'x' }, key: KEY, actionId: 'a1', sessionHash: 'h' });
  assert.deepEqual(nogg.calls[0].grant.params, { note: 'x', key: KEY, return_path: 'later' });
});

test('an accept grant holds no params', async () => {
  const stateDir = tempDir();
  const nogg = fakeNogg(stateDir, { outcome: 'accepted', ticket: 'SPEC-ab12', stage: 'done', round: 1 });
  const outcome = await reviewHandler('accept', { nogg, stateDir, now: () => NOW })(
    { ticket: 'SPEC-ab12', params: { note: 'smuggled' }, actionId: 'a1', sessionHash: 'h' });
  const [{ verb, args, grant }] = nogg.calls;
  assert.deepEqual([verb, args.slice(0, -1), grant.action, grant.params], ['accept', ['SPEC-ab12', '--grant'], 'ticket.accept', undefined]);
  assert.equal(outcome.message, 'accepted the result of SPEC-ab12; the ticket is closed and nothing was signed');
  assert.equal(reviewMessage({}), '');
});

test('A reject is audited without its note', async () => {
  const stateDir = tempDir();
  const nogg = fakeNogg(stateDir, { outcome: 'rejected', ticket: 'SPEC-ab12', round: 1 });
  const runner = createActions({
    handlers: new Map([['ticket.reject', reviewHandler('reject', { nogg, stateDir, now: () => NOW })]]),
    audit: stateAudit(stateDir, { now: () => NOW }), now: () => NOW,
  });
  const request = parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, note: 'Private complaint' }), 'ticket.reject');
  const started = runner.submit({ name: 'ticket.reject', ticket: request.ticket, key: request.key, params: request.params, sessionHash: 'h1' });
  await runner.settled(started.action.id);
  const text = readFileSync(join(stateDir, 'audit.jsonl'), 'utf8');
  assert.deepEqual(text.trim().split('\n').map((line) => JSON.parse(line)).map((l) => [l.act, l.ticket, l.action, l.code]),
    [['action-start', 'SPEC-ab12', 'ticket.reject', null], ['action-result', 'SPEC-ab12', 'ticket.reject', 'ok']]);
  assert.ok(!text.includes('Private'), 'the audit holds no note text');
});

test('the panel follows the stage', () => {
  assert.deepEqual(reviewPanel(ticket('review')), { shown: true, accept: true, reject: true, rounds: [] });
  assert.deepEqual(reviewPanel(ticket('rejected')), { shown: true, accept: true, reject: false, rounds: [] });
  for (const stage of ['none', 'planning', 'planner-ended', 'plan-review', 'in-work', 'done']) {
    assert.deepEqual(reviewPanel(ticket(stage)), { shown: false, accept: false, reject: false, rounds: [] }, stage);
  }
  assert.equal(reviewPanel(ticket('review', { status: 'closed' })).accept, false);
  assert.equal(reviewPanel({ ...ticket('review'), kind: 'execution' }).shown, false, 'an execution Bead has no verdict');
});

test('the review rounds read as text and name no person', () => {
  const rounds = [
    { round: 1, verdict: 'rejected', by: 'console', at: '2026-12-10T09:00:00Z', plan_commit: '3f1c2b7a9d8e4f6a', rework: ['SPEC-rw01', '<b>'] },
    { round: 2, verdict: 'accepted', by: 'operator', at: '2026-12-11T09:00:00Z', plan_commit: null, rework: [] },
    { round: 3, verdict: 'maybe' },
  ];
  assert.deepEqual(roundLines(ticket('done', { review: { rounds } })), [
    'Runde 1: abgelehnt über die Console am 2026-12-10T09:00:00Z, Plan-Commit 3f1c2b7a9d8e; Nacharbeit SPEC-rw01.',
    'Runde 2: angenommen vom Betreiber am 2026-12-11T09:00:00Z.',
  ]);
  assert.equal(reviewPanel(ticket('done', { status: 'closed', review: { rounds } })).shown, true, 'a judged ticket keeps its rounds');
});

test('the accept dialog says it signs nothing', () => {
  const dialog = acceptConfirmation(ticket('review'));
  assert.equal(dialog.title, 'Ergebnis von SPEC-ab12 annehmen?');
  assert.ok(dialog.lines.includes('Das unterschreibt nicht den Abnahmebericht der Änderung board-filters: der bleibt dein eigener signierter Commit.'));
  assert.ok(dialog.lines.some((line) => line.includes('keine Person nennt')));
  assert.match(NOT_SIGNED, /unterschreibt nicht den Abnahmebericht der Änderung/);
  // TASK-CS2-005: the close reason is named in plain words, not as the raw code.
  const text = dialog.lines.join('\n');
  assert.ok(dialog.lines.includes('Das Ticket wird als angenommen geschlossen, mit einem Prüfeintrag, der keine Person nennt.'));
  assert.doesNotMatch(text, /accepted|„accepted“/);
});

test('TASK-CS2-005: each verdict outcome is a German line that never repeats the server sentence', () => {
  const server = 'SERVER-ENGLISH-SENTENCE';
  for (const name of ['ticket.accept', 'ticket.reject']) {
    for (const state of ['done', 'refused', 'failed', 'error']) {
      const line = reviewProgress({ state, code: 'some_code', message: server }, name);
      assert.ok(line, `${name} ${state}`);
      assert.ok(!line.includes(server) && !line.includes('some_code'), `${name} ${state}: ${line}`);
    }
  }
});

test('the reject note limit and its counter', () => {
  assert.deepEqual(noteFacts(''), { count: '0 / 4096 Bytes', problem: 'Eine Ablehnung braucht eine Notiz.', ready: false });
  assert.deepEqual(noteFacts('é'.repeat(2048)), { count: '4096 / 4096 Bytes', problem: '', ready: true });
  assert.equal(noteFacts('é'.repeat(2048) + 'x').problem, 'Eine Notiz hat höchstens 4096 Bytes; entferne 1 Byte vor dem Senden.');
  assert.equal(noteFacts('bell\x07').ready, false);
  assert.equal(noteFacts('zero\u200bwidth').ready, false);
  assert.equal(noteFacts('tab\tand\nline').ready, true);
  const dialog = rejectConfirmation(ticket('review'), '\nThe filter forgets its value\nmore');
  assert.equal(dialog.title, 'Ergebnis von SPEC-ab12 ablehnen?');
  assert.ok(dialog.lines.includes('Notiz (34 Bytes): The filter forgets its value'));
  assert.ok(dialog.lines.some((line) => line.includes('offen')));
});

test('A reject asks first and a cancelled dialog sends nothing', async () => {
  const posted = [];
  const ended = await runAction({ name: 'ticket.reject', ticket: 'SPEC-ab12', fields: { note: 'x' },
    ...rejectConfirmation(ticket('review'), 'x') }, {
    confirm: (text) => { posted.push(['confirm', text]); return false; },
    fetch: async (url) => { posted.push(['fetch', url]); return { status: 500, json: async () => ({}) }; },
    randomUUID: () => KEY, wait: async () => {},
  });
  assert.deepEqual(ended, { state: 'cancelled' });
  assert.deepEqual(posted.map(([kind]) => kind), ['confirm'], 'no action is posted');
  assert.match(posted[0][1], /^Ergebnis von SPEC-ab12 ablehnen\?/);
});

test('the review section offers Accept with its unsigned line and Reject behind a valid note', () => {
  const pressed = [];
  const section = reviewSection(ticket('review'), {
    onAccept: () => pressed.push('accept'), onReject: (note) => pressed.push(['reject', note]),
  });
  const buttons = find(section, (n) => n.tag === 'button');
  assert.deepEqual(buttons.map((b) => b.attrs['data-action']), ['ticket.accept', 'ticket.reject']);
  assert.ok(textOf(section).includes(NOT_SIGNED));
  const [, reject] = buttons;
  const [note] = find(section, (n) => n.tag === 'textarea');
  const [count] = find(section, (n) => n.attrs.class === 'field-count');
  assert.equal(reject.disabled, true, 'Reject waits for a note');
  reject.fire('click');
  assert.deepEqual(pressed, []);
  note.value = 'The filter forgets its value';
  note.fire('input');
  assert.deepEqual([reject.disabled, count.textContent], [false, '28 / 4096 Bytes']);
  reject.fire('click');
  buttons[0].fire('click');
  assert.deepEqual(pressed, [['reject', 'The filter forgets its value'], 'accept']);
});

test('Reviews displays criterion proof and keeps the manual verdict independent', () => {
  const source = { id: 'SPEC-ab12', title: 'Search result review', kind: 'ticket', stage: 'review', status: 'open',
    plan: { change: 'search', plan_commit: 'b'.repeat(40), release: { plan_commit: 'a'.repeat(40) } },
    results: { approved_revision: 'a'.repeat(40), criteria: [
      { id: 'specs/search/spec.md#empty-search--no-matches', requirement: 'Empty search', title: 'No matches',
        status: 'current', reason: 'Passing evidence names this approved revision.',
        evidence: [{ id: 'specs/search/spec.md#empty-search--no-matches', tested_revision: 'a'.repeat(40),
          result: 'passed', source: 'summary', at: '2026-12-10T12:00:00Z', bead_id: 'SPEC-a1', age_seconds: 3600 }] },
      { id: 'specs/search/spec.md#empty-search--typed', requirement: 'Empty search', title: 'Typed query',
        status: 'absent', reason: 'No evidence explicitly references this criterion.', evidence: [] },
    ], beads: [] }, review: { rounds: [{ round: 1, verdict: 'accepted', return_path: 'unknown' }] } };
  const evidence = reviewEvidence(source);
  const nodes = reviewsNodes({ loading: false, failure: null, tickets: [{ ticket: source, evidence }], omitted: 0 });
  const criteria = nodes.flatMap((root) => find(root, (node) => node.tag === 'li' && node.attrs['data-criterion']));
  assert.deepEqual(criteria.map((node) => node.attrs['data-criterion']), ['current', 'absent']);
  const content = nodes.map(textOf).join(' ');
  assert.ok(content.includes('Typed query'));
  assert.ok(content.includes('No evidence explicitly references this criterion.'));
  assert.ok(content.includes('getestet aaaaaaaaaaaa'));
  assert.ok(content.includes('vor 1 h'));
  assert.ok(content.includes('accepted'), 'the independent owner verdict stays visible even with an absent criterion');
});

test('at stage rejected Accept and the send-backs are offered, and no stage before review offers a control', () => {
  // TASK-BRD-004: at `rejected` the ticket keeps "Back to planner" and "Back to Leads" beside Accept.
  const rejected = reviewSection(ticket('rejected'));
  assert.deepEqual(find(rejected, (n) => n.tag === 'button').map((b) => b.attrs['data-action']),
    ['ticket.accept', 'ticket.plan', 'ticket.rework']);
  assert.equal(find(rejected, (n) => n.tag === 'textarea').length, 0);
  for (const stage of ['planning', 'plan-review', 'in-work']) {
    const nodes = ticketNodes({ ...ticket(stage), title: 't', labels: [], dependencies: [], dependents: [], children: [] });
    assert.equal(nodes.filter((n) => n.attrs?.['data-review'] !== undefined).length, 0, stage);
  }
});

test('the progress lines of a verdict', () => {
  assert.equal(reviewProgress({ state: 'running' }), 'Das Urteil wird festgehalten…');
  assert.equal(reviewProgress({ state: 'refused', code: 'not_in_review', message: 'SPEC-ab12 is at stage in-work' }),
    'Kein Urteil festgehalten: Nogging hat es abgelehnt. Das Ticket wird neu gelesen.');
  assert.equal(reviewProgress({ state: 'done', message: 'accepted the result of SPEC-ab12' }, 'ticket.accept'), 'Angenommen: Das Ticket ist geschlossen.');
  assert.equal(reviewProgress({ state: 'done', message: 'rejected the result' }, 'ticket.reject'), 'Abgelehnt: Deine Notiz steht im Ticket.');
  assert.equal(reviewProgress({ state: 'failed', message: 'nogg crashed' }), 'Kein Urteil festgehalten: Die Aktion ist fehlgeschlagen.');
  assert.equal(reviewProgress({ state: 'cancelled' }), '');
});

// ---- route level: the real server, a stub `scripts/nogg` ----

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const envelope = (data, error) => JSON.stringify({ api_version: 1, generated_at: '2026-12-11T09:30:00Z',
  ...(error ? { error } : { data }) });

async function startConsole(stub = {}) {
  const made = makeRoot(stub);
  const stateDir = join(made.root, 'state');
  readOrCreateSecret(stateDir);
  const nogg = createNoggClient({ root: made.root, env: { ...stubEnv(), CONSOLE_TEST_STATE_DIR: stateDir } });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg, stateDir } });
  const bound = await server.listen();
  cleanups.push(async () => {
    await server.close();
    made.remove();
  });
  const host = `127.0.0.1:${bound.port}`;
  const call = (method, path, { body, headers = {} } = {}) => send({ port: bound.port, method, path, body,
    headers: { Host: host, ...(body !== undefined ? { Origin: `http://${host}`, 'Content-Type': 'application/json' } : {}), ...headers } });
  const token = async () => JSON.parse((await call('GET', '/api/v1/csrf')).body).token;
  const post = (name, doc, headers) => call('POST', `/api/v1/actions/${name}`, { body: JSON.stringify(doc), headers });
  const ticketCalls = () => made.calls().filter((line) => line.startsWith('ticket '));
  const grants = () => readFileSync(join(made.root, 'grants.log'), 'utf8').trim().split('\n');
  const settle = async (id) => {
    for (let i = 0; i < 400; i += 1) {
      const answer = JSON.parse((await call('GET', `/api/v1/actions/${id}`)).body).action;
      if (answer.state !== 'running') return answer;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('the action did not end');
  };
  return { call, token, post, ticketCalls, grants, settle };
}

test('An accept or reject without a CSRF token or from another site is refused', async () => {
  const { token, post, call, ticketCalls } = await startConsole();
  const valid = await token();
  const bodies = { 'ticket.accept': { ticket: 'SPEC-ab12', idempotency_key: KEY },
    'ticket.reject': { ticket: 'SPEC-ab12', idempotency_key: KEY, note: 'Wrong colour' } };
  for (const [name, doc] of Object.entries(bodies)) {
    for (const headers of [{}, { 'X-Nogg-Csrf': `${valid}x` }]) {
      const answer = await post(name, doc, headers);
      assert.equal(answer.status, 403, `${name} ${JSON.stringify(headers)}`);
      assert.equal(JSON.parse(answer.body).error.code, 'csrf_required');
    }
    const crossSite = await call('POST', `/api/v1/actions/${name}`, { body: JSON.stringify(doc),
      headers: { Origin: 'https://evil.example', 'X-Nogg-Csrf': valid } });
    assert.equal(crossSite.status, 403, name);
  }
  assert.deepEqual(ticketCalls(), [], 'no process starts');
});

test('A repeated reject key calls nogg once, with the note only in the grant', async () => {
  const { token, post, ticketCalls, grants, settle } = await startConsole({
    'ticket reject': { stdout: envelope({ outcome: 'rejected', ticket: 'SPEC-ab12', stage: 'rejected', round: 1 }) } });
  const headers = { 'X-Nogg-Csrf': await token() };
  const doc = { ticket: 'SPEC-ab12', idempotency_key: KEY, note: 'The filter forgets its value' };
  const [first, second] = await Promise.all([post('ticket.reject', doc, headers), post('ticket.reject', doc, headers)]);
  const id = JSON.parse(first.body).action.id;
  assert.equal(JSON.parse(second.body).action.id, id);
  const ended = await settle(id);
  assert.deepEqual([ended.state, ended.code], ['done', 'ok']);
  const again = await post('ticket.reject', doc, headers);
  assert.equal(JSON.parse(again.body).action.id, id, 'a later press with the key returns the same action');
  const calls = ticketCalls();
  assert.equal(calls.length, 1, 'nogg ticket reject runs once, so one note is written');
  assert.match(calls[0], /^ticket reject SPEC-ab12 --grant [0-9a-f]{32}$/);
  assert.ok(!calls[0].includes('forgets'));
  const grant = JSON.parse(grants()[0]);
  assert.deepEqual([grant.action, grant.ticket, grant.params], ['ticket.reject', 'SPEC-ab12',
    { note: 'The filter forgets its value', key: KEY, return_path: 'later' }]);
});

test('A verdict at the wrong stage is refused through the grant path', async () => {
  const { token, post, ticketCalls, grants, settle } = await startConsole({
    'ticket accept': { status: 1, stdout: envelope(null, { code: 'not_in_review', message: 'SPEC-ab12 is at stage in-work' }) } });
  const answer = await post('ticket.accept', { ticket: 'SPEC-ab12', idempotency_key: KEY }, { 'X-Nogg-Csrf': await token() });
  assert.equal(answer.status, 202);
  const ended = await settle(JSON.parse(answer.body).action.id);
  assert.deepEqual([ended.state, ended.code, ended.message], ['refused', 'not_in_review', 'SPEC-ab12 is at stage in-work']);
  assert.equal(ticketCalls().length, 1);
  assert.equal(JSON.parse(grants()[0]).action, 'ticket.accept', 'the call went through a grant');
});
