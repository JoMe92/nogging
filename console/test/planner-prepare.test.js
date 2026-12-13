// TASK-NCW-019: Prepare is a deterministic preview and never exports private chat history.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preparePreview } from '../server/planner/prepare.js';

const revision = { id: 'rev-1', digest: 'abc', sections: {
  goals: 'Build the scoped feature', exclusions: 'No unrelated changes', decisions: 'Use the existing planner',
  acceptance_scenarios: 'A required unanswered decision blocks transfer.',
} };

test('selected scope includes prerequisite closure and reports task sizes and dependency edges', () => {
  const preview = preparePreview({ revision, selectedTaskIds: ['child'], tasks: [
    { id: 'base', title: 'Base', size: 'small' },
    { id: 'child', title: 'Selected slice', size: 'standard', dependencies: ['base'] },
  ] });
  assert.deepEqual(preview.task_ids, ['base', 'child']);
  assert.deepEqual(preview.dependencies, [{ task: 'child', prerequisite: 'base' }]);
  assert.equal(preview.tasks[1].size, 'standard');
  assert.equal(preview.blocked, false);
});

test('a cycle, missing prerequisite or required unanswered question blocks the preview', () => {
  const cycle = preparePreview({ revision, tasks: [
    { id: 'a', title: 'A', dependencies: ['b'] }, { id: 'b', title: 'B', dependencies: ['a'] },
  ] });
  assert.equal(cycle.blocked, true);
  assert.ok(cycle.warnings.some((warning) => warning.includes('cycle')));
  const missing = preparePreview({ revision, tasks: [{ id: 'a', title: 'A', dependencies: ['gone'] }] });
  assert.equal(missing.blocked, true);
  assert.match(missing.warnings[0], /Missing prerequisite/);
  assert.equal(preparePreview({ revision, tasks: [], unresolvedQuestions: [{ question: 'Which user?', required: true }] }).blocked, true);
  const gap = preparePreview({ revision, tasks: [], scopeGaps: ['target users are not bounded'] });
  assert.equal(gap.blocked, true);
  assert.deepEqual(gap.unresolved_scope, ['target users are not bounded']);
  assert.equal(preparePreview({ revision, tasks: [], baseRevision: 'old', currentBase: 'new' }).base_changed, true);
});

test('redacts secrets from the exact shared text and refuses duplicate intent and frozen scope', () => {
  const preview = preparePreview({ revision: { ...revision, sections: { goals: 'Ship with api_key=sk-example-secret-token-123456 and normal text' } },
    tasks: [{ id: 'feature', title: 'Enable dispatch', areas: ['dispatch'] }],
    existingTickets: [{ id: 'T-1', title: 'Enable dispatch' }], frozenAreas: ['dispatch'] });
  assert.match(preview.shared_text, /\[redacted\]/);
  assert.doesNotMatch(preview.shared_text, /sk-example-secret/);
  assert.equal(preview.collisions[0].existing_id, 'T-1');
  assert.equal(preview.blocked, true);
  assert.ok(preview.warnings.some((warning) => warning.includes('frozen')));
});

test('preview exposes only public references, selected existing ticket and no private history', () => {
  const preview = preparePreview({ revision, tasks: [{ id: 'one', title: 'One' }], selectedTaskIds: ['one'],
    references: [{ title: 'Public', url: 'https://example.org/ref' }, { title: 'Local', url: 'file:///home/user/private.md' },
      { title: 'Credential URL', url: 'https://user:pass@example.org/x' }],
    existingTickets: [{ id: 'ticket-1', title: 'Existing' }], existingTicketId: 'ticket-1',
    privateHistory: [{ text: 'do not reveal me' }] });
  assert.deepEqual(preview.references, [{ title: 'Public', url: 'https://example.org/ref' }]);
  assert.equal(preview.existing_ticket_id, 'ticket-1');
  assert.equal(JSON.stringify(preview).includes('do not reveal me'), false);
});

test('digest is stable for the same preview and changes when the shared scope changes', () => {
  const one = preparePreview({ revision, tasks: [{ id: 'one', title: 'One' }] });
  assert.equal(one.digest, preparePreview({ revision, tasks: [{ id: 'one', title: 'One' }] }).digest);
  assert.notEqual(one.digest, preparePreview({ revision, tasks: [{ id: 'one', title: 'Changed' }] }).digest);
});
