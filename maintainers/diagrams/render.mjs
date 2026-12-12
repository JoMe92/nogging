// Renders each editable SVG in this folder to docs/brand/guide-<name>.png at 2x.
// Run it with the recipe in README.md; it needs Playwright's Chromium and the
// Poppins files already shipped in docs/assets/fonts. No network is used.
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const require = createRequire(process.env.PW_REQUIRE_FROM || '/deps/');
const { chromium } = require('playwright');
const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, '..', '..');
const scale = 2;
const names = ['quick-start', 'daily-workflow', 'communication-model', 'tool-map'];
const fontCss = [400, 500, 600, 700].map((w) => {
  const file = path.join(root, 'docs/assets/fonts', `poppins-latin-${w}-normal.woff2`);
  return `@font-face{font-family:Poppins;font-weight:${w};src:url(data:font/woff2;base64,${fs.readFileSync(file).toString('base64')}) format('woff2')}`;
}).join('');
const browser = await chromium.launch();
for (const name of names) {
  const svg = fs.readFileSync(path.join(here, `${name}.svg`), 'utf8');
  const [, w, h] = svg.match(/width="(\d+)" height="(\d+)"/).map(Number);
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html><style>${fontCss}</style><body style="margin:0">${svg}</body>`);
  await page.evaluate(() => document.fonts.ready);
  const out = path.join(root, 'docs/brand', `guide-${name}.png`);
  await page.screenshot({ path: out, clip: { x: 0, y: 0, width: w, height: h } });
  console.log(`${path.relative(root, out)} ${w * scale}x${h * scale} (displayed ${w}x${h})`);
  await ctx.close();
}
await browser.close();
