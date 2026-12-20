// TASK-AJX-001: literal pins of the chat conversation-choice rules (choices, route, reply), so the move
// to its own module changes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findAll } from './helpers/fake-dom.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_DIR } from './helpers/root.js';
import * as choices from '../web/chat-choices.js';
import * as chat from '../web/chat.js';

const { chatEligible, chatChoices, chatHref, replyAllowed } = choices;

test('chatEligible: supported runtimes and roles, default claude and lead', () => {
  for (const harness of ['claude', 'codex', 'pi']) {
    for (const role of ['orchestrator', 'planning', 'lead', 'specialist', 'specialist:x']) {
      assert.equal(chatEligible({ name: 's', harness, role }), true, `${harness} ${role}`);
    }
  }
  assert.equal(chatEligible({ name: 's' }), true);
  assert.equal(chatEligible({ name: 's', role: 'researcher' }), false);
  assert.equal(chatEligible({ name: 's', harness: 'agy' }), false);
  assert.equal(chatEligible({ harness: 'claude', role: 'lead' }), false);
  assert.equal(chatEligible(null), false);
});

test('chatChoices: not-ended first, then role order, newest first; malformed groups skipped', () => {
  const groups = {
    orchestrator: [{ name: 'o1', role: 'orchestrator', harness: 'codex', state: 'ended', started_at: '2026-01-03T00:00:00Z' }],
    planning: 'nope',
    execution: [
      { name: 'l1', role: 'lead', started_at: '2026-01-01T00:00:00Z' },
      { name: 'l2', role: 'lead', harness: 'pi', started_at: '2026-01-02T00:00:00Z' },
      { name: 'sp', role: 'specialist:x' },
      { name: 'l1', role: 'lead' },
      null,
      { role: 'lead' },
    ],
  };
  assert.deepEqual(chatChoices(groups), [
    { name: 'l2', role: 'lead', agent: 'pi', ended: false },
    { name: 'l1', role: 'lead', agent: 'claude', ended: false },
    { name: 'o1', role: 'orchestrator', agent: 'codex', ended: true },
  ]);
  assert.deepEqual(chatChoices(undefined), []);
});

test('chatHref percent-encodes the name', () => {
  assert.equal(chatHref('a b/../c'), '#/chat/a%20b%2F..%2Fc');
});

test('replyAllowed for every role and runtime pair', () => {
  const allowed = { orchestrator: ['claude', 'codex'], planning: ['claude', 'codex', 'pi'], lead: ['claude', 'codex', 'pi'] };
  for (const role of ['orchestrator', 'planning', 'lead', 'specialist', 'researcher']) {
    for (const agent of ['claude', 'codex', 'pi', 'agy']) {
      const want = (allowed[role] ?? []).includes(agent);
      assert.equal(replyAllowed({ role, agent, conversation: 'c' }), want, `${role} ${agent}`);
      assert.equal(replyAllowed({ role, agent, conversation: '' }), false);
    }
  }
  assert.equal(replyAllowed({ agent: 'claude', conversation: 'c' }), true);
  assert.equal(replyAllowed(null), false);
});

test('the ticket agent link builds the same href for a name needing encoding', async () => {
  const { agentLink } = await import('../web/views/ticket.js');
  const ticket = { kind: 'ticket', id: 'SPEC-x' };
  const live = { groups: { execution: [{ name: 'a b/c', role: 'lead', bead_id: 'SPEC-x', state: 'running' }] } };
  const holder = agentLink(ticket, live);
  const hrefs = findAll(holder, (node) => node.tag === 'a').map((node) => node.getAttribute('href'));
  assert.deepEqual(hrefs, ['#/chat/a%20b%2Fc']);
});

test('chat.js re-exports the identical functions', () => {
  for (const name of ['chatEligible', 'chatChoices', 'chatHref', 'replyAllowed']) assert.equal(chat[name], choices[name], name);
});

test('chat-choices.js imports only chat-routes.js and touches no DOM', () => {
  const src = readFileSync(join(CONSOLE_DIR, 'web', 'chat-choices.js'), 'utf8');
  const imports = src.match(/^import .*$/gm) ?? [];
  assert.deepEqual(imports, ["import { chatPageHash } from './chat-routes.js';"]);
  const text = src.replace(/^import .*$/gm, '');
  assert.doesNotMatch(text, /\bimport\b|\brequire\(|\bdocument\b|\bwindow\b|innerHTML/);
});
