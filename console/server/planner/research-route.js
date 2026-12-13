// Owner-scoped, two-step public research routes (TASK-NCW-015).
import { createHash, randomBytes } from 'node:crypto';
import { readDoc, writeDoc, withFileLock } from './store.js';
import { validateQuery, ResearchRefused } from './public-research.js';
import { DraftRefused } from './drafts.js';
import { removeGrant, writeGrant } from '../grants.js';

const previews = new WeakMap();
const QUERY_TTL_MS = 5 * 60_000;
const ID = /^[0-9a-f]{32}$/;
const iso = () => new Date().toISOString();

export const researchRoute = (rest) => {
  let m = /^drafts\/([0-9a-f]{32})\/research(?:\/(preview|run))?$/.exec(rest);
  if (m) return { kind: m[2] ? `research-${m[2]}` : 'research', id: m[1] };
  m = /^drafts\/([0-9a-f]{32})\/research\/([0-9a-f]{32})\/remove$/.exec(rest);
  return m ? { kind: 'research-remove', id: m[1], item: m[2] } : null;
};

export const GETS = Object.freeze(['research']);
export const POSTS = Object.freeze(['research-preview', 'research-run', 'research-remove']);

function file(state, owner, chat) { return state.path('owners', owner, 'chats', chat, 'research.json'); }
function records(state, owner, chat) { return readDoc(file(state, owner, chat))?.citations ?? []; }
function publicCitation({ removed, removed_at, ...citation }) { return citation; }

export async function handleResearch(ctx, { kind, id, item, owner, body, state }) {
  const refuse = (status, code, message) => ctx.sendJson(status, { error: { code, message } });
  try {
    const allowed = kind === 'research-preview' ? ['query'] : kind === 'research-run' ? ['query', 'token', 'consent'] : [];
    if (Object.keys(body ?? {}).some((key) => !allowed.includes(key))) return refuse(400, 'bad_request', 'This research action received an unexpected field.');
    if (!ID.test(id ?? '') || !ID.test(owner ?? '')) throw new DraftRefused(400, 'bad_draft', 'not a draft id');
    if (kind === 'research') return ctx.sendJson(200, { citations: records(state, owner, id).filter((entry) => entry.removed !== true).map(publicCitation) });
    if (kind === 'research-preview') {
      const requested = validateQuery(body.query);
      const preview = ctx.deps.nogg?.plannerResearchPreview ?? ctx.deps.plannerResearchPreview;
      if (typeof preview !== 'function') throw new ResearchRefused('adapter_unavailable', 'The host public research adapter is unavailable.');
      const scrubbed = await preview({ query: requested });
      const query = validateQuery(scrubbed?.query);
      const token = randomBytes(24).toString('hex');
      if (!previews.has(ctx.deps)) previews.set(ctx.deps, new Map());
      previews.get(ctx.deps).set(token, { owner, chat: id, query, expires: Date.now() + QUERY_TTL_MS });
      return ctx.sendJson(200, { query, token, leaves_host: true, data_sent: ['the displayed query'], provider: 'brave', expires_in_s: QUERY_TTL_MS / 1000 });
    }
    if (kind === 'research-run') {
      const itemPreview = previews.get(ctx.deps)?.get(body.token);
      previews.get(ctx.deps)?.delete(body.token);
      if (!itemPreview || itemPreview.owner !== owner || itemPreview.chat !== id || itemPreview.expires < Date.now()) {
        return refuse(409, 'preview_expired', 'Preview the query again before consenting.');
      }
      if (body.consent !== true || body.query !== itemPreview.query) return refuse(400, 'consent_required', 'Confirm the displayed query to send only that query to the public provider.');
      const run = ctx.deps.nogg?.plannerResearch ?? ctx.deps.plannerResearch;
      if (typeof run !== 'function') throw new ResearchRefused('adapter_unavailable', 'The host public research adapter is unavailable.');
      const requestId = randomBytes(16).toString('hex');
      const grant = writeGrant(ctx.deps.stateDir, {
        action: 'planner.research', ticket: null, actionId: requestId,
        sessionHash: createHash('sha256').update(ctx.session?.id ?? 'no-session').digest('hex'),
        params: { chat: id, query_sha256: createHash('sha256').update(itemPreview.query).digest('hex') },
      });
      let result;
      const controller = new AbortController();
      const disconnected = () => { if (!ctx.res?.writableEnded) controller.abort(); };
      ctx.res?.once('close', disconnected);
      try { result = await run({ query: itemPreview.query, grant, signal: controller.signal }); }
      finally {
        ctx.res?.removeListener('close', disconnected);
        removeGrant(ctx.deps.stateDir, grant);
      }
      const path = file(state, owner, id);
      state.ensure('owners', owner, 'chats', id);
      const saved = withFileLock(`${path}.lock`, () => {
        const current = readDoc(path)?.citations ?? [];
        const added = result.citations.map((citation) => ({ ...citation, provider: result.provider,
          id: randomBytes(16).toString('hex'), query: itemPreview.query, removed: false }));
        writeDoc(path, { citations: [...current, ...added].slice(-8) });
        return added;
      });
      return ctx.sendJson(200, { query: result.query, provider: result.provider, citations: saved.map(publicCitation) });
    }
    if (kind === 'research-remove') {
      if (!ID.test(item ?? '')) return refuse(400, 'bad_citation', 'That citation is not available.');
      const path = file(state, owner, id);
      const removed = withFileLock(`${path}.lock`, () => {
        const doc = readDoc(path);
        if (!doc) return false;
        const citations = doc.citations.map((entry) => entry.id === item ? { ...entry, removed: true, removed_at: iso() } : entry);
        const found = citations.some((entry) => entry.id === item && entry.removed === true);
        if (found) writeDoc(path, { citations });
        return found;
      });
      return removed ? ctx.sendJson(200, { removed: item }) : refuse(404, 'unknown_citation', 'That citation is no longer available.');
    }
    return refuse(404, 'not_found', 'nothing is served here');
  } catch (error) {
    if (error instanceof ResearchRefused) return refuse(error.code === 'bad_query' ? 400 : 503, error.code, error.message);
    if (error instanceof DraftRefused) return refuse(error.status, error.code, error.message);
    const publicCode = new Set(['provider_unconfigured', 'unsafe_url', 'timeout', 'cancelled', 'page_unavailable',
      'unsupported_page', 'unsupported_encoding', 'response_too_large', 'redirect_limit', 'bad_grant', 'not_allowed', 'bad_query']);
    if (publicCode.has(error?.code)) return refuse(error.code === 'bad_query' ? 400 : 503, error.code, String(error.message).slice(0, 240));
    return refuse(503, 'research_unavailable', 'Public research could not be completed. Local planning can continue.');
  }
}
