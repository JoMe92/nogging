// Private planning drafts (console-product-workspace design §2–3): one file per draft under
// `planner/owners/<owner>/drafts/<id>.json`, so a draft is reachable only through the owner it
// belongs to; no route takes an owner from a request. A draft is a chat or a draft in the sense
// of design §2: it creates no ticket, no Bead and no planning lock. It has an opaque id, a title,
// its times, whether it is archived, and a version that each change raises. A change names the
// version it was made against; a stale one is refused, so two devices never overwrite each other
// silently. Search matches the title; the conversation of a later task joins the same record.
import {
  OPAQUE_ID, PlannerUnavailable, namesIn, newId, readDoc, writeDoc,
} from './store.js';

export const MAX_DRAFTS = 500;
export const TITLE_MAX = 120;
export const QUERY_MAX = 120;
export const LIST_LIMIT = 200;
export const DEFAULT_TITLE = 'Untitled draft';
/** A client request id: a lower-case UUID or another 16 to 64 lower-case hex digits and hyphens. */
export const REQUEST_ID = /^[0-9a-f][0-9a-f-]{15,63}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/g;

/** A refusal of one draft request. */
export class DraftRefused extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** A title: printable, single-line, trimmed, at most TITLE_MAX characters, or null when empty or not text. */
export function cleanTitle(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return [...text].slice(0, TITLE_MAX).join('');
}

/** The public shape of a draft. */
export function draftView(doc) {
  return {
    id: doc.id, title: doc.title, version: doc.version, archived: doc.archived === true,
    created_at: doc.created_at, updated_at: doc.updated_at,
  };
}

/**
 * The drafts of one opened planner state.
 * @param {ReturnType<typeof import('./store.js').openPlannerState>} state
 * @param {{now?: () => number}} [options]
 */
export function createDrafts(state, { now = Date.now } = {}) {
  const dir = (owner) => state.path('owners', owner, 'drafts');
  const draftPath = (owner, id) => state.path('owners', owner, 'drafts', `${id}.json`);

  function load(owner, id) {
    if (typeof id !== 'string' || !OPAQUE_ID.test(id)) throw new DraftRefused(400, 'bad_draft', 'not a draft id');
    const doc = readDoc(draftPath(owner, id));
    // A draft that names another id is not served: the file name and the record agree or nothing does.
    if (!doc || doc.id !== id || doc.owner !== owner) throw new DraftRefused(404, 'unknown_draft', 'there is no such draft');
    return doc;
  }

  function change(owner, id, version, apply) {
    const doc = load(owner, id);
    if (!Number.isInteger(version)) throw new DraftRefused(400, 'bad_request', 'a change names the draft version it was made against');
    if (version !== doc.version) {
      throw new DraftRefused(409, 'stale_version', 'the draft changed on another device; reload it first', { draft: draftView(doc) });
    }
    apply(doc);
    doc.version += 1;
    doc.updated_at = new Date(now()).toISOString();
    writeDoc(draftPath(owner, id), doc);
    return draftView(doc);
  }

  function all(owner) {
    const names = namesIn(dir(owner)).filter((name) => /^[0-9a-f]{32}\.json$/.test(name));
    const docs = [];
    for (const name of names.slice(0, MAX_DRAFTS)) {
      try {
        const doc = readDoc(state.path('owners', owner, 'drafts', name));
        if (doc && doc.owner === owner && `${doc.id}.json` === name) docs.push(doc);
      } catch (error) {
        if (error instanceof PlannerUnavailable && error.code === 'state_too_new') throw error;
        // one unreadable draft does not hide the others
      }
    }
    return { docs, count: names.length };
  }

  return {
    /**
     * This owner's drafts, newest change first. `q` matches the title, case ignored; archived
     * drafts are listed only when asked for.
     * @param {string} owner
     * @param {{q?: string | null, archived?: boolean}} [filter]
     */
    list(owner, { q = null, archived = false } = {}) {
      const needle = typeof q === 'string' ? q.replace(CONTROL, ' ').trim().slice(0, QUERY_MAX).toLocaleLowerCase() : '';
      const matches = all(owner).docs
        .filter((doc) => (doc.archived === true) === archived)
        .filter((doc) => !needle || String(doc.title).toLocaleLowerCase().includes(needle))
        .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)) || a.id.localeCompare(b.id));
      return { drafts: matches.slice(0, LIST_LIMIT).map(draftView), total: matches.length, truncated: matches.length > LIST_LIMIT };
    },

    get(owner, id) {
      return draftView(load(owner, id));
    },

    /** The draft an earlier create with this request id made, or null. */
    byRequest(owner, requestId) {
      if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) return null;
      const made = all(owner).docs.find((doc) => doc.request_id === requestId);
      return made ? draftView(made) : null;
    },

    /**
     * A new draft. With `requestId`, a repeat of the same request returns the draft it made
     * instead of a second one, so a retry after a lost answer is safe (see `byRequest`).
     */
    create(owner, { title, requestId, id: requestedId } = {}) {
      if (title !== undefined && title !== null && cleanTitle(title) === null) {
        throw new DraftRefused(400, 'bad_title', `a title is 1 to ${TITLE_MAX} characters of text`);
      }
      if (requestId !== undefined && requestId !== null && (typeof requestId !== 'string' || !REQUEST_ID.test(requestId))) {
        throw new DraftRefused(400, 'bad_request', 'request_id is a lower-case UUID');
      }
      if (requestedId !== undefined && !OPAQUE_ID.test(requestedId)) {
        throw new DraftRefused(400, 'bad_request', 'the draft id is not valid');
      }
      const existing = all(owner);
      if (requestId) {
        const made = existing.docs.find((doc) => doc.request_id === requestId);
        if (made) {
          if (made.title !== (cleanTitle(title) ?? DEFAULT_TITLE) && made.version === 1) {
            throw new DraftRefused(409, 'request_mismatch', 'this request id was used for another draft');
          }
          return draftView(made);
        }
      }
      if (existing.count >= MAX_DRAFTS) {
        throw new DraftRefused(409, 'draft_limit', `an owner keeps at most ${MAX_DRAFTS} drafts`);
      }
      state.ensure('owners', owner, 'drafts');
      const at = new Date(now()).toISOString();
      const doc = { id: requestedId ?? newId(), owner, title: cleanTitle(title) ?? DEFAULT_TITLE, version: 1, archived: false, created_at: at, updated_at: at,
        ...(requestId ? { request_id: requestId } : {}) };
      writeDoc(draftPath(owner, doc.id), doc);
      return draftView(doc);
    },

    rename(owner, id, { title, version }) {
      const clean = cleanTitle(title);
      if (clean === null) throw new DraftRefused(400, 'bad_title', `a title is 1 to ${TITLE_MAX} characters of text`);
      return change(owner, id, version, (doc) => { doc.title = clean; });
    },

    setArchived(owner, id, { archived, version }) {
      if (typeof archived !== 'boolean') throw new DraftRefused(400, 'bad_request', 'archive takes {"archived": true|false}');
      return change(owner, id, version, (doc) => { doc.archived = archived; });
    },
  };
}
