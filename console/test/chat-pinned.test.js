// TASK-AJY-001: literal pins of the chat pinned cards and the not-running fallback rules, so the move
// to their own module changes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeNode, textOf } from './helpers/fake-dom.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_DIR } from './helpers/root.js';
import * as pinned from '../web/chat-pinned.js';
import * as view from '../web/views/chat.js';

const { pinnedCards, notRunning, askReference } = pinned;

test('notRunning: false for a failed or malformed read, true for unlisted or ended, false for running', () => {
  const name = 'sf-lead-spec-a';
  assert.equal(notRunning(null, name), false);
  assert.equal(notRunning('x', name), false);
  assert.equal(notRunning({}, name), false);
  assert.equal(notRunning({ groups: 'nope' }, name), false);
  assert.equal(notRunning({ groups: { lead: [] } }, name), true, 'unlisted');
  assert.equal(notRunning({ groups: { lead: [{ name, state: 'ended' }] } }, name), true, 'ended');
  assert.equal(notRunning({ groups: { lead: [{ name, state: 'running' }] } }, name), false, 'running');
});

test('askReference: role, name and the Bead or planning identifier', () => {
  assert.equal(askReference('lead', { bead_id: 'SPEC-a' }, 'n1'), 'Zu Lead n1 (Ticket SPEC-a): ');
  assert.equal(askReference('planning', { planning_id: 'plan-x' }, 'n2'), 'Zu Planer n2 (Ticket plan-x): ');
  assert.equal(askReference('lead', null, 'n3'), 'Zu Lead n3: ');
  assert.equal(askReference('lead', { bead_id: '', planning_id: 'p' }, 'n4'), 'Zu Lead n4 (Ticket p): ');
});

const fakeFeed = () => {
  const subs = new Set();
  return {
    subs,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    emit(state) { for (const fn of subs) fn(state); },
  };
};

test('pinnedCards: search read only while a request waits, question card for session-blocked, stop cleans up', () => {
  const name = 'sf-lead-spec-a';
  const feed = fakeFeed();
  const attention = fakeFeed();
  let stopped = 0;
  const card = new FakeNode('div');
  card.textContent = 'the question card';
  let model = null;
  const slots = { nodeFor: () => card, modelOf: () => model, stop: () => { stopped += 1; } };
  const states = [];
  const p = pinnedCards(name, { feed, attention, slots, onQuestion: (on) => states.push(on) });
  assert.ok(p.node);
  assert.ok(feed.subs.size >= 1, 'the search feed is followed');
  assert.equal(attention.subs.size, 1);
  // An unrelated row: no card.
  attention.emit({ reply: { data: { items: [] } } });
  assert.deepEqual(states, []);
  // Another session's blocked row never shows a card in this conversation.
  const other = { kind: 'session-blocked', level: 'act', group: 'decision', ref: 'sf-lead-other', since: '2026-12-11T09:00:00Z', title: 'blocked',
    target: { kind: 'console', href: '#/session/sf-lead-other' }, observation: 'x', affected: [] };
  model = { answerable: true };
  attention.emit({ reply: { data: { items: [other], sections: {} } } });
  assert.deepEqual(states, [], 'no card, no change');
  assert.doesNotMatch(textOf(p.node), /the question card/);
  // This Lead's blocked row with an answerable model: the card is shown.
  const blocked = { kind: 'session-blocked', level: 'act', group: 'decision', ref: name, since: '2026-12-11T09:00:00Z', title: 'blocked',
    target: { kind: 'console', href: `#/session/${name}` }, observation: 'x', affected: [] };
  model = { answerable: true };
  attention.emit({ reply: { data: { items: [blocked], sections: {} } } });
  assert.deepEqual(states, [true]);
  assert.match(textOf(p.node), /the question card/);
  // The row leaves: the card goes.
  attention.emit({ reply: { data: { items: [], sections: {} } } });
  assert.deepEqual(states, [true, false]);
  assert.doesNotMatch(textOf(p.node), /the question card/);
  p.stop();
  assert.equal(feed.subs.size, 0, 'the feed subscription ends');
  assert.equal(attention.subs.size, 0, 'the attention subscription ends');
  assert.equal(stopped, 1, 'the slots stop');
});

test('views/chat.js re-exports the identical functions', () => {
  assert.equal(view.pinnedCards, pinnedCards);
  assert.equal(view.notRunning, notRunning);
  assert.equal(view.askReference, askReference);
});

test('chat-pinned.js imports no view and builds no markup from strings', () => {
  const source = readFileSync(join(CONSOLE_DIR, 'web', 'chat-pinned.js'), 'utf8');
  assert.doesNotMatch(source, /from '\.\/views\//);
  assert.doesNotMatch(source, /innerHTML/);
});

test('the page loads chat-pinned.js before chat.js', () => {
  const html = readFileSync(join(CONSOLE_DIR, 'web', 'index.html'), 'utf8');
  const at = html.indexOf('src="/chat-pinned.js"');
  assert.ok(at > 0 && at < html.indexOf('src="/chat.js"'));
});
