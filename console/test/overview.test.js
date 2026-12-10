// TASK-CON-003: the overview's model (small, pure): grouping, nesting, ordering, badges,
// status and age text, and that hostile text stays text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  formatAge, groupSessions, harnessBadge, isActive, isEmpty, modelText, sessionHref, statusText, workId,
} from '../web/format.js';
import { CONSOLE_DIR } from './helpers/root.js';

const NOW = Date.parse('2026-12-08T12:00:00Z');

function session(fields) {
  return {
    name: 'sf-lead-a', role: 'lead', parent: null, bead_id: 'SPEC-a', planning_id: null, harness: 'claude',
    backend: 'herdr', requested_model: 'opus', reasoning_effort: 'high', tier: 'complex', profile_label: null,
    lifecycle_state: 'running', status: 'working', status_source: 'herdr', started_at: '2026-12-08T11:00:00Z',
    ended_at: null, exit_reason: null, working_directory: 'nogging', limit_reset_at: null, group: 'execution',
    ...fields,
  };
}

const EXAMPLE = {
  groups: {
    orchestrator: [session({ name: 'orch', role: 'orchestrator', group: 'orchestrator', bead_id: null, backend: 'tmux', status_source: 'event' })],
    planning: [session({ name: 'plan-1', role: 'planning', group: 'planning', bead_id: null, planning_id: 'nogging-console', harness: 'codex' })],
    execution: [
      session({ name: 'spec-old', started_at: '2026-12-08T09:00:00Z', ended_at: '2026-12-08T10:00:00Z', lifecycle_state: 'stopped', status: 'stopped' }),
      session({ name: 'lead-b', started_at: '2026-12-08T10:00:00Z', harness: 'pi' }),
      session({ name: 'spec-b', role: 'specialist:backend-engineer', parent: 'lead-b', started_at: '2026-12-08T11:30:00Z' }),
      session({ name: 'lead-c', started_at: '2026-12-08T11:30:00Z', harness: 'antigravity' }),
      session({ name: 'spec-lost', role: 'specialist:architect', parent: 'lead-gone', started_at: '2026-12-08T11:40:00Z' }),
    ],
    loop: [],
  },
  unmanaged: [{ harness: 'claude', status: 'idle', working_directory: 'nogging', terminal_title: 'hand started' }],
};

test('Roles are grouped', () => {
  const groups = groupSessions(EXAMPLE);
  assert.deepEqual(groups.map((g) => g.title), ['Orchestrator', 'Planning', 'Execution', 'Loops']);
  assert.deepEqual(groups.map((g) => g.count), [1, 1, 5, 0]);
  assert.deepEqual(groups[0].active.map((c) => c.session.name), ['orch']);
  assert.deepEqual(groups[1].active.map((c) => c.session.name), ['plan-1']);
});

test('a specialist nests under its Lead, and stands alone without one', () => {
  const [, , execution] = groupSessions(EXAMPLE);
  const nested = execution.active.find((card) => card.session.name === 'lead-b');
  assert.deepEqual(nested.children.map((s) => s.name), ['spec-b']);
  assert.ok(execution.active.some((card) => card.session.name === 'spec-lost' && card.children.length === 0));
  assert.ok(!execution.active.some((card) => card.session.name === 'spec-b'), 'a nested specialist is not listed twice');
});

test('active cards come newest first, ended ones below', () => {
  const [, , execution] = groupSessions(EXAMPLE);
  assert.deepEqual(execution.active.map((c) => c.session.name), ['spec-lost', 'lead-c', 'lead-b']);
  assert.deepEqual(execution.ended.map((s) => s.name), ['spec-old']);
  assert.equal(isActive(session({ ended_at: '2026-12-08T10:00:00Z' })), false);
  assert.equal(isActive(session({ lifecycle_state: 'failed' })), false);
  assert.equal(isActive(session({ lifecycle_state: 'starting' })), true);
});

test('badges: every harness, and an unknown one stays visible', () => {
  assert.deepEqual(harnessBadge('claude'), { key: 'claude', label: 'Claude Code' });
  assert.deepEqual(harnessBadge('codex'), { key: 'codex', label: 'Codex' });
  assert.deepEqual(harnessBadge('pi'), { key: 'pi', label: 'Pi' });
  assert.deepEqual(harnessBadge('antigravity'), { key: 'agy', label: 'Antigravity' });
  assert.deepEqual(harnessBadge('Mystery-1'), { key: 'unknown', label: 'Mystery-1' });
  assert.deepEqual(harnessBadge(null), { key: 'unknown', label: 'Unknown' });
  assert.equal(harnessBadge('x'.repeat(80)).label.length, 24);
});

test('age formatting', () => {
  const at = (seconds) => new Date(NOW - seconds * 1000).toISOString();
  assert.equal(formatAge(at(2), NOW), 'now');
  assert.equal(formatAge(at(42), NOW), '42 s');
  assert.equal(formatAge(at(5 * 60 + 10), NOW), '5 min');
  assert.equal(formatAge(at(3 * 3600), NOW), '3 h');
  assert.equal(formatAge(at(72 * 3600), NOW), '3 d');
  assert.equal(formatAge(at(-60), NOW), 'now', 'a clock a little ahead is not negative');
  assert.equal(formatAge(null, NOW), '');
  assert.equal(formatAge('not a date', NOW), '');
});

test('status shows its source and a limit shows its reset', () => {
  assert.equal(statusText(session({})), 'Working · herdr');
  assert.match(statusText(session({ status: 'limit', limit_reset_at: '2026-12-08T14:30:00Z', status_source: 'rollout' })), /^Usage limit · resets \d\d:\d\d · rollout$/);
  assert.equal(statusText(session({ status: 'something-new', status_source: 'pane' })), 'Unknown · pane');
  assert.equal(workId(session({})), 'SPEC-a');
  assert.equal(workId(session({ bead_id: null, planning_id: 'p-1' })), 'p-1');
  assert.equal(modelText(session({})), 'opus · high · tier complex');
});

test('Markup in a title stays text', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  assert.equal(harnessBadge(hostile).key, 'unknown');
  assert.equal(harnessBadge(hostile).label, hostile.slice(0, 24), 'handed on as plain text for textContent');
  assert.equal(sessionHref(hostile), `#/session/${encodeURIComponent(hostile)}`);
  assert.doesNotMatch(sessionHref(hostile), /[<>"]/);
  assert.equal(statusText(session({ status: hostile })), 'Unknown · herdr');
  const view = readFileSync(join(CONSOLE_DIR, 'web', 'views', 'overview.js'), 'utf8');
  assert.doesNotMatch(view, /innerHTML|insertAdjacentHTML|outerHTML/);
});

test('An empty system says so', () => {
  assert.equal(isEmpty({ groups: { orchestrator: [], planning: [], execution: [], loop: [] }, unmanaged: [] }), true);
  assert.equal(isEmpty(EXAMPLE), false);
  assert.equal(isEmpty({ groups: { orchestrator: [], planning: [], execution: [], loop: [] }, unmanaged: [{ harness: 'codex' }] }), false);
  assert.equal(isEmpty(null), true);
});

test('A live answer says when the data was last confirmed', async () => {
  const { freshness } = await import('../web/views/overview.js');
  const live = { live: true, fetched_at: '2026-12-08T11:59:30Z', stale: false, error: null, data: {} };
  assert.equal(freshness(live, NOW), 'Live · last confirmed 30 s ago');
  assert.equal(freshness({ ...live, fetched_at: '2026-12-08T11:59:58Z' }, NOW), 'Live · last confirmed just now');
  assert.equal(freshness({ ...live, fetched_at: null }, NOW), 'Live · last confirmed just now');
  assert.equal(freshness({ fetched_at: '2026-12-08T11:59:30Z', stale: false }, NOW), 'Updated 30 s ago');
});
