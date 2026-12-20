// The one session name rule (architecture-improvements-52). A name starts with
// a letter or digit (never `-`, so it cannot become a nogg option), uses only
// letters, digits, `.`, `_` and `-`, and is at most 128 characters long. The
// server and the page share it; this module imports nothing.
export const SESSION_NAME_SOURCE = '[A-Za-z0-9][A-Za-z0-9._-]{0,127}';
export const SESSION_NAME = new RegExp('^' + SESSION_NAME_SOURCE + '$');
