// The "New ticket" form of the Board (console-board-actions Decision 3), as a pure model: the
// fixed choices, the counters of what the form will send, the checks it makes before sending
// (the same limits as `nogg ticket create`, which stays the rule), the action's fields, and how
// its progress reads. No DOM here, so the node tests run it directly.
import { plainText } from './ticket-format.js';

export const TITLE_MAX_CHARS = 200;
export const DESCRIPTION_MAX_BYTES = 8 * 1024;
export const TYPES = Object.freeze(['feature', 'bug', 'task', 'chore', 'epic']);
export const PRIORITIES = Object.freeze([
  { value: 0, label: 'P0 (critical)' },
  { value: 1, label: 'P1 (high)' },
  { value: 2, label: 'P2 (medium)' },
  { value: 3, label: 'P3 (low)' },
  { value: 4, label: 'P4 (backlog)' },
]);
export const DEFAULTS = Object.freeze({ title: '', description: '', type: 'task', priority: 2 });

// eslint-disable-next-line no-control-regex
const TITLE_BAD = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/;
// eslint-disable-next-line no-control-regex
const DESCRIPTION_BAD = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]/;
/** Format characters (bidi overrides and isolates, zero-width marks, the byte-order mark). */
export const INVISIBLE = /\p{Cf}/u;

const bytes = (text) => new TextEncoder().encode(text).length;

/**
 * What the form will send and whether it may: the title's characters, the description's bytes,
 * one problem per field that breaks a limit, and `ready` when nothing does.
 * @param {{title?: string, description?: string, type?: string, priority?: number | string}} values
 */
export function formFacts(values) {
  const title = String(values?.title ?? '').trim();
  const titleChars = [...title].length;  // code points, as nogg counts them
  const description = String(values?.description ?? '');
  const type = String(values?.type ?? DEFAULTS.type);
  const priority = Number(values?.priority ?? DEFAULTS.priority);
  const problems = {};
  if (titleChars === 0) problems.title = 'A title is needed.';
  else if (/[\r\n]/.test(title)) problems.title = 'A title is one line.';
  else if (TITLE_BAD.test(title)) problems.title = 'A title holds no control character.';
  else if (INVISIBLE.test(title)) problems.title = 'A title holds no invisible formatting character.';
  else if (titleChars > TITLE_MAX_CHARS) problems.title = `A title is at most ${TITLE_MAX_CHARS} characters.`;
  const descriptionBytes = bytes(description);
  if (descriptionBytes > DESCRIPTION_MAX_BYTES) problems.description = 'A description is at most 8 KiB.';
  else if (DESCRIPTION_BAD.test(description)) problems.description = 'Only line breaks and tabs are allowed as control characters.';
  else if (INVISIBLE.test(description)) problems.description = 'A description holds no invisible formatting character.';
  if (!TYPES.includes(type)) problems.type = 'Pick a type.';
  if (!Number.isInteger(priority) || priority < 0 || priority > 4) problems.priority = 'Pick a priority.';
  return {
    titleCount: `${titleChars} / ${TITLE_MAX_CHARS} characters`,
    descriptionCount: `${descriptionBytes} / ${DESCRIPTION_MAX_BYTES} bytes`,
    problems,
    ready: Object.keys(problems).length === 0,
  };
}

/** The fields of the `ticket.create` action; nothing is sent unless formFacts() is ready. */
export function createFields(values) {
  const fields = {
    title: String(values.title).trim(),
    type: String(values.type ?? DEFAULTS.type),
    priority: Number(values.priority ?? DEFAULTS.priority),
  };
  const description = String(values.description ?? '');
  if (description.trim()) fields.description = description;
  return fields;
}

/**
 * The idempotency key of one form's create: the same key while the Product Owner retries the
 * same fields, so a retry after a lost answer finds the ticket already made instead of making a
 * second one; a new key once the fields change or a create succeeded.
 * @param {() => string} randomUUID
 */
export function createKeys(randomUUID) {
  let key = null;
  let sent = null;
  return {
    /** The key for these fields. */
    keyFor(fields) {
      const text = JSON.stringify(fields);
      if (key === null || sent !== text) {
        key = randomUUID().toLowerCase();
        sent = text;
      }
      return key;
    },
    /** Forget the key after a success: the next ticket is a new act. */
    done() {
      key = null;
      sent = null;
    },
  };
}

/** The id of the ticket a finished create names, or '' (the view then opens its detail). */
export function createdTicket(action) {
  const id = action?.state === 'done' ? action?.result?.ticket : null;
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(id) ? id : '';
}

/** The status line of a running or ended create. */
export function createProgress(action) {
  const a = action && typeof action === 'object' ? action : {};
  const message = typeof a.message === 'string' ? plainText(a.message, 500) : '';
  switch (a.state) {
    case 'running': return 'Creating the ticket…';
    case 'done': return message ? `Done: ${message}.` : 'Done.';
    case 'refused': return `Refused: ${message || a.code || 'nogg refused the ticket'}.`;
    case 'failed': return `Failed: ${message || a.code || 'the create failed'}.`;
    case 'error': return `Not sent: ${message || a.code || 'the Console refused the ticket'}.`;
    default: return '';
  }
}
