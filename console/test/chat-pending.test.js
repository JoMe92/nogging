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
