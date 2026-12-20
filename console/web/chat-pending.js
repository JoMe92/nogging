// TASK-AJU-001: the pending-send rules of the chat panel, split out of chat.js without a behavior
// change. It decides when a sent text shows as pending, unconfirmed, faded, settled or dropped.
// It never imports chat.js and touches the DOM only in pendingNode.
import { el } from './dom.js';
import { message as msg } from './messages.js';
import { renderChatMarkdown, splitImageLines } from './chat-markdown.js';
import { senderOf } from './chat-history.js';
import { safeChatText } from './chat-rows.js';

/** How long an answered entry keeps its mark before it fades (the bubble stays). */
export const PENDING_MARK_MS = 20000;

/** TASK-CPX-007: a sent text the transcript has not recorded yet, marked pending or unconfirmed. */
export function pendingNode(sent) {
  // TASK-COS-001: an ambiguous send carries only a subtle mark, never warning text.
  // A faded entry keeps its bubble without any mark.
  return el('li', { class: 'chat-message chat-message-owner chat-message-pending' + (sent.state === 'unconfirmed' ? ' is-unconfirmed' : '') },
    el('p', { class: 'chat-message-meta' }, el('span', { class: 'chat-message-sender' }, msg('chat.you')),
      sent.state === 'faded' ? null : el('span', { class: 'chat-message-state' }, msg('chat.pending'))),
    sent.text ? renderChatMarkdown(sent.text) : null,
    // TASK-CIM-003: the local thumbnails of the attached images, until the transcript has the message.
    sent.thumbs?.length ? el('ul', { class: 'chat-pending-thumbs' },
      ...sent.thumbs.map((src, index) => el('li', { class: 'chat-pending-thumb' }, el('img', { src, alt: msg('reply.imageAlt', { n: index + 1 }) })))) : null);
}

/** Only local object or data URLs of the browser's own thumbnails, never a server path. */
const localThumb = (src) => typeof src === 'string' && /^(?:blob:|data:image\/)/.test(src);

const SHOWN_RESULTS = ['sending', 'started', 'queued', 'unverified'];
const ANSWER_RESULTS = ['started', 'queued', 'unverified'];
const pendingState = (result) => (result === 'unverified' ? 'unconfirmed' : 'pending');

/**
 * TASK-CPX-007: sent texts not yet in the transcript; page memory only, never stored.
 * `later(fn, ms)` schedules the fade; `onChange()` runs after each state change a timer or answer makes.
 */
export function createPendingSends({ later = (fn, ms) => globalThis.setTimeout(fn, ms), onChange = () => {} } = {}) {
  let entries = [];
  let next = 0;

  /**
   * Add a sent text. Returns `{ key, added }`, or null for an empty text or a result that is not shown.
   * A known id is kept once (`added` false). `baseline` is the newest transcript cursor read at the tap.
   */
  function add({ id, text, result, baseline = -1, thumbs = [] } = {}) {
    const clean = safeChatText(text).trim();
    const pictures = Array.isArray(thumbs) ? thumbs.filter(localThumb) : [];
    if ((!clean && !pictures.length) || !SHOWN_RESULTS.includes(result)) return null;
    const key = id ?? `local-${++next}`;
    if (entries.some((p) => p.id === key)) return { key, added: false };
    entries.push({ id: key, text: clean, state: pendingState(result), baseline, ...(pictures.length ? { thumbs: pictures } : {}) });
    return { key, added: true };
  }

  /** TASK-COS-001: an answer for one attempt; an entry the transcript already replaced stays gone. */
  function settle(id, result) {
    const entry = entries.find((p) => p.id === id);
    if (!entry || !ANSWER_RESULTS.includes(result)) return false;
    entry.state = pendingState(result);
    onChange();
    // The mark fades after a bounded time even without a transcript row; the bubble stays.
    later(() => {
      if (!entries.includes(entry)) return;
      entry.state = 'faded';
      onChange();
    }, PENDING_MARK_MS);
    return true;
  }

  /** TASK-COS-001: a definite failure removes that attempt's entry. True when one was removed. */
  function drop(id) {
    if (!entries.some((p) => p.id === id)) return false;
    entries = entries.filter((p) => p.id !== id);
    return true;
  }

  /**
   * TASK-COS-001: each newly read owner row replaces at most one entry: the oldest one with the same
   * text whose attempt began before the row was read (its baseline). Agent, input or system rows never
   * settle one. Known limit: an identical owner text sent elsewhere can settle an entry early; that
   * only changes what is shown, never what is sent or attributed.
   */
  function settleRows(fresh) {
    for (const message of fresh) {
      if (!senderOf(message.sender)?.settlesPending) continue;
      // TASK-CIM-003: the transcript row carries the image lines after the owner's own text.
      const text = splitImageLines(safeChatText(message.text)).text.trim();
      const at = entries.findIndex((p) => p.text === text && message.cursor > p.baseline);
      if (at >= 0) entries = entries.filter((_, i) => i !== at);
    }
  }

  return {
    add, settle, drop, settleRows,
    clear() { entries = []; },
    list() { return entries; },
    state() { return entries.map((p) => [p.id, p.state]); },
    get size() { return entries.length; },
  };
}
