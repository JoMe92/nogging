// Reusable transcript component; message text renders as safe Markdown DOM (chat-markdown.js). Runtime adapters use the same sender/text/cursor shape;
// the reader owns its unread cursor in this Console's local storage and never writes to the agent.
import { el, clear } from './dom.js';
import { button } from './components.js';
import { message as msg, DEFAULT_LOCALE } from './messages.js';
import { renderChatMarkdown } from './chat-markdown.js';
import { createChatHistory, MAX_RECOVERY_PAGES, sourceTime } from './chat-history.js';
import { cleanHidden } from './hidden-chars.js';

export const MAX_CHAT_TEXT_BYTES = 12 * 1024;

/** Display text gets one more bounded pass before it becomes a text node. */
export function safeChatText(value) {
  const text = cleanHidden(String(value ?? '').replace(/\r\n?/g, '\n'), { keepNewline: true, keepTab: true });
  const bytes = new TextEncoder().encode(text).subarray(0, MAX_CHAT_TEXT_BYTES);
  return new TextDecoder().decode(bytes).replace(/\uFFFD$/u, '');
}

const CHAT_HARNESSES = new Set(['claude', 'codex', 'pi']);
const CHAT_ROLES = new Set(['orchestrator', 'planning', 'lead']);

/** Whether a recorded session may offer a conversation link: a supervised Orchestrator, Planning,
 * Lead or specialist session of a supported runtime. The server still decides (a Pi transcript is
 * read only when its identity matches exactly); this only avoids links that cannot work. */
export function chatEligible(session) {
  const role = typeof session?.role === 'string' ? session.role : 'lead';
  return typeof session?.name === 'string' && CHAT_HARNESSES.has(session?.harness ?? 'claude')
    && (CHAT_ROLES.has(role) || role.startsWith('specialist'));
}

const SWITCH_ORDER = ['orchestrator', 'planning', 'lead'];

/** The conversations the Chat selector offers (TASK-CCU-003): recorded Orchestrator, Planning and
 * Lead sessions of a supported runtime, read from the session list's `groups`. Specialists and any
 * other role are left out. Conversations that have not ended come first, ended ones after them
 * (TASK-CX4-003); within each part Orchestrators, then Planners, then Leads, newest first within a role. Each entry is `{name, role, agent, ended}`. Building the list reads nothing else. */
export function chatChoices(groups) {
  const seen = new Set();
  const choices = [];
  for (const key of ['orchestrator', 'planning', 'execution']) {
    const list = Array.isArray(groups?.[key]) ? groups[key] : [];
    for (const session of list) {
      const role = typeof session?.role === 'string' ? session.role : '';
      if (!SWITCH_ORDER.includes(role) || !chatEligible(session) || seen.has(session.name)) continue;
      seen.add(session.name);
      choices.push({ name: session.name, role, agent: session.harness ?? 'claude', ended: session.state === 'ended',
        started: Date.parse(session.started_at ?? '') || 0 });
    }
  }
  return choices.sort((a, b) => Number(a.ended) - Number(b.ended) || SWITCH_ORDER.indexOf(a.role) - SWITCH_ORDER.indexOf(b.role) || b.started - a.started)
    .map(({ started, ...choice }) => choice);
}

export function agentName(agent) {
  return agent === 'codex' ? 'Codex' : agent === 'pi' ? 'Pi' : 'Claude';
}

export function chatHref(name) {
  return '#/chat/' + encodeURIComponent(String(name));
}

/** The confirmed reply flow reaches a Claude or Codex Orchestrator and (TASK-CAG-002) a recorded Claude,
 * Codex or Pi Planner or Lead. Specialists, Researcher and any other role only read. The server and
 * `nogg ticket chat-send` check the recorded role and readiness again before delivery. */
export function replyAllowed(identity) {
  const role = identity?.role ?? 'orchestrator';
  const agent = identity?.agent;
  const runtime = role === 'orchestrator' ? agent === 'claude' || agent === 'codex'
    : (role === 'planning' || role === 'lead') && (agent === 'claude' || agent === 'codex' || agent === 'pi');
  return runtime && typeof identity?.conversation === 'string' && identity.conversation !== '';
}

export function chatCursorKey(identity) {
  return 'nogging-console-chat:v1:' + encodeURIComponent(identity.session) + ':' + identity.agent + ':' + encodeURIComponent(identity.conversation);
}

export function readChatCursor(storage, identity) {
  try {
    const raw = storage?.getItem(chatCursorKey(identity));
    if (raw === null || raw === undefined || !/^(0|[1-9][0-9]{0,15})$/.test(raw)) return null;
    const value = Number(raw);
    return Number.isSafeInteger(value) ? value : null;
  } catch { return null; }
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

export function chatAtBottom(node, slack = 3) {
  return node.scrollTop + node.clientHeight >= node.scrollHeight - slack;
}

function senderName(sender, agent) {
  if (sender === 'owner') return msg('chat.you');
  // TASK-CX5-003: a user-role text this Console did not send is an input, never "Du".
  if (sender === 'input') return msg('chat.input');
  return agentName(agent);
}

// TASK-AIK-001: one formatter per language, zone and format, built the first time it is needed.
const FORMATTERS = new Map();
function formatter(locale, options) {
  const key = JSON.stringify([locale, options]);
  let made = FORMATTERS.get(key);
  if (!made) { made = new Intl.DateTimeFormat(locale, options); FORMATTERS.set(key, made); }
  return made;
}

/** A source time's full date and time in the Console's language and the reader's zone, or null when the transcript recorded none. */
export function formatChatTime(value, { locale = DEFAULT_LOCALE, timeZone } = {}) {
  const time = sourceTime(value);
  if (!time) return null;
  try {
    return formatter(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(time));
  } catch { return null; }
}

/** TASK-CPX-006: the short time ("16:03") in the Console's language, or null without a source time. */
export function formatChatShortTime(value, { locale = DEFAULT_LOCALE, timeZone } = {}) {
  const time = sourceTime(value);
  if (!time) return null;
  try { return formatter(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(time)); } catch { return null; }
}

/** The local calendar day of an epoch time as YYYY-MM-DD in the reader's zone. */
function dayKey(ms, timeZone) {
  try { return formatter('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(new Date(ms)); }
  catch { return null; }
}

/** TASK-CPX-006: "Heute", "Gestern" or a short date for a message's local day; null without a source time. */
export function chatDayLabel(value, { locale = DEFAULT_LOCALE, timeZone, now = Date.now() } = {}) {
  const time = sourceTime(value);
  if (!time) return null;
  const at = Date.parse(time);
  return dayLabel(at, dayKey(at, timeZone), todayKeys(now, timeZone), locale, timeZone);
}

/** Today's and yesterday's day keys, computed once per repaint. */
function todayKeys(now, timeZone) {
  const today = dayKey(now, timeZone);
  // Noon of today's key minus a day stays on yesterday across a daylight-saving change.
  const yesterday = today && dayKey(Date.parse(today + 'T12:00:00Z') - 86_400_000, 'UTC');
  return { today, yesterday };
}

function dayLabel(at, day, { today, yesterday }, locale, timeZone) {
  if (!day) return null;
  if (day === today) return msg('chat.today');
  if (day === yesterday) return msg('chat.yesterday');
  const sameYear = day.slice(0, 4) === today?.slice(0, 4);
  try {
    return formatter(locale, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone }).format(new Date(at));
  } catch { return day; }
}

const GROUP_MS = 5 * 60 * 1000;

/** Sender and time as one line; a missing source time says so instead of guessing one. The time
 * element shows the short time and carries the full date and time as its accessible name. */
function byline(record, agent, clock) {
  const time = sourceTime(record.time);
  const shown = time ? formatChatShortTime(time, clock) : null;
  const full = shown ? formatChatTime(time, clock) : null;
  return el('p', { class: 'chat-message-meta' },
    el('span', { class: 'chat-message-sender', ...(record.sender === 'input' ? { title: msg('chat.inputHint') } : {}) },
      senderName(record.sender, agent)),
    shown ? el('time', { class: 'chat-message-time', datetime: time, 'aria-label': full ?? shown, title: full ?? shown }, shown)
      : el('span', { class: 'chat-message-time is-unavailable' }, msg('chat.timeUnavailable')));
}

/** Whether `message` follows `previous` from the same sender within five minutes and so shares its byline. */
export function chatSharesByline(previous, message) {
  if (!previous || previous.sender !== message.sender || message.sender === 'system') return false;
  const a = Date.parse(sourceTime(previous.time) ?? '');
  const b = Date.parse(sourceTime(message.time) ?? '');
  return Number.isFinite(a) && Number.isFinite(b) && b >= a && b - a < GROUP_MS;
}

/** A system row's label: Nogging for its own deliveries, otherwise System. */
function systemLabel(text) {
  return msg(String(text ?? '').trimStart().startsWith('[nogg ') ? 'chat.systemNogging' : 'chat.system');
}

/** The first non-empty line of a system row, shortened for its folded line. */
function systemSummary(text) {
  const line = String(text ?? '').split('\n').map((part) => part.trim()).find(Boolean) ?? '';
  return line.length > 80 ? line.slice(0, 79) + '\u2026' : line;
}

/** TASK-CPX-003: a system row is one folded line (label and first line) that expands on tap; it is
 * never drawn as the owner and never counts as unread. Folding hides nothing: the body is the text. */
function systemNode(message, open, toggle) {
  const text = safeChatText(message.text);
  const body = el('div', { class: 'chat-system-body' }, renderChatMarkdown(text));
  if (!open) body.setAttribute('hidden', '');
  const summary = el('button', { type: 'button', class: 'chat-system-toggle', 'aria-expanded': open ? 'true' : 'false',
    on: { click: () => toggle(message.cursor) } },
  el('span', { class: 'chat-system-label' }, systemLabel(text)),
  el('span', { class: 'chat-system-summary' }, systemSummary(text)));
  return el('li', { class: 'chat-message chat-message-system' + (open ? ' is-open' : ''),
    'data-message-cursor': message.cursor, tabindex: '-1' }, summary, body);
}

/** TASK-CX4-002: the conversation's first message, shown while older messages are not loaded: one
 * folded row with its sender and time that expands on tap. It carries no message cursor, so it is
 * never counted as unread, never marked seen and never moves the read cursor. */
function firstNode(message, agent, clock, open, toggle) {
  const text = safeChatText(message.text);
  const body = el('div', { class: 'chat-first-body' }, renderChatMarkdown(text));
  if (!open) body.setAttribute('hidden', '');
  const summary = el('button', { type: 'button', class: 'chat-first-toggle', 'aria-expanded': open ? 'true' : 'false',
    on: { click: toggle } },
  el('span', { class: 'chat-first-label' }, msg('chat.firstMessage')),
  el('span', { class: 'chat-first-summary' }, systemSummary(text)));
  return el('li', { class: 'chat-first-message' + (open ? ' is-open' : ''), 'data-first-cursor': message.cursor,
    tabindex: '-1', 'aria-label': msg('chat.firstMessageLabel') }, byline(message, agent, clock), summary, body);
}

/** TASK-CX4-002: a snapshot's `first` message when it is well formed, otherwise null. */
function firstOf(data) {
  const first = data?.first;
  if (!first || typeof first !== 'object' || !Number.isSafeInteger(first.cursor) || first.cursor < 0) return null;
  if (typeof first.text !== 'string' || typeof first.sender !== 'string') return null;
  return first;
}

const countsAsUnread = (message, cursor) => message.sender !== 'system' && message.cursor > (cursor ?? 0);

/** TASK-CPX-007: a sent text the transcript has not recorded yet, marked pending or unconfirmed. */
function pendingNode(sent) {
  return el('li', { class: 'chat-message chat-message-owner chat-message-pending' + (sent.state === 'unconfirmed' ? ' is-unconfirmed' : '') },
    el('p', { class: 'chat-message-meta' }, el('span', { class: 'chat-message-sender' }, msg('chat.you')),
      el('span', { class: 'chat-message-state' }, msg(sent.state === 'unconfirmed' ? 'chat.unconfirmed' : 'chat.pending'))),
    renderChatMarkdown(sent.text));
}

const messageClass = (message, unread, grouped) =>
  'chat-message chat-message-' + message.sender + (message.kind ? ' chat-message-' + message.kind : '')
  + (unread ? ' is-unread' : '') + (grouped ? ' is-grouped' : '');

function messageNode(message, agent, unread, clock, grouped = false) {
  return el('li', { class: messageClass(message, unread, grouped),
    'data-message-cursor': message.cursor, tabindex: '-1' },
  grouped && !message.kind ? null : byline(message, agent, clock),
  // TASK-CX5-002: a runtime error is labelled as the runtime's notice, not passed off as the agent's reply.
  message.kind === 'runtime' ? el('p', { class: 'chat-runtime-mark' }, msg('chat.runtime', { runtime: 'Claude' })) : null,
  message.kind === 'question' ? el('p', { class: 'chat-question-mark' }, msg('chat.question')) : null,
  message.text ? renderChatMarkdown(message.text) : null,
  // TASK-CX5-004: a cut text ends with a short note; images are only counted, never shown.
  message.cut ? el('p', { class: 'chat-cut-note' }, msg('chat.cut')) : null,
  message.images ? el('p', { class: 'chat-image-note' },
    message.images === 1 ? msg('chat.imageOne') : msg('chat.imageMany', { count: message.images })) : null);
}

/** TASK-CX3-003: whether the newest runtime question in `messages` has no answer after it. */
export function openQuestion(messages) {
  for (let at = (messages?.length ?? 0) - 1; at >= 0; at -= 1) {
    if (messages[at]?.kind === 'answer') return false;
    if (messages[at]?.kind === 'question') return true;
  }
  return false;
}

/** TASK-CX3-003: the compact line for an open question while the session waits for input, or null.
 * It names that the answer is given at the terminal and links the session page. */
export function questionLine(messages, session) {
  if (!openQuestion(messages) || session?.status !== 'needs_input' || typeof session?.name !== 'string') return null;
  return el('p', { class: 'chat-question-line', role: 'status' }, msg('chat.questionOpen'), ' ',
    el('a', { href: '#/session/' + encodeURIComponent(session.name) }, msg('chat.questionOpenLink')));
}

/** TASK-CX4-004: the session named `name` in a session-list answer's groups, or null. */
export function findSession(data, name) {
  return Object.values(data?.groups ?? {}).flat().find((item) => item?.name === name) ?? null;
}

/**
 * TASK-CX4-004: one compact status line at the newest end of the conversation: "{agent} arbeitet …"
 * while the session's status is `working`; TASK-CX5-002 adds `limit` and `needs_input` without an open
 * question dialog (that one keeps its own question line), the latter with a link to the session page.
 * It is not a message and not counted as unread; it is announced once when it appears or its status
 * changes (a fresh live region node), never again while the status stays, and is removed for any
 * other, unknown or missing status. `update(session, agent, { questionOpen })` applies one status.
 */
export function createWorkingLine() {
  const node = el('div', { class: 'chat-working-slot' });
  let shown = null;
  const stateOf = (session, questionOpen) => {
    const status = session?.status;
    if (status === 'working' || status === 'limit') return status;
    if (status === 'needs_input' && !questionOpen && typeof session?.name === 'string') return 'needs_input';
    return null;
  };
  return {
    node,
    get working() { return shown?.state === 'working'; },
    get state() { return shown?.state ?? null; },
    update(session, agent, { questionOpen = false } = {}) {
      const state = stateOf(session, questionOpen);
      if (shown && shown.state !== state) { clear(node); shown = null; }
      if (!state) return;
      const key = { working: 'chat.working', limit: 'chat.limit', needs_input: 'chat.terminalWait' }[state];
      const text = msg(key, { agent: agent || session?.name || '' });
      if (shown) {
        // The same status again changes nothing, so it is not announced again.
        if (shown.text.textContent !== text) shown.text.textContent = text;
        return;
      }
      const label = el('span', { class: 'chat-working-text' }, text);
      shown = { state, text: label };
      const line = state === 'working'
        ? el('p', { class: 'chat-working-line', role: 'status' }, el('span', { class: 'chat-working-dots', 'aria-hidden': 'true' }), label)
        : el('p', { class: 'chat-working-line chat-status-' + state.replace('_', '-'), role: 'status' }, label,
          state === 'needs_input' ? el('a', { href: '#/session/' + encodeURIComponent(session.name) }, msg('chat.questionOpenLink')) : null);
      node.appendChild(line);
    },
  };
}

/**
 * One transcript panel. `loadPage(before)` reads one older page (`/history?before=`) and resolves
 * with its data; history and gap recovery use it (TASK-CCU-004). The unread cursor never advances
 * past a range that is known to be missing.
 */
/** TASK-CPY-002: how long after a wheel, touch, key or scrollbar press a scroll counts as the reader's own. */
const READER_SCROLL_MS = 1000;

export function createChatPanel({ identity, readCursor = null, isPhone = () => false, onRead = () => {},
  loadPage = null, clock = {}, canReply = false }) {
  let cursor = readCursor;
  let latest = null;
  let loaded = false;
  let paging = false;
  let disposed = false;
  let alignmentPending = false;
  let scrollIntent = false;
  let alignmentGeneration = 0;
  const alignmentFrames = new Set();
  let fontWait = null;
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
  // TASK-CPX-007: sent texts not yet in the transcript, shown at its end; page memory only, never stored.
  let pendings = [];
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
    on: { click: () => jump('latest') } });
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
      if (message.sender !== 'system' && !seen.has(message.cursor)) break;
      reached = message.cursor;
    }
    return reached;
  }

  /** Phone: advance the cursor to what has been seen (advanceRead also stops at an open gap). */
  function readSeen() {
    markSeen();
    if (isPhone()) advanceRead(seenThrough());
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

  /** TASK-CPY-002: the open position is the newest message on every width. */
  function alignLatest() {
    pane.scrollTop = scrollEnd();
  }

  function cancelAlignment() {
    alignmentGeneration += 1;
    alignmentPending = false;
    scrollIntent = false;
    for (const frame of alignmentFrames) globalThis.cancelAnimationFrame?.(frame);
    alignmentFrames.clear();
    if (fontWait) fontWait.cancelled = true;
    fontWait = null;
  }

  function scheduleAlignmentFrame(generation, callback) {
    const frame = globalThis.requestAnimationFrame(() => {
      alignmentFrames.delete(frame);
      if (!disposed && alignmentPending && generation === alignmentGeneration) callback();
    });
    alignmentFrames.add(frame);
  }

  function scheduleAlignmentPair(generation, done) {
    scheduleAlignmentFrame(generation, () => scheduleAlignmentFrame(generation, () => {
      if (disposed || generation !== alignmentGeneration || !alignmentPending) return;
      alignLatest();
      done();
    }));
  }

  function alignAfterLayout() {
    if (typeof globalThis.requestAnimationFrame !== 'function' || disposed) return;
    const generation = ++alignmentGeneration;
    alignmentPending = true;
    // The pane can acquire its final scroll height when the web font finishes loading, after the
    // first pair of frames. A generation token cancels its effect on teardown or reader movement.
    const ready = globalThis.document?.fonts?.ready;
    const waitsForFonts = Boolean(ready && typeof ready.then === 'function');
    let firstPairDone = false;
    let fontsSettled = !waitsForFonts;
    const validWait = (wait) => !disposed && !wait.cancelled && fontWait === wait && generation === alignmentGeneration;
    if (waitsForFonts) {
      const wait = { cancelled: false };
      fontWait = wait;
      Promise.resolve(ready).then(() => {
        if (!validWait(wait)) return;
        fontWait = null;
        fontsSettled = true;
        if (firstPairDone) scheduleAlignmentPair(generation, () => { alignmentPending = false; });
      }, () => {
        if (!validWait(wait)) return;
        fontWait = null;
        fontsSettled = true;
        if (firstPairDone) alignmentPending = false;
      });
    }
    scheduleAlignmentPair(generation, () => {
      firstPairDone = true;
      if (fontsSettled) alignmentPending = false;
    });
  }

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
    if (history.older !== null) {
      add('older:' + paging, () => el('li', { class: 'chat-history-older' }, pageButton(msg('chat.loadOlder'), () => loadOlder())));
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
      if (message.sender === 'system') {
        const open = expanded.has(message.cursor);
        add(`system:${message.cursor}:${open}`, () => systemNode(message, open, toggleSystem));
      } else {
        const grouped = chatSharesByline(previous, message);
        // A change of the read cursor only switches the unread mark of an element already shown.
        const item = add(`message:${message.cursor}:${grouped}`, () => messageNode(message, identity.agent, isUnread, clock, grouped));
        const wanted = messageClass(message, isUnread, grouped);
        if (item.getAttribute('class') !== wanted) item.setAttribute('class', wanted);
      }
      previous = message;
    }
    while (gapIndex < gaps.length) gapNode(gaps[gapIndex++]);
    pendings.forEach((sent, at) => add(`pending:${at}:${sent.state}:${sent.text}`, () => pendingNode(sent)));
    // An empty conversation says so inside the transcript instead of leaving a blank pane.
    if (!messages.length && !pendings.length && history.older === null && !gaps.length) {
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
    pendings.map((p) => p.state)]);

  /** Drop the first pending message for each newly read owner message with the same text. */
  function settlePending(fresh) {
    for (const message of fresh) {
      if (message.sender !== 'owner') continue;
      const text = safeChatText(message.text).trim();
      const at = pendings.findIndex((p) => p.text === text);
      if (at >= 0) pendings = pendings.filter((_, i) => i !== at);
    }
  }

  /** TASK-CPX-008: follow the latest message with one smooth scroll; setting the position afterwards would cancel it. */
  function follow(top) {
    if (typeof pane.scrollTo === 'function') pane.scrollTo({ top, behavior: 'smooth' });
    else pane.scrollTop = top;
  }

  /** TASK-CPX-007: show a sent text at the end as a pending owner message and scroll to it. */
  function showPending({ text, result } = {}) {
    const clean = safeChatText(text).trim();
    if (!clean || !['started', 'queued', 'unverified'].includes(result)) return;
    pendings.push({ text: clean, state: result === 'unverified' ? 'unconfirmed' : 'pending' });
    cancelAlignment();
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
    if (pendings.length) settlePending(messages.filter((message) => message.cursor > lastKnown));
    // TASK-AIG-001: a poll that brings nothing new keeps the list, so selection, focus and "Copied" survive.
    const view = shown();
    if (!loaded || data.reset) paint({ rebuild: true });
    else if (view !== painted) paint();
    painted = view;
    if (!loaded) {
      pinned = true;
      alignLatest();
      alignAfterLayout();
      loaded = true;
      onRead(cursor);
    } else if (pinned && messages.length !== known) {
      // TASK-CPY-002: a pinned reader follows new messages on every width.
      follow(scrollEnd());
      readSeen();
    } else if (pinned) {
      if (!alignmentPending) pane.scrollTop = scrollEnd();
    } else {
      pane.scrollTop = before;
    }
    syncLatest();
  }


  /** Read one page for `range` (null: the older end); the reading position stays where it was. */
  // The distance from the end while a page is read; the reader's scrolls during the read update it.
  let fromBottom = 0;
  async function readPage(range) {
    const boundary = range === null ? history.older : range.before;
    if (!loadPage || paging || boundary === null) return false;
    paging = true;
    historyStatus.textContent = msg('chat.loadingOlder');
    fromBottom = (pane.scrollHeight ?? 0) - (pane.scrollTop ?? 0);
    try {
      const data = await loadPage(boundary);
      if (data?.reset) { historyStatus.textContent = ''; paging = false; apply(data); return false; }
      if (!data?.page) throw new Error('unexpected answer');
      history.page(range, data);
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
      else if (range === null) pane.scrollTop = Math.max(0, (pane.scrollHeight ?? 0) - fromBottom);
      syncLatest();
    }
  }

  /** The button (pointer or keyboard) reads the next older page, also after a failed read. */
  const loadOlder = () => { olderFailed = false; return readPage(null); };
  // A failed automatic read waits for the reader's button; it is never retried by scrolling.
  let olderFailed = false;
  let lastTop = pane.scrollTop ?? 0;
  /** The reader's own upward scroll within one pane height of the top reads one older page. */
  const olderOnScroll = () => {
    const top = pane.scrollTop ?? 0;
    const upward = top < lastTop;
    lastTop = top;
    if (paging) fromBottom = (pane.scrollHeight ?? 0) - top;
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
    }
    return !history.gaps.some((gap) => gap.before > (cursor ?? 0));
  }

  const onPaneScroll = () => {
    if (alignmentPending && scrollIntent && !chatAtBottom(pane)) cancelAlignment();
    scrollIntent = false;
    // Programmatic scrolls never unpin; only the reader's own scroll ending above the end does.
    if (chatAtBottom(pane)) pinned = true;
    else if (readerScrolling()) pinned = false;
    olderOnScroll();
    readSeen();
    syncLatest();
  };
  const onScrollIntent = () => { readerAt = Date.now(); if (alignmentPending) scrollIntent = true; };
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
    cancelAlignment();
    pane.removeEventListener?.('scroll', onPaneScroll);
    pane.removeEventListener?.('wheel', onScrollIntent);
    pane.removeEventListener?.('touchmove', onScrollIntent);
    pane.removeEventListener?.('touchstart', onScrollIntent);
    if (resizeObserver) resizeObserver.disconnect(); else globalThis.removeEventListener?.('resize', onPaneResize);
    pane.removeEventListener?.('keydown', onPaneKeyDown);
    pane.removeEventListener?.('pointerdown', onPanePointerDown);
  }
  return { node, pane, jumps, readStatus, apply, showPending, foreground, get pinned() { return pinned; }, get pending() { return pendings.map((p) => ({ ...p })); }, recover, loadOlder, fillGap, markRead: advanceRead, dispose, get cursor() { return cursor; },
    get requestCursor() { return history.cursor ?? cursor ?? 0; }, get messages() { return history.messages; },
    get older() { return history.older; }, get gaps() { return history.gaps; } };
}
