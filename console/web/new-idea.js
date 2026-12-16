// The "Neue Idee" form of Ideen (TASK-CAX-002, console-agentic-ux Decision 3), as pure rules: how
// a prefill link is cleaned, the draft title an idea gives, the request id that makes a repeated
// press reuse one draft, and the hand-overs to the draft's composer and to the Board's New ticket
// form. No DOM here, so the node tests run it directly.
//
// Security: a prefill (`#/planner/new?q=`) only fills the field. Nothing in this module creates a
// draft, a ticket or a chat turn; each needs the owner's press, and the ticket its confirmation.

/** The longest prefill, in characters (code points), after cleaning. */
export const PREFILL_MAX = 2000;
/** A draft title is at most 120 characters (the draft route's limit). */
export const IDEA_TITLE_MAX = 120;
/** A ticket title is at most 200 characters (ticket-create.js keeps the rule). */
const TICKET_TITLE_MAX = 200;

/** Control (`\p{Cc}`) and format (`\p{Cf}`) characters; a line feed is kept as a line break. */
const STRIPPED = /(?!\n)[\p{Cc}\p{Cf}\u2028\u2029]/gu;

/**
 * The text a prefill puts into the field: the already decoded `q` (the router decodes it once),
 * with line breaks normalised, every other control and format character removed, cut to
 * PREFILL_MAX characters. The result is only ever set as a field's value, never as markup.
 * @param {unknown} raw
 */
export function cleanPrefill(raw) {
  if (typeof raw !== 'string') return '';
  const text = raw.replace(/\r\n?/g, '\n').replace(STRIPPED, '');
  return [...text].slice(0, PREFILL_MAX).join('');
}

/** The first non-empty line of an idea, cut to `max` characters. */
function firstLine(idea, max) {
  const line = String(idea ?? '').split('\n').map((part) => part.trim()).find(Boolean) ?? '';
  return [...line.replace(STRIPPED, '')].slice(0, max).join('').trim();
}

/** The title of the draft an idea becomes: its first line, at most 120 characters. */
export function ideaTitle(idea) {
  return firstLine(idea, IDEA_TITLE_MAX);
}

/** The New ticket form's fields for an idea: the first line as title, the whole idea as description. */
export function ticketPrefill(idea) {
  const text = String(idea ?? '').trim();
  return { title: firstLine(text, TICKET_TITLE_MAX), description: text };
}

/**
 * The request id of "Mit dem Planer ausarbeiten": the same id while the idea is unchanged, so a
 * repeated press (or a retry after a lost answer) gets the draft made by the first one back from
 * the draft route instead of a second draft; a new id once the text changes.
 * @param {() => string} randomUUID
 */
export function ideaRequests(randomUUID) {
  let id = null;
  let sent = null;
  return {
    idFor(idea) {
      const text = String(idea ?? '').trim();
      if (id === null || sent !== text) {
        id = randomUUID().toLowerCase();
        sent = text;
      }
      return id;
    },
  };
}

/** The sessionStorage key under which the Board finds an idea to open its New ticket form with. */
export const TICKET_HANDOFF_KEY = 'nogg-new-ticket-idea';

/** Leave an idea for the Board's New ticket form; false when the browser keeps no storage. */
export function leaveForTicket(storage, idea) {
  try {
    storage.setItem(TICKET_HANDOFF_KEY, JSON.stringify(ticketPrefill(idea)));
    return true;
  } catch {
    return false;
  }
}

/** Take (read once and remove) an idea left for the New ticket form, or null. */
export function takeForTicket(storage) {
  try {
    const raw = storage?.getItem(TICKET_HANDOFF_KEY);
    storage?.removeItem(TICKET_HANDOFF_KEY);
    const value = raw ? JSON.parse(raw) : null;
    if (!value || typeof value.title !== 'string' || typeof value.description !== 'string') return null;
    return { title: value.title, description: value.description };
  } catch {
    return null;
  }
}
