// TASK-NCW-017: immutable plan revisions, section-level suggestion review and anchored comments.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPlannerState } from '../server/planner/store.js';
import { createDrafts } from '../server/planner/drafts.js';
import { ArtifactRefused, createPlanArtifacts, PLAN_SECTIONS, validCommentAnchor } from '../server/planner/artifacts.js';

const OWNER = 'a'.repeat(32);
const cleanup = [];
after(() => cleanup.splice(0).forEach((fn) => fn()));
function fixture(knownSources = new Set()) {
  const root = mkdtempSync(join(tmpdir(), 'nogg-plan-artifact-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console'); mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const state = openPlannerState({ root, stateDir }); const drafts = createDrafts(state);
  const draft = drafts.create(OWNER, {});
  return { draft, plans: createPlanArtifacts(state, drafts, { evidenceIds: () => knownSources }) };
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
  assert.equal(PLAN_SECTIONS.length, 10);
});

test('invalid sections and unowned drafts are refused', async () => {
  const { draft, plans } = fixture();
  assert.throws(() => plans.edit(OWNER, draft.id, { version: 0, sections: { script: '<script>' } }), (e) => e.code === 'bad_plan');
  assert.throws(() => plans.get('b'.repeat(32), draft.id), (e) => e.code === 'unknown_draft');
});

test('a plan cannot save a source ID that is missing from this draft\'s evidence', async () => {
  const known = new Set(['d'.repeat(32)]);
  const { draft, plans } = fixture(known);
  assert.throws(() => plans.edit(OWNER, draft.id, { version: 0, sections: { source_ids: 'e'.repeat(32) } }), (e) => e.code === 'missing_evidence');
  const saved = await plans.edit(OWNER, draft.id, { version: 0, sections: { source_ids: [...known][0] } });
  assert.equal(saved.current.sections.source_ids, 'd'.repeat(32));
});

test('diagram selection and rationale stay bound to the reviewed revision through restore and compare', async () => {
  const { draft, plans } = fixture();
  const diagrams = JSON.stringify({ alternatives: [{ id: 'tabs', label: 'Bottom tabs', description: 'One pane', layout: {
    type: 'screen', width: 360, height: 640, nodes: [{ id: 'chat', label: 'Chat', x: 8, y: 8 }], edges: [],
  } }, { id: 'split', label: 'Split view', description: 'Two panes', layout: {
    type: 'screen', width: 800, height: 600, nodes: [{ id: 'chat', label: 'Chat', x: 8, y: 8 }], edges: [],
  } }], selected: 'tabs', rationale: 'Keeps a phone focused.' });
  const selected = await plans.edit(OWNER, draft.id, { version: 0, sections: { diagrams } });
  const changed = await plans.edit(OWNER, draft.id, { version: selected.version, sections: { goals: 'A later goal' } });
  const diff = await plans.compare(OWNER, draft.id, selected.current.id, changed.current.id);
  assert.equal(diff.sections.some((section) => section.section === 'diagrams'), true);
  const restored = await plans.restore(OWNER, draft.id, { version: changed.version, revision: selected.current.id });
  const restoredDiagrams = JSON.parse(restored.current.sections.diagrams);
  assert.equal(restoredDiagrams.selected, 'tabs');
  assert.equal(restoredDiagrams.rationale, 'Keeps a phone focused.');
});

test('invalid diagram JSON leaves the current plan version untouched', async () => {
  const { draft, plans } = fixture();
  assert.throws(() => plans.edit(OWNER, draft.id, { version: 0, sections: { diagrams: '<svg/>' } }), (e) => e.code === 'bad_plan');
  const cyclic = { alternatives: [{ id: 'loop', label: 'Loop', layout: { type: 'graph', width: 200, height: 100,
    nodes: [{ id: 'a', label: 'A', x: 0, y: 0 }, { id: 'b', label: 'B', x: 100, y: 0 }],
    edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }] } }], selected: null, rationale: '' };
  assert.throws(() => plans.edit(OWNER, draft.id, { version: 0, sections: { diagrams: JSON.stringify(cyclic) } }), (e) => e.code === 'bad_plan');
  assert.throws(() => plans.edit(OWNER, draft.id, { version: 0, sections: { diagrams: JSON.stringify({
    alternatives: [], selected: 'external', rationale: 'x',
  }) } }), (e) => e.code === 'bad_plan');
  assert.equal(plans.get(OWNER, draft.id).version, 0);
  assert.equal(plans.get(OWNER, draft.id).current, null);
  const validEmpty = await plans.edit(OWNER, draft.id, { version: 0, sections: { diagrams: '{}' } });
  assert.equal(validEmpty.current.sections.diagrams, '{"alternatives":[],"selected":null,"rationale":""}');
});

test('a valid diagram section may use its full 12 KiB allowance', async () => {
  const { draft, plans } = fixture();
  const layout = { type: 'screen', width: 360, height: 640,
    nodes: Array.from({ length: 16 }, (_, index) => ({ id: `item-${index}`, label: `Item ${index}`,
      description: 'Readable detail '.repeat(34), x: 8, y: index * 36 })), edges: [] };
  const diagrams = JSON.stringify({ alternatives: [{ id: 'mobile', label: 'Mobile screen', layout }], selected: null, rationale: '' });
  assert.ok(Buffer.byteLength(diagrams) > 6000);
  const saved = await plans.edit(OWNER, draft.id, { version: 0, sections: { diagrams } });
  assert.equal(Buffer.byteLength(saved.current.sections.diagrams) > 6000, true);
});

test('diagram section accepts exactly 12 KiB and reports a typed refusal above it', async () => {
  const { draft, plans } = fixture();
  const doc = { alternatives: [{ id: 'mobile', label: 'Mobile screen', description: '', layout: { type: 'screen', width: 360, height: 640,
    nodes: Array.from({ length: 18 }, (_, index) => ({ id: `item-${index}`, label: `Item ${index}`,
      description: index < 17 ? 'x'.repeat(600) : '', x: 8, y: index * 36 })), edges: [] } }], selected: null, rationale: '' };
  const gap = 12000 - Buffer.byteLength(JSON.stringify(doc));
  assert.ok(gap >= 0 && gap <= 600, `fixture can reach exact byte boundary: ${gap}`);
  doc.alternatives[0].layout.nodes.at(-1).description = 'x'.repeat(gap);
  const exact = JSON.stringify(doc);
  assert.equal(Buffer.byteLength(exact), 12000);
  const saved = await plans.edit(OWNER, draft.id, { version: 0, sections: { diagrams: exact } });
  assert.equal(Buffer.byteLength(saved.current.sections.diagrams), 12000);

  const tooLarge = exact.replace('"rationale":""', '"rationale":"x"');
  assert.equal(Buffer.byteLength(tooLarge), 12001);
  assert.throws(() => plans.edit(OWNER, draft.id, { version: saved.version, sections: { diagrams: tooLarge } }),
    (error) => error instanceof ArtifactRefused && error.status === 400 && error.code === 'bad_plan');
});

test('the 12 KiB diagram allowance does not enlarge ordinary plan sections', async () => {
  const { draft, plans } = fixture();
  assert.throws(() => plans.edit(OWNER, draft.id, { version: 0, sections: { goals: 'g'.repeat(6001) } }),
    (error) => error instanceof ArtifactRefused && error.status === 400 && error.code === 'bad_plan');
  assert.equal(plans.get(OWNER, draft.id).version, 0);
  const atLimit = await plans.edit(OWNER, draft.id, { version: 0, sections: { goals: 'g'.repeat(6000) } });
  assert.equal(atLimit.current.sections.goals.length, 6000);
  assert.throws(() => plans.edit(OWNER, draft.id, { version: atLimit.version, sections: { goals: 'g'.repeat(6001) } }),
    (error) => error.code === 'bad_plan');
});

test('diagram validation uses the typed client refusal for manual edits and suggestions', async () => {
  const { draft, plans } = fixture();
  const invalid = { version: 0, sections: { diagrams: JSON.stringify({ alternatives: [], selected: 'other', rationale: 'No local choice.' }) } };
  assert.throws(() => plans.edit(OWNER, draft.id, invalid),
    (error) => error instanceof ArtifactRefused && error.status === 400 && error.code === 'bad_plan');
  assert.throws(() => plans.propose(OWNER, draft.id, { ...invalid, base_revision: null }),
    (error) => error instanceof ArtifactRefused && error.status === 400 && error.code === 'bad_plan');
  const unchanged = plans.get(OWNER, draft.id);
  assert.equal(unchanged.version, 0);
  assert.equal(unchanged.current, null);
  assert.deepEqual(unchanged.proposals, []);
});

test('Plan and Quellen open as sheets over the chat without unmounting it (TASK-CFT-005)', async () => {
  const { find, textOf } = await import('./helpers/fake-dom.js');
  const { plannerPanes } = await import('../web/views/planner-panes.js');
  const workspace = plannerPanes();
  const transcript = document.createElement('p'); transcript.append('unsent message');
  workspace.panes.chat.append(transcript);
  const open = (name) => find(workspace.tabs, (node) => node.tag === 'button' && textOf(node) === name);
  open('Plan').listeners.click[0]();
  assert.equal(workspace.sheets.plan.hasAttribute('hidden'), false);
  assert.equal(workspace.sheets.sources.hasAttribute('hidden'), true);
  assert.equal(open('Plan').getAttribute('aria-expanded'), 'true');
  assert.equal(workspace.root.children.includes(workspace.panes.chat), true, 'the chat stays in the page under the sheet');
  open('Quellen').listeners.click[0]();
  assert.equal(workspace.sheets.sources.hasAttribute('hidden'), false);
  assert.equal(workspace.sheets.plan.hasAttribute('hidden'), true);
  find(workspace.sheets.sources, (node) => node.tag === 'button' && textOf(node) === 'Schließen').listeners.click[0]();
  assert.equal(workspace.sheets.sources.hasAttribute('hidden'), true);
  assert.equal(workspace.panes.chat.children[0], transcript);
  assert.equal(textOf(transcript), 'unsent message');
});

test('a completed planner reply is offered as a proposal without accepting it', async () => {
  const { find, textOf } = await import('./helpers/fake-dom.js');
  const { turnNodes } = await import('../web/views/planner-chat-panel.js');
  let proposed = null;
  const turn = turnNodes({ status: 'completed', message: 'Plan this', text: 'Start with the user goal.' }, { suggest: (text) => { proposed = text; } });
  const action = find(turn, (node) => node.tag === 'button' && textOf(node) === 'Antwort im Plan vorschlagen');
  action.listeners.click[0]();
  assert.equal(proposed, 'Start with the user goal.');
});

test('plan API routes are restricted to the draft plan endpoints', async () => {
  const { artifactRoute } = await import('../server/routes/planner-artifacts.js');
  const id = 'c'.repeat(32);
  assert.deepEqual(artifactRoute(`/api/v1/planner/drafts/${id}/plan`), { id, action: null });
  assert.deepEqual(artifactRoute(`/api/v1/planner/drafts/${id}/plan/accept`), { id, action: 'accept' });
  assert.equal(artifactRoute(`/api/v1/planner/drafts/${id}/plan/../delete`), null);
  assert.equal(artifactRoute(`/api/v1/planner/drafts/${id}/plan/edit/extra`), null);
});

// TASK-CS2-011: the plan is read when its sheet opens; there is no "Plan neu laden".
test('the plan pane reads the plan on open and offers no manual reload', async () => {
  const { find, textOf } = await import('./helpers/fake-dom.js');
  const { mountPlanPane } = await import('../web/views/planner-artifacts-panel.js');
  let reads = 0;
  const plan = { version: 0, current: null, revisions: [], proposals: [], comments: [] };
  const api = { plan: async () => { reads += 1; return { ok: true, body: { plan } }; } };
  const host = document.createElement('div');
  const pane = mountPlanPane(host, { api, draftId: 'd1' });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(reads, 1);
  assert.equal(find(host, (n) => n.tag === 'button' && /neu laden|Reload/.test(textOf(n))), null);
  await pane.open();
  assert.equal(reads, 2, 'opening the sheet reads the plan again');
  pane.leave();
});

// PR #1285 review: re-reading the plan on open keeps the owner's unsaved edits.
test('opening the plan sheet again keeps unsaved edits', async () => {
  const { mountPlanPane } = await import('../web/views/planner-artifacts-panel.js');
  const plan = { version: 1, current: { id: 'r1', sections: { goals: 'saved' } }, revisions: [{ id: 'r1', sections: { goals: 'saved' } }], proposals: [], comments: [] };
  const api = { plan: async () => ({ ok: true, body: { plan } }) };
  const pane = mountPlanPane(document.createElement('div'), { api, draftId: 'd1' });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(pane.state.sections.goals, 'saved');
  pane.state.sections.goals = 'typed, not saved';
  await pane.open();
  assert.equal(pane.state.sections.goals, 'typed, not saved');
  pane.leave();
});
