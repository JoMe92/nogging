// The owner's Inbox notes in this browser (console-product-workspace TASK-NCW-023): what was seen,
// what is deferred and what left the list, kept under one key so a deferral, a restore and the
// history survive a reload and a phone link. Nothing here is sent anywhere: the Console never
// learns of a deferral and no worker is touched. Storage may be blocked or hold anything, so every
// access is guarded and what comes back is checked field by field; a note that does not parse is
// dropped and the Inbox starts with empty notes.
import { HISTORY_LIMIT, SEEN_LIMIT, emptyStore, normalizeItem } from './workspace-inbox.js';

export const INBOX_KEY = 'nogging-console-inbox';
const STATES = ['resolved', 'superseded', 'activity'];

const time = (value) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null);

/** Notes read back from untrusted storage text: the known shape or the empty notes. */
export function parseStore(raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return emptyStore();
  }
  if (!value || typeof value !== 'object' || value.version !== 1) return emptyStore();
  const store = emptyStore();
  for (const [key, entry] of Object.entries(value.seen && typeof value.seen === 'object' ? value.seen : {}).slice(0, SEEN_LIMIT)) {
    const report = normalizeItem(entry?.report);
    if (report && report.key === key && time(entry.firstSeen) && time(entry.lastSeen)) store.seen[key] = { report, firstSeen: entry.firstSeen, lastSeen: entry.lastSeen };
  }
  for (const [key, entry] of Object.entries(value.deferred && typeof value.deferred === 'object' ? value.deferred : {})) {
    if (store.seen[key] && typeof entry?.observation === 'string' && time(entry.until) && time(entry.at)) {
      store.deferred[key] = { observation: entry.observation.slice(0, 200), at: entry.at, until: entry.until };
    }
  }
  for (const entry of (Array.isArray(value.history) ? value.history : []).slice(0, HISTORY_LIMIT)) {
    const report = normalizeItem(entry?.report);
    if (report && STATES.includes(entry.state) && time(entry.at) && typeof entry.id === 'string') {
      store.history.push({ id: entry.id.slice(0, 300), state: entry.state, at: entry.at, report, firstSeen: time(entry.firstSeen), replacedBy: typeof entry.replacedBy === 'string' ? entry.replacedBy.slice(0, 80) : null });
    }
  }
  return store;
}

/** @param {Pick<Storage, 'getItem'> | null} [storage] */
export function loadStore(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(INBOX_KEY);
    return typeof raw === 'string' ? parseStore(raw) : emptyStore();
  } catch {
    return emptyStore();
  }
}

/** Keep the notes; a full or blocked store loses only persistence, the page still works. @returns {boolean} */
export function saveStore(store, storage = globalThis.localStorage) {
  try {
    storage.setItem(INBOX_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}
