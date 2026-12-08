// The theme choice: System, Light or Dark, kept under `nogging-console-theme`. System leaves
// the root element bare so prefers-color-scheme decides; Light and Dark set data-theme, which
// css/tokens.css reads. Storage may be blocked, so every access is guarded.

export const THEME_KEY = 'nogging-console-theme';
export const THEMES = Object.freeze(['system', 'light', 'dark']);

/** The next choice in the System -> Light -> Dark cycle; anything unknown starts at System. */
export function nextTheme(choice) {
  const index = THEMES.indexOf(choice);
  return THEMES[(index + 1) % THEMES.length];
}

/** A stored value, read back as a known choice. */
export function knownTheme(value) {
  return THEMES.includes(value) ? value : 'system';
}

export function storedTheme() {
  try {
    return knownTheme(window.localStorage.getItem(THEME_KEY));
  } catch {
    return 'system';
  }
}

export function applyTheme(choice) {
  const root = document.documentElement;
  if (choice === 'light' || choice === 'dark') root.setAttribute('data-theme', choice);
  else root.removeAttribute('data-theme');
}

export function setTheme(choice) {
  const known = knownTheme(choice);
  applyTheme(known);
  try {
    if (known === 'system') window.localStorage.removeItem(THEME_KEY);
    else window.localStorage.setItem(THEME_KEY, known);
  } catch {
    // The choice still applies for this page.
  }
  return known;
}
