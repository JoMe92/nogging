// Tests of the planner calls (architecture-improvements-40, TASK-AJT-001). The first block pins,
// through the public client and the stub `scripts/nogg`, the exact argument vectors and refusals of
// every planner call, so the move into its own module cannot change them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { NoggError, createNoggClient } from '../server/nogg-client.js';
import { makeRoot, stubEnv } from './helpers/root.js';

const GRANT = 'a'.repeat(32);
const COMMIT = 'f'.repeat(40);
const roots = [];
after(() => roots.forEach((r) => r.remove()));

function client() {
  const made = makeRoot({});
  roots.push(made);
  return { ...made, nogg: createNoggClient({ root: made.root, env: stubEnv(), reader: null }) };
}

const refusal = (code) => (error) => error instanceof NoggError && error.code === code;

test('pin: every refusal keeps its code and starts nothing', async () => {
  const { nogg, calls } = client();
  await assert.rejects(nogg.plannerResearch({ query: 'q', grant: 'nothex' }), refusal('bad_request'));
  await assert.rejects(nogg.plannerResearch({ query: 'x'.repeat(501), grant: GRANT }), refusal('bad_request'));
  await assert.rejects(nogg.plannerResearch({ query: 'a\u200bb', grant: GRANT }), refusal('bad_request'));
  await assert.rejects(nogg.plannerResearchPreview({ query: 'x'.repeat(501) }), refusal('bad_request'));
  await assert.rejects(nogg.plannerResearchPreview({ query: 'a\u200bb' }), refusal('bad_request'));
  await assert.rejects(nogg.plannerSource({ path: '-rf' }), refusal('bad_path'));
  await assert.rejects(nogg.plannerSource({ path: 'x'.repeat(301) }), refusal('bad_path'));
  await assert.rejects(nogg.plannerSource({ change: 'Bad_Name' }), refusal('bad_path'));
  await assert.rejects(nogg.plannerSource({ path: 'a', search: 'x' }), refusal('bad_query'));
  await assert.rejects(nogg.plannerSource({ path: 'a', search: 'x'.repeat(121) }), refusal('bad_query'));
  await assert.rejects(nogg.plannerSource({ path: 'a', commit: 'abc123' }), refusal('unknown_snapshot'));
  assert.throws(() => nogg.plannerTurn({ grant: 'bad', message: 'hi' }, { onEvent() {} }), refusal('bad_request'));
  assert.throws(() => nogg.plannerTurn({ grant: GRANT, message: 3 }, { onEvent() {} }), refusal('bad_request'));
  assert.deepEqual(calls(), []);
  nogg.close();
});

test('pin: the argument vector of each planner call', async () => {
  const { nogg, calls } = client();
  const ignore = (p) => p.catch(() => {});
  await ignore(nogg.plannerCapabilities());
  await ignore(nogg.plannerSource({ change: 'my-change' }));
  await ignore(nogg.plannerSource({ path: 'docs/a.md', search: '-x y', commit: COMMIT, start: 3, count: 9999 }));
  await ignore(nogg.plannerSource({ path: 'docs', start: 0, count: 0 }));
  await ignore(nogg.plannerResearchPreview({ query: 'q' }));
  await ignore(nogg.plannerResearch({ query: 'q', grant: GRANT }));
  assert.deepEqual(calls(), [
    'planner capabilities',
    'planner source --change my-change',
    `planner source --path docs/a.md --search=-x y --commit ${COMMIT} --start 3 --count 400`,
    'planner source --path docs',
    'planner web-search --preview',
    `planner web-search --grant ${GRANT}`,
  ]);
  nogg.close();
});
