// The installable Console (console-agentic-ux Decision 9): which files the service worker may
// keep for offline use, and the stamp that writes that list and the build id into /sw.js at
// start. Only the static shell of the build that is running is ever named; an API path, the
// login and the worker itself never are, so no answer of the Console can sit in a cache.

/** The worker's file in the static map; served like any asset, never cached by itself. */
export const WORKER_PATH = '/sw.js';
/** Every cache the worker opens starts with this prefix; the build id follows it. */
export const CACHE_PREFIX = 'nogging-shell-';
const BUILD_MARK = '__NOGGING_BUILD__';
const SHELL_MARK = '"__NOGGING_SHELL__"';

/**
 * True for a URL the offline cache may hold: a shell file of the static map, never under
 * /api/, never the login and never the worker.
 * @param {string} url
 */
export function isShellFile(url) {
  if (typeof url !== 'string' || !url.startsWith('/')) return false;
  if (url === '/api' || url.startsWith('/api/')) return false;
  if (/login/i.test(url) || url === WORKER_PATH) return false;
  return true;
}

/**
 * The URLs the worker caches: `/` and every shell file of the map, in URL order.
 * @param {Map<string, unknown>} assets
 * @returns {string[]}
 */
export function shellList(assets) {
  const files = [...assets.keys()].filter(isShellFile).sort();
  // A stamped page loads its scripts and styles only under its build's prefix (see scopedPath), so
  // the offline shell keeps just those; without a build id the plain paths stay listed.
  if (typeof assets.buildId !== 'string') return ['/', ...files];
  const id = assets.buildId;
  return ['/', ...files.filter((url) => !isScoped(url)), ...files.filter(isScoped).map((url) => scopedPath(id, url))];
}

/** A script or style of the shell: these are the files a page loads under its build's prefix. */
const isScoped = (url) => /\.(?:js|css)$/.test(url) && url !== WORKER_PATH;
const SCOPED = /^\/b\/([0-9a-f]{12})(\/.+)$/;

/**
 * TASK-CERCHAT-002: the URL of a shell script or style of one build. A page stamped by build X
 * loads `/b/X/app.js`, a path no earlier worker ever listed, so an older installed worker passes it
 * to the network and can never answer it with its own build's cached file.
 */
export const scopedPath = (id, url) => `/b/${id}${url}`;

/**
 * The asset key a request path names, or null. `/` is the page; `/b/<id>/<file>` is a script or
 * style of the running build only: another build's prefix is not served, so builds never mix.
 * @param {string} pathname
 * @param {Map<string, unknown> & {buildId?: string}} assets
 */
export function assetPath(pathname, assets) {
  const scoped = SCOPED.exec(pathname);
  if (scoped) return scoped[1] === assets.buildId && isScoped(scoped[2]) && assets.has(scoped[2]) ? scoped[2] : null;
  const key = pathname === '/' ? '/index.html' : pathname;
  return assets.has(key) ? key : null;
}

/**
 * Point the page's own scripts and styles at the build's prefix.
 * @param {string} html
 * @param {string} id
 * @param {Map<string, unknown>} assets
 */
export function scopePage(html, id, assets) {
  return html.replace(/(<(?:script type="module" src|link rel="stylesheet" href)=")(\/[^"]+)"/g,
    (whole, head, url) => (isScoped(url) && assets.has(url) ? `${head}${scopedPath(id, url)}"` : whole));
}

/** The cache name of one build. */
export const cacheName = (id) => `${CACHE_PREFIX}${id}`;

/**
 * The caches a new build drops: every earlier shell cache; a cache that is not the Console's is
 * left alone.
 * @param {string[]} names
 * @param {string} id the running build
 */
export function staleCaches(names, id) {
  return names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== cacheName(id));
}

/**
 * Write the build id and the shell list into the worker of the map, in place. A map without a
 * worker is left as it is.
 * @param {Map<string, {body: Buffer, type: string}>} assets
 * @param {string} id
 */
export function stampWorker(assets, id) {
  const worker = assets.get(WORKER_PATH);
  if (!worker) return;
  const source = worker.body.toString('utf8');
  if (!source.includes(BUILD_MARK) || !source.includes(SHELL_MARK)) throw new Error('console/web/sw.js carries no build marks');
  const stamped = source.replace(BUILD_MARK, id).replace(SHELL_MARK, JSON.stringify(shellList(assets)).slice(1, -1));
  assets.set(WORKER_PATH, { ...worker, body: Buffer.from(stamped, 'utf8') });
}
