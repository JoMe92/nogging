// TASK-NCW-017: immutable plan revisions, section-level suggestion review and anchored comments.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPlannerState } from '../server/planner/store.js';
import { createDrafts } from '../server/planner/drafts.js';
import { createPlanArtifacts, PLAN_SECTIONS, validCommentAnchor } from '../server/planner/artifacts.js';

const OWNER = 'a'.repeat(32);
const cleanup = [];
after(() => cleanup.splice(0).forEach((fn) => fn()));
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'nogg-plan-artifact-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console'); mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const state = openPlannerState({ root, stateDir }); const drafts = createDrafts(state);
  const draft = drafts.create(OWNER, {});
  return { draft, plans: createPlanArtifacts(state, drafts) };
}

test('a manual edit creates a recoverable immutable revision and a stale tab cannot replace it', async () => {
  const { draft, plans } = fixture();
  const empty = plans.get(OWNER, draft.id);
  assert.equal(empty.current, null);
  const first = await plans.edit(OWNER, draft.id, { version: empty.version, sections: { goals: 'Keep chat open' } });
  const saved = first.current;
  const second = await plans.edit(OWNER, draft.id, { version: first.version, sections: { goals: 'Keep chat open', exclusions: 'No task is created' } });
  assert.throws(() => plans.edit(OWNER, draft.id, { version: first.version, sections: { goals: 'stale overwrite' } }), (e) => e.code === 'stale_version');
  assert.equal(plans.get(OWNER, draft.id).revisions.length, 2);
  assert.equal((await plans.compare(OWNER, draft.id, saved.id, second.current.id)).sections[0].section, 'exclusions');
});

test('a late suggestion stays reviewable and conflicting owner text is never overwritten', async () => {
  const { draft, plans } = fixture();
  const first = await plans.edit(OWNER, draft.id, { version: 0, sections: { goals: 'Original' } });
  const proposal = await plans.propose(OWNER, draft.id, { version: first.version, base_revision: first.current.id,
    sections: { goals: 'Suggested', users: 'Maintainers' } });
  const suggestionId = proposal.proposals[0].id;
  const ownerEdit = await plans.edit(OWNER, draft.id, { version: proposal.version, sections: { goals: 'Owner text', users: '' } });
  const late = await plans.propose(OWNER, draft.id, { version: proposal.version, base_revision: first.current.id,
    sections: { goals: 'Late model text' } });
  assert.equal(late.current.id, ownerEdit.current.id);
  assert.equal(late.proposals.length, 2);
  assert.throws(() => plans.accept(OWNER, draft.id, { version: late.version, proposal: suggestionId, section: 'goals' }), (e) => e.code === 'rebase_conflict');
  const safe = await plans.accept(OWNER, draft.id, { version: late.version, proposal: suggestionId, section: 'users' });
  assert.equal(safe.current.sections.goals, 'Owner text');
  assert.equal(safe.current.sections.users, 'Maintainers');
});

test('comment anchors validate against their exact revision and restoration creates a new revision', async () => {
  const { draft, plans } = fixture();
  const first = await plans.edit(OWNER, draft.id, { version: 0, sections: { goals: 'Build a safe plan' } });
  assert.equal(validCommentAnchor('Build a safe plan', 'safe', 8, 12), true);
  assert.equal(validCommentAnchor('Build a safe plan', 'unsafe', 8, 14), false);
  const commented = await plans.comment(OWNER, draft.id, { version: first.version, revision: first.current.id,
    section: 'goals', start: 8, end: 12, quote: 'safe', text: 'Keep this property.' });
  const edited = await plans.edit(OWNER, draft.id, { version: commented.version, sections: { goals: 'Another plan' } });
  const restored = await plans.restore(OWNER, draft.id, { version: edited.version, revision: first.current.id });
  assert.notEqual(restored.current.id, first.current.id);
  assert.equal(restored.current.parent, edited.current.id);
  assert.equal(restored.current.sections.goals, 'Build a safe plan');
  assert.equal(restored.comments[0].revision, first.current.id);
  assert.equal(PLAN_SECTIONS.length, 9);
});

test('invalid sections and unowned drafts are refused', async () => {
  const { draft, plans } = fixture();
  assert.throws(() => plans.edit(OWNER, draft.id, { version: 0, sections: { script: '<script>' } }), (e) => e.code === 'bad_plan');
  assert.throws(() => plans.get('b'.repeat(32), draft.id), (e) => e.code === 'unknown_draft');
});
