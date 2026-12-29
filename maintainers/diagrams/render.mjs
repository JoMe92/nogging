// Renders each editable SVG in this folder to docs/brand/guide-<name>.png at 2x.
// Run it with the recipe in README.md; it needs Playwright's Chromium and the
// Poppins files already shipped in docs/assets/fonts. No network is used.
import { createRequire } from 'module';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import fs from 'fs';
import path from 'path';
const require = createRequire(process.env.PW_REQUIRE_FROM || '/deps/');
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const scale = 2;
const names = fs.readdirSync(here).filter(name => name.endsWith('.svg')).sort();
const inputs = [fileURLToPath(import.meta.url)];
const fontCss = [400, 500, 600, 700].map((w) => {
  const file = path.join(root, 'docs/assets/fonts', `poppins-latin-${w}-normal.woff2`);
  inputs.push(file);
  return `@font-face{font-family:Poppins;font-weight:${w};src:url(data:font/woff2;base64,${fs.readFileSync(file).toString('base64')}) format('woff2')}`;
}).join('');
const browser = await chromium.launch();
for (const file of names) {
  const name = path.basename(file, '.svg');
  const svg = fs.readFileSync(path.join(here, `${name}.svg`), 'utf8');
  const [, w, h] = svg.match(/width="(\d+)" height="(\d+)"/).map(Number);
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html><style>${fontCss}</style><body style="margin:0">${svg}</body>`);
  await page.evaluate(() => document.fonts.ready);
  // Check in the same browser and with the same fonts that produce the PNG.
  const overflow = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('rect')].map(r => r.getBBox());
    return [...document.querySelectorAll('text')].filter(t => {
      const {x, y, width, height} = t.getBBox();
      const bounds = boxes.filter(b => b.x <= x && b.y <= y &&
        b.x + b.width >= x && b.y + b.height >= y).at(-1);
      return !bounds || x + width > bounds.x + bounds.width || y + height > bounds.y + bounds.height;
    }).map(t => t.textContent);
  });
  if (overflow.length) throw new Error(`${name} overflows: ${overflow.join(' / ')}`);
  const out = path.join(root, 'docs/brand', `guide-${name}.png`);
  await page.screenshot({ path: out, clip: { x: 0, y: 0, width: w, height: h } });
  console.log(`${path.relative(root, out)} ${w * scale}x${h * scale} (displayed ${w}x${h})`);
  inputs.push(path.join(here, file), out);
  await ctx.close();
}
await browser.close();
// The offline site test can detect stale inputs without a browser or font rasterizer.
const hashes = Object.fromEntries(inputs.map(file => [
  path.relative(root, file), createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
]));
fs.writeFileSync(path.join(here, 'rendered.json'), JSON.stringify(hashes, null, 2) + '\n');
