// TASK-NCW-014: the planner's evidence references stay local, revision-bound and reviewable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { choices, contextRoute, handleContext, referenceOf } from '../server/planner/context-route.js';
import { createNoggClient } from '../server/nogg-client.js';
import { attachmentNode, choiceNodes } from '../web/views/planner-context-panel.js';
import { find, findAll, textOf } from './helpers/fake-dom.js';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const BLOB_OLD = 'a'.repeat(40);
const BLOB_NEW = 'b'.repeat(40);
const querySource = (data) => {
  const calls = [];
  const ctx = { deps: { nogg: { plannerSource: async (query) => { calls.push(query); return data; } } } };
  return { ctx, calls };
};

test('the source chooser searches a selected local snapshot and returns exact pin references', async () => {
  const calls = [];
  const ctx = { deps: { nogg: { plannerSource: async (query) => {
    calls.push(query);
    return query.search ? { kind: 'search', path: 'docs', query: 'ledger', commit: COMMIT, searched_files: 1,
      results: [{ path: 'docs/ledger.md', start: 4, end: 6, text: '4: import\n5: ledger\n6: local', commit: COMMIT, blob: BLOB_OLD }], truncated: false }
      : { kind: 'blob', path: 'docs/ledger.md', start: 4, end: 6, total_lines: 6, text: '4: import\n5: ledger\n6: local', commit: COMMIT, blob: BLOB_OLD };
  } } } };
  const found = await choices(ctx, new URLSearchParams('kind=source&path=docs&q=ledger'));
  assert.equal(found.kind, 'search');
  assert.equal(found.results[0].blob, BLOB_OLD);
  assert.deepEqual(calls, [{ path: 'docs', start: undefined, count: undefined, search: 'ledger' }]);

  const { reference, text } = await referenceOf(ctx, { kind: 'source', path: 'docs/ledger.md', start: 4, count: 3, commit: COMMIT, claim: 'The import path is local.' });
  assert.deepEqual(reference, { kind: 'source', id: 'docs/ledger.md:4-6', revision: COMMIT, blob: BLOB_OLD,
    path: 'docs/ledger.md', start: 4, end: 6, claim: 'The import path is local.' });
  assert.equal(text, '4: import\n5: ledger\n6: local');
  assert.equal(calls.at(-1).commit, COMMIT, 'pinning reads the selected commit, never current HEAD');
});

test('a stale pin reports freshness and proposes a new snapshot without changing the saved excerpt', async () => {
  const old = { id: 'c'.repeat(32), origin: 'reference', kind: 'source', name: 'docs/ledger.md', media: 'text/plain', size: 12,
    text_bytes: 12, clipped: false, metadata_removed: 0,
    reference: { kind: 'source', id: 'docs/ledger.md:4-4', revision: COMMIT, blob: BLOB_OLD, path: 'docs/ledger.md', start: 4, end: 4, claim: 'ledger is local' },
    state: 'ready', sent_with: null, created_at: '2026-12-12T12:00:00.000Z', preview: '4: old text', limits: [] };
  const listed = { attachments: [old], uploads: 0, limits: { attachments: 10, file_bytes: 5, chunk_bytes: 1, prompt_bytes: 4 } };
  const { ctx, calls } = querySource({ kind: 'blob', path: 'docs/ledger.md', start: 4, end: 4, total_lines: 4,
    commit: '1123456789abcdef0123456789abcdef01234567', blob: BLOB_NEW, text: '4: new text' });
  ctx.sendJson = (status, body) => ({ status, body });
  const freshness = await handleContext(ctx, { kind: 'context', id: 'd'.repeat(32), owner: 'o', context: { list: () => listed } });
  assert.equal(freshness.body.attachments[0].source_state, 'changed');
  assert.equal(freshness.body.attachments[0].preview, '4: old text');
  const response = await handleContext(ctx, { kind: 'context-refresh', id: 'd'.repeat(32), item: old.id, owner: 'o', context: { list: () => listed } });
  assert.equal(response.body.changed, true);
  assert.equal(response.body.proposal.text, '4: new text');
  assert.equal(response.body.proposal.commit, '1123456789abcdef0123456789abcdef01234567');
  assert.equal(old.preview, '4: old text');
  assert.equal(calls.length, 2);
  assert.equal(contextRoute(`drafts/${'d'.repeat(32)}/context/${old.id}/refresh`).kind, 'context-refresh');
});

test('search results render as text and pin the selected source snapshot', () => {
  const calls = [];
  const rendered = choiceNodes({ choices: { kind: 'search', path: 'docs', commit: COMMIT, results: [
    { path: 'docs/a.md', start: 2, end: 3, text: '<img src=x onerror=alert(1)>', commit: COMMIT, blob: BLOB_OLD },
  ], truncated: false } }, { attach: (ref) => calls.push(ref) });
  assert.equal(findAll(rendered, (node) => node.tag === 'img').length, 0);
  assert.match(textOf(rendered), /<img src=x/);
  find(rendered, (node) => node.tag === 'button').listeners.click[0]();
  assert.deepEqual(calls, [{ kind: 'source', path: 'docs/a.md', start: 2, count: 2, commit: COMMIT }]);
});

test('a changed source keeps its pinned excerpt visible and offers a refresh action', () => {
  const item = { id: 'c'.repeat(32), name: 'docs/a.md, lines 2-3', size: 20, state: 'ready', preview: '2: old\n3: excerpt',
    limits: [], source_state: 'changed', reference: { kind: 'source', revision: COMMIT, claim: 'the old claim' } };
  const actions = [];
  const node = attachmentNode(item, { previewHref: () => '', remove() {}, refreshSource: (source) => actions.push(source) });
  assert.match(textOf(node), /Die Quelle hat sich geändert, seit dieser Auszug angeheftet wurde/);
  assert.match(textOf(node), /2: old/);
  find(node, (child) => child.tag === 'button' && textOf(child) === 'Aktualisierung vorschlagen').listeners.click[0]();
  assert.deepEqual(actions, [item]);
});

test('the nogg client keeps search and old-snapshot arguments separate from shell parsing', async () => {
  const calls = [];
  const client = createNoggClient({ root: '/repo', spawn: (command, args) => { calls.push([command, args]); return {}; } });
  await assert.rejects(client.plannerSource({ path: '--search' }), { code: 'bad_path' });
  await assert.rejects(client.plannerSource({ search: 'x' }), { code: 'bad_query' });
  assert.equal(typeof client.plannerSource, 'function');
  assert.deepEqual(calls, []);
});

test('a claim loses its control characters before it is stored or embedded', async () => {
  const { ctx } = querySource({ kind: 'blob', path: 'docs/a.md', start: 1, end: 1, total_lines: 1, text: '1: a', commit: COMMIT, blob: BLOB_OLD });
  const { reference } = await referenceOf(ctx, { kind: 'source', path: 'docs/a.md', start: 1, count: 1, commit: COMMIT, claim: 'safe\u001b[31m\n claim\u202e\u0007' });
  assert.equal(reference.claim, 'safe [31m claim');
  assert.doesNotMatch(reference.claim, /[\0-\x1f\x7f-\x9f\u202a-\u202e]/);
});
