import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BODY_RULES, parseActionBody } from '../server/actions.js';
import { interveneHandler } from '../server/actions/intervene.js';
import { createInterventionPanel } from '../web/session-intervention.js';
import { FakeNode, find, textOf } from './helpers/fake-dom.js';

const KEY = '123e4567-e89b-12d3-a456-426614174000';
const TARGET = Object.freeze({ action: 'steer', session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc',
  task: 'TASK-NCW-025', confirmed: true, text: 'finish the current test' });
const body = (value) => Buffer.from(JSON.stringify({ ...value, idempotency_key: KEY }));

test('intervention action accepts only confirmed exact-target guidance or stop fields', () => {
  assert.ok(BODY_RULES['session.intervene']);
  const steering = parseActionBody(body(TARGET), 'session.intervene');
  assert.equal(steering.ok, true);
  assert.equal(steering.ticket, 'SPEC-abc');
  assert.equal(steering.params.text, TARGET.text);
  const stop = parseActionBody(body({ action: 'stop', session: TARGET.session, instance: TARGET.instance,
    bead: TARGET.bead, task: TARGET.task, confirmed: true, worktree: 'b'.repeat(64) }), 'session.intervene');
  assert.equal(stop.ok, true);
  for (const bad of [
    { ...TARGET, confirmed: false }, { ...TARGET, action: 'shell' }, { ...TARGET, text: 'x'.repeat(2049) },
    { ...TARGET, terminal: 'bash' }, { ...TARGET, action: 'stop', worktree: 'b'.repeat(64) },
    { ...TARGET, action: 'stop', text: undefined, worktree: 'unknown' },
  ]) {
    assert.equal(parseActionBody(body(bad), 'session.intervene').ok, false, JSON.stringify(bad));
  }
});

test('intervention handler keeps guidance in the private grant, not the argument vector', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-intervention-test-'));
  let seen = null;
  const handler = interveneHandler({
    stateDir,
    nogg: { ticket: async (verb, args) => {
      assert.equal(verb, 'intervene');
      assert.deepEqual(args, ['--grant', args[1]]);
      const path = join(stateDir, 'grants', `${args[1]}.json`);
      seen = JSON.parse(readFileSync(path, 'utf8'));
      return { action: 'steer', result: 'started', message: 'verified' };
    } },
    now: () => 1_800_000_000_000,
  });
  try {
    const ended = await handler({ params: TARGET, actionId: 'c'.repeat(32), sessionHash: 'd'.repeat(16) });
    assert.equal(ended.state, 'done');
    assert.equal(ended.message, 'verified');
    assert.equal(seen.action, 'ticket.intervene');
    assert.equal(seen.ticket, null);
    assert.equal(seen.params.text, TARGET.text);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('the panel sends guidance and stop only for the previewed target and tree', async () => {
  const calls = [];
  const panel = createInterventionPanel({ name: 'sf-lead-a', randomUUID: () => 'e'.repeat(32), reload: () => {},
    run: async (request) => { calls.push(request); return { state: 'done', message: 'confirmed' }; } });
  const root = new FakeNode('div');
  root.appendChild(panel.node);
  panel.update({ session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc', task: 'TASK-NCW-025', active: true,
    worktree: { state: 'dirty', paths: ['src/change.js'], fingerprint: 'b'.repeat(64) } });
  const input = find(root, (node) => node.tag === 'textarea');
  input.value = 'finish this task';
  const guide = find(root, (node) => node.tag === 'button' && textOf(node) === 'Hinweis prüfen und senden');
  await guide.listeners.click[0]();
  assert.deepEqual(calls[0].fields, { action: 'steer', session: 'sf-lead-a', instance: 'a'.repeat(16),
    bead: 'SPEC-abc', task: 'TASK-NCW-025', confirmed: true, text: 'finish this task' });
  const stop = find(root, (node) => node.tag === 'button' && textOf(node) === 'Lead prüfen und stoppen');
  await stop.listeners.click[0]();
  assert.equal(calls[1].name, 'session.intervene');
  assert.deepEqual(calls[1].fields, { action: 'stop', session: 'sf-lead-a', instance: 'a'.repeat(16),
    bead: 'SPEC-abc', task: 'TASK-NCW-025', confirmed: true, worktree: 'b'.repeat(64) });
});

test('the intervention panel is absent without a current authorized action and visible with one', () => {
  const panel = createInterventionPanel({ name: 'sf-lead-a', run: async () => ({}), randomUUID: () => 'e'.repeat(32) });
  assert.equal(panel.node.hidden, true);
  panel.update({ session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc', task: 'TASK-NCW-025', active: true,
    worktree: { state: 'clean', paths: [], fingerprint: 'b'.repeat(64) } });
  assert.equal(panel.node.hidden, false);
  assert.ok(find(panel.node, (node) => node.tag === 'summary'), 'secondary action explanations can be opened by keyboard');
  assert.ok(find(panel.node, (node) => node.tag === 'button' && textOf(node) === 'Hinweis prüfen und senden'));
  assert.ok(find(panel.node, (node) => node.tag === 'button' && textOf(node) === 'Lead prüfen und stoppen'));
  panel.update({ active: false, reason: 'unknown_ownership' });
  assert.equal(panel.node.hidden, true);
});

test('scope handoff creates a private draft with only Bead and task IDs', async () => {
  const made = [];
  const navigated = [];
  const panel = createInterventionPanel({ name: 'sf-lead-a', randomUUID: () => 'e'.repeat(32), reload: () => {}, run: async () => ({ state: 'done' }),
    createDraft: async (title, requestId) => { made.push({ title, requestId }); return { ok: true, body: { draft: { id: 'f'.repeat(32) } } }; },
    navigate: (id) => navigated.push(id),
  });
  const root = new FakeNode('div');
  root.appendChild(panel.node);
  panel.update({ session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc', task: 'TASK-NCW-025', active: true,
    worktree: { state: 'clean', paths: [], fingerprint: 'b'.repeat(64) } });
  const input = find(root, (node) => node.tag === 'textarea');
  input.value = 'private agent text must not be copied';
  const button = find(root, (node) => node.tag === 'button' && textOf(node) === 'Planer-Entwurf für eine Umfangsentscheidung anlegen');
  const asked = globalThis.confirm;
  let dialogs = 0;
  globalThis.confirm = () => { dialogs += 1; return true; };
  try {
    await button.listeners.click[0]();
  } finally {
    globalThis.confirm = asked;
  }
  assert.equal(dialogs, 0, 'the draft button asks no dialog');
  assert.deepEqual(made, [{ title: 'SPEC-abc TASK-NCW-025', requestId: 'e'.repeat(32) }]);
  assert.deepEqual(navigated, ['f'.repeat(32)]);
});

const ACTIVE = Object.freeze({ session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc', task: 'TASK-NCW-025', active: true,
  worktree: { state: 'clean', paths: [], fingerprint: 'b'.repeat(64) } });

test('a session with a conversation points to the chat instead of a steer field', async () => {
  const calls = [];
  const panel = createInterventionPanel({ name: 'sf-lead-a', randomUUID: () => 'e'.repeat(32), reload: () => {},
    run: async (request) => { calls.push(request); return { state: 'done' }; } });
  panel.update(ACTIVE, { chat: '#/chat/sf-lead-a' });
  const link = find(panel.node, (node) => node.tag === 'a' && textOf(node) === 'Im Chat antworten');
  assert.ok(link, 'the chat link is offered');
  assert.equal(link.attributes?.href ?? link.getAttribute?.('href'), '#/chat/sf-lead-a');
  assert.equal(find(panel.node, (node) => node.tag === 'textarea'), null);
  assert.equal(find(panel.node, (node) => node.tag === 'button' && textOf(node) === 'Hinweis prüfen und senden'), null);
  const stop = find(panel.node, (node) => node.tag === 'button' && textOf(node) === 'Lead prüfen und stoppen');
  await stop.listeners.click[0]();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].fields.action, 'stop', 'no steer post');
  assert.notEqual(calls[0].confirm, false, 'Stop still asks');
  assert.ok(calls[0].title && calls[0].ask);
});

test('a session without a conversation keeps the steer field and its confirmation', async () => {
  const calls = [];
  const panel = createInterventionPanel({ name: 'sf-lead-a', randomUUID: () => 'e'.repeat(32), reload: () => {},
    run: async (request) => { calls.push(request); return { state: 'done' }; } });
  panel.update(ACTIVE, { chat: null });
  assert.equal(find(panel.node, (node) => node.tag === 'a' && textOf(node) === 'Im Chat antworten'), null);
  const input = find(panel.node, (node) => node.tag === 'textarea');
  input.value = 'finish this task';
  await find(panel.node, (node) => node.tag === 'button' && textOf(node) === 'Hinweis prüfen und senden').listeners.click[0]();
  assert.equal(calls[0].fields.action, 'steer');
  assert.notEqual(calls[0].confirm, false);
  assert.ok(calls[0].title && calls[0].lines.length);
});
