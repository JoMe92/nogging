// TASK-NCW-016: bounded comparisons remain local by default and persist partial source evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { comparisonRoute, handleComparison } from '../server/planner/comparison-route.js';
import { openPlannerState, writeDoc } from '../server/planner/store.js';
import { referenceOf } from '../server/planner/context-route.js';
import { comparisonNodes } from '../web/views/planner-context-panel.js';
import { findAll, textOf } from './helpers/fake-dom.js';

const chat = 'a'.repeat(32);
const owner = 'b'.repeat(32);
const source = { title: 'Official product docs', url: 'https://example.org/docs', provider: 'brave',
  accessed_at: '2026-12-13T00:00:00.000Z', search_snippet: 'Short snippet', retrieved_text: 'The source reports an available export.', media_type: 'text/html', source_type: 'official' };

function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'nogg-comparison-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, 'state'); mkdirSync(stateDir, { mode: 0o700 });
  const state = openPlannerState({ stateDir, root });
  state.ensure('owners', owner, 'chats', chat, 'comparisons');
  const calls = [];
  let markResearchStarted;
  const researchStarted = new Promise((resolve) => { markResearchStarted = resolve; });
  let releaseResearch;
  const researchGate = new Promise((resolve) => { releaseResearch = resolve; });
  const deps = {
    stateDir,
    plannerResearchMaxCostUsd: options.metered ? 0.1 : null,
    plannerResearchPreview: async ({ query }) => ({ query: query.replace('private-token=secret', 'private-token=[redacted]') }),
    plannerResearch: async ({ query, signal, timeoutMs }) => {
      calls.push(query);
      if (options.failOn === query) throw Object.assign(new Error('offline'), { code: 'provider_unavailable' });
      if (options.blockResearch) {
        markResearchStarted({ signal, timeoutMs });
        if (options.abortOnSignal) await new Promise((resolve, reject) => {
          const abort = () => reject(Object.assign(new Error('aborted'), { code: 'aborted' }));
          if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
        });
        else await researchGate;
      }
      return { provider: 'brave', citations: [{ ...source, url: `https://example.org/${calls.length}` }], ...(options.metered ? { cost_usd: 0.1 } : {}) };
    },
  };
  const context = { list: () => ({ attachments: [{ id: 'c'.repeat(32), kind: 'source', name: 'design.md', text: 'Selected project excerpt', reference: { kind: 'source', path: 'docs/design.md', revision: 'abc123' } }] }) };
  const call = (kind, body = {}, comparison) => handleComparison({ deps, stateDir, session: { id: 'session' }, sendJson: (status, value) => ({ status, body: value }) }, { kind, id: chat, comparison, owner, body, state, context });
  return { root, state, deps, calls, call, researchStarted, releaseResearch };
}

const budget = (extra = {}) => ({ max_calls: 2, max_elapsed_seconds: 30, max_spend_usd: 1, ...extra });
const alternatives = [{ name: 'Option A', query: 'option a public capabilities' }, { name: 'Option B', query: 'option b public capabilities' }];

test('route separates preview, run, list and owner-scoped saved comparison reads', () => {
  assert.equal(comparisonRoute(`drafts/${chat}/research/compare/preview`).kind, 'compare-preview');
  assert.equal(comparisonRoute(`drafts/${chat}/research/compare/${'c'.repeat(32)}`).kind, 'compare-get');
  assert.equal(comparisonRoute(`drafts/${chat}/research/compare`).kind, 'compare');
});

test('Project comparison reads selected project evidence and makes zero provider calls', async (t) => {
  const f = fixture(t);
  const preview = await f.call('compare-preview', { mode: 'project', alternatives: [{ name: 'Local option' }], limits: { max_calls: 1, max_elapsed_seconds: 10 } });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.leaves_host, false);
  assert.deepEqual(preview.body.queries, []);
  const result = await f.call('compare-run', { token: preview.body.token, consent: false });
  assert.equal(result.body.mode, 'project');
  assert.equal(result.body.calls, 0);
  assert.equal(result.body.results[0].project_sources[0].excerpt, 'Selected project excerpt');
  assert.deepEqual(f.calls, []);
});

test('Research previews exact scrubbed queries, enforces call ceiling, saves partial findings and does not replay on read', async (t) => {
  const f = fixture(t, { failOn: alternatives[1].query, metered: true });
  const preview = await f.call('compare-preview', { mode: 'research', alternatives, limits: budget() });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.leaves_host, true);
  assert.equal(preview.body.spend_metered, true);
  assert.equal(preview.body.estimated_spend_usd, 0.2);
  assert.equal(preview.body.queries.length, 2);
  assert.deepEqual(preview.body.data_sent, alternatives.map((item) => item.query));
  const result = await f.call('compare-run', { token: preview.body.token, consent: true });
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'partial');
  assert.equal(result.body.calls, 2);
  assert.equal(result.body.results[0].citations[0].retrieved_text, source.retrieved_text);
  assert.equal(result.body.results[1].error, 'provider_unavailable');
  const saved = await f.call('compare-get', {}, result.body.id);
  assert.equal(saved.body.results[0].citations[0].url, 'https://example.org/1');
  assert.deepEqual(f.calls, alternatives.map((item) => item.query));
});

test('Auto requires a scoped opt-in; Research requires a spend ceiling', async (t) => {
  const f = fixture(t);
  assert.equal((await f.call('compare-preview', { mode: 'auto', alternatives, limits: budget(), auto_opt_in: false })).body.error.code, 'opt_in_required');
  assert.equal((await f.call('compare-preview', { mode: 'research', alternatives, limits: budget({ max_spend_usd: null }) })).body.error.code, 'spend_ceiling_required');
  assert.deepEqual(f.calls, []);
});

test('Research with consent false is refused before any provider call', async (t) => {
  const f = fixture(t, { metered: true });
  const preview = await f.call('compare-preview', { mode: 'research', alternatives, limits: budget() });
  const refused = await f.call('compare-run', { token: preview.body.token, consent: false });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error.code, 'consent_required');
  assert.deepEqual(f.calls, []);
});

test('Auto opt-in must still be true when the preview token is run', async (t) => {
  const f = fixture(t, { metered: true });
  const preview = await f.call('compare-preview', { mode: 'auto', alternatives, limits: budget(), auto_opt_in: true });
  const refused = await f.call('compare-run', { token: preview.body.token, consent: true, auto_opt_in: false });
  assert.equal(refused.body.error.code, 'consent_required');
  assert.deepEqual(f.calls, []);
});

test('elapsed ceiling aborts an in-flight call and clamps its adapter timeout to the remaining budget', async (t) => {
  const f = fixture(t, { metered: true, blockResearch: true, abortOnSignal: true });
  const preview = await f.call('compare-preview', { mode: 'research', alternatives: [alternatives[0]], limits: budget({ max_calls: 1, max_elapsed_seconds: 1 }) });
  const running = f.call('compare-run', { token: preview.body.token, consent: true });
  const { signal, timeoutMs } = await f.researchStarted;
  const result = await running;
  assert.ok(timeoutMs > 0 && timeoutMs <= 1000, `timeout was ${timeoutMs} ms`);
  assert.equal(signal.aborted, true);
  assert.equal(result.body.status, 'partial');
  assert.equal(result.body.stop_reason, 'time_limit');
  assert.deepEqual(f.calls, [alternatives[0].query]);
});

test('spend ceiling stops before starting the next query', async (t) => {
  const f = fixture(t, { metered: true });
  const preview = await f.call('compare-preview', { mode: 'research', alternatives, limits: budget({ max_spend_usd: 0.15 }) });
  const result = await f.call('compare-run', { token: preview.body.token, consent: true });
  assert.equal(result.body.status, 'partial');
  assert.equal(result.body.stop_reason, 'spend_limit');
  assert.equal(result.body.calls, 1);
  assert.deepEqual(f.calls, [alternatives[0].query]);
});

test('only one public comparison may run at a time for a chat', async (t) => {
  const f = fixture(t, { metered: true, blockResearch: true });
  const preview1 = await f.call('compare-preview', { mode: 'research', alternatives: [alternatives[0]], limits: budget({ max_calls: 1 }) });
  const preview2 = await f.call('compare-preview', { mode: 'research', alternatives: [alternatives[1]], limits: budget({ max_calls: 1 }) });
  const running = f.call('compare-run', { token: preview1.body.token, consent: true });
  await f.researchStarted;
  const refused = await f.call('compare-run', { token: preview2.body.token, consent: true });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'comparison_running');
  assert.deepEqual(f.calls, [alternatives[0].query]);
  f.releaseResearch();
  assert.equal((await running).body.status, 'complete');
});

test('preview tokens are single-use and expire after their TTL', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000 });
  const f = fixture(t);
  const first = await f.call('compare-preview', { mode: 'project', alternatives: [{ name: 'Local option' }], limits: { max_calls: 1, max_elapsed_seconds: 10 } });
  const completed = await f.call('compare-run', { token: first.body.token });
  assert.equal(completed.status, 200);
  assert.equal((await f.call('compare-run', { token: first.body.token })).body.error.code, 'preview_expired');

  const second = await f.call('compare-preview', { mode: 'project', alternatives: [{ name: 'Local option' }], limits: { max_calls: 1, max_elapsed_seconds: 10 } });
  t.mock.timers.setTime(Date.now() + 5 * 60_000 + 1);
  assert.equal((await f.call('compare-run', { token: second.body.token })).body.error.code, 'preview_expired');
});

test('Deep research requires a separate confirmation and refuses before a call without metering', async (t) => {
  const f = fixture(t);
  const preview = await f.call('compare-preview', { mode: 'deep', alternatives, limits: budget() });
  assert.equal((await f.call('compare-run', { token: preview.body.token, consent: true, deep_confirm: false })).body.error.code, 'deep_confirmation_required');
  const second = await f.call('compare-preview', { mode: 'deep', alternatives, limits: budget() });
  const refused = await f.call('compare-run', { token: second.body.token, consent: true, deep_confirm: true });
  assert.equal(refused.body.error.code, 'metering_missing');
  assert.deepEqual(f.calls, []);
});

test('comparison panel shows scope, separate Deep confirmation and saved source quality', () => {
  const nodes = comparisonNodes({ compareMode: 'deep', comparePreview: { mode: 'deep', leaves_host: true,
    limits: { max_calls: 2, max_elapsed_seconds: 30, max_spend_usd: 1 }, queries: [{ name: 'A', query: 'public query' }] },
    comparisons: [{ id: 'c', mode: 'research', status: 'partial', calls: 1, elapsed_seconds: 4, spent_usd: 0,
      results: [{ name: 'A', status: 'complete', citations: [source] }] }] }, { confirmDeep() {}, runComparison() {}, cancelComparisonPreview() {} });
  assert.match(textOf(nodes), /Nur Projekt/);
  assert.match(textOf(nodes), /Genau diese Suchanfragen verlassen diesen Host/);
  assert.match(textOf(nodes), /Grenzen der tiefen Recherche bestätigen/);
  assert.match(textOf(nodes), /Beobachteter Quellenbericht/);
  assert.equal(findAll(nodes, (node) => node.tag === 'a').length, 1);
});

test('a partial citation can be attached after restart without running the provider again', async (t) => {
  const f = fixture(t, { metered: true });
  const preview = await f.call('compare-preview', { mode: 'research', alternatives: [alternatives[0]], limits: budget({ max_calls: 1 }), auto_opt_in: false });
  const result = await f.call('compare-run', { token: preview.body.token, consent: true });
  const citation = result.body.results[0].citations[0];
  const attached = await referenceOf({ deps: { stateDir: f.deps.stateDir, root: f.root } }, { kind: 'web', id: citation.id }, owner, chat);
  assert.equal(attached.reference.kind, 'web');
  assert.match(attached.text, /Retrieved page excerpt/);
  assert.match(attached.text, /Search snippet \(untrusted provider text\):\nShort snippet/);
  assert.match(attached.text, /Retrieved page excerpt \(untrusted quoted text\):\nThe source reports an available export\./);
  assert.equal(f.calls.length, 1);
});
