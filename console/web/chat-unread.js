// TASK-CX3-004 (console-chat-ux-3 Decision 4): which conversations hold agent messages this device has
// not read. The Console answers, per Orchestrator, Planning and Lead conversation, only its identity and
// the cursor of its newest agent message (or that it is unknown); this device compares that with its own
// stored read cursors. Read state stays on the device; nothing here writes to the Console or an agent.
import { readJson } from './ticket-read.js';
import { createFeed } from './attention-feed.js';
import { COUNT_POLL_MS } from './cockpit-model.js';
import { onChatRead, readChatCursor } from './chat.js';

/** Where this device first saw a conversation it has never opened (its baseline). */
export function chatSeenKey(identity) {
  return 'nogging-console-chat-seen:v1:' + encodeURIComponent(identity.session) + ':' + identity.agent + ':' + encodeURIComponent(identity.conversation);
}

function readSeen(storage, identity) {
  try {
    const raw = storage?.getItem(chatSeenKey(identity));
    if (raw === null || raw === undefined || !/^(0|[1-9][0-9]{0,15})$/.test(raw)) return null;
    const value = Number(raw);
    return Number.isSafeInteger(value) ? value : null;
  } catch { return null; }
}

/**
 * The names of the conversations with unread agent messages. An unknown conversation is neither
 * marked nor taken as read; one never opened here first stores its newest cursor as a baseline and
 * marks nothing, so only later messages count.
 * @param {Array<{identity?: object, newest?: number|null, unknown?: boolean}>} conversations
 * @param {Storage|null} storage
 */
export function unreadConversations(conversations, storage) {
  const marked = new Set();
  for (const item of Array.isArray(conversations) ? conversations : []) {
    const identity = item?.identity;
    if (typeof identity?.session !== 'string' || typeof identity.agent !== 'string'
      || typeof identity.conversation !== 'string' || identity.conversation === '') continue;
    if (item.unknown !== false || !Number.isSafeInteger(item.newest) || item.newest < 0) continue;
    const read = readChatCursor(storage, identity);
    const seen = readSeen(storage, identity);
    if (read === null && seen === null) {
      try { storage?.setItem(chatSeenKey(identity), String(item.newest)); } catch { /* no baseline: still nothing marked */ }
      continue;
    }
    if (item.newest > Math.max(read ?? 0, seen ?? 0)) marked.add(identity.session);
  }
  return marked;
}

function localStorageOrNull() {
  try { return globalThis.window?.localStorage ?? null; } catch { return null; }
}

/**
 * One reader of /api/v1/chat-unread for the page, at the waiting count's pace; a read of a conversation
 * on this device counts again at once without asking the Console.
 */
export function createChatUnread({ read = () => readJson('/api/v1/chat-unread'), intervalMs = COUNT_POLL_MS,
  storage = localStorageOrNull, timers = globalThis, isVisible } = {}) {
  const feed = createFeed({ read, intervalMs, timers, ...(isVisible ? { isVisible } : {}) });
  const listeners = new Set();
  let marked = new Set();
  const recount = () => {
    marked = unreadConversations(feed.state().reply?.data?.conversations, storage());
    for (const listener of [...listeners]) listener();
  };
  feed.subscribe(recount);
  onChatRead(recount);
  return {
    start: () => feed.start(),
    stop: () => feed.stop(),
    refresh: () => feed.refresh(),
    isUnread: (name) => marked.has(name),
    count: () => marked.size,
    /** Listen to every change; the listener is called once now. */
    subscribe(listener) {
      listeners.add(listener);
      listener();
      return () => listeners.delete(listener);
    },
  };
}

/** The marks the shell and the Chat selector share. */
export const chatUnread = createChatUnread();
