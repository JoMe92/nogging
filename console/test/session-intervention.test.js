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

test('the panel separates scope discussion from sending and confirms a dirty-tree stop', async () => {
  const calls = [];
  const panel = createInterventionPanel({ name: 'sf-lead-a', randomUUID: () => 'e'.repeat(32), reload: () => {},
    run: async (request) => { calls.push(request); return { state: 'done', message: 'confirmed' }; } });
  const root = new FakeNode('div');
  root.appendChild(panel.node);
  panel.update({ session: 'sf-lead-a', instance: 'a'.repeat(16), bead: 'SPEC-abc', task: 'TASK-NCW-025', active: true,
    worktree: { state: 'dirty', paths: ['src/change.js'], fingerprint: 'b'.repeat(64) } });
  assert.ok(find(root, (node) => node.tag === 'a' && node.getAttribute('href') === '#/planner'));
  assert.match(textOf(root), /Nothing from this guidance is copied/);
  assert.match(textOf(root), /src\/change.js/);
  const stop = find(root, (node) => node.tag === 'button' && textOf(node) === 'Review and stop Lead');
  await stop.listeners.click[0]();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'session.intervene');
  assert.equal(calls[0].fields.action, 'stop');
  assert.match(calls[0].lines.join('\n'), /src\/change.js/);
});
