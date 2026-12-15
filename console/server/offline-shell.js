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
  return ['/', ...[...assets.keys()].filter(isShellFile).sort()];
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
