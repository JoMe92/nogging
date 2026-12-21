// TASK-SNC-004 (console-simple-new-chat Decision 3): a start is a pending object that outlives the sheet.
// At most three per browser tab, each {key, agent, tier, text, startedAt, state, session?, code?}, kept
// only in this tab's sessionStorage, so a reload or a second Senden resumes with the same idempotency key
// and the server answers with the already started session (or its refusal) instead of a second one.
// Security: the text lives only here and only in sessionStorage; it is never written to localStorage,
// a log or the audit. The one request is `session.start` with `confirmed: true`.
import { rememberStartedHere } from './chat-read-state.js';

export const STARTS_KEY = 'nogging-console-chat-starts:v1';
export const STARTS_CAP = 3;
export const STARTS_TTL_MS = 30 * 60 * 1000;
export const TITLES_KEY = 'nogging-console-chat-titles:v1';
export const TITLES_CAP = 20;
export const TITLE_MAX = 60;
export const TOO_MANY_STARTS = 'too_many_starts';
const START_PATH = '/api/v1/planner/actions/session.start';
const STATES = new Set(['starting', 'started', 'failed']);
// The runtimes and tiers the sheet offers (quick-capture.js START_AGENTS / START_TIERS); a stored entry
// outside them, or with a key that is not a UUID, is dropped before anything is sent again.
const AGENTS = new Set(['claude', 'codex', 'pi']);
const TIERS = new Set(['routine', 'standard', 'complex']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The title of a chat started from `text`: its first non-empty line, at most 60 characters. */
export function startTitle(text) {
  const line = String(text ?? '').split(/\r?\n/).map((part) => part.trim()).find(Boolean) ?? '';
  return [...line].slice(0, TITLE_MAX).join('');
}

function readTitles(storage) {
  try {
    const list = JSON.parse(storage?.getItem(TITLES_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((e) => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string') : [];
  } catch { return []; }
}

/** The title this tab keeps for a session it started, or ''. */
export function startedTitle(storage, session) {
  return readTitles(storage).find(([name]) => name === session)?.[1] ?? '';
}

/** Keep `title` beside the started-here names (same tab storage, at most 20). */
export function rememberStartedTitle(storage, session, title) {
  if (typeof session !== 'string' || session === '' || !title) return false;
  const list = readTitles(storage).filter(([name]) => name !== session);
  list.push([session, title]);
  try { storage?.setItem(TITLES_KEY, JSON.stringify(list.slice(-TITLES_CAP))); return Boolean(storage); }
  catch { return false; }
}

const valid = (e) => e && typeof e.key === 'string' && UUID.test(e.key) && AGENTS.has(e.agent)
  && TIERS.has(e.tier) && typeof e.text === 'string' && Number.isFinite(e.startedAt) && STATES.has(e.state);

/**
 * The tab's pending starts.
 * @param {{storage: () => Storage|null, run: (request: object) => Promise<object>, randomUUID: () => string, now?: () => number}} deps
 */
export function createChatStarts({ storage, run, randomUUID, now = () => Date.now() }) {
  const listeners = new Set();
  const inflight = new Map();
  const load = () => {
    let list = [];
    try { list = JSON.parse(storage()?.getItem(STARTS_KEY) ?? '[]'); } catch { list = []; }
    const fresh = (Array.isArray(list) ? list : []).filter((e) => valid(e) && now() - e.startedAt < STARTS_TTL_MS);
    return fresh.slice(-STARTS_CAP);
  };
  const save = (list) => {
    try {
      const s = storage();
      if (list.length) s?.setItem(STARTS_KEY, JSON.stringify(list)); else s?.removeItem(STARTS_KEY);
    } catch { /* the start still runs; only the resume after a reload is lost */ }
    for (const listener of [...listeners]) listener();
  };
  const update = (key, change) => save(load().map((e) => (e.key === key ? { ...e, ...change } : e)));

  function perform(entry) {
    if (inflight.has(entry.key)) return inflight.get(entry.key);
    const fields = { agent: entry.agent, tier: entry.tier, text: entry.text, confirmed: true };
    const job = (async () => {
      let ended;
      try { ended = await run({ name: 'session.start', path: START_PATH, fields, key: entry.key, confirm: false }); }
      catch { ended = { state: 'failed', code: 'network' }; }
      const session = ended?.state === 'done' && typeof ended.result?.session === 'string' ? ended.result.session : '';
      if (session) {
        const s = storage();
        rememberStartedHere(s, session);
        const title = startTitle(entry.text);
        rememberStartedTitle(s, session, title);
        // TASK-SNC-006: an undelivered first message keeps its text for the starting view; nothing resends it.
        const failedFirst = ended.result.first_message === 'failed';
        update(entry.key, { state: 'started', session, text: failedFirst ? entry.text : '', title, ...(failedFirst ? { first: 'failed' } : {}) });
      } else {
        update(entry.key, { state: 'failed', code: typeof ended?.code === 'string' ? ended.code : 'unknown' });
      }
      return ended;
    })().finally(() => inflight.delete(entry.key));
    inflight.set(entry.key, job);
    return job;
  }

  return {
    /** The live entries, oldest first (expired ones are dropped). */
    list() {
      const list = load();
      return list;
    },
    /**
     * Senden: resume the pending start with this agent, tier and text under its key, or begin a new one.
     * A fourth one is refused here, without a request.
     */
    submit({ agent, tier, text }) {
      const list = load();
      const same = list.find((e) => e.state !== 'started' && e.agent === agent && e.tier === tier && e.text === text);
      if (same) {
        if (same.state === 'failed') update(same.key, { state: 'starting', code: undefined });
        return Object.assign(perform({ ...same, state: 'starting' }), { key: same.key });
      }
      // Only starts still running count toward the cap; a finished one makes room (oldest first).
      if (list.filter((e) => e.state === 'starting').length >= STARTS_CAP) return Promise.resolve({ state: 'failed', code: TOO_MANY_STARTS });
      const kept = [...list];
      while (kept.length >= STARTS_CAP) kept.splice(kept.findIndex((e) => e.state !== 'starting'), 1);
      const entry = { key: randomUUID().toLowerCase(), agent, tier, text, startedAt: now(), state: 'starting' };
      save([...kept, entry]);
      // TASK-SNC-006: the promise names its key, so the starting conversation has an address at once.
      return Object.assign(perform(entry), { key: entry.key });
    },
    /** TASK-SNC-006: the live entry with this key, or null. */
    get(key) { return load().find((e) => e.key === key) ?? null; },
    /** TASK-SNC-006: the start with this key to its end; a running one is asked again with its own key, never twice. */
    wait(key) {
      const entry = load().find((e) => e.key === key);
      return entry?.state === 'starting' ? perform(entry) : Promise.resolve(null);
    },
    /** After a reload: ask the server again, with the same key, for every start still starting. */
    resume() {
      return Promise.all(load().filter((e) => e.state === 'starting').map(perform));
    },
    /** The chat list now shows these sessions: their starts are done. */
    seen(names) {
      const set = new Set(names);
      const list = load();
      const kept = list.filter((e) => !(e.session && set.has(e.session)));
      if (kept.length !== list.length) save(kept);
    },
    /** The owner discards a start. */
    discard(key) { save(load().filter((e) => e.key !== key)); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

// TASK-SNC-005 (Decision 4): the tab's one store, shared by the sheet, the switcher and the chat landing.
let tabStarts = null;
export function setTabChatStarts(starts) { tabStarts = starts ?? null; }
export function tabChatStarts() { return tabStarts; }

/**
 * The pending starts as chat-list entries, newest first: `{key, title, failed, session}`. A start whose
 * session `listed` already names is left out (the listed session replaces it). Only this tab's store is read.
 */
export function pendingEntries(starts, listed = []) {
  const names = new Set(listed);
  const list = starts?.list?.() ?? [];
  return list.filter((e) => !(e.session && names.has(e.session))).reverse().map((e) => ({
    key: e.key, session: e.session ?? '', failed: e.state === 'failed',
    title: startTitle(e.text) || (typeof e.title === 'string' ? e.title.slice(0, TITLE_MAX) : '') || e.session || '' }));
}
