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
