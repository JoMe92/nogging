// The browser shell, read once at start into a fixed map from URL path to bytes. A request
// can only ever name a key of this map, so no request path reaches the file system.
import { readdirSync, readFileSync, lstatSync } from 'node:fs';
import { join, extname } from 'node:path';

/** The file types the shell is made of; any other file under web/ is not served. */
export const TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
});

const MAX_FILES = 256;
const MAX_FILE_BYTES = 1024 * 1024;

/**
 * @param {string} webDir the absolute console/web directory
 * @returns {Map<string, {body: Buffer, type: string}>}
 */
export function loadAssets(webDir) {
  const assets = new Map();
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      const url = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(full, url);
        continue;
      }
      // A symbolic link is never followed: the shell is the directory as shipped.
      if (!entry.isFile() || lstatSync(full).isSymbolicLink()) continue;
      const type = TYPES[extname(entry.name).toLowerCase()];
      if (!type) continue;
      const body = readFileSync(full);
      if (body.length > MAX_FILE_BYTES) throw new Error(`console/web${url} is larger than ${MAX_FILE_BYTES} bytes`);
      assets.set(url, { body, type });
      if (assets.size > MAX_FILES) throw new Error(`console/web holds more than ${MAX_FILES} files`);
    }
  };
  walk(webDir, '');
  if (!assets.has('/index.html')) throw new Error('console/web/index.html is missing');
  return assets;
}
