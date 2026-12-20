// Tests of the planner calls (architecture-improvements-40, TASK-AJT-001). The first block pins,
// through the public client and the stub `scripts/nogg`, the exact argument vectors and refusals of
// every planner call, so the move into its own module cannot change them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PLANNER_LIMITS, createPlannerCalls } from '../server/nogg-planner.js';
import { PLANNER_LIMITS as CLIENT_LIMITS, DEFAULTS, NoggError, createNoggClient } from '../server/nogg-client.js';
import { API_VERSION } from '../server/nogg-envelope.js';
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

// Small tests of the extracted module with injected fake process primitives: nothing runs.
function fakes() {
  const runs = [];
  const starts = [];
  const stopped = [];
  const settings = { ...DEFAULTS };
  const run = (word, verb, args, options) => { runs.push({ word, verb, args, options }); return Promise.resolve('ok'); };
  const start = (verb, args, stdin, word) => {
    const child = new EventEmitter();
    child.written = [];
    child.stdin = { writable: true, writableEnded: false, on() {},
      write(text) { child.written.push(text); }, end() { this.writableEnded = true; child.written.push('<end>'); } };
    child.stdout = new EventEmitter();
    child.stdout.setEncoding = () => {};
    child.stderr = { resume() {} };
    starts.push({ verb, args, stdin, word, child });
    return child;
  };
  const stop = (child) => stopped.push(child);
  const whenFinished = (child, done) => { child.done = done; return done; };
  return { runs, starts, stopped, calls: createPlannerCalls({ run, start, stop, whenFinished, settings }), settings };
}

async function refused(promise, code) {
  await assert.rejects(promise, (error) => error instanceof NoggError && error.code === code);
}

test('each bad input is refused with its code before anything runs', async () => {
  const { runs, starts, calls } = fakes();
  await refused(calls.plannerResearch({ query: 'q', grant: 'nothex' }), 'bad_request');
  await refused(calls.plannerResearch({ query: 'x'.repeat(501), grant: GRANT }), 'bad_request');
  await refused(calls.plannerResearchPreview({ query: 'x'.repeat(501) }), 'bad_request');
  await refused(calls.plannerResearchPreview({ query: 'a\u200bb' }), 'bad_request');
  await refused(calls.plannerSource({ path: '-rf' }), 'bad_path');
  await refused(calls.plannerSource({ change: 'Bad_Name' }), 'bad_path');
  await refused(calls.plannerSource({ path: 'a', search: 'x' }), 'bad_query');
  await refused(calls.plannerSource({ path: 'a', commit: 'abc123' }), 'unknown_snapshot');
  assert.throws(() => calls.plannerTurn({ grant: 'bad', message: 'hi' }, { onEvent() {} }),
    (error) => error instanceof NoggError && error.code === 'bad_request');
  assert.equal(runs.length, 0);
  assert.equal(starts.length, 0);
});

test('argument vectors and options are unchanged', async () => {
  const { runs, calls, settings } = fakes();
  const commit = 'f'.repeat(40);
  await calls.plannerCapabilities();
  await calls.plannerSource({ change: 'my-change' });
  await calls.plannerSource({ path: 'docs/a.md', search: '-x', commit, start: 3, count: 9999 });
  await calls.plannerResearchPreview({ query: 'q' });
  await calls.plannerResearch({ query: 'q', grant: GRANT, timeoutMs: 999_999 });
  assert.deepEqual(runs.map((r) => [r.word, r.verb, r.args]), [
    ['planner', 'capabilities', []],
    ['planner', 'source', ['--change', 'my-change']],
    ['planner', 'source', ['--path', 'docs/a.md', '--search=-x', '--commit', commit, '--start', '3', '--count', '400']],
    ['planner', 'web-search', ['--preview']],
    ['planner', 'web-search', ['--grant', GRANT]],
  ]);
  assert.equal(runs[0].options.timeoutMs, settings.timeoutMs);
  assert.deepEqual([runs[3].options.stdinText, runs[3].options.timeoutMs, runs[3].options.maxBytes], ['{"query":"q"}', 10_000, 16 * 1024]);
  assert.deepEqual([runs[4].options.timeoutMs, runs[4].options.maxBytes], [45_000, 512 * 1024]);
});

test('a turn writes the message first and cancel writes the cancel line', () => {
  const { starts, calls } = fakes();
  const events = [];
  const turn = calls.plannerTurn({ grant: GRANT, message: 'hello' }, { onEvent: (e) => events.push(e) }, { cancelGraceMs: 10 });
  const { verb, args, stdin, word, child } = starts[0];
  assert.deepEqual([word, verb, args, stdin], ['planner', 'turn', ['--grant', GRANT], 'pipe']);
  assert.equal(child.written[0], '{"message":"hello"}\n');
  turn.cancel();
  assert.deepEqual(child.written.slice(1), ['{"type":"cancel"}\n', '<end>']);
  child.stdout.emit('data', `${JSON.stringify({ api_version: API_VERSION, event: 'done' })}\n`);
  child.done(0);
});

test('the client re-exports the identical limits and spreads the planner calls', () => {
  assert.equal(CLIENT_LIMITS, PLANNER_LIMITS);
  assert.deepEqual(PLANNER_LIMITS, { maxEventBytes: 512 * 1024, hardStopMs: 65 * 60_000, cancelGraceMs: 30_000 });
  const client = createNoggClient({ root: '/nonexistent', reader: null });
  for (const name of ['plannerCapabilities', 'plannerTurn', 'plannerSource', 'plannerResearchPreview', 'plannerResearch']) {
    assert.equal(typeof client[name], 'function');
  }
  client.close();
});

test('the module imports neither child_process nor nogg-client.js', () => {
  const text = readFileSync(fileURLToPath(new URL('../server/nogg-planner.js', import.meta.url)), 'utf8');
  const imports = [...text.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['../web/hidden-chars.js', './event-lines.js', './nogg-envelope.js']);
  assert.doesNotMatch(text, /\bspawn\(|import\(/);
});
