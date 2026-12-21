// TASK-AJU-001: a literal pin of the pending-send rules through the chat panel, written before the
// rules move out of chat.js; every case must hold unchanged after the move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/fake-dom.js';
import { createChatPanel, PENDING_MARK_MS } from '../web/chat.js';
import { createPendingSends } from '../web/chat-pending.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_DIR } from './helpers/root.js';

const identity = { session: 'nogg-orchestrator-x', agent: 'claude', conversation: 'c-1' };
const rows = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ cursor: from + i, sender: 'agent', text: `m${from + i}` }));

function panelWith(messages = rows(1, 3)) {
  const timers = [];
  const panel = createChatPanel({ identity, readCursor: 3, later: (fn, ms) => timers.push({ fn, ms }) });
  panel.apply({ identity, messages, cursor: 3 });
  return { panel, timers, view: () => panel.pending.map(({ id, text, state, baseline }) => [id, text, state, baseline]) };
}

test('pin: the fade delay is 20000 ms', () => {
  assert.equal(PENDING_MARK_MS, 20000);
});

test('pin: accepted results are shown, unverified unconfirmed; refused results and empty text add nothing', () => {
  const { panel, view } = panelWith();
  assert.equal(panel.showPending({ text: ' a ', result: 'sending' }), 'local-1');
  assert.equal(panel.showPending({ id: 's', text: 'b', result: 'started' }), 's');
  assert.equal(panel.showPending({ text: 'c', result: 'queued' }), 'local-2');
  assert.equal(panel.showPending({ text: 'd', result: 'unverified' }), 'local-3');
  for (const result of ['failed', 'refused', undefined, 'faded']) assert.equal(panel.showPending({ text: 'x', result }), null);
  assert.equal(panel.showPending({ text: '   ', result: 'sending' }), null);
  assert.deepEqual(view(), [['local-1', 'a', 'pending', 3], ['s', 'b', 'pending', 3], ['local-2', 'c', 'pending', 3], ['local-3', 'd', 'unconfirmed', 3]]);
});

test('pin: a duplicate id is kept once', () => {
  const { panel, view } = panelWith();
  assert.equal(panel.showPending({ id: 'a', text: 'one', result: 'sending' }), 'a');
  assert.equal(panel.showPending({ id: 'a', text: 'two', result: 'queued' }), 'a');
  assert.deepEqual(view(), [['a', 'one', 'pending', 3]]);
});

test('pin: an answer changes the mark and fades it once after the delay', () => {
  const { panel, timers, view } = panelWith();
  panel.showPending({ id: 'a', text: 'hi', result: 'sending' });
  panel.settleAttempt('a', 'sending');
  panel.settleAttempt('none', 'queued');
  assert.equal(timers.length, 0);
  panel.settleAttempt('a', 'unverified');
  assert.deepEqual(view(), [['a', 'hi', 'unconfirmed', 3]]);
  assert.deepEqual(timers.map((t) => t.ms), [PENDING_MARK_MS]);
  timers[0].fn();
  assert.deepEqual(view(), [['a', 'hi', 'faded', 3]]);
});

test('pin: a drop removes the entry and the fade never brings it back; nothing after dispose', () => {
  const { panel, timers, view } = panelWith();
  panel.showPending({ id: 'a', text: 'hi', result: 'sending' });
  panel.settleAttempt('a', 'queued');
  panel.dropAttempt('a');
  timers[0].fn();
  assert.deepEqual(view(), []);
  panel.showPending({ id: 'b', text: 'hi', result: 'sending' });
  panel.settleAttempt('b', 'queued');
  panel.dispose();
  timers[1].fn();
  assert.deepEqual(panel.pending, []);
  assert.equal(panel.showPending({ text: 'late', result: 'sending' }), null);
});

test('pin: a row settles at most the oldest same-text entry past its baseline, owner rows only', () => {
  const { panel, view } = panelWith();
  panel.showPending({ id: 'a', text: 'hi', result: 'sending' });
  panel.showPending({ id: 'b', text: 'hi', result: 'sending' });
  panel.showPending({ id: 'c', text: 'other', result: 'sending' });
  panel.apply({ messages: [{ cursor: 4, sender: 'agent', text: 'hi' }, { cursor: 5, sender: 'system', text: 'hi' }, { cursor: 6, sender: 'input', text: 'hi' }], cursor: 6 });
  assert.equal(panel.pending.length, 3);
  panel.apply({ messages: [{ cursor: 7, sender: 'owner', text: ' hi ' }], cursor: 7 });
  assert.deepEqual(view().map((p) => p[0]), ['b', 'c']);
  // A later entry takes the newest row read as its baseline.
  panel.showPending({ id: 'd', text: 'hi', result: 'sending' });
  assert.equal(view().at(-1)[3], 7);
});

test('pin: an entry a transcript row replaced stays gone when its answer arrives', () => {
  const { panel, timers } = panelWith();
  panel.showPending({ id: 'a', text: 'hi', result: 'sending' });
  panel.apply({ messages: [{ cursor: 4, sender: 'owner', text: 'hi' }], cursor: 4 });
  panel.settleAttempt('a', 'queued');
  assert.equal(timers.length, 0);
  assert.deepEqual(panel.pending, []);
});

// --- the isolated module, driven with an injected later and fake rows ---

function harness() {
  const timers = [];
  let changes = 0;
  const pending = createPendingSends({ later: (fn, ms) => timers.push({ fn, ms }), onChange: () => { changes += 1; } });
  return { pending, timers, changes: () => changes };
}

test('each accepted result is shown; unverified is marked unconfirmed; refused results add nothing', () => {
  const { pending } = harness();
  for (const result of ['sending', 'started', 'queued']) {
    assert.deepEqual(pending.add({ id: result, text: ' hi ', result, baseline: 4 }), { key: result, added: true });
  }
  pending.add({ id: 'u', text: 'hi', result: 'unverified' });
  assert.deepEqual(pending.state(), [['sending', 'pending'], ['started', 'pending'], ['queued', 'pending'], ['u', 'unconfirmed']]);
  assert.equal(pending.list()[0].text, 'hi');
  assert.equal(pending.list()[0].baseline, 4);
  assert.equal(pending.list()[3].baseline, -1);
  for (const result of ['failed', 'rejected', undefined, 'faded']) assert.equal(pending.add({ text: 'x', result }), null);
  assert.equal(pending.add({ text: '   ', result: 'sending' }), null);
  assert.equal(pending.size, 4);
});

test('a duplicate id is kept once and local ids count up', () => {
  const { pending } = harness();
  assert.deepEqual(pending.add({ id: 'a', text: 'one', result: 'sending' }), { key: 'a', added: true });
  assert.deepEqual(pending.add({ id: 'a', text: 'two', result: 'queued' }), { key: 'a', added: false });
  assert.equal(pending.add({ text: 'x', result: 'sending' }).key, 'local-1');
  assert.equal(pending.add({ text: 'y', result: 'sending' }).key, 'local-2');
  assert.deepEqual(pending.list().map((p) => p.text), ['one', 'x', 'y']);
});

test('settle changes the mark, then fades it once after PENDING_MARK_MS', () => {
  const { pending, timers, changes } = harness();
  pending.add({ id: 'a', text: 'hi', result: 'sending' });
  assert.equal(pending.settle('a', 'sending'), false);
  assert.equal(pending.settle('missing', 'queued'), false);
  assert.equal(timers.length, 0);
  assert.equal(pending.settle('a', 'unverified'), true);
  assert.deepEqual(pending.state(), [['a', 'unconfirmed']]);
  assert.equal(changes(), 1);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, PENDING_MARK_MS);
  timers[0].fn();
  assert.deepEqual(pending.state(), [['a', 'faded']]);
  assert.equal(changes(), 2);
});

test('the fade does not fire after a drop or a clear', () => {
  for (const end of ['drop', 'clear']) {
    const { pending, timers, changes } = harness();
    pending.add({ id: 'a', text: 'hi', result: 'sending' });
    pending.settle('a', 'queued');
    if (end === 'drop') assert.equal(pending.drop('a'), true); else pending.clear();
    const before = changes();
    timers[0].fn();
    assert.equal(changes(), before);
    assert.deepEqual(pending.state(), []);
  }
  const { pending } = harness();
  assert.equal(pending.drop('none'), false);
});

test('a row settles at most the oldest same-text entry past its baseline, owner rows only', () => {
  const { pending } = harness();
  pending.add({ id: 'old', text: 'hi', result: 'sending', baseline: 10 });
  pending.add({ id: 'a', text: 'hi', result: 'sending', baseline: 3 });
  pending.add({ id: 'b', text: 'hi', result: 'sending', baseline: 3 });
  pending.add({ id: 'c', text: 'other', result: 'sending', baseline: 3 });
  pending.settleRows([
    { cursor: 5, sender: 'agent', text: 'hi' },
    { cursor: 6, sender: 'system', text: 'hi' },
    { cursor: 7, sender: 'input', text: 'hi' },
  ]);
  assert.equal(pending.size, 4);
  pending.settleRows([{ cursor: 3, sender: 'owner', text: 'hi' }]);
  assert.equal(pending.size, 4, 'a row at the baseline was known at the tap');
  pending.settleRows([{ cursor: 8, sender: 'owner', text: ' hi ' }]);
  assert.deepEqual(pending.list().map((p) => p.id), ['old', 'b', 'c']);
});

test('an entry a transcript row replaced stays gone when its answer arrives', () => {
  const { pending, timers } = harness();
  pending.add({ id: 'a', text: 'hi', result: 'sending', baseline: 0 });
  pending.settleRows([{ cursor: 1, sender: 'owner', text: 'hi' }]);
  assert.equal(pending.settle('a', 'queued'), false);
  assert.equal(timers.length, 0);
  assert.equal(pending.size, 0);
});

test('the module never imports chat.js', () => {
  const source = readFileSync(join(CONSOLE_DIR, 'web', 'chat-pending.js'), 'utf8');
  const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['./chat-history.js', './chat-markdown.js', './chat-rows.js', './chat-text-rules.js', './dom.js', './messages.js']);
});

// TASK-CIM-003: a pending owner bubble shows the local thumbnails until the transcript holds the message.
test('the pending bubble shows the thumbnails and drops them when the transcript has the message', async () => {
  const { pendingNode } = await import('../web/chat-pending.js');
  const { findAll } = await import('./helpers/fake-dom.js');
  const imgs = (node) => findAll(node, (n) => n.tag === 'img').map((n) => n.getAttribute('src'));
  const pending = createPendingSends({ later: () => {} });
  const thumbs = ['blob:https://console/1', 'blob:https://console/2'];
  assert.deepEqual(pending.add({ id: 'a', text: 'Schau', result: 'sending', baseline: 3, thumbs }), { key: 'a', added: true });
  assert.deepEqual(pending.add({ id: 'b', text: '', result: 'sending', baseline: 3, thumbs: ['blob:https://console/3'] }), { key: 'b', added: true },
    'an image-only message shows too');
  assert.equal(pending.add({ id: 'c', text: '', result: 'sending', thumbs: ['/api/v1/x.jpg', 'https://evil/x.png'] }), null,
    'only local thumbnails, never a server path');
  assert.deepEqual(imgs(pendingNode(pending.list()[0])), thumbs);
  assert.deepEqual(imgs(pendingNode(pending.list()[1])), ['blob:https://console/3']);
  const line = (n) => `[Bild vom Product Owner: /srv/state/chat-images/${String(n).repeat(32)}.jpg]`;
  pending.settleRows([{ cursor: 4, sender: 'owner', text: `Schau\n${line(1)}\n${line(2)}` }]);
  assert.deepEqual(pending.list().map((p) => p.id), ['b'], 'the row with its image lines replaces the pending bubble');
  pending.settleRows([{ cursor: 5, sender: 'owner', text: line(3) }]);
  assert.equal(pending.size, 0);
  // Through the panel: the shown bubble holds the thumbnails, then the transcript row replaces it.
  const panel = createChatPanel({ identity, readCursor: 3, later: () => {} });
  panel.apply({ identity, messages: rows(1, 3), cursor: 3 });
  panel.showPending({ id: 'p', text: 'Hallo', result: 'sending', thumbs: [thumbs[0]] });
  assert.ok(findAll(panel.node, (n) => n.tag === 'img' && n.getAttribute('src') === thumbs[0]).length >= 1);
  panel.apply({ identity, messages: [...rows(1, 3), { cursor: 4, sender: 'owner', text: `Hallo\n${line(4)}` }], cursor: 4 });
  assert.equal(panel.pending.length, 0);
  assert.equal(findAll(panel.node, (n) => n.tag === 'img' && n.getAttribute('src') === thumbs[0]).length, 0, 'the thumbnails are gone');
  assert.equal(findAll(panel.node, (n) => String(n.getAttribute?.('class') ?? '').split(' ').includes('chat-image-chip')).length, 1);
});

// --- TASK-HS3-010: an unverified entry offers a hand resend after 90 s with its first key -----------
import { RESEND_AFTER_MS, RESEND_UNTIL_MS, pendingNode } from '../web/chat-pending.js';
import { SEND_IDEMPOTENCY_MS } from '../server/chat-send.js';

test('TASK-HS3-010: no resend button before 90 s; one appears after, and nothing posts by itself', async () => {
  const timers = [];
  const calls = [];
  // A fixed clock: the expiry delay is at + RESEND_UNTIL_MS - now(), exact only when no millisecond passes.
  const pendings = createPendingSends({ later: (fn, ms) => timers.push({ fn, ms }), now: () => 1_000_000 });
  pendings.add({ id: 'a', text: 'hi', result: 'sending' });
  pendings.settle('a', 'unverified', async () => { calls.push('post'); return 'queued'; });
  assert.equal(hasResend(pendingNode(pendings.list()[0])), false);
  assert.equal(RESEND_AFTER_MS, 90000);
  assert.deepEqual(timers.map((t) => t.ms).sort((x, y) => x - y), [PENDING_MARK_MS, RESEND_AFTER_MS, RESEND_UNTIL_MS]);
  assert.equal(pendings.list()[0].resendable, undefined, 'younger than 90 s: no button');
  assert.equal(await pendings.resend('a'), null, 'a tap before 90 s posts nothing');
  timers.filter((t) => t.ms === RESEND_AFTER_MS).forEach((t) => t.fn());
  assert.equal(pendings.list()[0].resendable, true);
  assert.deepEqual(calls, [], 'no automatic post');
  const node = pendingNode(pendings.list()[0]);
  assert.equal(hasResend(node), true, 'the faded bubble carries the icon button');
  assert.equal(await pendings.resend('a'), 'queued');
  assert.equal(await pendings.resend('a'), null, 'a second tap posts nothing');
  assert.deepEqual(calls, ['post'], 'one tap, one post');
});

function hasResend(node) {
  if (String(node.className ?? '').split(/\s+/).includes('chat-message-resend')) return true;
  return (node.children ?? []).some(hasResend);
}

test('TASK-HS3-010: started or queued answers and an attempt without a resend offer no button; a gone entry neither', () => {
  const timers = [];
  const pendings = createPendingSends({ later: (fn, ms) => timers.push({ fn, ms }) });
  pendings.add({ id: 'q', text: 'q', result: 'sending' });
  pendings.settle('q', 'queued', async () => 'queued');
  pendings.add({ id: 'u', text: 'u', result: 'sending' });
  pendings.settle('u', 'unverified');
  pendings.add({ id: 'g', text: 'g', result: 'sending' });
  pendings.settle('g', 'unverified', async () => 'queued');
  pendings.drop('g');
  for (const t of timers) t.fn();
  assert.deepEqual(pendings.list().map((p) => [p.id, Boolean(p.resendable)]), [['q', false], ['u', false]]);
});

test('TASK-HS3-010: an answer that is ambiguous again offers the button anew after another 90 s', async () => {
  const timers = [];
  const pendings = createPendingSends({ later: (fn, ms) => timers.push({ fn, ms }) });
  pendings.add({ id: 'a', text: 'hi', result: 'sending' });
  pendings.settle('a', 'unverified', async () => 'unverified');
  timers.splice(0).filter((t) => t.ms === RESEND_AFTER_MS).forEach((t) => t.fn());
  assert.equal(await pendings.resend('a'), 'unverified');
  assert.equal(pendings.list()[0].resendable, false);
  assert.deepEqual(timers.map((t) => t.ms), [RESEND_AFTER_MS]);
});

test('TASK-HS3-010: the offer ends 2 min inside the server repeat window, one shared constant', () => {
  assert.equal(RESEND_UNTIL_MS, SEND_IDEMPOTENCY_MS - 120000);
  assert.ok(RESEND_UNTIL_MS >= RESEND_AFTER_MS);
});

test('TASK-HS3-010: after the bound no button exists and resend posts nothing', async () => {
  let clock = 1000;
  const timers = [];
  const calls = [];
  const pendings = createPendingSends({ later: (fn, ms) => timers.push({ fn, ms }), now: () => clock });
  pendings.add({ id: 'a', text: 'hi', result: 'sending' });
  pendings.settle('a', 'unverified', async () => { calls.push(1); return 'unverified'; });
  clock += RESEND_UNTIL_MS;
  // A late 90 s timer (a sleeping phone) fires after the bound: still no button.
  timers.filter((t) => t.ms === RESEND_AFTER_MS).forEach((t) => t.fn());
  assert.equal(pendings.list()[0].resendable, false);
  assert.equal(hasResend(pendingNode(pendings.list()[0])), false);
  assert.equal(pendings.list()[0].resend, undefined, 'the resend is dropped');
  assert.equal(await pendings.resend('a'), null);
  assert.deepEqual(calls, []);
});

test('TASK-HS3-010: a shown button expires at the bound; an ambiguous resend near it is not offered again', async () => {
  let clock = 0;
  const timers = [];
  const pendings = createPendingSends({ later: (fn, ms) => timers.push({ fn, ms }), now: () => clock });
  pendings.add({ id: 'a', text: 'hi', result: 'sending' });
  pendings.settle('a', 'unverified', async () => 'unverified');
  timers.filter((t) => t.ms === RESEND_AFTER_MS).forEach((t) => t.fn());
  assert.equal(pendings.list()[0].resendable, true);
  clock = RESEND_UNTIL_MS - 1000;
  timers.length = 0;
  assert.equal(await pendings.resend('a'), 'unverified');
  timers.forEach((t) => { clock += t.ms; t.fn(); });
  assert.equal(pendings.list()[0].resendable, false);
  const expiry = createPendingSends({ later: (fn, ms) => timers.push({ fn, ms }), now: () => 0 });
  timers.length = 0;
  expiry.add({ id: 'b', text: 'b', result: 'sending' });
  expiry.settle('b', 'unverified', async () => 'queued');
  timers.forEach((t) => t.fn());
  assert.equal(expiry.list()[0].resendable, false, 'the expiry timer removes a shown button');
  assert.equal(await expiry.resend('b'), null);
});

test('TASK-HS3-010: a refused resend shows a quiet note and is not offered again', async () => {
  const timers = [];
  const pendings = createPendingSends({ later: (fn, ms) => timers.push({ fn, ms }) });
  pendings.add({ id: 'a', text: 'hi', result: 'sending' });
  pendings.settle('a', 'unverified', async () => 'refused');
  timers.filter((t) => t.ms === RESEND_AFTER_MS).forEach((t) => t.fn());
  assert.equal(await pendings.resend('a'), 'refused');
  const entry = pendings.list()[0];
  assert.equal(entry.resendRefused, true);
  assert.equal(hasResend(pendingNode(entry)), false);
  assert.equal(await pendings.resend('a'), null);
  timers.forEach((t) => t.fn());
  assert.equal(pendings.list()[0].resendable, false);
});

test('TASK-HS3-010: a transcript confirmation before 90 s leaves no button and resend posts nothing', async () => {
  const timers = [];
  const calls = [];
  const pendings = createPendingSends({ later: (fn, ms) => timers.push({ fn, ms }) });
  pendings.add({ id: 'a', text: 'hi', result: 'sending', baseline: 3 });
  pendings.settle('a', 'unverified', async () => { calls.push(1); return 'queued'; });
  pendings.settleRows([{ cursor: 4, sender: 'owner', text: 'hi' }]);
  assert.equal(pendings.size, 0, 'the transcript replaced the entry');
  timers.forEach((t) => t.fn());
  assert.equal(pendings.size, 0);
  assert.equal(await pendings.resend('a'), null);
  assert.deepEqual(calls, []);
});

// --- TASK-HS6-004 (design Decision 4): a bubble settles once, whichever read brings its row ------
test('TASK-HS6-004: a row settles one entry once, also when a later read brings it again', () => {
  const pending = createPendingSends({ later: () => {} });
  pending.add({ id: 'a', text: 'hi', result: 'sending', baseline: 3 });
  pending.add({ id: 'b', text: 'hi', result: 'sending', baseline: 3 });
  pending.settleRows([{ cursor: 5, sender: 'owner', text: 'hi' }]);
  pending.settleRows([{ cursor: 5, sender: 'owner', text: 'hi' }]);
  assert.deepEqual(pending.list().map((p) => p.id), ['b'], 'the same row never settles a second bubble');
});

const owner = (cursor, text) => ({ cursor, sender: 'owner', text });
const agentRows = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ cursor: from + i, sender: 'agent', text: `a${from + i}` }));

test('TASK-HS6-004: the bubble settles when a gap read brings its row', async () => {
  const panel = createChatPanel({ identity, readCursor: 3, later: () => {},
    loadPage: async () => ({ page: true, messages: [...agentRows(11, 14), owner(15, 'hallo')], older: 10, cursor: 40 }) });
  panel.apply({ identity, messages: agentRows(1, 3), cursor: 10 });
  panel.showPending({ id: 'p', text: 'hallo', result: 'sending' });
  panel.apply({ identity, gap: true, older: 30, messages: agentRows(31, 40), cursor: 40 });
  assert.equal(panel.pending.length, 1, 'the row lies in the gap');
  assert.equal(panel.gaps.length, 1);
  await panel.recover(1);
  assert.equal(panel.pending.length, 0, 'the gap read settled it');
});

test('TASK-HS6-004: the bubble settles when the latest read brings its row', async () => {
  const panel = createChatPanel({ identity, readCursor: 3, later: () => {},
    loadLatest: async () => ({ messages: [...agentRows(50, 59), owner(60, 'hallo')], older: 49, cursor: 60, latest: owner(60, 'hallo') }) });
  panel.apply({ identity, messages: agentRows(1, 3), cursor: 10 });
  panel.showPending({ id: 'p', text: 'hallo', result: 'sending' });
  panel.apply({ identity, messages: [], cursor: 10, latest: { cursor: 60, sender: 'owner' } });
  assert.equal(panel.pending.length, 1);
  await panel.jumpLatest();
  assert.equal(panel.pending.length, 0, 'the latest read settled it');
});

test('TASK-HS6-004: a row at or below the transport cursor at the tap never settles a bubble', async () => {
  const panel = createChatPanel({ identity, readCursor: 3, later: () => {},
    loadPage: async () => ({ page: true, messages: [owner(2, 'hallo')], older: null, cursor: 10 }) });
  panel.apply({ identity, messages: agentRows(3, 4), older: 2, cursor: 10 });
  panel.showPending({ id: 'p', text: 'hallo', result: 'sending' });
  await panel.loadOlder();
  assert.equal(panel.pending.length, 1, 'an older page with the same text is not this send');
});

// --- TASK-SNC-006 (console-simple-new-chat Decision 4): the starting conversation ------------------
import { find as findNode, findAll as findNodes, hasClass, textOf, FakeNode } from './helpers/fake-dom.js';
import { createChatStarts } from '../web/chat-starts.js';
import { renderStartingConversation, startingState } from '../web/chat-start-view.js';
import { startRefusal, START_CODES } from '../web/quick-capture.js';
import { parseRoute } from '../web/router.js';
import { readStartedHere } from '../web/chat-read-state.js';

const SNC_SESSION = 'nogg-planning-console-0a1b2c3d';
const memoryStore = () => {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
};
/** A tab's start store whose `session.start` answers when the test releases it. */
function startsOf(store = memoryStore()) {
  const runs = [];
  let n = 0;
  const starts = createChatStarts({ storage: () => store, randomUUID: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    run: (request) => new Promise((resolve) => runs.push({ request, resolve })) });
  return { starts, runs, store };
}
function startingView(starts, key) {
  const container = new FakeNode('main');
  const went = [];
  const leave = renderStartingConversation(container, key, { starts, backHref: '#/board', replace: (hash) => went.push(hash) });
  return { container, went, leave };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
const bubble = (node) => findNodes(node, (n) => hasClass(n, 'chat-message-owner'));
const clickOn = async (node) => { for (const listener of node.listeners.click ?? []) await listener({ target: node }); };

test('SNC-006: the starting address is its own route, apart from a session name', () => {
  assert.deepEqual(parseRoute('#/chat/start/00000000-0000-4000-8000-000000000001'), { view: 'chat', params: { start: '00000000-0000-4000-8000-000000000001' } });
  assert.equal(parseRoute('#/chat/start/not-a-key').params.start, undefined);
  assert.deepEqual(parseRoute('#/chat/' + SNC_SESSION), { view: 'chat', params: { name: SNC_SESSION } });
});

test('SNC-006: the owner\'s bubble "Wird gesendet" shows before the start returns, with an inactive composer', async () => {
  const { starts, runs } = startsOf();
  const pending = starts.submit({ agent: 'claude', tier: 'standard', text: 'Wie bauen wir den Export?\nDetails' });
  const { container, went } = startingView(starts, pending.key);
  const [own] = bubble(container);
  assert.match(textOf(own), /Wird gesendet/);
  assert.match(textOf(own), /Wie bauen wir den Export\?/);
  assert.match(textOf(findNode(container, (n) => hasClass(n, 'chat-status'))), /Der Chat wird gestartet/);
  const field = findNode(container, (n) => n.tag === 'textarea');
  assert.equal(field.hasAttribute('disabled'), true, 'the composer is inactive');
  assert.equal(textOf(findNode(container, (n) => hasClass(n, 'chat-agent-name'))), 'Wie bauen wir den Export?');
  assert.equal(runs.length, 1, 'the view asks nothing twice');
  assert.deepEqual(went, []);
});

test('SNC-006: a returned session replaces the address (Back skips the starting view); one bubble, none left over', async () => {
  const { starts, runs, store } = startsOf();
  const pending = starts.submit({ agent: 'claude', tier: 'standard', text: 'Ein Thema' });
  const { container, went } = startingView(starts, pending.key);
  runs[0].resolve({ state: 'done', result: { session: SNC_SESSION, first_message: 'sent' } });
  await pending;
  await flush();
  assert.deepEqual(went, ['#/chat/' + SNC_SESSION], 'replaced once, by the real conversation');
  assert.deepEqual(readStartedHere(store), [SNC_SESSION]);
  assert.equal(bubble(container).length, 1, 'the starting view adds no second bubble; it is left behind');
  // The real conversation's panel shows the first row from the transcript only: no local pending entry.
  const panel = createChatPanel({ identity, readCursor: 0 });
  panel.apply({ identity, messages: [{ cursor: 1, sender: 'owner', text: 'Ein Thema' }], cursor: 1 });
  assert.deepEqual(panel.pending, []);
  assert.equal(findNodes(panel.node, (n) => hasClass(n, 'chat-message-owner')).length, 1);
});

test('SNC-006: a first message that was not delivered is said, keeps the text and sends nothing again', async () => {
  const { starts, runs } = startsOf();
  const pending = starts.submit({ agent: 'claude', tier: 'standard', text: 'Ein Thema' });
  const { container, went } = startingView(starts, pending.key);
  runs[0].resolve({ state: 'done', result: { session: SNC_SESSION, first_message: 'failed' } });
  await pending;
  await flush();
  assert.deepEqual(went, []);
  assert.match(textOf(container), /erste Nachricht kam nicht an/);
  assert.match(textOf(bubble(container)[0]), /Ein Thema/);
  assert.doesNotMatch(textOf(bubble(container)[0]), /Wird gesendet/);
  assert.equal(findNode(container, (n) => hasClass(n, 'chat-start-open')).getAttribute('href'), '#/chat/' + SNC_SESSION);
  await starts.resume();
  startingView(starts, pending.key);
  await flush();
  assert.equal(runs.length, 1, 'nothing is sent again, not after a reload either');
});

test('SNC-006: each refusal code shows its German sentence, the text in a field, Senden with the same key and Verwerfen', async () => {
  for (const code of [...START_CODES.filter((c) => c !== 'too_many_starts'), 'something_new']) {
    const { starts, runs } = startsOf();
    const pending = starts.submit({ agent: 'claude', tier: 'standard', text: 'Ein Thema' });
    const { container, went } = startingView(starts, pending.key);
    runs[0].resolve({ state: 'refused', code, message: 'SERVER TEXT /home/x' });
    await pending;
    await flush();
    const said = textOf(findNode(container, (n) => hasClass(n, 'chat-start-notice')));
    assert.equal(said, startRefusal(code), code);
    assert.doesNotMatch(textOf(container), /SERVER TEXT|something_new/);
    assert.equal(findNode(container, (n) => hasClass(n, 'chat-start-text')).value, 'Ein Thema');
    assert.equal(textOf(findNode(container, (n) => hasClass(n, 'chat-start-discard'))), 'Verwerfen');
    await clickOn(findNode(container, (n) => hasClass(n, 'chat-start-send')));
    assert.equal(runs.length, 2);
    assert.equal(runs[1].request.key, runs[0].request.key, 'same key while the text is unchanged');
    assert.deepEqual(went, []);
  }
});

test('SNC-006: a changed text is a new start at its own address; Verwerfen drops the start', async () => {
  const { starts, runs } = startsOf();
  const pending = starts.submit({ agent: 'claude', tier: 'standard', text: 'Ein Thema' });
  const view = startingView(starts, pending.key);
  runs[0].resolve({ state: 'refused', code: 'cap_reached' });
  await pending;
  await flush();
  findNode(view.container, (n) => hasClass(n, 'chat-start-text')).value = 'Ein anderes Thema';
  await clickOn(findNode(view.container, (n) => hasClass(n, 'chat-start-send')));
  assert.notEqual(runs[1].request.key, runs[0].request.key);
  assert.deepEqual(view.went, ['#/chat/start/' + runs[1].request.key]);
  assert.equal(starts.get(pending.key), null, 'the old start is gone');
  runs[1].resolve({ state: 'refused', code: 'cap_reached' });
  await flush();
  const second = startingView(starts, runs[1].request.key);
  await flush();
  await clickOn(findNode(second.container, (n) => hasClass(n, 'chat-start-discard')));
  assert.deepEqual(second.went, ['#/chat']);
  assert.deepEqual(starts.list(), []);
});

test('SNC-006: a reload shows the same view and resumes with the same key', async () => {
  const store = memoryStore();
  const first = startsOf(store);
  const pending = first.starts.submit({ agent: 'claude', tier: 'standard', text: 'Ein Thema' });
  // The reload: a new store over the same tab storage; the view asks again with the stored key, once.
  const again = startsOf(store);
  const { container, went } = startingView(again.starts, pending.key);
  assert.match(textOf(bubble(container)[0]), /Wird gesendet/);
  assert.equal(again.runs.length, 1);
  assert.equal(again.runs[0].request.key, first.runs[0].request.key);
  void again.starts.resume();
  assert.equal(again.runs.length, 1, 'the resume does not double the request');
  again.runs[0].resolve({ state: 'done', result: { session: SNC_SESSION, first_message: 'sent' } });
  await flush();
  assert.deepEqual(went, ['#/chat/' + SNC_SESSION]);
  assert.equal(startingState(null), 'gone');
  const unknown = startingView(again.starts, '00000000-0000-4000-8000-00000000ffff');
  assert.deepEqual(unknown.went, ['#/chat'], 'an unknown or expired start leads to the chat');
});

test('SNC-006: an unchanged text with trailing space is resent with the same key and starts one session', async () => {
  const { starts, runs } = startsOf();
  const pending = starts.submit({ agent: 'claude', tier: 'standard', text: 'Ein Thema \n' });
  const { container, went } = startingView(starts, pending.key);
  runs[0].resolve({ state: 'failed', code: 'network' });
  await pending;
  await flush();
  await clickOn(findNode(container, (n) => hasClass(n, 'chat-start-send')));
  assert.equal(runs.length, 2);
  assert.equal(runs[1].request.key, runs[0].request.key, 'same key');
  assert.equal(starts.list().length, 1, 'one start');
  assert.deepEqual(went, []);
});

test('SNC-006: an unknown refusal code gives the generic sentence; every code has its own', () => {
  assert.match(startRefusal('something_new'), /Versuch es später noch einmal/);
  const sentences = new Set([...START_CODES, 'something_new'].map(startRefusal));
  assert.equal(sentences.size, START_CODES.length + 1);
});
