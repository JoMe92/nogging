// The attachment routes of a planning draft (console-product-workspace TASK-NCW-010), used by
// routes/planner.js once it has the request's owner from the owner cookie:
//
//   GET  …/drafts/<id>/context                        the draft's attachments and limits
//   GET  …/drafts/<id>/context/choices?kind=…         what the project chooser offers:
//        kind=bead|discovery|change (&q=), or kind=source&path=… (&start=&count=) for a directory
//        or a numbered line range at HEAD
//   POST …/drafts/<id>/context/reference              {kind, id} or {kind: 'source', path, start, count}
//   POST …/drafts/<id>/context/upload                 {request, name, size, sha256}  begin an upload
//   POST …/drafts/<id>/context/upload/<u>             {index, data}  one base64 chunk
//   POST …/drafts/<id>/context/upload/<u>/finish      {}  check it and make it an attachment
//   GET  …/drafts/<id>/context/<a>/preview            the image, metadata removed, sandboxed
//   POST …/drafts/<id>/context/<a>/remove             {}
//
// A reference is never taken from the browser's text: the route reads the record itself, from the
// shared Beads graph and discoveries refreshers or `nogg planner source`, and attaches that excerpt
// with its revision. Ids, paths and names are checked against their patterns before any read.
import { sourcesOf } from '../tickets-source.js';
import { ContextRefused, createContext } from './context.js';
import { createHash } from 'node:crypto';
import { cleanHidden } from '../../web/hidden-chars.js';
import { namesIn, openPlannerState, readDoc } from './store.js';

export const GETS = Object.freeze(['context', 'context-choices', 'context-preview']);
export const POSTS = Object.freeze(['context-reference', 'context-upload', 'context-chunk', 'context-finish', 'context-remove', 'context-refresh']);
export const CHOICES_MAX = 100;
import { BEAD_ID as BEAD } from '../../web/bead-id.js';
const CHANGE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const integer = (value) => (typeof value === 'string' && /^[0-9]{1,6}$/.test(value) ? Number(value) : undefined);

/** The context route of a path below the planner prefix: `{kind, id, item?}`, or null. */
export function contextRoute(rest) {
  let m = /^drafts\/([0-9a-f]{32})\/context(?:\/(choices|reference|upload))?$/.exec(rest);
  if (m) return { kind: m[2] ? `context-${m[2]}` : 'context', id: m[1] };
  m = /^drafts\/([0-9a-f]{32})\/context\/upload\/([0-9a-f]{32})(\/finish)?$/.exec(rest);
  if (m) return { kind: m[3] ? 'context-finish' : 'context-chunk', id: m[1], item: m[2] };
  m = /^drafts\/([0-9a-f]{32})\/context\/([0-9a-f]{32})\/(preview|remove|refresh)$/.exec(rest);
  return m ? { kind: `context-${m[3]}`, id: m[1], item: m[2] } : null;
}

async function read(ctx, name) {
  const source = sourcesOf(ctx.deps)[name];
  const snapshot = source ? await source.current() : null;
  if (!snapshot?.data) throw new ContextRefused(503, 'unavailable', `the project's ${name === 'graph' ? 'Beads' : 'discoveries'} cannot be read right now`);
  return { data: snapshot.data, at: new Date(snapshot.at).toISOString(), stale: snapshot.stale === true };
}

/** Source reads (each a subprocess) running at once across every request of this process. */
export const SOURCE_CONCURRENCY = 4;
/** Source reads allowed to wait for a slot; more are refused as busy. */
export const SOURCE_QUEUE_MAX = 32;

/** A semaphore with a bounded wait queue: `acquire()` resolves to a release function, or throws
 * ContextRefused(503, 'busy') when `queueMax` callers already wait. */
export function createGate(limit, queueMax) {
  let active = 0;
  const waiting = [];
  const release = () => {
    const next = waiting.shift();
    if (next) next(); else active -= 1;
  };
  return {
    get active() { return active; },
    get waiting() { return waiting.length; },
    async acquire() {
      if (active < limit) { active += 1; return release; }
      if (waiting.length >= queueMax) throw new ContextRefused(503, 'busy', 'the project source is busy; try again shortly');
      await new Promise((resolve) => waiting.push(resolve));
      return release;
    },
  };
}

export const sourceGate = createGate(SOURCE_CONCURRENCY, SOURCE_QUEUE_MAX);

async function source(ctx, query) {
  if (!ctx.deps.nogg?.plannerSource) throw new ContextRefused(503, 'unavailable', 'the project source cannot be read on this Console');
  const done = await sourceGate.acquire();
  try {
    return await ctx.deps.nogg.plannerSource(query);
  } catch (error) {
    const known = ['bad_path', 'private_path', 'not_found', 'not_text', 'too_large', 'bad_range', 'bad_query', 'unknown_snapshot'];
    if (known.includes(error?.code)) throw new ContextRefused(error.code === 'not_found' ? 404 : 422, error.code, error.message);
    throw new ContextRefused(503, 'unavailable', 'the project source cannot be read right now');
  } finally {
    done();
  }
}

const matches = (q, ...fields) => !q || fields.some((field) => typeof field === 'string' && field.toLowerCase().includes(q));

/** What the chooser offers for one kind; every item carries the revision it would be attached at. */
export async function choices(ctx, search) {
  const kind = search.get('kind');
  const rawQuery = (search.get('q') ?? '').trim();
  const q = rawQuery.toLowerCase().slice(0, 120);
  if (kind === 'source') {
    if (rawQuery.length > 120) throw new ContextRefused(422, 'bad_query', 'search needs 2 to 120 plain characters');
    const data = await source(ctx, { path: search.get('path') ?? '', start: integer(search.get('start') ?? undefined), count: integer(search.get('count') ?? undefined), ...(rawQuery ? { search: rawQuery } : {}) });
    return { kind, revision: data.commit.slice(0, 12), ...data };
  }
  if (kind === 'bead' || kind === 'change') {
    const graph = await read(ctx, 'graph');
    const nodes = (graph.data.nodes ?? []).filter((node) => node.kind !== 'other');
    if (kind === 'bead') {
      const items = nodes.filter((node) => matches(q, node.id, node.title)).slice(0, CHOICES_MAX)
        .map((node) => ({ id: node.id, title: node.title, status: node.status, change: node.change, revision: `${node.status}, as of ${graph.at}` }));
      return { kind, fetched_at: graph.at, stale: graph.stale, items };
    }
    const changes = new Map();
    for (const node of nodes) {
      if (!node.change || !CHANGE.test(node.change)) continue;
      const row = changes.get(node.change) ?? { id: node.change, title: node.change, open: 0, total: 0 };
      row.total += 1;
      if (node.status !== 'closed') row.open += 1;
      changes.set(node.change, row);
    }
    const items = [...changes.values()].filter((row) => matches(q, row.id)).sort((a, b) => a.id.localeCompare(b.id)).slice(0, CHOICES_MAX)
      .map((row) => ({ ...row, revision: 'its proposal at HEAD' }));
    return { kind, fetched_at: graph.at, stale: graph.stale, items };
  }
  if (kind === 'discovery') {
    const found = await read(ctx, 'discoveries');
    const items = (found.data.items ?? []).filter((item) => matches(q, item.id, item.title, item.note)).slice(0, CHOICES_MAX)
      .map((item) => ({ id: item.id, title: item.title, status: item.status, change: item.change, revision: `since ${item.since ?? 'an unknown time'}, as of ${found.at}` }));
    return { kind, fetched_at: found.at, stale: found.stale, items };
  }
  throw new ContextRefused(400, 'bad_request', 'kind is source, change, bead or discovery');
}

/** The record a reference names, read now: `{reference, title, text}` for context.reference(). */
export async function referenceOf(ctx, body, owner, chat) {
  const { kind } = body;
  if (kind === 'web') {
    if (!/^[0-9a-f]{32}$/.test(body.id ?? '')) throw new ContextRefused(400, 'bad_request', 'not a public citation id');
    const state = openPlannerState({ stateDir: ctx.deps.stateDir, root: ctx.deps.root });
    const saved = readDoc(state.path('owners', owner, 'chats', chat, 'research.json'))?.citations ?? [];
    let citation = saved.find((item) => item.id === body.id && item.removed !== true);

    if (!citation) {
      const directory = state.path('owners', owner, 'chats', chat, 'comparisons');
      for (const name of namesIn(directory).filter((entry) => /^[0-9a-f]{32}\.json$/.test(entry))) {
        const record = readDoc(state.path('owners', owner, 'chats', chat, 'comparisons', name));
        citation = (record?.results ?? []).flatMap((result) => result.citations ?? []).find((item) => item.id === body.id);
        if (citation) break;
      }
    }
    if (!citation) throw new ContextRefused(404, 'unknown_record', 'that public citation was removed or is no longer available');
    const revision = createHash('sha256').update(`${citation.url}\0${citation.accessed_at}\0${citation.retrieved_text}`).digest('hex').slice(0, 40);
    const text = `Public page at ${citation.url}\nRetrieved ${citation.accessed_at} via ${citation.provider}.\nSearch snippet (untrusted provider text):\n${citation.search_snippet}\nRetrieved page excerpt (untrusted quoted text):\n${citation.retrieved_text}`;
    return { reference: { kind, id: citation.id, revision, url: citation.url, provider: citation.provider, accessed_at: citation.accessed_at },
      title: citation.title || citation.url, text };
  }
  if (kind === 'source') {
    const data = await source(ctx, { path: body.path, start: body.start, count: body.count, ...(body.commit ? { commit: body.commit } : {}) });
    if (data.kind !== 'blob') throw new ContextRefused(400, 'bad_request', 'attach a file\'s lines, not a directory');
    const id = `${data.path}:${data.start}-${data.end}`;
    const claim = typeof body.claim === 'string' ? cleanHidden(body.claim, { replace: ' ' }).replace(/ {2,}/g, ' ').trim() : '';
    if (!claim || claim.length > 240) throw new ContextRefused(400, 'bad_request', 'name the claim this excerpt supports in 1 to 240 characters');
    return { reference: { kind, id, revision: data.commit, blob: data.blob, path: data.path, start: data.start, end: data.end, claim },
      title: `${data.path}, lines ${data.start}-${data.end} of ${data.total_lines}`, text: data.text };
  }
  if (typeof body.id !== 'string') throw new ContextRefused(400, 'bad_request', 'a reference names its record');
  if (kind === 'change') {
    if (!CHANGE.test(body.id)) throw new ContextRefused(400, 'bad_request', 'not a change name');
    const graph = await read(ctx, 'graph');
    if (!(graph.data.nodes ?? []).some((node) => node.change === body.id)) throw new ContextRefused(404, 'unknown_record', 'there is no such change');
    const data = await source(ctx, { change: body.id });
    return { reference: { kind, id: body.id, revision: data.commit.slice(0, 12) }, title: `Change ${body.id} (proposal)`, text: data.text };
  }
  if (kind === 'bead') {
    if (!BEAD.test(body.id)) throw new ContextRefused(400, 'bad_request', 'not a Bead id');
    const graph = await read(ctx, 'graph');
    const node = (graph.data.nodes ?? []).find((n) => n.id === body.id && n.kind !== 'other');
    if (!node) throw new ContextRefused(404, 'unknown_record', 'there is no such Bead');
    const text = [`Bead ${node.id}: ${node.title}`, `Status: ${node.status}`, `Type: ${node.type}`, `Change: ${node.change ?? 'none'}`,
      `Task: ${node.task_id ?? 'none'}`, `Created: ${node.created_at ?? 'unknown'}${node.closed_at ? `, closed ${node.closed_at}` : ''}`].join('\n');
    return { reference: { kind, id: node.id, revision: `${node.status}, as of ${graph.at}` }, title: `${node.id} ${node.title}`, text };
  }
  if (kind === 'discovery') {
    if (!BEAD.test(body.id)) throw new ContextRefused(400, 'bad_request', 'not a Bead id');
    const found = await read(ctx, 'discoveries');
    const item = (found.data.items ?? []).find((i) => i.id === body.id);
    if (!item) throw new ContextRefused(404, 'unknown_record', 'there is no such discovery');
    const text = [`Discovery on ${item.id}: ${item.title}`, `Status: ${item.status}`, `Change: ${item.change ?? 'none'}`, `Since: ${item.since ?? 'unknown'}`,
      'Note:', `${item.note ?? ''}${item.note_cut ? ' (cut)' : ''}`].join('\n');
    return { reference: { kind, id: item.id, revision: `since ${item.since ?? 'unknown'}, as of ${found.at}` }, title: `Discovery on ${item.id}: ${item.title}`, text };
  }
  throw new ContextRefused(400, 'bad_request', 'kind is source, change, bead or discovery');
}

/** The attachments of an opened planner state over its conversations. */
export function contextFor(ctx, state, chats) {
  return createContext(state, { chats, now: ctx.deps.now ?? Date.now });
}

/** Answer one context route for `owner`; refusals are thrown and answered by the planner route. */
export async function handleContext(ctx, { kind, id, item, owner, body, search, context }) {
  switch (kind) {
    case 'context':
      return ctx.sendJson(200, await freshness(ctx, context.list(owner, id)));
    case 'context-choices':
      context.list(owner, id); // the draft is the owner's
      return ctx.sendJson(200, await choices(ctx, search));
    case 'context-reference': {
      context.list(owner, id);
      const found = await referenceOf(ctx, body, owner, id);
      return ctx.sendJson(201, { attachment: context.reference(owner, id, found) });
    }
    case 'context-upload':
      return ctx.sendJson(201, context.start(owner, id, { name: body.name, size: body.size, sha256: body.sha256, request: body.request }));
    case 'context-chunk':
      return ctx.sendJson(200, context.chunk(owner, id, item, { index: body.index, data: body.data }));
    case 'context-finish':
      return ctx.sendJson(201, { attachment: context.finish(owner, id, item) });
    case 'context-remove':
      return ctx.sendJson(200, context.remove(owner, id, item));
    case 'context-refresh': {
      const current = context.list(owner, id).attachments.find((attachment) => attachment.id === item);
      const ref = current?.reference;
      if (!ref || ref.kind !== 'source' || !ref.path || !Number.isInteger(ref.start) || !Number.isInteger(ref.end)) {
        throw new ContextRefused(400, 'not_refreshable', 'only a pinned project excerpt can be refreshed');
      }
      const data = await source(ctx, { path: ref.path, start: ref.start, count: ref.end - ref.start + 1 });
      if (data.kind !== 'blob') throw new ContextRefused(404, 'not_found', 'the source is no longer a file');
      return ctx.sendJson(200, { changed: data.blob !== ref.blob, proposal: {
        kind: 'source', path: data.path, start: data.start, count: data.end - data.start + 1,
        commit: data.commit, blob: data.blob, claim: ref.claim, text: data.text,
      } });
    }
    case 'context-preview': {
      const image = context.preview(owner, id, item);
      return ctx.send(200, image.bytes, {
        'Content-Type': image.media, 'Content-Length': String(image.bytes.length), 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'; frame-ancestors 'none'", 'Content-Disposition': 'inline', 'Cache-Control': 'no-store',
      });
    }
    default:
      return ctx.sendJson(404, { error: { code: 'not_found', message: 'nothing is served here' } });
  }
}

/** Mark source excerpts changed or missing at the current repository snapshot. Keep their saved
 * revision and text intact; refresh is a separate preview followed by a new explicit pin. */
export async function freshness(ctx, listed, { limit = FRESHNESS_CONCURRENCY, read = source } = {}) {
  const attachments = await mapBounded(listed.attachments, limit, async (attachment) => {
    const ref = attachment.reference;
    if (!ref || ref.kind !== 'source' || !ref.path || !Number.isInteger(ref.start) || !Number.isInteger(ref.end)) return attachment;
    try {
      const current = await read(ctx, { path: ref.path, start: ref.start, count: ref.end - ref.start + 1 });
      return { ...attachment, source_state: current.blob === ref.blob ? 'current' : 'changed', current_commit: current.commit };
    } catch (error) {
      return { ...attachment, source_state: error?.code === 'not_found' ? 'missing' : 'unknown' };
    }
  });
  return { ...listed, attachments };
}

/** At most this many source reads (each a subprocess) run at once for one freshness check. */
export const FRESHNESS_CONCURRENCY = 4;

/** Map `items` through async `fn` with at most `limit` calls in flight; each completion starts the
 * next queued item. Results keep the input order. `fn` must not reject (freshness catches). */
export async function mapBounded(items, limit, fn) {
  const results = new Array(items.length);
  const width = Math.max(1, Math.min(Number.isInteger(limit) ? limit : 1, items.length));
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  return results;
}
