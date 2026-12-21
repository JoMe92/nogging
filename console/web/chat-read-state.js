// TASK-CWA-002 (console-web-architecture Decision 2): this device's read state of a conversation — the
// read-cursor key, the first-seen baseline key, one stored-cursor parser for both, the cursor write and
// its read listeners. Keys and stored values are unchanged, so a device keeps its read state.

function identityPart(identity) {
  return encodeURIComponent(identity.session) + ':' + identity.agent + ':' + encodeURIComponent(identity.conversation);
}

export function chatCursorKey(identity) {
  return 'nogging-console-chat:v1:' + identityPart(identity);
}

/** Where this device first saw a conversation it has never opened (its baseline). */
export function chatSeenKey(identity) {
  return 'nogging-console-chat-seen:v1:' + identityPart(identity);
}

/** A stored cursor under `key`, or null when absent, malformed or unreadable. */
export function readStoredCursor(storage, key) {
  try {
    const raw = storage?.getItem(key);
    if (raw === null || raw === undefined || !/^(0|[1-9][0-9]{0,15})$/.test(raw)) return null;
    const value = Number(raw);
    return Number.isSafeInteger(value) ? value : null;
  } catch { return null; }
}

export function readChatCursor(storage, identity) {
  return readStoredCursor(storage, chatCursorKey(identity));
}

export function readChatSeen(storage, identity) {
  return readStoredCursor(storage, chatSeenKey(identity));
}

// TASK-CX3-004: who wants to know that this device read a conversation further (the unread marks).
const readListeners = new Set();
export function onChatRead(listener) {
  readListeners.add(listener);
  return () => readListeners.delete(listener);
}

export function writeChatCursor(storage, identity, cursor) {
  if (!Number.isSafeInteger(cursor) || cursor < 0) return false;
  try { storage?.setItem(chatCursorKey(identity), String(cursor)); }
  catch { return false; }
  for (const listener of [...readListeners]) { try { listener(identity); } catch { /* a mark is never worth a failed read */ } }
  return true;
}

// TASK-HS3-008 (console-chat-hub-stage-3 Decision 6): the names of the sessions this device's "+" sheet
// started, newest last, at most 20 and never text. Such a session with no cursor and no baseline counts
// as never read, so its first agent message marks it.
export const STARTED_KEY = 'nogging-console-chat-started:v1';
export const STARTED_CAP = 20;

export function readStartedHere(storage) {
  try {
    const list = JSON.parse(storage?.getItem(STARTED_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((name) => typeof name === 'string' && name !== '').slice(-STARTED_CAP) : [];
  } catch { return []; }
}

export function rememberStartedHere(storage, session) {
  if (typeof session !== 'string' || session === '') return false;
  const list = readStartedHere(storage).filter((name) => name !== session);
  list.push(session);
  try { storage?.setItem(STARTED_KEY, JSON.stringify(list.slice(-STARTED_CAP))); return Boolean(storage); }
  catch { return false; }
}

/**
 * TASK-HS6-008 (console-chat-hub-stage-6 Decision 8): the read cursor a conversation opens with. A stored
 * cursor wins; a never-opened one starts from its first-seen baseline, and with none a session this device
 * started starts from 0, so the switcher's mark and the unread divider agree. Otherwise null.
 */
export function openingReadCursor(storage, identity) {
  const stored = readChatCursor(storage, identity);
  if (stored !== null) return stored;
  const seen = readChatSeen(storage, identity);
  if (seen !== null) return seen;
  return readStartedHere(storage).includes(identity?.session) ? 0 : null;
}
