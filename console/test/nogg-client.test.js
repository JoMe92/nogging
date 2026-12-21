// Medium tests of the only process module, against the stub `scripts/nogg` in a temporary root.
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { API_VERSION, API_VERBS, NoggError, READ_LIMITS, createNoggClient, unwrap } from '../server/nogg-client.js';
import { makeRoot, stubEnv, REPO_DIR as REPO } from './helpers/root.js';

const roots = [];
after(() => roots.forEach((r) => r.remove()));
function client(stub, limits = {}) {
  const made = makeRoot(stub);
  roots.push(made);
  return { ...made, nogg: createNoggClient({ root: made.root, env: stubEnv(), ...limits }) };
}
const doc = (body) => JSON.stringify({ api_version: 1, generated_at: '2026-12-08T12:00:00Z', ...body });

test('a call runs `scripts/nogg api <verb> <args>` and returns the data', async () => {
  const { nogg, calls } = client({ session: { stdout: doc({ data: { name: 'x' } }) } });
  assert.deepEqual(await nogg.call('session', ['x']), { name: 'x' });
  assert.deepEqual(calls(), ['api session x']);
});

test('the real Console client allow-list permits the chat read verb', async () => {
  const { nogg, calls } = client({ chat: { stdout: doc({ data: { messages: [], cursor: 0 } }) } });
  assert.deepEqual(await nogg.call('chat', ['nogg-orchestrator-nogging']), { messages: [], cursor: 0 });
  assert.deepEqual(calls(), ['api chat nogg-orchestrator-nogging']);
});

test('a ticket page reads `nogg api work-record <id>`, a read verb of the api word only', async () => {
  const { nogg, calls } = client({ 'work-record': { stdout: doc({ data: { bead_id: 'SPEC-ab12' } }) } });
  assert.deepEqual(await nogg.call('work-record', ['SPEC-ab12']), { bead_id: 'SPEC-ab12' });
  assert.deepEqual(calls(), ['api work-record SPEC-ab12']);
  await assert.rejects(nogg.ticket('work-record'), { code: 'not_allowed' });
  assert.deepEqual(calls(), ['api work-record SPEC-ab12'], 'the write call refuses it before any process');
});

test('the Cockpit reads `nogg api attention`, a read verb of the api word only', async () => {
  const { nogg, calls } = client({ attention: { stdout: doc({ data: { items: [], total: 0, act: 0, watch: 0 } }) } });
  assert.deepEqual(await nogg.call('attention'), { items: [], total: 0, act: 0, watch: 0 });
  assert.deepEqual(calls(), ['api attention']);
  await assert.rejects(nogg.ticket('attention'), { code: 'not_allowed' });
  assert.deepEqual(calls(), ['api attention'], 'the write call refuses it before any process');
});

test('the Cockpit reads `nogg api discoveries`, a read verb of the api word only', async () => {
  const { nogg, calls } = client({ discoveries: { stdout: doc({ data: { items: [], total: 0, counts: { blocked: 0, open: 0, closed: 0 } } }) } });
  assert.deepEqual(await nogg.call('discoveries'), { items: [], total: 0, counts: { blocked: 0, open: 0, closed: 0 } });
  assert.deepEqual(calls(), ['api discoveries']);
  await assert.rejects(nogg.ticket('discoveries'), { code: 'not_allowed' });
  assert.deepEqual(calls(), ['api discoveries'], 'the write call refuses it before any process');
});

test('the Dashboard reads `nogg api insights` as one shared read verb', async () => {
  const { nogg, calls } = client({ insights: { stdout: doc({ data: { work: {}, usage_history: {} } }) } });
  assert.deepEqual(await nogg.call('insights'), { work: {}, usage_history: {} });
  assert.deepEqual(calls(), ['api insights']);
  await assert.rejects(nogg.ticket('insights'), { code: 'not_allowed' });
  assert.deepEqual(calls(), ['api insights']);
});

test('the write call runs `scripts/nogg ticket roadmap --grant <id>` and nothing else', async () => {
  const { nogg, calls } = client({ 'ticket roadmap': { stdout: doc({ data: { result: 'moved', change: 'a', step: 1, version: 2 } }) } });
  assert.deepEqual(await nogg.ticket('roadmap', ['--grant', 'f'.repeat(32)]), { result: 'moved', change: 'a', step: 1, version: 2 });
  assert.deepEqual(calls(), [`ticket roadmap --grant ${'f'.repeat(32)}`]);
  // `roadmap` is a ticket verb, never a read verb or a command word: `nogg roadmap conflict` is not reachable.
  await assert.rejects(nogg.ticket('conflict', ['add', 'a', 'b']), { code: 'not_allowed' });
  assert.deepEqual(calls(), [`ticket roadmap --grant ${'f'.repeat(32)}`], 'a refused verb starts no process');
});

test('an argument stays one argument: no shell', async () => {
  const { nogg, calls } = client({ session: { stdout: doc({ data: {} }) } });
  await nogg.call('session', ['a b; touch pwned $(id)']);
  assert.deepEqual(calls(), ['api session a b; touch pwned $(id)']);
});

test('an error document becomes a NoggError with its code', async () => {
  const { nogg } = client({ sessions: { status: 1, stdout: doc({ error: { code: 'source_failed', message: 'records unreadable' } }) } });
  await assert.rejects(nogg.call('sessions'), (error) => error instanceof NoggError && error.code === 'source_failed'
    && error.message === 'records unreadable');
});

test('a usage error, garbage and another version are refused', async () => {
  const { nogg } = client({
    usage: { status: 2, stdout: '' },
    sessions: { status: 0, stdout: 'not json' },
    caller: { status: 0, stdout: JSON.stringify({ api_version: 2, data: {} }) },
  });
  await assert.rejects(nogg.call('usage'), { code: 'bad_output' });
  await assert.rejects(nogg.call('sessions'), { code: 'bad_output' });
  await assert.rejects(nogg.call('caller'), { code: 'api_version_mismatch' });
  await assert.rejects(nogg.call('create'), { code: 'not_allowed' });
  assert.ok(API_VERBS.includes('insights'));
});

test('a silent nogg is stopped at the timeout', async () => {
  const { nogg } = client({ sessions: { hang: true } }, { timeoutMs: 300, killGraceMs: 100 });
  await assert.rejects(nogg.call('sessions'), { code: 'timeout' });
});

test('a grandchild holding the pipes delays an answer by the drain time only', async () => {
  const { nogg } = client({ sessions: { stdout: doc({ data: { ok: true } }), grandchild: true } }, { drainMs: 100 });
  const started = Date.now();
  assert.deepEqual(await nogg.call('sessions'), { ok: true });
  assert.ok(Date.now() - started < 3000, `answered after ${Date.now() - started} ms`);
});

test('the timeout bounds a call even when a grandchild holds the pipes', async () => {
  const { nogg } = client({ sessions: { hang: true, grandchild: true } }, { timeoutMs: 200, killGraceMs: 100, drainMs: 100 });
  const started = Date.now();
  await assert.rejects(nogg.call('sessions'), { code: 'timeout' });
  assert.ok(Date.now() - started < 3000, `rejected after ${Date.now() - started} ms`);
});

test('output beyond the cap is refused', async () => {
  const big = doc({ data: { pad: 'x'.repeat(4096) } });
  const { nogg } = client({ sessions: { stdout: big } }, { maxBytes: 1024 });
  await assert.rejects(nogg.call('sessions'), { code: 'output_too_large' });
});

test('only the evidence verb may raise the output cap', async () => {
  const big = doc({ data: { pad: 'x'.repeat(4096) } });
  const { nogg } = client({ sessions: { stdout: big }, evidence: { stdout: big } }, { maxBytes: 1024 });
  await assert.rejects(nogg.call('sessions', [], { maxBytes: 8192 }), { code: 'output_too_large' });
  assert.equal((await nogg.call('evidence', [], { maxBytes: 8192 })).pad.length, 4096);
});

test('the Graph reads `nogg api graph`, a read verb of the api word only, with its own cap', async () => {
  const big = doc({ data: { pad: 'x'.repeat(4096) } });
  const { nogg, calls } = client({ graph: { stdout: big }, sessions: { stdout: big } }, { maxBytes: 1024 });
  assert.equal((await nogg.call('graph')).pad.length, 4096, 'the whole graph passes the usual cap');
  await assert.rejects(nogg.call('sessions'), { code: 'output_too_large' });
  assert.equal(READ_LIMITS.graph.maxBytes, 8 * 1024 * 1024);
  await assert.rejects(nogg.ticket('graph'), { code: 'not_allowed' });
  assert.deepEqual(calls(), ['api graph', 'api sessions'], 'the write call refuses it before any process');
});

test('a missing nogg is a spawn failure, not a crash', async () => {
  const nogg = createNoggClient({ root: '/nonexistent-nogg-root' });
  await assert.rejects(nogg.call('version'), { code: 'spawn_failed' });
});

test('the version check passes a nogg that speaks version 1', async () => {
  const { nogg } = client({});
  const data = await nogg.checkVersion();
  assert.ok(data.supported.includes(API_VERSION));
  assert.equal(typeof data.console_state_dir, 'string');
});

test('A mismatched interface is refused, naming both versions', async () => {
  const { nogg } = client({ version: { stdout: JSON.stringify({ api_version: 2, generated_at: 'x', data: { supported: [2] } }) } });
  await assert.rejects(nogg.checkVersion(), (error) => error.code === 'api_version_mismatch'
    && /version 1\b/.test(error.message) && /version 2\b/.test(error.message));
});

test('a stream delivers each event line and stops on request', async () => {
  const lines = [{ api_version: 1, type: 'snapshot' }, { api_version: 1, type: 'heartbeat' }].map((e) => JSON.stringify(e)).join('\n');
  const { nogg } = client({ watch: { stdout: `${lines}\n` } });
  const events = [];
  const ended = await new Promise((resolve) => {
    nogg.stream('watch', [], { onEvent: (event) => events.push(event.type), onEnd: resolve });
  });
  assert.equal(ended, null);
  assert.deepEqual(events, ['snapshot', 'heartbeat']);
});

test('a stream refuses a line of another version and a stopped stream ends', async () => {
  const { nogg } = client({ watch: { stdout: `${JSON.stringify({ api_version: 2, type: 'snapshot' })}\n` } });
  const error = await new Promise((resolve) => nogg.stream('watch', [], { onEvent: () => {}, onEnd: resolve }));
  assert.equal(error.code, 'api_version_mismatch');
  const { nogg: hanging } = client({ watch: { hang: true } }, { killGraceMs: 100 });
  const stopped = await new Promise((resolve) => {
    const handle = hanging.stream('watch', [], { onEvent: () => {}, onEnd: resolve });
    handle.stop();
  });
  assert.equal(stopped.code, 'exited');
});

test('no event is delivered after a stream has ended on a bad line', async () => {
  const good = JSON.stringify({ api_version: 1, type: 'snapshot' });
  const { nogg } = client({ watch: { stdout: `${good}\nnot json\n${good}\n${good}\n` } });
  const seen = [];
  const error = await new Promise((resolve) => nogg.stream('watch', [], {
    onEvent: (event) => seen.push(event.type),
    onEnd: (failure) => { seen.push('end'); resolve(failure); },
  }));
  assert.equal(error.code, 'bad_output');
  assert.deepEqual(seen, ['snapshot', 'end']);
});

test('an overlong stream line ends the stream', async () => {
  const { nogg } = client({ watch: { stdout: 'x'.repeat(4096) } }, { maxLineBytes: 1024 });
  const error = await new Promise((resolve) => nogg.stream('watch', [], { onEvent: () => {}, onEnd: resolve }));
  assert.equal(error.code, 'output_too_large');
});

test('unwrap: exit 0 with data, 1 with an error document', () => {
  assert.deepEqual(unwrap('v', 0, doc({ data: [1] })), [1]);
  assert.throws(() => unwrap('v', 1, doc({ error: { code: 'x', message: 'y' } })), { code: 'x' });
  assert.throws(() => unwrap('v', 0, doc({})), { code: 'bad_output' });
});

test('a search beginning with a dash travels as one option argument, never as an option', async () => {
  const { nogg, calls } = client({});
  await nogg.plannerSource({ path: 'docs', search: '--dry run' }).catch(() => {});
  // The stub logs argv joined by spaces: the query is glued to its option, not a bare argument.
  assert.deepEqual(calls(), ['planner source --path docs --search=--dry run']);
});

// TASK-CAX-004: the plan reader reads `nogg api plan <change>`; a verb outside the allow-list
// (a made-up one) is refused before any process starts.
test('the Console reads `nogg api plan <change>` and refuses a verb outside its allow-list', async () => {
  const { nogg, calls } = client({ plan: { stdout: doc({ data: { change: 'board-filters', documents: [] } }) } });
  assert.deepEqual(await nogg.call('plan', ['board-filters']), { change: 'board-filters', documents: [] });
  assert.deepEqual(calls(), ['api plan board-filters']);
  for (const verb of ['diffs', 'plans', 'ticket-write']) {
    await assert.rejects(nogg.call(verb, ['x']), { code: 'not_allowed' }, verb);
  }
  await assert.rejects(nogg.ticket('plan-read'), { code: 'not_allowed' });
  assert.deepEqual(calls(), ['api plan board-filters'], 'a refused verb starts no process');
});

test('an unknown change answers the error document as its code', async () => {
  const { nogg } = client({ plan: { stdout: doc({ error: { code: 'unknown_change', message: 'no change' } }), code: 1 } });
  await assert.rejects(nogg.call('plan', ['nope']), { code: 'unknown_change' });
});

// TASK-CAX-005: the diff reader reads `nogg api diff <bead>`; an error document is its code.
test('the Console reads `nogg api diff <bead>` and a Bead without work rejects as no_work', async () => {
  const { nogg, calls } = client({ diff: { stdout: doc({ data: { bead: 'SPEC-ab12', files: [] } }) } });
  assert.deepEqual(await nogg.call('diff', ['SPEC-ab12']), { bead: 'SPEC-ab12', files: [] });
  assert.deepEqual(calls(), ['api diff SPEC-ab12']);
  const gone = client({ diff: { stdout: doc({ error: { code: 'no_work', message: 'no work' } }), code: 1 } });
  await assert.rejects(gone.nogg.call('diff', ['SPEC-ab12']), { code: 'no_work' });
});

// TASK-AIC-002: the planner path and query refuse every hidden character of the one Console rule,
// as `bad_path` / `bad_query`, before any process starts.
test('plannerSource refuses a hidden character in the path or the search without a spawn', async () => {
  const { nogg, calls } = client({});
  for (const ch of ['\u007f', '\u0085', '\u2028', '\u200b', '\u0001']) {
    await assert.rejects(nogg.plannerSource({ path: `docs${ch}x` }), { code: 'bad_path' }, ch.codePointAt(0).toString(16));
    await assert.rejects(nogg.plannerSource({ path: 'docs', search: `ab${ch}c` }), { code: 'bad_query' });
  }
  assert.deepEqual(calls(), []);
  await nogg.plannerSource({ path: 'docs/plain name.md' }).catch(() => {});
  assert.deepEqual(calls(), ['planner source --path docs/plain name.md']);
});

// The reader (architecture-improvements-12 Decision 1), against a stand-in reader: a Node script that
// answers each request line in frame, or misbehaves as `mode` (a file in the root) says.
import { writeFileSync as writeFile, readFileSync as readFile, existsSync as exists } from 'node:fs';
import { join as joinPath } from 'node:path';
import { READER, readerCommand } from '../server/nogg-client.js';

const STAND_IN = `
const { appendFileSync, readFileSync, existsSync } = require('node:fs');
const root = process.argv[2];
const mode = () => (existsSync(root + '/mode') ? readFileSync(root + '/mode', 'utf8').trim() : 'ok');
appendFileSync(root + '/readers.log', 'start\\n');
let buf = '';
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const req = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    appendFileSync(root + '/reader-calls.log', req.argv.join(' ') + '\\n');
    const m = mode();
    if (m === 'exit') process.exit(1);
    if (m === 'garbage') { process.stdout.write('not a frame\\n'); continue; }
    if (m === 'refuse') { const o = 'no'; process.stdout.write(JSON.stringify({ id: req.id, status: null, error: 'refused', length: 2 }) + '\\n' + o); continue; }
    const out = Buffer.from(JSON.stringify({ api_version: 1, data: { via: 'reader', argv: req.argv } }));
    process.stdout.write(JSON.stringify({ id: req.id, status: 0, error: null, length: out.length }) + '\\n');
    process.stdout.write(out);
    if (m === 'twice') process.stdout.write(JSON.stringify({ id: req.id, status: 0, error: null, length: out.length }) + '\\n' + out);
  }
});
`;

function readerClient(stub, readerLimits = {}) {
  const made = makeRoot(stub);
  roots.push(made);
  const script = joinPath(made.root, 'reader.cjs');
  writeFile(script, STAND_IN);
  const nogg = createNoggClient({ root: made.root, env: stubEnv(), reader: [process.execPath, script, made.root], readerLimits });
  after(() => nogg.close());
  const lines = (name) => (exists(joinPath(made.root, name)) ? readFile(joinPath(made.root, name), 'utf8').split('\n').filter(Boolean) : []);
  return { ...made, nogg, mode: (m) => writeFile(joinPath(made.root, 'mode'), m), readerCalls: () => lines('reader-calls.log'), starts: () => lines('readers.log').length };
}

test('a read through the reader resolves the same data as the spawn path', async () => {
  const { nogg, calls, readerCalls } = readerClient({});
  assert.deepEqual(await nogg.call('tickets', ['--all']), { via: 'reader', argv: ['api', 'tickets', '--all'] });
  assert.deepEqual(await nogg.call('version'), { via: 'reader', argv: ['api', 'version'] });
  assert.deepEqual(readerCalls(), ['api tickets --all', 'api version']);
  assert.deepEqual(calls(), [], 'no separate process');
});

test('a reader that exits or answers out of frame makes that read a separate process; a new reader starts after the pause', async (t) => {
  // The pause is measured on a mocked Date clock, so a slow separate process cannot outlast it.
  mock.timers.enable({ apis: ['Date'], now: 0 });
  t.after(() => mock.timers.reset());
  for (const bad of ['exit', 'garbage']) {
    const { nogg, calls, mode, starts } = readerClient({ session: { stdout: doc({ data: { name: 'x' } }) } }, { restartMs: 200 });
    mode(bad);
    assert.deepEqual(await nogg.call('session', ['x']), { name: 'x' }, bad);
    assert.deepEqual(calls(), ['api session x']);
    mode('ok');
    assert.deepEqual(await nogg.call('session', ['x']), { name: 'x' }, 'inside the pause: a separate process');
    assert.equal(calls().length, 2);
    mock.timers.tick(250);
    assert.deepEqual(await nogg.call('session', ['y']), { via: 'reader', argv: ['api', 'session', 'y'] });
    assert.equal(starts(), 2);
  }
});

test('concurrent reads each settle through the reader; out of frame, every waiting read falls back', async () => {
  const { nogg, calls, mode, readerCalls } = readerClient({ session: { stdout: doc({ data: { name: 'x' } }) } }, { restartMs: 60_000 });
  const both = await Promise.all([nogg.call('session', ['a']), nogg.call('chat', ['b'])]);
  assert.deepEqual(both.map((d) => d.argv), [['api', 'session', 'a'], ['api', 'chat', 'b']]);
  mode('garbage');
  const fallen = await Promise.all([nogg.call('session', ['x']), nogg.call('session', ['x'])]);
  assert.deepEqual(fallen, [{ name: 'x' }, { name: 'x' }]);
  assert.equal(calls().length, 2, 'both waiting reads ran as separate processes');
  assert.ok(readerCalls().length >= 3, 'the reader saw at least the first out-of-frame read');
});

test('a second answer for a settled id ends the reader; the first answer stands', async () => {
  const { nogg, calls, mode, starts } = readerClient({ version: { stdout: doc({ data: { v: 1 } }) } }, { restartMs: 60_000 });
  mode('twice');
  assert.deepEqual(await nogg.call('version'), { via: 'reader', argv: ['api', 'version'] });
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(await nogg.call('version'), { v: 1 }, 'the reader is paused after the duplicate');
  assert.deepEqual(calls(), ['api version']);
  assert.equal(starts(), 1);
});

test('after repeated failures every read stays on separate processes', async () => {
  const { nogg, calls, mode, starts } = readerClient({ version: { stdout: doc({ data: { v: 1 } }) } }, { restartMs: 0, maxFailures: 2 });
  mode('exit');
  await nogg.call('version');
  await nogg.call('version');
  mode('ok');
  assert.deepEqual(await nogg.call('version'), { v: 1 });
  assert.equal(starts(), 2);
  assert.equal(calls().length, 3);
});

test('a read the reader refuses runs as a separate process', async () => {
  const { nogg, calls, mode } = readerClient({ version: { stdout: doc({ data: { v: 1 } }) } });
  mode('refuse');
  assert.deepEqual(await nogg.call('version'), { v: 1 });
  assert.deepEqual(calls(), ['api version']);
});

test('`caller` always spawns, and so does every ticket call', async () => {
  const { nogg, calls, readerCalls } = readerClient({ caller: { stdout: doc({ data: { operator: false } }) } });
  assert.deepEqual(await nogg.call('caller'), { operator: false });
  assert.deepEqual(calls(), ['api caller']);
  assert.deepEqual(readerCalls(), []);
});

test('the switch and a restricted environment keep every read on separate processes', () => {
  const made = makeRoot({});
  roots.push(made);
  const nogg = joinPath(made.root, 'scripts', 'nogg');
  assert.equal(readerCommand(nogg, {}), null, 'a stub without a launcher has no reader');
  const real = joinPath(REPO, 'scripts', 'nogg');
  assert.deepEqual(readerCommand(real, {}).slice(-2), ['--reader', real]);
  for (const off of ['0', 'off', 'false']) assert.equal(readerCommand(real, { [READER.switch]: off }), null);
  assert.equal(readerCommand(real, { NOGG_SESSION_AUTHORITY: 'restricted' }), null);
  assert.equal(readerCommand(real, { CODEX_SANDBOX: 'seatbelt' }), null);
});
