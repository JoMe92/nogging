// Comments on diff lines (TASK-CAX-006), as pure rules plus a small browser store. A comment names
// one line of the changes reader as `path:line` and holds the owner's text. Comments stay in this
// browser, per ticket and plan commit; adding, editing or removing one sends no request. They reach
// the ticket only when the owner rejects the result: the reject note is prefilled with them quoted
// under the owner's own text, and the existing `ticket.reject` action, its confirmation and its
// 4 KiB limit apply unchanged. The comments are cleared after a reject that ends `done`.

export const STORAGE_PREFIX = 'nogg.console.diff-comments';
export const MAX_COMMENTS = 200;
export const MAX_TEXT = 2000;
/** The line that opens the quoted block; a second prefill replaces the block under it. */
export const QUOTE_HEADING = 'Comments on the changes:';

import { oneLine } from './diff-reader.js';
import { cleanHidden } from './hidden-chars.js';

const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

const defaultStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

/** The storage key of one ticket's comments at one plan commit, or null for a malformed id. */
export function storageKey(ticketId, planCommit) {
  if (typeof ticketId !== 'string' || !ID.test(ticketId)) return null;
  // Without a plan commit there is no key: the changes page and the ticket page agree on none.
  if (typeof planCommit !== 'string' || !/^[0-9a-f]{7,64}$/.test(planCommit)) return null;
  const commit = planCommit;
  return `${STORAGE_PREFIX}.${ticketId}.${commit}`;
}

/**
 * The numbered lines of one file's diff: each line keeps its class and text and, unless it is a
 * meta or hunk line, the line number it has (the new side for an added or context line, the old
 * side for a removed one), read from the hunk headers.
 * @param {{cls: string, text: string}[]} lines
 */
export function numberLines(lines) {
  let oldLine = 0;
  let newLine = 0;
  return (Array.isArray(lines) ? lines : []).map((line) => {
    let number = null;
    if (line.cls === 'hunk') {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line.text);
      if (match) { oldLine = Number(match[1]); newLine = Number(match[2]); }
    } else if (line.cls === 'add') {
      number = newLine++;
    } else if (line.cls === 'del') {
      number = oldLine++;
    } else if (line.cls === 'ctx') {
      number = newLine++;
      oldLine++;
    }
    return { ...line, number };
  });
}

/** The `path:line` reference of a comment. */
export const commentRef = (comment) => `${oneLine(String(comment.path))}:${comment.line}`;

// A carriage return and a line or paragraph separator become a line feed (each a new quoted line);
// every other hidden character but the line feed and the tab is removed, so the quoted reject
// note passes its check. A comment stored before this rule is cleaned the same way on read.
const clean = (value) => cleanHidden(String(value ?? '').replace(/\r\n?/g, '\n'),
  { keepNewline: true, keepTab: true, separator: '\n' }).slice(0, MAX_TEXT);

/** One stored comment, or null when it is malformed. */
function commentOf(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.path !== 'string' || !value.path || value.path.length > 1024) return null;
  if (!Number.isInteger(value.line) || value.line < 0) return null;
  const text = clean(value.text);
  return text.trim() ? { path: oneLine(value.path), line: value.line, text } : null;
}

/** The comments in order of path, then line. */
export function sortComments(comments) {
  return [...comments].sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1));
}

/**
 * The comment list with one comment set: a new text replaces the comment on the same line, and an
 * empty text removes it.
 */
export function setComment(comments, { path, line, text }) {
  const rest = (comments ?? []).filter((entry) => !(entry.path === path && entry.line === line));
  const next = commentOf({ path, line, text });
  return sortComments(next ? [...rest, next] : rest).slice(0, MAX_COMMENTS);
}

/** The comments read from the browser store; an unreadable store reads as none. */
export function loadComments(key, storage = defaultStorage()) {
  if (!key || !storage) return [];
  try {
    const raw = JSON.parse(storage.getItem(key) ?? '[]');
    return sortComments((Array.isArray(raw) ? raw : []).map(commentOf).filter(Boolean)).slice(0, MAX_COMMENTS);
  } catch {
    return [];
  }
}

/** Keep the comments in the browser store; none removes the entry. */
export function saveComments(key, comments, storage = defaultStorage()) {
  if (!key || !storage) return;
  try {
    if (comments.length) storage.setItem(key, JSON.stringify(comments));
    else storage.removeItem(key);
  } catch {
    // a full or blocked store keeps the comments on the page only
  }
}

/** Forget the comments of one ticket and plan commit. */
export const clearComments = (key, storage = defaultStorage()) => saveComments(key, [], storage);

/**
 * Whether a reject's end clears the comments: only a reject that ended `done`. Cancelled, refused,
 * failed or unknown ends keep them, so the owner can try again.
 */
export const clearsComments = (rejectEnd) => rejectEnd?.state === 'done';

/**
 * The reject note with the comments quoted under the owner's own text. A block quoted earlier is
 * replaced, so pressing again never repeats it. Each comment reads `> path:line: text`, and a
 * comment of several lines continues with `> ` on each.
 */
export function quoteComments(note, comments) {
  const text = String(note ?? '');
  // Only a final block is replaced: the heading on a line of its own, then quoted lines to the end.
  const lines = text.split('\n');
  let at = lines.length;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i] === QUOTE_HEADING) { at = i; break; }
    if (!lines[i].startsWith('>')) break;
  }
  const own = lines.slice(0, at).join('\n').replace(/\s+$/, '');
  if (!comments?.length) return own;
  const quoted = sortComments(comments).map((comment) => {
    const [first, ...more] = comment.text.split('\n');
    return [`> ${commentRef(comment)}: ${first}`, ...more.map((line) => `> ${line}`)].join('\n');
  });
  return [own, own ? '' : null, QUOTE_HEADING, ...quoted].filter((line) => line !== null).join('\n');
}
