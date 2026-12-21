// Chat row presentation (TASK-AIZ-001): bylines, folded system and first-message rows and regular
// transcript rows. Pure DOM construction; the chat panel (chat.js) owns all state and callbacks.
import { el } from './dom.js';
import { message as msg } from './messages.js';
import { imageChips, renderChatMarkdown, splitImageLines } from './chat-markdown.js';
import { senderOf, sourceTime } from './chat-history.js';
import { cleanHidden } from './hidden-chars.js';
import { formatChatTime, formatChatShortTime } from './chat-time.js';

export const MAX_CHAT_TEXT_BYTES = 12 * 1024;
/** TASK-HS4-003: a row read whole is bounded at 128 KiB, that row only. */
export const MAX_WHOLE_CHAT_TEXT_BYTES = 128 * 1024;

/** Display text gets one more bounded pass before it becomes a text node. */
export function safeChatText(value, max = MAX_CHAT_TEXT_BYTES) {
  const text = cleanHidden(String(value ?? '').replace(/\r\n?/g, '\n'), { keepNewline: true, keepTab: true });
  const bytes = new TextEncoder().encode(text).subarray(0, max);
  return new TextDecoder().decode(bytes).replace(/\uFFFD$/u, '');
}

export function agentName(agent) {
  return agent === 'codex' ? 'Codex' : agent === 'pi' ? 'Pi' : 'Claude';
}

function senderName(sender, agent) {
  const label = senderOf(sender)?.label;
  return label ? msg(label) : agentName(agent);
}

/** Sender and time as one line; a missing source time says so instead of guessing one. The time
 * element shows the short time and carries the full date and time as its accessible name. */
export function byline(record, agent, clock) {
  const time = sourceTime(record.time);
  const shown = time ? formatChatShortTime(time, clock) : null;
  const full = shown ? formatChatTime(time, clock) : null;
  return el('p', { class: 'chat-message-meta' },
    el('span', { class: 'chat-message-sender', ...(senderOf(record.sender)?.hint ? { title: msg(senderOf(record.sender).hint) } : {}) },
      senderName(record.sender, agent)),
    shown ? el('time', { class: 'chat-message-time', datetime: time, 'aria-label': full ?? shown, title: full ?? shown }, shown)
      : el('span', { class: 'chat-message-time is-unavailable' }, msg('chat.timeUnavailable')));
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
export function systemNode(message, open, toggle) {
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
export function firstNode(message, agent, clock, open, toggle) {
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

export const messageClass = (message, unread, grouped) =>
  'chat-message chat-message-' + message.sender + (message.kind ? ' chat-message-' + message.kind : '')
  + (unread ? ' is-unread' : '') + (grouped ? ' is-grouped' : '');

/** TASK-HS4-003: the cut note of a row, with "Ganzen Text lesen" while the whole text is not shown,
 * or the fixed retry line after a failed read. `whole` is null, {state: 'loading'|'failed'} or {text, cut}. */
function cutNote(message, whole, readWhole) {
  if (!message.cut || (whole?.text !== undefined && !whole.cut)) return null;
  const ask = whole?.text === undefined && readWhole;
  const failed = whole?.state === 'failed';
  return el('p', { class: 'chat-cut-note' }, msg('chat.cut'),
    failed ? el('span', { class: 'chat-whole-error', role: 'status' }, ' ' + msg('chat.readWholeFailed')) : null,
    ask ? el('button', { type: 'button', class: 'chat-read-whole', ...(whole?.state === 'loading' ? { disabled: '' } : {}),
      on: { click: () => readWhole(message.cursor) } }, msg(failed ? 'chat.readWholeRetry' : 'chat.readWhole')) : null);
}

export function messageNode(message, agent, unread, clock, grouped = false, whole = null, readWhole = null) {
  const text = whole?.text !== undefined ? whole.text : message.text;
  // TASK-CIM-003: in an owner bubble each image line becomes an "Bild angehängt" chip, its path unshown.
  const own = message.sender === 'owner' ? splitImageLines(text) : { text, images: 0 };
  return el('li', { class: messageClass(message, unread, grouped),
    'data-message-cursor': message.cursor, tabindex: '-1' },
  // TASK-HS6-009: the row's own named unread mark, shown by CSS only while the row is unread.
  el('span', { class: 'chat-unread-dot', role: 'img', 'aria-label': msg('chat.unreadRow') }),
  grouped && !message.kind ? null : byline(message, agent, clock),
  // TASK-CX5-002: a runtime error is labelled as the runtime's notice, not passed off as the agent's reply.
  message.kind === 'runtime' ? el('p', { class: 'chat-runtime-mark' }, msg('chat.runtime', { runtime: 'Claude' })) : null,
  message.kind === 'question' ? el('p', { class: 'chat-question-mark' }, msg('chat.question')) : null,
  own.text ? renderChatMarkdown(own.text) : null,
  imageChips(own.images, own.ids),
  // TASK-CX5-004: a cut text ends with a short note; images are only counted, never shown.
  cutNote(message, whole, readWhole),
  message.images ? el('p', { class: 'chat-image-note' },
    message.images === 1 ? msg('chat.imageOne') : msg('chat.imageMany', { count: message.images })) : null);
}
