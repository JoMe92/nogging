// The dismissals and deferrals of "Wartet auf dich" (TASK-CMF-002, console-agentic-ux TASK-CAX-001).
// An entry names a row key, the revision it was made at and, for a deferral, the time the row
// returns; the row comes back as soon as its source revision changes. For an enrolled owner the
// entries live in the owner's private Console state (/api/v1/planner/owner/waiting), so every
// paired device hides the same rows; a device that is not enrolled keeps them in this browser and
// the list says so. Nothing here writes to a Bead or to any producer. Listeners hear every change,
// so the phone count and the list stay equal.
import { unavailableText } from './cockpit-model.js';
import { visibleRows, waitingRows } from './waiting-model.js';

export const STORAGE_KEY = 'nogg.console.waiting.dismissed';
export const MAX_ENTRIES = 200;
export const OWNER_URL = '/api/v1/planner/owner/waiting';

const defaultStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const entryOf = (value) => {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && typeof value.revision === 'string' && (value.until === null || typeof value.until === 'string')) {
    return { revision: value.revision, until: value.until };
  }
  return null;
};

/** The entries an owner read answers, as a Map of key → {revision, until}. */
const ownerMap = (entries) => new Map((Array.isArray(entries) ? entries : [])
  .filter((entry) => entry && typeof entry.key === 'string' && entryOf(entry))
  .map((entry) => [entry.key, entryOf(entry)]));

async function ownerRequest(fetchFn, path, body) {
  const token = await fetchFn('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
  if (!token.ok) throw new Error(`status ${token.status}`);
  const csrf = (await token.json())?.token;
  if (typeof csrf !== 'string' || !csrf) throw new Error('no CSRF token');
  const response = await fetchFn(path, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Nogg-Csrf': csrf }, body: JSON.stringify(body),
  });
  const answer = await response.json().catch(() => null);
  if (!response.ok) throw new Error(answer?.error?.message ?? `status ${response.status}`);
  return answer;
}

/**
 * @param {{storage?: {getItem: (k: string) => string | null, setItem: (k: string, v: string) => void} | null,
 *   fetch?: typeof fetch | null}} [options] without `fetch` the store stays in this browser
 */
export function createDismissals({ storage = defaultStorage(), fetch: fetchFn = null } = {}) {
  const listeners = new Set();
  const load = () => {
    try {
      const parsed = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new Map();
      return new Map(Object.entries(parsed).map(([key, value]) => [key, entryOf(value)]).filter(([, value]) => value !== null));
    } catch {
      return new Map();
    }
  };
  let local = load();
  let owner = null; // the owner's entries once the Console said this device is enrolled
  let mode = fetchFn ? 'unknown' : 'local';
  let failure = null;
  const tell = () => {
    for (const listener of [...listeners]) listener(owner ?? local);
  };
  const saveLocal = () => {
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(local)));
    } catch {
      // A full or refused storage keeps the dismissal for this page only.
    }
    tell();
  };
  let sent = 0;
  const send = async (path, body, optimistic) => {
    const mine = ++sent;
    const before = owner;
    owner = optimistic;
    failure = null;
    tell();
    try {
      const entries = (await ownerRequest(fetchFn, path, body)).entries;
      // A reply to an older request must not undo a newer click.
      if (mine === sent) owner = ownerMap(entries);
    } catch (error) {
      failure = error.message;
      const read = await store.sync();
      // Without a good read-back the row the failed save hid shows again (TASK-AIL-003).
      if (!read && mine === sent && owner === optimistic) {
        owner = before;
        tell();
      }
      return;
    }
    tell();
  };
  // Before the Console said whether this device is enrolled, a click waits for that answer.
  const known = async () => {
    if (mode === 'unknown') await store.sync();
  };
  const store = {
    current: () => owner ?? local,
    /** 'owner' (held on the host for every paired device), 'local' (this browser) or 'unknown'. */
    mode: () => mode,
    failure: () => failure,
    /** Read the owner's entries; a device that is not enrolled stays local. */
    async sync() {
      if (!fetchFn) return false;
      let read = false;
      try {
        const response = await fetchFn(OWNER_URL, { headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' });
        const answer = await response.json().catch(() => null);
        if (response.ok) {
          mode = 'owner';
          owner = ownerMap(answer?.entries);
          read = true;
        } else if (response.status === 403 || response.status === 409) {
          mode = 'local';
          owner = null;
          read = true;
        }
      } catch {
        // Unreachable: the last known entries stay.
      }
      tell();
      return read;
    },
    /** Hide a row at its current revision; with `until` (an ISO time) only until then. */
    async dismiss(row, until = null) {
      if (mode === 'unknown') {
        await known();
        if (mode === 'unknown') mode = 'local';
      }
      const entry = until ? { revision: row.revision, until } : row.revision;
      if (mode === 'owner') {
        const next = new Map(owner);
        next.delete(row.key);
        next.set(row.key, { revision: row.revision, until });
        return send(`${OWNER_URL}/dismiss`, { key: row.key, revision: row.revision, until }, next);
      }
      local.delete(row.key);
      local.set(row.key, entry);
      while (local.size > MAX_ENTRIES) local.delete(local.keys().next().value);
      saveLocal();
    },
    /** Show a row again. */
    async restore(key) {
      if (mode === 'unknown') {
        await known();
        if (mode === 'unknown') mode = 'local';
      }
      if (mode === 'owner') {
        const next = new Map(owner);
        next.delete(key);
        return send(`${OWNER_URL}/restore`, { key }, next);
      }
      local.delete(key);
      saveLocal();
    },
    /** Forget this browser's entries whose row is gone or changed, so storage does not grow without bound. */
    prune(rows) {
      const live = new Map(rows.map((row) => [row.key, row.revision]));
      const before = local.size;
      local = new Map([...local].filter(([key, value]) => live.get(key) === (typeof value === 'string' ? value : value.revision)));
      if (local.size !== before) saveLocal();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
}

/** The page's one set of dismissals. */
export const dismissals = createDismissals({ fetch: typeof globalThis.fetch === 'function' ? (url, init) => globalThis.fetch(url, init) : null });

/**
 * Keep the phone count equal to the visible rows: recount on every attention, delivery and ticket
 * read and every dismissal, and forget this browser's dismissals of rows that are gone once a
 * complete read shows it.
 * @param {{attention: object, delivery: object, tickets?: object, store: ReturnType<typeof createDismissals>,
 *   setCount: (n: number) => void, now?: () => number, searches?: {count: () => number, subscribe: Function}}} parts
 * `searches` are the waiting Pi search requests, which Wartet shows as cards and counts too (TASK-CST-001).
 * @returns {() => void} stop listening
 */
export function bindWaitingCount({ attention, delivery, tickets = null, store, setCount, now = Date.now, searches = null }) {
  const recount = () => {
    const reply = attention.state().reply;
    const rows = waitingRows(reply?.data, delivery.state().reply?.data ?? null, now(), tickets?.state().reply?.data ?? null);
    const complete = reply?.data && !reply.stale && unavailableText(reply.data) === '' && (!tickets || tickets.state().reply?.data);
    if (complete) store.prune(rows);
    setCount(visibleRows(rows, store.current(), now()).length + (searches?.count() ?? 0));
  };
  const stops = [attention.subscribe(recount), delivery.subscribe(recount), store.subscribe(recount)];
  if (tickets) stops.push(tickets.subscribe(recount));
  if (searches) stops.push(searches.subscribe(recount));
  return () => stops.forEach((stop) => stop());
}
