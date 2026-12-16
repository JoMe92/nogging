// The one hidden-character rule for owner-facing text (architecture-improvements-9, Decision 4),
// the same as scripts/lib/hidden_chars.py: every character of Unicode category Cc (control),
// Cf (format: bidi marks, zero-width marks, the soft hyphen, U+FEFF, the tag characters),
// Zl or Zp (line and paragraph separator). Each Console script keeps its own choices of
// whether a line feed or a tab survives, and whether a hidden character is removed or refuses
// the input. The `nogg` side cleans again: this is a first pass, not the bound.

const PATTERNS = new Map();

function pattern(keepNewline, keepTab, global) {
  const key = `${keepNewline ? 'n' : ''}${keepTab ? 't' : ''}${global ? 'g' : ''}`;
  if (!PATTERNS.has(key)) {
    const keep = `${keepNewline ? '\\n' : ''}${keepTab ? '\\t' : ''}`;
    const source = keep ? `(?![${keep}])[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]` : '[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]';
    PATTERNS.set(key, new RegExp(source, global ? 'gu' : 'u'));
  }
  return PATTERNS.get(key);
}

/**
 * The text with every hidden character removed (or `replace` in its place); a line feed or a
 * tab is kept only when asked; `separator`, when given, replaces a line or paragraph separator.
 * @param {string} text
 * @param {{ keepNewline?: boolean, keepTab?: boolean, replace?: string, separator?: string | null }} [options]
 */
export function cleanHidden(text, { keepNewline = false, keepTab = false, replace = '', separator = null } = {}) {
  const value = String(text ?? '');
  const swapped = separator === null ? value : value.replace(/[\p{Zl}\p{Zp}]/gu, separator);
  return swapped.replace(pattern(keepNewline, keepTab, true), replace);
}

/**
 * Whether the text holds a hidden character that is not kept: a refusing path's test.
 * @param {string} text
 * @param {{ keepNewline?: boolean, keepTab?: boolean }} [options]
 */
export function hasHidden(text, { keepNewline = false, keepTab = false } = {}) {
  return pattern(keepNewline, keepTab, false).test(String(text ?? ''));
}

const FORMAT = /\p{Cf}/u;
const FORMAT_ALL = /\p{Cf}/gu;

/**
 * Whether the text holds a format character (Cf: bidi marks, zero-width marks, U+FEFF, the tag
 * characters): for a refusing path that names it apart from a control character.
 * @param {string} text
 */
export function hasFormat(text) {
  return FORMAT.test(String(text ?? ''));
}

/**
 * Whether the text holds a hidden character other than a format character (a control
 * character, a line or paragraph separator) that is not kept.
 * @param {string} text
 * @param {{ keepNewline?: boolean, keepTab?: boolean }} [options]
 */
export function hasControl(text, options = {}) {
  return hasHidden(String(text ?? '').replace(FORMAT_ALL, ''), options);
}
