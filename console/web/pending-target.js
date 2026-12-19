// The address a notification tap meant to open on a cold start (console-chat-first-stage-2
// Decision 6). The service worker keeps `{target, at}` under one fixed key of its own cache before
// it opens a window; at boot this module takes that entry once and deletes it, whatever it holds.
// The page goes there only for one of the two allowed targets, within two minutes, and only when it
// was opened at the start address; any other value is dropped.

export const PENDING_CACHE = 'nogging-pending';
export const PENDING_KEY = '/__nogging-pending';
export const PENDING_MAX_MS = 2 * 60 * 1000;
export const PENDING_TARGETS = Object.freeze(['#/cockpit?card=newest', '#/chat']);

/** True when `hash` is the start address: no hash, `#` or `#/`. */
export function isStartAddress(hash) {
  return ['', '#', '#/'].includes(String(hash ?? ''));
}

/**
 * The target to route to, or null. Pure: `entry` is the parsed cache entry.
 * @param {unknown} entry @param {{nowMs: number, hash: string}} where
 */
export function allowedTarget(entry, { nowMs, hash }) {
  if (!entry || typeof entry !== 'object') return null;
  const { target, at } = /** @type {{target?: unknown, at?: unknown}} */ (entry);
  if (typeof target !== 'string' || !PENDING_TARGETS.includes(target)) return null;
  if (typeof at !== 'number' || !Number.isFinite(at)) return null;
  const age = nowMs - at;
  if (age < 0 || age >= PENDING_MAX_MS) return null;
  return isStartAddress(hash) ? target : null;
}

/**
 * Take the pending entry once: read it, delete it, and answer the allowed target or null. Any
 * failure (no Cache API, a broken entry) answers null.
 * @param {{caches?: CacheStorage | null, nowMs: number, hash: string}} env
 */
export async function takePendingTarget({ caches, nowMs, hash }) {
  if (!caches) return null;
  try {
    if (!(await caches.has(PENDING_CACHE))) return null;
    const cache = await caches.open(PENDING_CACHE);
    const hit = await cache.match(PENDING_KEY);
    await cache.delete(PENDING_KEY);
    if (!hit) return null;
    let entry = null;
    try { entry = await hit.json(); } catch { entry = null; }
    return allowedTarget(entry, { nowMs, hash });
  } catch {
    return null;
  }
}
