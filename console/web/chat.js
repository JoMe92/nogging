// Reusable, text-only transcript component. Runtime adapters use the same sender/text/cursor shape;
// the reader owns its unread cursor in this Console's local storage and never writes to the agent.
import { el, clear } from './dom.js';
import { button, panel } from './components.js';
import { message as msg } from './messages.js';

export const MAX_CHAT_TEXT_BYTES = 12 * 1024;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g;

/** Display text gets one more bounded pass before it becomes a text node. */
export function safeChatText(value) {
  const text = String(value ?? '').replace(CONTROL, '').replace(/\r\n?/g, '\n');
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
 * other role are left out. Orchestrators come first, then Planners, then Leads; newest first within
 * a role. Each entry is `{name, role, agent, ended}`. Building the list reads nothing else. */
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
  return choices.sort((a, b) => SWITCH_ORDER.indexOf(a.role) - SWITCH_ORDER.indexOf(b.role) || b.started - a.started)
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

export function writeChatCursor(storage, identity, cursor) {
  if (!Number.isSafeInteger(cursor) || cursor < 0) return false;
  try { storage?.setItem(chatCursorKey(identity), String(cursor)); return true; }
  catch { return false; }
}

export function chatAtBottom(node, slack = 3) {
  return node.scrollTop + node.clientHeight >= node.scrollHeight - slack;
}

function senderName(sender, agent) {
  if (sender === 'owner') return msg('chat.you');
  return agentName(agent);
}

function messageNode(message, agent, unread) {
  return el('li', { class: 'chat-message chat-message-' + message.sender + (unread ? ' is-unread' : ''),
    'data-message-cursor': message.cursor },
  el('p', { class: 'chat-message-sender' }, senderName(message.sender, agent)),
  el('p', { class: 'chat-message-text' }, safeChatText(message.text)));
}

function summary(label, record, agent, className) {
  return el('section', { class: 'chat-boundary ' + className },
    el('h3', null, label),
    record ? el('div', null,
      el('p', { class: 'chat-message-sender' }, senderName(record.sender, agent)),
      el('p', { class: 'chat-boundary-text' }, safeChatText(record.text)))
      : el('p', { class: 'chat-boundary-text' }, msg('chat.noMessages')));
}

export function createChatPanel({ identity, readCursor = null, isPhone = () => false, onRead = () => {} }) {
  let cursor = readCursor;
  let requestCursor = null;
  let messages = [];
  let first = null;
  let latest = null;
  let loaded = false;
  const unread = el('p', { class: 'chat-unread', role: 'status', 'aria-live': 'polite' });
  const markRead = button({ label: msg('chat.markRead'), variant: 'quiet', on: { click: () => advanceRead() } });
  const boundaries = el('div', { class: 'chat-boundaries' });
  const pane = el('div', { class: 'chat-pane', tabindex: '0', role: 'region', 'aria-label': msg('chat.paneLabel') });
  const list = el('ol', { class: 'chat-messages' });
  pane.appendChild(list);
  const node = el('div', { class: 'chat-panel' },
    panel({ title: msg('chat.title'), level: 2, class: 'chat-summary' }, boundaries, unread, markRead), pane);

  function advanceRead(value = latest?.cursor ?? 0) {
    if (!Number.isSafeInteger(value) || value < (cursor ?? 0)) return;
    cursor = value;
    onRead(cursor);
    paint();
  }

  function paint() {
    const pending = messages.filter((message) => message.cursor > (cursor ?? 0));
    unread.textContent = pending.length ? msg('chat.unreadCount', {
      count: pending.length, messages: msg(pending.length === 1 ? 'chat.unreadMessage' : 'chat.unreadMessages'),
    }) : msg('chat.noUnread');
    markRead.hidden = pending.length === 0;
    clear(boundaries);
    boundaries.append(summary(msg('chat.first'), first, identity.agent, 'chat-first'), summary(msg('chat.latest'), latest, identity.agent, 'chat-latest'));
    clear(list);
    let marked = false;
    for (const message of messages) {
      const isUnread = message.cursor > (cursor ?? 0);
      if (isUnread && !marked) {
        list.appendChild(el('li', { class: 'chat-unread-marker', 'aria-label': msg('chat.unreadBegin') }, msg('chat.unreadMarker')));
        marked = true;
      }
      list.appendChild(messageNode(message, identity.agent, isUnread));
    }
  }

  function apply(data) {
    if (!data || !Array.isArray(data.messages)) return;
    const before = pane.scrollTop ?? 0;
    const wasAtBottom = loaded && chatAtBottom(pane);
    if (Number.isSafeInteger(data.cursor) && data.cursor >= 0) {
      requestCursor = data.cursor;
      if (cursor === null) cursor = data.cursor;
      else if (!loaded || data.reset) cursor = Math.min(cursor, data.cursor);
    }
    if (data.first) first = data.first;
    if (data.latest) latest = data.latest;
    if (data.reset) messages = [];
    const byCursor = new Map(messages.map((message) => [message.cursor, message]));
    for (const item of data.messages) {
      if (Number.isSafeInteger(item.cursor) && (item.sender === 'owner' || item.sender === 'agent')) {
        byCursor.set(item.cursor, { cursor: item.cursor, sender: item.sender, text: safeChatText(item.text) });
      }
    }
    messages = [...byCursor.values()].sort((a, b) => a.cursor - b.cursor).slice(-100);
    if (messages.length && (!latest || messages.at(-1).cursor > latest.cursor)) latest = messages.at(-1);
    paint();
    if (!loaded) {
      pane.scrollTop = pane.scrollHeight;
      loaded = true;
      onRead(cursor);
    } else if (data.messages.length && wasAtBottom && isPhone()) {
      pane.scrollTo?.({ top: pane.scrollHeight, behavior: 'smooth' });
      pane.scrollTop = pane.scrollHeight;
      advanceRead(latest?.cursor ?? cursor);
    } else {
      pane.scrollTop = before;
    }
  }

  pane.addEventListener('scroll', () => {
    if (isPhone() && chatAtBottom(pane)) advanceRead(latest?.cursor ?? cursor);
  });
  return { node, pane, apply, markRead: advanceRead, get cursor() { return cursor; },
    get requestCursor() { return requestCursor ?? cursor ?? 0; }, get messages() { return [...messages]; } };
}
