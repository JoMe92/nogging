// The one Bead id rule (architecture-improvements-53). An id starts with a
// letter or digit (never `-`, so it cannot become a nogg option), uses only
// letters, digits, `.`, `_` and `-`, and is at most 64 characters long. The
// server and the page share it; this module imports nothing.
export const BEAD_ID_SOURCE = '[A-Za-z0-9][A-Za-z0-9._-]{0,63}';
export const BEAD_ID = new RegExp('^' + BEAD_ID_SOURCE + '$');
