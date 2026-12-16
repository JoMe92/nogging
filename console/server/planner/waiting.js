// The owner-held dismissals and deferrals of the "Wartet auf dich" waiting list
// (console-agentic-ux TASK-CAX-001). One record per owner under
// `planner/owners/<owner>/waiting.json`, so every paired device of the owner sees the same rows
// hidden and another owner sees none of them.
//
// A record keeps only what hides a row: its key, the source revision it was dismissed at (a new
// revision brings the row back), the time a deferral ends (null for a dismissal) and when it was
// made. Never a title or any text of the row. Entries are ordered oldest first; a new or repeated
// one moves to the end, and the oldest ones are dropped until the record holds at most
// MAX_ENTRIES entries and MAX_BYTES bytes. All reads and writes are synchronous, so one Console
// process never interleaves two changes of one owner's record.
import { STATE_VERSION, readDoc, writeDoc } from './store.js';
import { hasHidden } from '../../web/hidden-chars.js';

export const MAX_ENTRIES = 500;
export const MAX_BYTES = 64 * 1024;
export const KEY_MAX = 200;
export const REVISION_MAX = 4096;
const KEY = /^[A-Za-z0-9][A-Za-z0-9:._|-]*$/;

/** A refusal of one waiting-list request. */
export class WaitingRefused extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function keyOf(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > KEY_MAX || !KEY.test(value)) {
    throw new WaitingRefused(400, 'bad_request', `a row key is 1 to ${KEY_MAX} letters, digits and :._|-`);
  }
  return value;
}

function revisionOf(value) {
  if (typeof value !== 'string' || hasHidden(value)) {
    throw new WaitingRefused(400, 'bad_request', 'a source revision is a string without control characters');
  }
  if (value.length > REVISION_MAX) throw new WaitingRefused(413, 'too_large', `a source revision has at most ${REVISION_MAX} characters`);
  return value;
}

export const MAX_DEFER_MS = 7 * 24 * 60 * 60 * 1000;

function untilOf(value, nowMs) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length > 64 || !Number.isFinite(Date.parse(value))) {
    throw new WaitingRefused(400, 'bad_request', 'a return time is an ISO time or null');
  }
  const at = Date.parse(value);
  if (at <= nowMs || at > nowMs + MAX_DEFER_MS) {
    throw new WaitingRefused(400, 'bad_request', 'a return time lies after now and at most seven days ahead');
  }
  return new Date(at).toISOString();
}

const sizeOf = (entries) => Buffer.byteLength(JSON.stringify({ v: STATE_VERSION, entries }), 'utf8');

/** Only well-formed entries of a stored record survive a read. */
function clean(doc) {
  const list = Array.isArray(doc?.entries) ? doc.entries : [];
  return list.filter((e) => e && typeof e.key === 'string' && KEY.test(e.key) && typeof e.revision === 'string'
    && (e.until === null || typeof e.until === 'string') && typeof e.at === 'string')
    .map(({ key, revision, until, at }) => ({ key, revision, until, at }));
}

/** @param {{path: Function, ensure: Function}} state the opened planner state */
export function createWaiting(state, { now = Date.now } = {}) {
  const docPath = (owner) => state.path('owners', owner, 'waiting.json');
  const list = (owner) => clean(readDoc(docPath(owner)));
  const save = (owner, entries) => {
    state.ensure('owners', owner);
    writeDoc(docPath(owner), { entries });
    return entries;
  };
  return {
    list,
    /** Upsert one dismissal (until null) or deferral; it becomes the newest entry. */
    put(owner, { key, revision, until } = {}) {
      const nowMs = now();
      const entry = { key: keyOf(key), revision: revisionOf(revision), until: untilOf(until, nowMs), at: new Date(nowMs).toISOString() };
      if (sizeOf([entry]) > MAX_BYTES) throw new WaitingRefused(413, 'too_large', 'the entry is too large');
      let entries = list(owner).filter((e) => e.key !== entry.key);
      entries.push(entry);
      const over = () => entries.length > MAX_ENTRIES || sizeOf(entries) > MAX_BYTES;
      // Expired deferrals leave first, then the oldest entries.
      if (over()) entries = entries.filter((e) => e === entry || e.until === null || !(Date.parse(e.until) <= nowMs));
      while (entries.length > MAX_ENTRIES || sizeOf(entries) > MAX_BYTES) entries.shift();
      return save(owner, entries);
    },
    /** Forget one entry, so its row shows again. Unknown keys are not an error. */
    remove(owner, key) {
      keyOf(key);
      const entries = list(owner);
      const kept = entries.filter((e) => e.key !== key);
      return kept.length === entries.length ? entries : save(owner, kept);
    },
  };
}
