// TASK-BRD-003: the `ticket.accept` and `ticket.reject` actions, their body rules, grants and
// audit lines, and the review panel of the ticket view. Small (pure): the nogg client is a fake
// that records its argument vector and reads the grant it is given; the view runs on a fake DOM.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { grantsDir } from '../server/grants.js';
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
    ['ticket.reject', 'SPEC-ab12', { note }, '0123456789abcdef']);
  assert.deepEqual([outcome.state, outcome.message],
    ['done', 'rejected the result of SPEC-ab12 (round 2); the note is on the ticket and it stays open']);
  assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is removed after the call');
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
    'Round 1: rejected from the Console at 2026-12-10T09:00:00Z, plan commit 3f1c2b7a9d8e; rework SPEC-rw01.',
    'Round 2: accepted by the operator at 2026-12-11T09:00:00Z.',
  ]);
  assert.equal(reviewPanel(ticket('done', { status: 'closed', review: { rounds } })).shown, true, 'a judged ticket keeps its rounds');
});

test('the accept dialog says it signs nothing', () => {
  const dialog = acceptConfirmation(ticket('review'));
  assert.equal(dialog.title, 'Accept the result of SPEC-ab12?');
  assert.ok(dialog.lines.includes('This does not sign the acceptance report of change board-filters: that stays your own signed commit.'));
  assert.ok(dialog.lines.some((line) => line.includes('names no person')));
  assert.match(NOT_SIGNED, /does not sign the change's acceptance report/);
});

test('the reject note limit and its counter', () => {
  assert.deepEqual(noteFacts(''), { count: '0 / 4096 bytes', problem: 'A rejection needs a note.', ready: false });
  assert.deepEqual(noteFacts('é'.repeat(2048)), { count: '4096 / 4096 bytes', problem: '', ready: true });
  assert.equal(noteFacts('é'.repeat(2048) + 'x').problem, 'A note is at most 4096 bytes.');
  assert.equal(noteFacts('bell\x07').ready, false);
  assert.equal(noteFacts('zero\u200bwidth').ready, false);
  assert.equal(noteFacts('tab\tand\nline').ready, true);
  const dialog = rejectConfirmation(ticket('review'), '\nThe filter forgets its value\nmore');
  assert.equal(dialog.title, 'Reject the result of SPEC-ab12?');
  assert.ok(dialog.lines.includes('Note (34 bytes): The filter forgets its value'));
  assert.ok(dialog.lines.some((line) => line.includes('stays open')));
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
  assert.match(posted[0][1], /^Reject the result of SPEC-ab12\?/);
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
  assert.deepEqual([reject.disabled, count.textContent], [false, '28 / 4096 bytes']);
  reject.fire('click');
  buttons[0].fire('click');
  assert.deepEqual(pressed, [['reject', 'The filter forgets its value'], 'accept']);
});

test('at stage rejected only Accept is offered, and no stage before review offers a control', () => {
  const rejected = reviewSection(ticket('rejected'));
  assert.deepEqual(find(rejected, (n) => n.tag === 'button').map((b) => b.attrs['data-action']), ['ticket.accept']);
  assert.equal(find(rejected, (n) => n.tag === 'textarea').length, 0);
  for (const stage of ['planning', 'plan-review', 'in-work']) {
    const nodes = ticketNodes({ ...ticket(stage), title: 't', labels: [], dependencies: [], dependents: [], children: [] });
    assert.equal(nodes.filter((n) => n.attrs?.['data-review'] !== undefined).length, 0, stage);
  }
});

test('the progress lines of a verdict', () => {
  assert.equal(reviewProgress({ state: 'running' }), 'Recording the verdict…');
  assert.equal(reviewProgress({ state: 'refused', code: 'not_in_review', message: 'SPEC-ab12 is at stage in-work' }),
    'Refused: SPEC-ab12 is at stage in-work.');
  assert.equal(reviewProgress({ state: 'cancelled' }), '');
});
