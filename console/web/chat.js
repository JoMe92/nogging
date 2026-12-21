// Reusable transcript component; message text renders as safe Markdown DOM (chat-markdown.js). Runtime adapters use the same sender/text/cursor shape;
// the reader owns its unread cursor in this Console's local storage and never writes to the agent.
import { el, clear } from './dom.js';
import { button } from './components.js';
import { message as msg, DEFAULT_LOCALE } from './messages.js';
import { createChatHistory, MAX_RECOVERY_PAGES, senderOf } from './chat-history.js';
import { createChatAlignment } from './chat-alignment.js';
import { chatSharesByline, dayKey, todayKeys, dayLabel } from './chat-time.js';

import { createPendingSends, pendingNode, PENDING_MARK_MS } from './chat-pending.js';
import { safeChatText, MAX_WHOLE_CHAT_TEXT_BYTES, agentName, systemNode, firstNode, messageNode, messageClass } from './chat-rows.js';

export { MAX_CHAT_TEXT_BYTES, safeChatText, agentName } from './chat-rows.js';
export { formatChatTime, formatChatShortTime, chatDayLabel, chatSharesByline } from './chat-time.js';
export { openQuestion, questionLine, findSession, createWorkingLine } from './chat-status.js';

export { chatEligible, chatChoices, chatHref, replyAllowed } from './chat-choices.js';

export { chatCursorKey, onChatRead, readChatCursor, writeChatCursor } from './chat-read-state.js';

/** TASK-CHF-007: true when the system asks for reduced motion (`prefers-reduced-motion: reduce`). */
export function prefersReducedMotion() {
  try { return Boolean(globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches); } catch { return false; }
}

export function chatAtBottom(node, slack = 3) {
  return node.scrollTop + node.clientHeight >= node.scrollHeight - slack;
}

/** TASK-CX4-002: a snapshot's `first` message when it is well formed, otherwise null. */
function firstOf(data) {
  const first = data?.first;
  if (!first || typeof first !== 'object' || !Number.isSafeInteger(first.cursor) || first.cursor < 0) return null;
  if (typeof first.text !== 'string' || typeof first.sender !== 'string') return null;
  return first;
}

const countsAsUnread = (message, cursor) => senderOf(message.sender)?.unread && message.cursor > (cursor ?? 0);

// TASK-AJU-001: the pending-send rules live in chat-pending.js.
export { PENDING_MARK_MS };

/**
 * One transcript panel. `loadPage(before)` reads one older page (`/history?before=`) and resolves
 * with its data; history and gap recovery use it (TASK-CCU-004). The unread cursor never advances
 * past a range that is known to be missing.
 */
/** TASK-CPY-002: how long after a wheel, touch, key or scrollbar press a scroll counts as the reader's own. */
const READER_SCROLL_MS = 1000;

export function createChatPanel({ identity, readCursor = null, isPhone = () => false, onRead = () => {},
  loadPage = null, loadLatest = null, loadMessage = null, clock = {}, canReply = false, later = (fn, ms) => globalThis.setTimeout(fn, ms) }) {
  let cursor = readCursor;
  let latest = null;
  let loaded = false;
  let paging = false;
  let disposed = false;
  // TASK-CPX-002: read means seen. `seen` holds the cursors of messages that have been fully inside
  // the pane; `dividerAfter` keeps the unread divider where it was at the open while the reader reads.
  const seen = new Set();
  // TASK-CPX-003: the system rows the reader opened stay open across repaints.
  const expanded = new Set();
  const toggleSystem = (at) => {
    if (expanded.has(at)) expanded.delete(at); else expanded.add(at);
    const before = pane.scrollTop ?? 0;
    paint();
    pane.scrollTop = before;
  };
  // TASK-HS4-003: whole texts read for "shortened" rows, by cursor; page memory only, dropped with the
  // panel. Reading a row whole is not reading it: no cursor, seen or unread state changes.
  const wholes = new Map();
  const wholeKey = (at) => { const w = wholes.get(at); return w ? (w.text !== undefined ? 'text' : w.state) : ''; };
  const repaintKeeping = () => { const before = pane.scrollTop ?? 0; paint(); pane.scrollTop = before; };
  async function readWhole(at) {
    if (!loadMessage || wholes.get(at)?.state === 'loading' || wholes.get(at)?.text !== undefined) return;
    wholes.set(at, { state: 'loading' });
    repaintKeeping();
    let next;
    try {
      const data = await loadMessage(at);
      const found = data?.message;
      if (typeof found?.text !== 'string') throw new Error('unexpected answer');
      next = { text: safeChatText(found.text, MAX_WHOLE_CHAT_TEXT_BYTES), cut: found.cut === true };
    } catch {
      next = { state: 'failed' }; // a fixed line, never the server's text
    }
    if (disposed) return;
    wholes.set(at, next);
    repaintKeeping();
  }
  // TASK-CPX-007: sent texts not yet in the transcript, shown at its end; page memory only, never stored.
  const pendings = createPendingSends({ later, onChange: () => {
    const view = shown();
    if (view !== painted) { paint(); painted = view; }
  } });
  // TASK-CX4-002: the snapshot's first message and whether its folded row is open.
  let first = null;
  let firstOpen = false;
  const toggleFirst = () => {
    firstOpen = !firstOpen;
    const before = pane.scrollTop ?? 0;
    paint();
    pane.scrollTop = before;
  };
  /** The first message, while it lies above the loaded messages (older pages not read to the start). */
  const firstShown = () => (first && history.older !== null && first.cursor <= history.older
    && !history.messages.some((message) => message.cursor === first.cursor) ? first : null);
  let dividerAfter = readCursor;
  let openTarget = null;
  // TASK-CPY-002: the reader's own state. True after an open, a return, a jump to the latest and a
  // scroll by the reader that ends at the newest message; false after the reader's scroll ends above.
  let pinned = true;
  // A failed automatic read waits for the reader's button; it is never retried by scrolling.
  let olderFailed = false;
  let readerAt = -Infinity;
  const readerScrolling = () => Date.now() - readerAt < READER_SCROLL_MS;
  const history = createChatHistory({ safeText: safeChatText });
  const unread = el('p', { class: 'chat-unread', role: 'status', 'aria-live': 'polite' });
  const historyStatus = el('p', { class: 'chat-history-status', role: 'status', 'aria-live': 'polite' });
  const markRead = button({ label: msg('chat.markRead'), variant: 'quiet', on: { click: () => advanceRead() } });
  // TASK-CCL-002: keep the no-unread state in the panel model, and mount the read status in the
  // transcript divider only while there are unread messages.
  const readStatus = el('div', { class: 'chat-read-status' }, unread, markRead);
  const pane = el('div', { class: 'chat-pane', tabindex: '0', role: 'region', 'aria-label': msg('chat.paneLabel') });
  const list = el('ol', { class: 'chat-messages' });
  // TASK-CCU-005 / TASK-CCC-002: each jump moves focus to the message it reached and says so in a
  // polite status. Zum Anfang and that status form `jumps`, which the view mounts in its compact
  // conversation header; there is no separate row above the transcript. Zur neuesten Nachricht is
  // a small round button in a corner the pane reserves for it, shown only away from the bottom.
  const jumpStatus = el('p', { class: 'chat-jump-status', role: 'status', 'aria-live': 'polite' });
  const jumpStart = button({ label: msg('chat.jumpStart'), variant: 'quiet', disabled: true, class: 'chat-jump-start', on: { click: () => jump('start') } });
  const latestText = el('span', { class: 'chat-jump-text', 'aria-hidden': 'true' }, '\u2193');
  const jumpLatest = button({ label: latestText, variant: 'quiet', disabled: true,
    class: 'chat-jump-latest', 'aria-label': msg('chat.jumpLatest'), title: msg('chat.jumpLatest'), hidden: true,
    on: { click: () => { void jumpLatestRead(); } } });
  const jumps = el('nav', { class: 'chat-jumps', 'aria-label': msg('chat.jumpLabel') }, jumpStart, jumpStatus);
  pane.appendChild(list);
  const paneWrap = el('div', { class: 'chat-pane-wrap' }, pane, jumpLatest);
  // The transcript is the panel; unread controls live at the unread divider inside the messages.
  const node = el('div', { class: 'chat-panel' }, historyStatus, paneWrap);

  const rectOf = (node) => (typeof node?.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null);
  /** The pane's scroll end and the list's children, named once. */
  const scrollEnd = () => Math.max(0, (pane.scrollHeight ?? 0) - (pane.clientHeight ?? 0));
  const listChildren = () => Array.from(list.children ?? []);
  const messageNodes = () => listChildren().filter((child) => child.getAttribute?.('data-message-cursor') !== null);

  /** Record each message fully inside the pane (or covering it, when taller) as seen. Without layout
   * geometry (no getBoundingClientRect) only the end of the transcript counts as everything seen. */
  function markSeen() {
    const box = rectOf(pane);
    if (!box) {
      if (chatAtBottom(pane)) for (const message of history.messages) seen.add(message.cursor);
      return;
    }
    for (const item of messageNodes()) {
      const r = rectOf(item);
      if (!r || r.bottom <= r.top) continue;
      const inside = r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
      const covers = r.top <= box.top + 1 && r.bottom >= box.bottom - 1;
      if (inside || covers) seen.add(Number(item.getAttribute('data-message-cursor')));
    }
  }

  /** The newest cursor reachable without passing an unseen message. */
  function seenThrough() {
    let reached = cursor ?? 0;
    for (const message of history.messages) {
      if (message.cursor <= reached) continue;
      if (senderOf(message.sender)?.unread && !seen.has(message.cursor)) break;
      reached = message.cursor;
    }
    return reached;
  }

  /** Advance the cursor to what has been seen at every width (TASK-CS2-009; advanceRead also stops at an open gap). */
  function readSeen() {
    markSeen();
    advanceRead(seenThrough());
  }

  /** Unread messages not yet seen that lie below the visible area. */
  function unreadBelow() {
    const box = rectOf(pane);
    const nodes = new Map(messageNodes().map((item) => [Number(item.getAttribute('data-message-cursor')), item]));
    return history.messages.filter((message) => {
      if (!countsAsUnread(message, cursor) || seen.has(message.cursor)) return false;
      const r = box && rectOf(nodes.get(message.cursor));
      return !r || r.top >= box.bottom - 1;
    }).length;
  }

  /** Show the latest pill only while there are messages and the reader is above the end; it reads
   * "N neue Nachrichten ↓" with unseen messages below, "↓" otherwise (accessible name as before). */
  function syncLatest() {
    if (!history.messages.length || chatAtBottom(pane)) jumpLatest.setAttribute('hidden', '');
    else jumpLatest.removeAttribute('hidden');
    const count = unreadBelow();
    latestText.textContent = count
      ? msg('chat.jumpLatestPill', { count, messages: msg(count === 1 ? 'chat.newMessage' : 'chat.newMessages') }) : '\u2193';
    if (count) jumpLatest.classList?.add?.('has-count'); else jumpLatest.classList?.remove?.('has-count');
    const name = count ? msg('chat.jumpLatestCount', { count, messages: msg(count === 1 ? 'chat.newMessage' : 'chat.newMessages') })
      : msg('chat.jumpLatest');
    jumpLatest.setAttribute('aria-label', name);
    jumpLatest.setAttribute('title', name);
  }

  function jump(where) {
    const messages = history.messages;
    if (!messages.length) { jumpStatus.textContent = msg('chat.noMessages'); return; }
    const target = where === 'start' ? messages[0] : messages.at(-1);
    const top = where === 'start' ? firstShown() : null;
    const item = top ? listChildren().find((child) => child.getAttribute?.('data-first-cursor') === String(top.cursor)) ?? null
      : findMessage(target.cursor);
    const end = scrollEnd();
    const destination = where === 'start' ? 0 : end;
    pane.scrollTo?.({ top: destination, behavior: 'instant' });
    pane.scrollTop = destination;
    item?.focus?.({ preventScroll: true });
    const reached = where === 'start' ? pane.scrollTop <= 3 : chatAtBottom(pane);
    jumpStatus.textContent = reached
      ? (where === 'start' ? msg(history.older === null || top ? 'chat.jumpedStart' : 'chat.jumpedLoadedStart') : msg('chat.jumpedLatest'))
      : msg('chat.jumpLatestFailed');
    if (where === 'latest') pinned = true;
    if (where === 'latest' && reached) readSeen();
    syncLatest();
  }

  /** TASK-HS5-001: with the newest message outside the loaded ones, re-read the bounded latest
   * snapshot first; the read cursor never moves for it. A failed read keeps what is loaded. */
  function jumpLatestRead() {
    const newest = Math.max(latest?.cursor ?? 0, history.cursor ?? 0);
    const last = history.messages.at(-1)?.cursor ?? 0;
    if (!loadLatest || newest <= last) { jump('latest'); return Promise.resolve(true); }
    if (paging) return Promise.resolve(false);
    paging = true;
    historyStatus.textContent = msg('chat.loadingOlder');
    anchor = topAnchor();
    const before = pane.scrollTop ?? 0;
    return (async () => {
      try {
        const data = await loadLatest();
        if (!data || !Array.isArray(data.messages)) throw new Error('unexpected answer');
        history.latest(data);
        if (data.latest) latest = data.latest;
        if (pendings.size) pendings.settleRows(history.messages);
        historyStatus.textContent = '';
        return true;
      } catch (error) {
        historyStatus.textContent = msg('chat.historyError', { error: error?.message ?? String(error) });
        return false;
      } finally {
        paging = false;
        paint({ rebuild: true });
        painted = shown();
        if (historyStatus.textContent === '') jump('latest');
        else {
          // TASK-HS6-007: a failed latest read leaves the reader where they were.
          if (pinned) pane.scrollTop = scrollEnd(); else if (!restoreAnchor(anchor)) pane.scrollTop = before;
          syncLatest();
        }
      }
    })();
  }

  /** TASK-CPY-002: the open position is the newest message on every width. */
  function alignLatest() {
    pane.scrollTop = scrollEnd();
  }

  const alignment = createChatAlignment({ align: alignLatest, disposed: () => disposed });

  function findMessage(at) {
    return listChildren().find((child) => child.getAttribute?.('data-message-cursor') === String(at)) ?? null;
  }

  function advanceRead(value = latest?.cursor ?? 0) {
    const target = Math.min(value, history.readLimit(cursor ?? 0));
    if (!Number.isSafeInteger(target) || target <= (cursor ?? 0)) return;
    const before = pane.scrollTop ?? 0;
    const wasAtBottom = chatAtBottom(pane);
    cursor = target;
    onRead(cursor);
    if (!isPhone() || !history.messages.some((message) => message.cursor > cursor)) dividerAfter = cursor;
    paint();
    pane.scrollTop = wasAtBottom || pinned ? scrollEnd() : before;
  }

  function pageButton(label, onClick) {
    return button({ label, variant: 'quiet', disabled: paging || !loadPage, on: { click: onClick } });
  }

  // TASK-CPX-008: the shown elements by key, so a repaint keeps each one that is still shown.
  let shownNodes = new Map();

  /** Order `list` as `next`, moving only elements out of place and removing the ones no longer shown. */
  function place(next) {
    const keep = new Set(next);
    for (const child of listChildren()) if (!keep.has(child)) list.removeChild(child);
    next.forEach((item, at) => {
      const here = list.children[at];
      if (here === item) return;
      if (here && typeof list.insertBefore === 'function') list.insertBefore(item, here);
      else list.appendChild(item);
    });
  }

  /** Repaint the transcript. Only a snapshot reset, an older page and a filled gap (`rebuild`) build every element anew. */
  function paint({ rebuild = false } = {}) {
    const messages = history.messages;
    const pending = messages.filter((message) => countsAsUnread(message, cursor));
    const missing = history.gaps.some((gap) => gap.before > (cursor ?? 0));
    unread.textContent = pending.length ? msg('chat.unreadCount', {
      count: pending.length, messages: msg(pending.length === 1 ? 'chat.unreadMessage' : 'chat.unreadMessages'),
    }) : msg('chat.noUnread');
    markRead.hidden = pending.length === 0;
    if (!pending.length || dividerAfter === null || dividerAfter > (cursor ?? 0)) dividerAfter = cursor;
    openTarget = null;
    for (const control of [jumpStart, jumpLatest]) {
      if (messages.length) control.removeAttribute('disabled'); else control.setAttribute('disabled', '');
    }
    if (rebuild) { clear(list); shownNodes = new Map(); }
    const next = [];
    const used = new Map();
    const add = (key, make) => {
      const item = shownNodes.get(key) ?? make();
      used.set(key, item);
      next.push(item);
      return item;
    };
    const top = firstShown();
    if (top) add(`first:${top.cursor}:${firstOpen}`, () => firstNode(top, identity.agent, clock, firstOpen, toggleFirst));
    // TASK-CS2-009: older pages load by scrolling; the button shows only after a failed automatic load.
    if (history.older !== null) {
      if (olderFailed) add('older:' + paging, () => el('li', { class: 'chat-history-older' }, pageButton(msg('chat.loadOlder'), () => loadOlder())));
    } else if (messages.length) {
      add('start', () => el('li', { class: 'chat-history-start' }, msg('chat.historyStart')));
    }
    const gaps = history.gaps;
    let marked = false;
    let gapIndex = 0;
    let previous = null;
    let lastDay = null;
    const now = typeof clock.now === 'function' ? clock.now() : clock.now ?? Date.now();
    const days = todayKeys(now, clock.timeZone);
    const gapNode = (gap) => add(`gap:${gap.after}:${gap.before}:${paging}`, () => el('li', { class: 'chat-gap', 'data-gap-after': gap.after, 'data-gap-before': gap.before },
      el('p', null, msg('chat.gap')), pageButton(msg('chat.loadGap'), () => fillGap(gap))));
    for (const message of messages) {
      while (gapIndex < gaps.length && gaps[gapIndex].after < message.cursor) { gapNode(gaps[gapIndex++]); previous = null; }
      // TASK-CPX-006: a day label precedes each local day's first message; a message without a time keeps the day.
      const at = message.time ? Date.parse(message.time) : NaN;
      const dayAt = Number.isFinite(at) ? dayKey(at, clock.timeZone) : null;
      const day = dayAt ? dayLabel(at, dayAt, days, clock.locale ?? DEFAULT_LOCALE, clock.timeZone) : null;
      if (day && dayAt !== lastDay) {
        add(`day:${dayAt}:${day}`, () => el('li', { class: 'chat-day', role: 'separator', 'aria-label': day }, day));
        lastDay = dayAt;
        previous = null;
      }
      const isUnread = countsAsUnread(message, cursor);
      if (isUnread && message.cursor > (dividerAfter ?? 0) && !marked) {
        openTarget = add('unread', () => el('li', { class: 'chat-unread-marker' },
          el('span', { class: 'chat-unread-divider', role: 'separator', 'aria-label': msg('chat.unreadBegin') }, msg('chat.unreadMarker')),
          readStatus));
        marked = true;
        previous = null;
      }
      if (senderOf(message.sender)?.folds) {
        const open = expanded.has(message.cursor);
        add(`system:${message.cursor}:${open}`, () => systemNode(message, open, toggleSystem));
      } else {
        const grouped = chatSharesByline(previous, message);
        // A change of the read cursor only switches the unread mark of an element already shown.
        const item = add(`message:${message.cursor}:${grouped}:${wholeKey(message.cursor)}`,
          () => messageNode(message, identity.agent, isUnread, clock, grouped, wholes.get(message.cursor) ?? null, loadMessage ? readWhole : null));
        const wanted = messageClass(message, isUnread, grouped);
        if (item.getAttribute('class') !== wanted) item.setAttribute('class', wanted);
      }
      previous = message;
    }
    while (gapIndex < gaps.length) gapNode(gaps[gapIndex++]);
    pendings.list().forEach((sent) => add(`pending:${sent.id}:${sent.state}:${Boolean(sent.resendable)}:${Boolean(sent.resendRefused)}`, () => pendingNode(sent, resendAttempt)));
    // An empty conversation says so inside the transcript instead of leaving a blank pane.
    if (!messages.length && !pendings.size && history.older === null && !gaps.length) {
      // TASK-CPX-004: it points to the composer when the conversation can be answered.
      add('empty', () => el('li', { class: 'chat-empty', role: 'status' }, msg('chat.noMessages'),
        canReply ? el('span', { class: 'chat-empty-hint' }, ' ' + msg('chat.emptyReply')) : null));
    }
    place(next);
    shownNodes = used;
    if (missing && !historyStatus.textContent) historyStatus.textContent = msg('chat.recoveryIncomplete');
    if (!missing && historyStatus.textContent === msg('chat.recoveryIncomplete')) historyStatus.textContent = '';
  }

  let painted = null;
  /** What a repaint shows: the kept messages, the older boundary, the gaps, the read cursor and unread state. */
  const shown = () => JSON.stringify([history.messages.map((m) => m.cursor), history.older, history.gaps, cursor, first?.cursor ?? null,
    pendings.state(), pendings.resendable()]);

  /**
   * TASK-CPX-008: follow the latest message with one smooth scroll; setting the position afterwards would cancel it.
   * TASK-CHF-007: under reduced motion the follow is instant.
   */
  function follow(top) {
    if (typeof pane.scrollTo === 'function') pane.scrollTo({ top, behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
    else pane.scrollTop = top;
  }


  /**
   * TASK-CPX-007, TASK-COS-001: show a sent text at the end as the owner's display-only message and
   * scroll to it. `result` is `sending` at the tap, before any answer. Returns the entry's local id.
   */
  function showPending({ id, text, result, thumbs } = {}) {
    if (disposed) return null;
    // TASK-HS6-004: the transport cursor is the baseline, so a row a later gap, page or latest read brings still settles.
    const entry = pendings.add({ id, text, result, thumbs,
      baseline: Math.max(history.cursor ?? -1, history.messages.at(-1)?.cursor ?? -1) });
    if (!entry) return null;
    const key = entry.key;
    if (!entry.added) return key;
    alignment.cancel();
    pinned = true;
    paint();
    painted = shown();
    const end = scrollEnd();
    follow(end);
    // TASK-CPY-001 (PO 2026-12-16): the page itself goes to the transcript's end too, so the sent
    // message is in sight at once, not the top of the page.
    try { pane.scrollIntoView?.({ block: 'end' }); } catch { /* best effort */ }
    readSeen();
    syncLatest();
    return key;
  }

  /** TASK-COS-001: an answer for one attempt; an entry the transcript already replaced stays gone. */
  function settleAttempt(id, result, resend = null) {
    if (disposed) return;
    pendings.settle(id, result, resend);
  }

  /** TASK-HS3-010: the owner's tap on an entry's resend button: one post with the first key. */
  function resendAttempt(id) {
    if (disposed) return Promise.resolve(null);
    return pendings.resend(id);
  }

  /** TASK-COS-001: a definite failure removes that attempt's display-only entry. */
  function dropAttempt(id) {
    if (disposed || !pendings.drop(id)) return;
    paint();
    painted = shown();
  }

  function apply(data) {
    if (!data || !Array.isArray(data.messages)) return;
    const before = pane.scrollTop ?? 0;
    const known = history.messages.length;
    const lastKnown = history.messages.at(-1)?.cursor ?? -1;
    if (Number.isSafeInteger(data.cursor) && data.cursor >= 0) {
      if (cursor === null) cursor = data.cursor;
      else if (!loaded || data.reset) cursor = Math.min(cursor, data.cursor);
    }
    if (data.latest) latest = data.latest;
    if (!loaded || data.reset) { history.snapshot(data, cursor); first = firstOf(data); }
    else history.resume(data);
    const messages = history.messages;
    if (messages.length && (!latest || messages.at(-1).cursor > latest.cursor)) latest = messages.at(-1);
    if (pendings.size) pendings.settleRows(messages.filter((message) => message.cursor > lastKnown));
    // TASK-AIG-001: a poll that brings nothing new keeps the list, so selection, focus and "Copied" survive.
    const view = shown();
    if (!loaded || data.reset) paint({ rebuild: true });
    else if (view !== painted) paint();
    painted = view;
    if (!loaded) {
      pinned = true;
      alignLatest();
      alignment.start();
      loaded = true;
      onRead(cursor);
    } else if (pinned && messages.length !== known) {
      // TASK-CPY-002: a pinned reader follows new messages on every width.
      follow(scrollEnd());
      readSeen();
    } else if (pinned) {
      if (!alignment.pending) pane.scrollTop = scrollEnd();
    } else {
      pane.scrollTop = before;
    }
    syncLatest();
  }


  /**
   * TASK-HS6-007: the first message visible and its offset from the pane's top, noted before a gap,
   * older or latest read; null without layout geometry.
   */
  function topAnchor() {
    const box = rectOf(pane);
    if (!box) return null;
    for (const item of messageNodes()) {
      const r = rectOf(item);
      if (r && r.bottom > box.top + 1) return { at: Number(item.getAttribute('data-message-cursor')), offset: r.top - box.top };
    }
    return null;
  }
  /** After the repaint, scroll so the anchored message (or the nearest held one) has its offset again. */
  function restoreAnchor(anchor) {
    const box = rectOf(pane);
    if (!anchor || !box) return false;
    let best = null; let distance = Infinity;
    for (const item of messageNodes()) {
      const d = Math.abs(Number(item.getAttribute('data-message-cursor')) - anchor.at);
      if (d < distance) { best = item; distance = d; }
    }
    const r = rectOf(best);
    if (!r) return false;
    pane.scrollTop = Math.max(0, Math.min(scrollEnd(), (pane.scrollTop ?? 0) + (r.top - box.top) - anchor.offset));
    return true;
  }

  /** Read one page for `range` (null: the older end); the reading position stays where it was. */
  // The distance from the end while a page is read; the reader's scrolls during the read update it.
  let fromBottom = 0;
  let anchor = null;
  async function readPage(range) {
    const boundary = range === null ? history.older : range.before;
    if (!loadPage || paging || boundary === null) return false;
    paging = true;
    historyStatus.textContent = msg('chat.loadingOlder');
    fromBottom = (pane.scrollHeight ?? 0) - (pane.scrollTop ?? 0);
    anchor = topAnchor();
    try {
      const data = await loadPage(boundary);
      if (data?.reset) { historyStatus.textContent = ''; paging = false; apply(data); return false; }
      if (!data?.page) throw new Error('unexpected answer');
      history.page(range, data);
      if (pendings.size) pendings.settleRows(history.messages);
      historyStatus.textContent = '';
      return true;
    } catch (error) {
      historyStatus.textContent = msg('chat.historyError', { error: error?.message ?? String(error) });
      if (range === null) olderFailed = true;
      return false;
    } finally {
      paging = false;
      paint({ rebuild: true });
      if (pinned) pane.scrollTop = scrollEnd();
      else if (restoreAnchor(anchor)) { /* TASK-HS6-007: the top visible message keeps its offset */ }
      else if (range === null) pane.scrollTop = Math.max(0, (pane.scrollHeight ?? 0) - fromBottom);
      syncLatest();
    }
  }

  /** The button (pointer or keyboard) reads the next older page, also after a failed read. */
  const loadOlder = () => { olderFailed = false; return readPage(null); };
  let lastTop = pane.scrollTop ?? 0;
  /** The reader's own upward scroll within one pane height of the top reads one older page. */
  const olderOnScroll = () => {
    const top = pane.scrollTop ?? 0;
    const upward = top < lastTop;
    lastTop = top;
    if (paging) { fromBottom = (pane.scrollHeight ?? 0) - top; anchor = topAnchor() ?? anchor; }
    if (!upward || !readerScrolling() || paging || olderFailed || history.older === null) return;
    if (top <= (pane.clientHeight ?? 0)) readPage(null);
  };
  const fillGap = (gap) => readPage(gap);

  /** Fill missing ranges above the unread cursor, at most `pages` reads; true when none remain. */
  async function recover(pages = MAX_RECOVERY_PAGES) {
    for (let read = 0; read < pages; read += 1) {
      const open = history.gaps.filter((gap) => gap.before > (cursor ?? 0));
      if (!open.length) return true;
      if (!(await readPage(open[0]))) return false;
      // TASK-HS6-006: at the retention bound the rest stays a gap ("Load missing messages").
      if (history.messages.length >= history.max) break;
    }
    return !history.gaps.some((gap) => gap.before > (cursor ?? 0));
  }

  const onPaneScroll = () => {
    alignment.scrolled(chatAtBottom(pane));
    // Programmatic scrolls never unpin; only the reader's own scroll ending above the end does.
    if (chatAtBottom(pane)) pinned = true;
    else if (readerScrolling()) pinned = false;
    olderOnScroll();
    readSeen();
    syncLatest();
  };
  const onScrollIntent = () => { readerAt = Date.now(); alignment.markIntent(); };
  const onPaneKeyDown = (event) => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) onScrollIntent();
  };
  const onPanePointerDown = (event) => {
    const rect = pane.getBoundingClientRect?.();
    const scrollbar = (pane.offsetWidth ?? 0) - (pane.clientWidth ?? 0);
    if (rect && scrollbar > 0 && event.clientX >= rect.right - scrollbar) onScrollIntent();
  };
  /** A change of the pane's size (keyboard, composer, rotation) keeps a pinned reader at the end. */
  const onPaneResize = () => { if (!disposed && pinned) { pane.scrollTop = scrollEnd(); syncLatest(); } };
  const resizeObserver = typeof globalThis.ResizeObserver === 'function' ? new globalThis.ResizeObserver(onPaneResize) : null;
  if (resizeObserver) resizeObserver.observe(pane);
  else globalThis.addEventListener?.('resize', onPaneResize);
  /** The Console back in the foreground: a pinned reader sees the newest, anyone else stays put. */
  function foreground() { if (!disposed && pinned) { pane.scrollTop = scrollEnd(); readSeen(); syncLatest(); } }
  pane.addEventListener('scroll', onPaneScroll);
  pane.addEventListener('wheel', onScrollIntent);
  pane.addEventListener('touchmove', onScrollIntent);
  pane.addEventListener('touchstart', onScrollIntent);
  pane.addEventListener('keydown', onPaneKeyDown);
  pane.addEventListener('pointerdown', onPanePointerDown);
  function dispose() {
    if (disposed) return;
    disposed = true;
    wholes.clear();
    pendings.clear(); // TASK-COS-001: no display-only entry outlives its session's panel
    alignment.cancel();
    pane.removeEventListener?.('scroll', onPaneScroll);
    pane.removeEventListener?.('wheel', onScrollIntent);
    pane.removeEventListener?.('touchmove', onScrollIntent);
    pane.removeEventListener?.('touchstart', onScrollIntent);
    if (resizeObserver) resizeObserver.disconnect(); else globalThis.removeEventListener?.('resize', onPaneResize);
    pane.removeEventListener?.('keydown', onPaneKeyDown);
    pane.removeEventListener?.('pointerdown', onPanePointerDown);
  }
  return { node, pane, jumps, readStatus, apply, showPending, settleAttempt, dropAttempt, resendAttempt, foreground, get pinned() { return pinned; }, get pending() { return pendings.list().map((p) => ({ ...p })); }, recover, loadOlder, fillGap, jumpLatest: jumpLatestRead, markRead: advanceRead, dispose, get cursor() { return cursor; },
    get requestCursor() { return history.cursor ?? cursor ?? 0; }, get messages() { return history.messages; },
    get older() { return history.older; }, get gaps() { return history.gaps; } };
}
