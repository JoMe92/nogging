// One-time login codes (design Decision 4). The `login` command writes the hash of a fresh
// code into `<console_state_dir>/login-codes/` (exclusive create, mode 0600); the server
// consumes and deletes it on redemption. There is no control socket: the file is the only
// channel from the operator's terminal to the server, and the plain code exists only in the
// link printed to that terminal.
//
// A code is single use and valid for 10 minutes, or 5 when the Orchestration Agent created it
// (design Decision 12). Its file is named by the SHA-256 of the code, so a redemption looks
// up exactly one name and never lists or parses foreign input into a path. The file holds the
// time the code expires and the caller class that created it. Creating an `orchestrator` code
// first deletes every earlier unredeemed `orchestrator` code, so at most one orchestrator link
// is redeemable; the server ignores the class when it redeems.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, lstatSync, openSync, readdirSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { ensurePrivateDir } from './secret.js';

export const CODES_DIR = 'login-codes';
export const CODE_TTL_MS = 10 * 60 * 1000;
export const ORCHESTRATOR_CODE_TTL_MS = 5 * 60 * 1000;
const CREATORS = ['operator', 'orchestrator'];

/** How long a code of the caller class `creator` stays valid, in milliseconds. */
export function codeTtl(creator) {
  return creator === 'orchestrator' ? ORCHESTRATOR_CODE_TTL_MS : CODE_TTL_MS;
}
const CODE_BYTES = 32;
/** A code as createLoginCode() makes it: 32 bytes in unpadded base64url. */
const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;

/** The hex SHA-256 of a code: the only form a code is stored in. */
export function hashCode(code) {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

/** True for a string shaped like a login code; nothing else reaches the file system. */
export function isCodeShaped(code) {
  return typeof code === 'string' && CODE_PATTERN.test(code);
}

/**
 * Create a fresh code, store its hash, and return the plain code for the link. Expired code
 * files left behind are removed on the way; for the `orchestrator` creator, so is every
 * earlier code of that class.
 * @param {string} stateDir
 * @param {{now?: () => number, creator?: 'operator' | 'orchestrator'}} [options]
 * @returns {{code: string, expiresAt: number, ttlMs: number}}
 */
export function createLoginCode(stateDir, { now = Date.now, creator = 'operator' } = {}) {
  if (!CREATORS.includes(creator)) throw new Error(`no login code for the caller class ${creator}`);
  const dir = join(stateDir, CODES_DIR);
  ensurePrivateDir(dir);
  const time = now();
  prune(dir, time);
  const code = randomBytes(CODE_BYTES).toString('base64url');
  const ttlMs = codeTtl(creator);
  const expiresAt = time + ttlMs;
  const fd = openSync(join(dir, hashCode(code)), 'wx', 0o600);
  try {
    writeSync(fd, JSON.stringify({ expires_at: expiresAt, creator }));
  } finally {
    closeSync(fd);
  }
  if (creator === 'orchestrator') supersede(dir, hashCode(code));
  return { code, expiresAt, ttlMs };
}

/**
 * Redeem a code: true once, for an issued and unexpired code. The code file is deleted
 * before its expiry is judged, so an expired code is gone too, and of two concurrent
 * redemptions only the one whose unlink succeeds wins.
 * @param {string} stateDir
 * @param {unknown} code
 * @param {{now?: () => number}} [options]
 * @returns {boolean}
 */
export function redeemLoginCode(stateDir, code, { now = Date.now } = {}) {
  if (!isCodeShaped(code)) return false;
  const path = join(stateDir, CODES_DIR, hashCode(/** @type {string} */ (code)));
  let text;
  try {
    const stat = lstatSync(path);
    if (!stat.isFile()) return false;
    text = readFileSync(path, 'utf8');
    unlinkSync(path);
  } catch {
    return false; // never issued, or already used
  }
  const expiresAt = expiryOf(text);
  return expiresAt !== null && now() < expiresAt;
}

function expiryOf(text) {
  try {
    const value = JSON.parse(text)?.expires_at;
    return Number.isSafeInteger(value) ? value : null;
  } catch {
    return null;
  }
}

function creatorOf(text) {
  try {
    return JSON.parse(text)?.creator ?? null;
  } catch {
    return null;
  }
}

/**
 * After a new orchestrator code is written, remove every other orchestrator code. Running after
 * the create, two concurrent calls can at worst leave none redeemable, never two. A code that
 * cannot be removed fails the creation, and the new code is removed too.
 */
function supersede(dir, keep) {
  for (const name of readdirSync(dir)) {
    if (!HASH_PATTERN.test(name) || name === keep) continue;
    const path = join(dir, name);
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue; // redeemed or removed meanwhile
      text = null;
    }
    if (text !== null && creatorOf(text) !== 'orchestrator') continue;
    try {
      unlinkSync(path);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      try { unlinkSync(join(dir, keep)); } catch { /* gone already */ }
      throw new Error(`cannot remove an earlier orchestrator login code: ${error.code ?? error.message}`);
    }
  }
}

/** Remove expired code files. */
function prune(dir, time) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!HASH_PATTERN.test(name)) continue;
    const path = join(dir, name);
    try {
      const text = readFileSync(path, 'utf8');
      const expiresAt = expiryOf(text);
      if (expiresAt === null || expiresAt <= time) unlinkSync(path);
    } catch {
      // raced with a redemption, or unreadable: leave it
    }
  }
}

/**
 * A failure limiter for the login route: after `max` failed attempts from one address, or
 * `globalMax` from all addresses together, inside `windowMs`, further attempts are refused
 * without looking at the code until the window has moved on.
 * @param {{max?: number, globalMax?: number, windowMs?: number, now?: () => number}} [options]
 */
export function createFailureLimiter({ max = 5, globalMax = 20, windowMs = 60_000, now = Date.now } = {}) {
  /** @type {Map<string, number[]>} */
  const failures = new Map();
  const ALL = '\0all';
  const recent = (key, time) => {
    const kept = (failures.get(key) ?? []).filter((at) => time - at < windowMs);
    if (kept.length) failures.set(key, kept);
    else failures.delete(key);
    return kept;
  };
  return {
    /**
     * Milliseconds until `key` may try again, or 0 when it may try now.
     * @param {string} key
     */
    retryAfter(key) {
      const time = now();
      let wait = 0;
      for (const [name, limit] of [[key, max], [ALL, globalMax]]) {
        const kept = recent(name, time);
        if (kept.length >= limit) wait = Math.max(wait, kept[kept.length - limit] + windowMs - time);
      }
      return wait;
    },
    /** @param {string} key */
    fail(key) {
      const time = now();
      for (const name of [key, ALL]) failures.set(name, [...recent(name, time), time]);
    },
  };
}
