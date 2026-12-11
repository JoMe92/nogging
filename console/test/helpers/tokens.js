// Read css/tokens.css the way the design tests need it: one map of token -> value per theme,
// and the WCAG contrast of two colour tokens. Pure; nothing here runs a browser.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_DIR } from './root.js';

export const TOKENS_CSS = readFileSync(join(CONSOLE_DIR, 'web', 'css', 'tokens.css'), 'utf8');

/** The declarations of the block that starts at `opener`, as a Map. */
function blockAfter(css, opener) {
  const start = css.indexOf(opener);
  if (start < 0) throw new Error(`tokens.css has no block ${opener}`);
  const open = css.indexOf('{', start);
  let depth = 0;
  let end = open;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') depth -= 1;
    if (depth === 0) { end = i; break; }
  }
  const body = css.slice(open + 1, end);
  return new Map([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

/** The three blocks of tokens.css: light (`:root`), the dark system preference and the explicit dark choice. */
export function themeBlocks(css = TOKENS_CSS) {
  return {
    light: blockAfter(css, ':root {'),
    systemDark: blockAfter(css, ':root:not([data-theme="light"]) {'),
    dark: blockAfter(css, ':root[data-theme="dark"] {'),
  };
}

const luminance = (hex) => {
  const channel = (i) => {
    const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
};

/** WCAG contrast ratio of two `#RRGGBB` colours. */
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
