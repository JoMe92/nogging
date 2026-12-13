// Owner-scoped bounded comparisons (TASK-NCW-016). Public calls remain in the host adapter.
import { createHash, randomBytes } from 'node:crypto';
import { namesIn, readDoc, writeDoc } from './store.js';
import { validateQuery, ResearchRefused } from './public-research.js';
import { DraftRefused } from './drafts.js';
import { removeGrant, writeGrant } from '../grants.js';

const previews = new WeakMap();
const runningComparisons = new WeakMap();
const TOKEN_TTL_MS = 5 * 60_000;
const ID = /^[0-9a-f]{32}$/;
const MODES = new Set(['project', 'auto', 'research', 'deep']);
const iso = () => new Date().toISOString();

export function comparisonRoute(rest) {
  let m = /^drafts\/([0-9a-f]{32})\/research\/compare(?:\/(preview|run))?$/.exec(rest);
  if (m) return { kind: m[2] ? `compare-${m[2]}` : 'compare', id: m[1] };
  m = /^drafts\/([0-9a-f]{32})\/research\/compare\/([0-9a-f]{32})$/.exec(rest);
  return m ? { kind: 'compare-get', id: m[1], comparison: m[2] } : null;
}

export const GETS = Object.freeze(['compare', 'compare-get']);
export const POSTS = Object.freeze(['compare-preview', 'compare-run']);

function comparisonFile(state, owner, chat, comparison) {
  return state.path('owners', owner, 'chats', chat, 'comparisons', `${comparison}.json`);
}
function readComparison(state, owner, chat, comparison) {
  return readDoc(comparisonFile(state, owner, chat, comparison));
}
function recoverInterrupted(result) {
  if (result.status !== 'running') return false;
  result.status = 'partial'; result.stop_reason = 'interrupted';
  for (const item of result.results ?? []) if (item.status === 'running') { item.status = 'failed'; item.error = 'interrupted'; }
  return true;
}
function publicResult(result) {
  const { _internal, ...visible } = result;
  return visible;
}
function cleanCitation(citation, query, cost) {
  if (!citation || typeof citation !== 'object') return null;
  return {
    id: randomBytes(16).toString('hex'), title: String(citation.title ?? '').slice(0, 300),
    url: String(citation.url ?? '').slice(0, 2048), provider: String(citation.provider ?? 'brave'),
    query, accessed_at: String(citation.accessed_at ?? iso()),
    search_snippet: String(citation.search_snippet ?? '').slice(0, 1000),
    retrieved_text: String(citation.retrieved_text ?? '').slice(0, 1000),
    media_type: String(citation.media_type ?? 'text/plain'),
    evidence_type: 'observed_fact', source_type: String(citation.source_type ?? 'secondary').slice(0, 40), cost_usd: cost,
  };
}

export async function handleComparison(ctx, { kind, id, comparison, owner, body, state, context }) {
  const refuse = (status, code, message) => ctx.sendJson(status, { error: { code, message } });
  try {
    if (!ID.test(id ?? '') || !ID.test(owner ?? '')) throw new DraftRefused(400, 'bad_draft', 'not a draft id');
    if (kind === 'compare-get') {
      if (!ID.test(comparison ?? '')) return refuse(400, 'bad_comparison', 'That comparison is not available.');
      const saved = readComparison(state, owner, id, comparison);
      if (!saved) return refuse(404, 'unknown_comparison', 'That saved comparison is not available.');
      if (recoverInterrupted(saved)) writeDoc(comparisonFile(state, owner, id, comparison), saved);
      return ctx.sendJson(200, publicResult(saved));
    }
    if (kind === 'compare') {
      const root = state.path('owners', owner, 'chats', id, 'comparisons');
      state.ensure('owners', owner, 'chats', id, 'comparisons');
      const comparisons = [];
      for (const name of namesIn(root).filter((entry) => /^[0-9a-f]{32}\.json$/.test(entry)).slice(-20)) {
        const found = readDoc(state.path('owners', owner, 'chats', id, 'comparisons', name));
        if (found) {
          if (recoverInterrupted(found)) writeDoc(state.path('owners', owner, 'chats', id, 'comparisons', name), found);
          comparisons.push(publicResult(found));
        }
      }
      return ctx.sendJson(200, { comparisons });
    }
    if (kind === 'compare-preview') {
      const allowed = ['mode', 'alternatives', 'limits', 'auto_opt_in'];
      if (Object.keys(body ?? {}).some((key) => !allowed.includes(key))) return refuse(400, 'bad_request', 'This comparison received an unexpected field.');
      const mode = body.mode;
      if (!MODES.has(mode)) return refuse(400, 'bad_mode', 'Choose Project, Auto, Research or Deep research.');
      if (mode === 'auto' && body.auto_opt_in !== true) return refuse(400, 'opt_in_required', 'Opt in to Auto for this comparison before previewing web queries.');
      const alternatives = body.alternatives;
      if (!Array.isArray(alternatives) || alternatives.length < 1 || alternatives.length > 10) return refuse(400, 'bad_alternatives', 'Enter 1 to 10 alternatives with their own public query.');
      const queries = alternatives.map((item) => {
        if (!item || typeof item !== 'object' || Object.keys(item).some((key) => !['name', 'query'].includes(key))
            || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 120) throw new ResearchRefused('bad_alternatives', 'Each alternative needs a short name and one query.');
        return { name: item.name.trim(), query: mode === 'project' ? null : validateQuery(item.query) };
      });
      const limits = body.limits;
      if (!limits || typeof limits !== 'object' || Object.keys(limits).some((key) => !['max_calls', 'max_elapsed_seconds', 'max_spend_usd'].includes(key))) return refuse(400, 'bad_budget', 'Set aggregate call and elapsed-time ceilings.');
      const maxCalls = Number(limits.max_calls);
      const maxSeconds = Number(limits.max_elapsed_seconds);
      const maxSpend = limits.max_spend_usd === null || limits.max_spend_usd === undefined || limits.max_spend_usd === '' ? null : Number(limits.max_spend_usd);
      if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 10 || !Number.isFinite(maxSeconds) || maxSeconds < 1 || maxSeconds > 600
          || (maxSpend !== null && (!Number.isFinite(maxSpend) || maxSpend <= 0 || maxSpend > 100))) return refuse(400, 'bad_budget', 'Use 1–10 calls, 1–600 seconds and a positive spend ceiling up to 100 USD.');
      if (mode !== 'project' && maxSpend === null) return refuse(400, 'spend_ceiling_required', 'Public research needs an aggregate spend ceiling.');
      if (mode === 'project') {
        const token = randomBytes(24).toString('hex');
        if (!previews.has(ctx.deps)) previews.set(ctx.deps, new Map());
        previews.get(ctx.deps).set(token, { owner, chat: id, mode, queries: [], alternatives: queries.map(({ name }) => name),
          limits: { max_calls: 0, max_elapsed_seconds: 0, max_spend_usd: 0 }, expires: Date.now() + TOKEN_TTL_MS });
        return ctx.sendJson(200, { mode, queries: [], alternatives: queries.map(({ name }) => name), limits: { max_calls: 0, max_elapsed_seconds: 0, max_spend_usd: 0 }, leaves_host: false, spend_metered: true, estimated_spend_usd: 0, token, expires_in_s: TOKEN_TTL_MS / 1000 });
      }
      const preview = ctx.deps.nogg?.plannerResearchPreview ?? ctx.deps.plannerResearchPreview;
      if (typeof preview !== 'function') throw new ResearchRefused('adapter_unavailable', 'The host public research adapter is unavailable.');
      const exact = [];
      for (const item of queries) exact.push({ name: item.name, query: validateQuery((await preview({ query: item.query }))?.query) });
      const quote = ctx.deps.plannerResearchMaxCostUsd ?? ctx.deps.nogg?.plannerResearchMaxCostUsd ?? null;
      const spendMetered = Number.isFinite(quote) && quote >= 0;
      const estimatedSpend = spendMetered ? Number((Math.min(maxCalls, exact.length) * quote).toFixed(6)) : null;
      const token = randomBytes(24).toString('hex');
      if (!previews.has(ctx.deps)) previews.set(ctx.deps, new Map());
      previews.get(ctx.deps).set(token, { owner, chat: id, mode, queries: exact, quote: spendMetered ? quote : null, limits: { max_calls: maxCalls, max_elapsed_seconds: maxSeconds, max_spend_usd: maxSpend }, expires: Date.now() + TOKEN_TTL_MS });
      return ctx.sendJson(200, { mode, queries: exact, limits: { max_calls: maxCalls, max_elapsed_seconds: maxSeconds, max_spend_usd: maxSpend }, leaves_host: true, data_sent: exact.map((item) => item.query), spend_metered: spendMetered, estimated_spend_usd: estimatedSpend, token, expires_in_s: TOKEN_TTL_MS / 1000 });
    }
    if (kind === 'compare-run') {
      if (Object.keys(body ?? {}).some((key) => !['token', 'consent', 'deep_confirm', 'auto_opt_in'].includes(key))) return refuse(400, 'bad_request', 'This comparison confirmation received an unexpected field.');
      const token = typeof body.token === 'string' ? body.token : '';
      const preview = previews.get(ctx.deps)?.get(token);
      previews.get(ctx.deps)?.delete(token);
      if (!preview || preview.owner !== owner || preview.chat !== id || preview.expires < Date.now()) return refuse(409, 'preview_expired', 'Preview the comparison again before starting it.');
      if (preview.mode === 'project') {
        const projectSources = (context?.list(owner, id)?.attachments ?? []).map((item) => ({
          id: item.id, kind: item.reference?.kind ?? item.kind, title: item.name ?? item.title ?? item.reference?.path ?? item.reference?.id ?? 'Selected project evidence',
          reference: item.reference ?? null, excerpt: String(item.text ?? item.preview ?? '').slice(0, 4000),
          evidence_type: 'observed_fact',
        }));
        const result = { id: randomBytes(16).toString('hex'), mode: 'project', status: 'complete', created_at: iso(), limits: preview.limits,
          calls: 0, elapsed_seconds: 0, spent_usd: 0, results: [{ name: 'Selected project evidence', query: null, citations: [], project_sources: projectSources, status: 'complete', evidence_type: 'observed_fact' }] };
        state.ensure('owners', owner, 'chats', id, 'comparisons');
        writeDoc(comparisonFile(state, owner, id, result.id), result);
        return ctx.sendJson(200, publicResult(result));
      }
      if (body.consent !== true || (preview.mode === 'auto' && body.auto_opt_in !== true)) return refuse(400, 'consent_required', 'Confirm the displayed queries and this comparison’s scope.');
      if (preview.mode === 'deep' && body.deep_confirm !== true) return refuse(400, 'deep_confirmation_required', 'Deep research needs its separate confirmation of the displayed ceilings.');
      if (preview.limits.max_spend_usd !== null && preview.quote === null) return refuse(503, 'metering_missing', 'The provider has no reliable pre-call spend meter; no cost-bounded request was sent.');
      const run = ctx.deps.nogg?.plannerResearch ?? ctx.deps.plannerResearch;
      if (typeof run !== 'function') throw new ResearchRefused('adapter_unavailable', 'The host public research adapter is unavailable.');
      let activeChats = runningComparisons.get(ctx.deps);
      if (!activeChats) { activeChats = new Set(); runningComparisons.set(ctx.deps, activeChats); }
      const activeKey = `${owner}/${id}`;
      if (activeChats.has(activeKey)) return refuse(409, 'comparison_running', 'A comparison is already running for this chat.');
      activeChats.add(activeKey);
      try {
        const result = { id: randomBytes(16).toString('hex'), mode: preview.mode, status: 'running', created_at: iso(), limits: preview.limits,
          calls: 0, elapsed_seconds: 0, spent_usd: 0, results: [] };
        const path = comparisonFile(state, owner, id, result.id);
        state.ensure('owners', owner, 'chats', id, 'comparisons');
        const started = Date.now();
        const maxElapsedMs = preview.limits.max_elapsed_seconds * 1000;
        const controller = new AbortController();
        let timeLimitReached = false;
        const timer = setTimeout(() => { timeLimitReached = true; controller.abort(); }, maxElapsedMs);
        const disconnected = () => { if (!ctx.res?.writableEnded) controller.abort(); };
        ctx.res?.once('close', disconnected);
        const save = () => { result.elapsed_seconds = Math.min(preview.limits.max_elapsed_seconds, Math.round((Date.now() - started) / 1000)); writeDoc(path, result); };
        save();
        try {
          for (const item of preview.queries.slice(0, preview.limits.max_calls)) {
            const remainingMs = maxElapsedMs - (Date.now() - started);
            if (controller.signal.aborted || remainingMs <= 0) { result.status = 'partial'; result.stop_reason = timeLimitReached || remainingMs <= 0 ? 'time_limit' : 'cancelled'; break; }
            if (preview.limits.max_spend_usd !== null && result.spent_usd + preview.quote > preview.limits.max_spend_usd) {
              result.status = 'partial'; result.stop_reason = 'spend_limit'; break;
            }
            result.calls += 1;
            const pending = { name: item.name, query: item.query, citations: [], status: 'running' };
            result.results.push(pending);
            save();
            const queryHash = createHash('sha256').update(item.query).digest('hex');
            const grant = writeGrant(ctx.deps.stateDir, { action: 'planner.research', ticket: null, actionId: randomBytes(16).toString('hex'),
              sessionHash: createHash('sha256').update(ctx.session?.id ?? 'no-session').digest('hex'), params: { chat: id, query_sha256: queryHash } });
            try {
              const response = await run({ query: item.query, grant, signal: controller.signal, timeoutMs: remainingMs });
              const cost = response?.cost_usd;
              if (preview.limits.max_spend_usd !== null && Number.isFinite(cost) && (cost < 0 || cost > preview.quote)) {
                pending.citations = (response?.citations ?? []).slice(0, 1).map((citation) => cleanCitation(citation, item.query, preview.quote)).filter(Boolean);
                pending.status = 'partial'; pending.error = 'metering_exceeded';
                result.spent_usd += preview.quote; result.status = 'partial'; result.stop_reason = 'metering_exceeded'; save(); break;
              }
              const costUsd = preview.limits.max_spend_usd !== null ? (Number.isFinite(cost) ? cost : preview.quote) : (Number.isFinite(cost) ? cost : null);
              if (costUsd !== null && result.spent_usd + costUsd > preview.limits.max_spend_usd) {
                pending.citations = (response?.citations ?? []).slice(0, 1).map((citation) => cleanCitation(citation, item.query, costUsd)).filter(Boolean);
                pending.status = 'partial'; pending.error = 'spend_limit';
                result.spent_usd += costUsd; result.status = 'partial'; result.stop_reason = 'spend_limit'; save(); break;
              }
              result.spent_usd += costUsd ?? 0;
              pending.citations = (response?.citations ?? []).slice(0, 1).map((citation) => cleanCitation(citation, item.query, costUsd)).filter(Boolean);
              pending.status = 'complete'; pending.evidence_type = 'observed_fact';
              save();
            } catch (error) {
              pending.status = 'failed'; pending.error = timeLimitReached ? 'time_limit' : (controller.signal.aborted ? 'cancelled' : (error?.code ?? 'provider_failure'));
              result.status = 'partial'; result.stop_reason = pending.error; save(); break;
            } finally { removeGrant(ctx.deps.stateDir, grant); }
          }
          if (result.status === 'running') result.status = result.calls >= preview.limits.max_calls && result.calls < preview.queries.length ? 'partial' : 'complete';
          if (result.status === 'partial' && !result.stop_reason) result.stop_reason = 'call_limit';
          save();
          return ctx.sendJson(200, publicResult(result));
        } finally {
          clearTimeout(timer);
          ctx.res?.removeListener('close', disconnected);
        }
      } finally {
        activeChats.delete(activeKey);
        if (activeChats.size === 0) runningComparisons.delete(ctx.deps);
      }
    }
    return refuse(404, 'not_found', 'nothing is served here');
  } catch (error) {
    if (error instanceof ResearchRefused) return refuse(error.code === 'bad_query' || error.code === 'bad_alternatives' ? 400 : 503, error.code, error.message);
    if (error instanceof DraftRefused) return refuse(error.status, error.code, error.message);
    return refuse(503, 'research_unavailable', 'The comparison could not be completed. Saved partial findings remain available.');
  }
}
