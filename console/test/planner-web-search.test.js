// TASK-NCW-015: URL policy, consent and bounded public text stay in local fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertPublicUrl, publicAddress, runPublicResearch, validateQuery, LIMITS, ResearchRefused } from '../server/planner/public-research.js';
import { handleResearch, researchRoute } from '../server/planner/research-route.js';
import { publicResearchNodes } from '../web/views/planner-context-panel.js';
import { createNoggClient, PLANNER_VERBS } from '../server/nogg-client.js';
import { openPlannerState, writeDoc } from '../server/planner/store.js';
import { referenceOf } from '../server/planner/context-route.js';
import { find, findAll, textOf } from './helpers/fake-dom.js';

const PUB = '93.184.216.34';
const resolvePublic = async () => [{ address: PUB, family: 4 }];

test('queries are normalized, bounded and reject controls', () => {
  assert.equal(validateQuery('  hello\n   world  '), 'hello world');
  assert.throws(() => validateQuery('x'.repeat(LIMITS.queryBytes + 1)), { code: 'bad_query' });
  assert.throws(() => validateQuery('hello\u0000there'), { code: 'bad_query' });
});

test('URL policy rejects private destinations and verifies every redirect target', async () => {
  assert.equal(publicAddress(PUB), true);
  for (const address of ['127.0.0.1', '10.0.0.1', '169.254.1.1', '192.168.1.2', '::1']) assert.equal(publicAddress(address), false, address);
  await assert.rejects(assertPublicUrl('http://example.com', resolvePublic), { code: 'unsafe_url' });
  await assert.rejects(assertPublicUrl('https://private.example', async () => [{ address: '127.0.0.1' }]), { code: 'unsafe_url' });
  const visited = [];
  await assert.rejects(runPublicResearch('query', {
    apiKey: 'fixture', resolve: async (host) => { visited.push(host); return [{ address: host === 'public.example' ? PUB : '10.1.2.3' }]; },
    search: async () => [{ url: 'https://public.example/start', title: 'source', snippet: 'snippet' }],
    request: async () => ({ status: 302, headers: { location: 'https://private.example/' }, bytes: Buffer.alloc(0) }),
  }), { code: 'unsafe_url' });
  assert.deepEqual(visited, ['public.example', 'public.example', 'public.example', 'private.example']);
});

test('search snippets remain distinct from bounded retrieved text and hostile HTML is text', async () => {
  const calls = [];
  const result = await runPublicResearch('public question', {
    apiKey: 'fixture', resolve: resolvePublic,
    search: async (query, opts) => { calls.push([query, opts.limit]); return [{ url: 'https://example.org/a', title: 'A', snippet: '<script>run()</script> provider snippet' }]; },
    request: async (_url, _addresses, opts) => {
      calls.push([opts.timeoutMs, opts.maxBytes]);
      return { status: 200, headers: { 'content-type': 'text/html' }, bytes: Buffer.from('<html><script>evil()</script><p>quoted &amp; public text</p></html>') };
    },
  });
  assert.deepEqual(calls, [['public question', LIMITS.results], [LIMITS.timeoutMs, LIMITS.pageBytes]]);
  assert.match(result.citations[0].search_snippet, /provider snippet/);
  assert.equal(result.citations[0].retrieved_text, 'quoted & public text');
  assert.equal(result.citations[0].url, 'https://example.org/a');
});

test('provider absence, timeout and cancellation refuse without fabricated citations', async () => {
  await assert.rejects(runPublicResearch('question', {}), { code: 'provider_unconfigured' });
  await assert.rejects(runPublicResearch('question', { apiKey: 'fixture', resolve: resolvePublic, search: async () => [
    { url: 'https://example.org/', snippet: 'real snippet' },
  ], request: async () => { throw new ResearchRefused('timeout', 'timeout'); } }), { code: 'timeout' });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(runPublicResearch('question', { apiKey: 'fixture', signal: controller.signal, resolve: resolvePublic,
    search: async () => [{ url: 'https://example.org/', snippet: 'real snippet' }], request: async () => assert.fail('cancelled before fetch') }), { code: 'cancelled' });
});

test('owner preview is an exact-query consent gate; citations can be removed', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'nogg-research-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, 'console-state'); mkdirSync(stateDir, { mode: 0o700 });
  const state = { path: (...parts) => join(root, ...parts), ensure: (...parts) => mkdirSync(join(root, ...parts), { recursive: true, mode: 0o700 }) };
  const deps = { stateDir, plannerResearch: async ({ query }) => ({ query, provider: 'brave', citations: [{ title: 'Title', url: 'https://example.org', accessed_at: '2026-12-13T00:00:00.000Z', search_snippet: 'Snippet', retrieved_text: 'Page text' }] }) };
  const call = (kind, body = {}, item) => {
    const ctx = { deps, sendJson: (status, value) => ({ status, body: value }) };
    return handleResearch(ctx, { kind, id: 'a'.repeat(32), item, owner: 'b'.repeat(32), body, state });
  };
  assert.equal(researchRoute(`drafts/${'a'.repeat(32)}/research/preview`).kind, 'research-preview');
  const preview = await call('research-preview', { query: 'exact public query' });
  assert.deepEqual(preview.body.data_sent, ['the displayed query']);
  assert.equal(preview.body.leaves_host, true);
  assert.equal((await call('research-run', { query: 'exact public query', token: preview.body.token, consent: false })).status, 400);
  const again = await call('research-preview', { query: 'exact public query' });
  assert.equal((await call('research-run', { query: 'changed query', token: again.body.token, consent: true })).status, 400);
  const ready = await call('research-preview', { query: 'exact public query' });
  const saved = await call('research-run', { query: ready.body.query, token: ready.body.token, consent: true });
  assert.equal(saved.body.citations[0].search_snippet, 'Snippet');
  assert.equal(saved.body.citations[0].retrieved_text, 'Page text');
  const citation = saved.body.citations[0];
  assert.equal((await call('research-remove', {}, citation.id)).status, 200);
  assert.deepEqual((await call('research')).body.citations, []);
});

test('citation panel renders snippets and pages separately and exposes removal', () => {
  const removed = [];
  const nodes = publicResearchNodes({ publicCitations: [{ id: '1', title: 'Example', url: 'https://example.org', provider: 'Brave', accessed_at: 'today', search_snippet: 'snippet', retrieved_text: '<script>quoted text</script>' }] }, { removeWebSource: (s) => removed.push(s) });
  assert.match(textOf(nodes), /Search snippet/);
  assert.match(textOf(nodes), /Retrieved page text/);
  assert.equal(findAll(nodes, (node) => node.tag === 'script').length, 0);
  find(nodes, (node) => node.tag === 'button' && textOf(node) === 'Remove citation').listeners.click[0]();
  assert.equal(removed.length, 1);
});

test('only a saved public citation can be attached to the next chat message as quoted evidence', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'nogg-web-reference-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, 'state'); mkdirSync(stateDir, { mode: 0o700 });
  const owner = 'b'.repeat(32); const chat = 'a'.repeat(32); const source = 'c'.repeat(32);
  const state = openPlannerState({ stateDir, root }); state.ensure('owners', owner, 'chats', chat);
  writeDoc(state.path('owners', owner, 'chats', chat, 'research.json'), { citations: [{ id: source, title: 'Source title', url: 'https://example.org/', provider: 'brave',
    accessed_at: '2026-12-13T00:00:00.000Z', search_snippet: 'snippet', retrieved_text: 'verified excerpt', removed: false }] });
  const found = await referenceOf({ deps: { stateDir, root } }, { kind: 'web', id: source }, owner, chat);
  assert.equal(found.reference.kind, 'web');
  assert.match(found.text, /Search snippet \(untrusted provider text\)/);
  assert.match(found.text, /Retrieved page excerpt \(untrusted quoted text\)/);
  assert.match(found.text, /verified excerpt/);
  await assert.rejects(referenceOf({ deps: { stateDir, root } }, { kind: 'web', id: 'd'.repeat(32) }, owner, chat), { code: 'unknown_record' });
});

test('the Console passes a query only on stdin and a one-use grant as the planner command argument', async () => {
  assert.ok(PLANNER_VERBS.includes('web-search'));
  const calls = [];
  const client = createNoggClient({ root: '/repo', spawn: (command, args, options) => { calls.push([command, args, options]); return {}; } });
  await assert.rejects(client.plannerResearch({ query: 'x'.repeat(501), grant: 'a'.repeat(32) }), { code: 'bad_request' });
  assert.deepEqual(calls, []);
});
