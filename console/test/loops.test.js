// The Loops group of the Agents page (TASK-CFG-001, PO note of 2026-12-11): a loop is a schedule,
// not a session, so the group shows the loop definitions with their last and next run. Small
// (pure): the model and the page nodes. Medium (real server, stub scripts/nogg): the route reads
// through one shared refresher and answers GET and HEAD only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { loopRows } from '../web/format.js';
import { createConsoleServer } from '../server/server.js';
import { loadAssets } from '../server/assets.js';
import { createNoggClient } from '../server/nogg-client.js';
import { CONSOLE_DIR, REPO_DIR, makeRoot, send, stubEnv } from './helpers/root.js';

globalThis.fetch = () => { throw new Error('a pure test must not read'); };
globalThis.EventSource = class { constructor() { throw new Error('a pure test must not open a stream'); } };
const { agentsNodes } = await import('../web/views/agents.js');

const NOW = Date.parse('2026-12-11T19:40:00Z');
const example = () => JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'loops.json'), 'utf8'));
const sessions = { groups: { orchestrator: [], planning: [], execution: [], loop: [] }, unmanaged: [] };
const answer = (loops) => ({ fetched_at: '2026-12-11T19:59:00Z', stale: false, live: false, data: sessions, error: null, loops });

test('A loop row names its schedule, its last run and its next run', () => {
  const rows = loopRows(example().data, NOW);
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].name, rows[0].state, rows[0].schedule, rows[0].last, rows[0].next],
    ['console-progress', 'enabled', 'every 30m', 'delivered 9 min ago', 'in 20 min']);
  assert.match(rows[1].last, /^never run|^-/);
  assert.equal(loopRows(null, NOW).length, 0);
});

test('The Loops group lists loop definitions, not sessions, and says when it cannot read them', () => {
  const nodes = agentsNodes(answer(example().data), NOW);
  const text = textOf(nodes);
  assert.match(text, /console-progress/);
  assert.match(text, /orchestrator-issues/);
  assert.match(text, /paused/);
  assert.doesNotMatch(text, /in den letzten 24 Stunden/);
  const withSession = { ...sessions, groups: { ...sessions.groups, execution: [{ name: 'lead-a', role: 'lead', state: 'idle', status: 'idle', harness: 'claude', started_at: '2026-12-11T19:00:00Z' }] } };
  assert.match(textOf(agentsNodes({ ...answer({ loops: [] }), data: withSession }, NOW)), /Kein Zeitplan definiert/);
  assert.match(textOf(agentsNodes({ ...answer(null), data: withSession }, NOW)), /Zeitplandefinitionen sind nicht verfügbar/);
  const markup = agentsNodes(answer({ loops: [{ ...example().data.loops[0], name: '<img src=x onerror=alert(1)>' }] }), NOW);
  assert.equal(findAll(markup, (n) => n.tag === 'img').length, 0, 'a loop name stays text');
  assert.ok(findAll(markup, (n) => hasClass(n, 'ds-table')).length >= 1, 'the definitions are the shared table');
});

const assets = loadAssets(join(CONSOLE_DIR, 'web'));
const fixedSession = { check: () => ({ ok: true, session: { id: 'test-session' } }) };
const cleanups = [];
after(async () => { for (const fn of cleanups) await fn(); });

test('Only reads are routed for the loops route', async () => {
  const made = makeRoot({});
  const nogg = createNoggClient({ root: made.root, env: stubEnv() });
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets, sessionCheck: fixedSession, deps: { nogg } });
  const bound = await server.listen();
  cleanups.push(async () => { await server.close(); made.remove(); });
  const get = (path, method = 'GET', headers = {}) => send({ port: bound.port, method, path, headers: { Host: `127.0.0.1:${bound.port}`, ...headers } });
  const first = await get('/api/v1/loops');
  assert.equal(first.status, 200);
  assert.equal(JSON.parse(first.body).data.loops.length, 2);
  await get('/api/v1/loops');
  assert.deepEqual(made.calls(), ['api loops'], 'two requests, one process');
  assert.equal((await get('/api/v1/loops', 'HEAD')).status, 200);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const refused = await get('/api/v1/loops', method, { 'Content-Length': '0' });
    assert.ok([403, 404, 405].includes(refused.status), `${method} → ${refused.status}`);
  }
  assert.deepEqual(made.calls(), ['api loops'], 'a write method starts no process');
});
