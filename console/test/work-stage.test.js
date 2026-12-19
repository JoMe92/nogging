// TASK-CFT-001 (small, pure): the work-stage rule of console-chat-first-stage-3 Decision 1, table-driven.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, groupWork, stateLabel, stateWord, workStage, workerText } from '../web/work-stage.js';

const NOW = Date.parse('2026-12-19T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();

test('every ticket stage, execution status, draft and unknown value maps to its stage', () => {
  const human = (stage, status = 'open') => ({ kind: 'ticket', stage, status });
  const exec = (status) => ({ kind: 'execution', status });
  const table = [
    [{ draft: true }, 'idea'], [{ draft: true, archived: true }, null],
    [human('none'), 'idea'], [human('planning'), 'idea'], [human('planner-ended'), 'idea'], [human('what-is-this'), 'idea'],
    [human(undefined), 'idea'], [human('plan-review'), 'planned'], [human('in-work'), 'running'],
    [human('review'), 'review'], [human('rejected'), 'review'], [human('done', 'closed'), 'done'], [human('review', 'closed'), 'done'],
    [human('plan-review', 'deferred'), 'planned'],
    [exec('open'), 'planned'], [exec('deferred'), 'planned'], [exec('in_progress'), 'running'], [exec('blocked'), 'running'],
    [exec('closed'), 'done'], [exec('strange'), 'planned'],
    [null, null],
  ];
  for (const [item, want] of table) assert.equal(workStage(item), want, JSON.stringify(item));
  assert.deepEqual(STAGES.map((s) => s.label), ['Idee', 'Geplant', 'Läuft', 'Prüfen', 'Fertig']);
});

test('every session status and state maps to one of the four state words', () => {
  const statuses = ['working', 'idle', 'limit', 'blocked', 'needs_input', 'done', 'stopped', 'failed', 'unknown', undefined];
  const want = {
    running: { needs_input: 'needs', blocked: 'needs', failed: 'error', limit: 'error' },
    ended: { needs_input: 'needs', blocked: 'needs', failed: 'error', limit: 'error', done: 'done', stopped: 'done' },
  };
  for (const state of ['running', 'idle', 'ended']) {
    for (const status of statuses) {
      const word = stateWord({ state, status });
      const expected = (state === 'ended' ? want.ended : want.running)[status] ?? (state === 'ended' ? 'error' : 'working');
      assert.equal(word, expected, `${state}/${status}`);
      assert.ok(['braucht dich', 'Fehler', 'fertig', 'arbeitet'].includes(stateLabel(word)));
    }
  }
  assert.equal(stateWord({ ended_at: '2026-12-01T00:00:00Z', status: 'done' }), 'done');
  assert.equal(stateWord(null), 'working');
});

test('the rows equal the pinned group plus the five stages, and a waiting ticket appears only pinned', () => {
  const tickets = [
    { id: 'A', kind: 'ticket', status: 'open', stage: 'none' },
    { id: 'B', kind: 'ticket', status: 'open', stage: 'review' },
    { id: 'C', kind: 'ticket', status: 'open', stage: 'in-work' },
    { id: 'D', kind: 'ticket', status: 'closed', stage: 'done', closed_at: iso(NOW - 2 * DAY) },
    { id: 'E', kind: 'ticket', status: 'closed', stage: 'done', closed_at: iso(NOW - 9 * DAY) },
    { id: 'F', kind: 'execution', status: 'open' },
    { id: 'G', kind: 'ticket', status: 'deferred', stage: 'plan-review' },
    { id: 'H', kind: 'execution', status: 'closed', updated_at: iso(NOW - DAY) },
  ];
  const drafts = [{ id: 'd1', title: 'x' }, { id: 'd2', archived: true }];
  const { pinned, groups } = groupWork({ tickets, drafts, waitingBeads: ['B'], nowMs: NOW });
  const ids = (rows) => rows.map((r) => r.item.id);
  assert.deepEqual(ids(pinned), ['B']);
  assert.deepEqual(groups.map((g) => [g.id, ids(g.rows)]), [
    ['idea', ['A', 'd1']], ['planned', ['F', 'G']], ['running', ['C']], ['review', []], ['done', ['D', 'H']],
  ]);
  const all = [...ids(pinned), ...groups.flatMap((g) => ids(g.rows))];
  assert.equal(all.length, new Set(all).size, 'every row appears once');
  assert.equal(all.length, pinned.length + groups.reduce((n, g) => n + g.rows.length, 0));
  assert.equal(groups[1].rows.find((r) => r.item.id === 'G').later, true, 'a deferred ticket keeps its stage, marked später');
});

test('the worker text names the newest running Lead or Planner and its age', () => {
  const sessions = { groups: { execution: [
    { name: 'a', role: 'lead', bead_id: 'X', state: 'running', started_at: iso(NOW - 12 * 60 * 1000) },
    { name: 'b', role: 'lead', bead_id: 'X', state: 'ended', started_at: iso(NOW - 60 * 1000) },
  ], planning: [{ name: 'p', role: 'planning', bead_id: 'Y', state: 'idle', started_at: iso(NOW - 3 * 60 * 1000) }] } };
  assert.equal(workerText('X', sessions, NOW), 'Lead · 12 min');
  assert.equal(workerText('Y', sessions, NOW), 'Planer · 3 min');
  assert.equal(workerText('Z', sessions, NOW), '');
  assert.equal(workerText('X', null, NOW), '');
});
