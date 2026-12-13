// The private planner state (console-product-workspace design §3): files under
// `<console_state_dir>/planner/`, which is the canonical checkout's private state, never Git.
// Every directory is 0700 and every file 0600 of this user, written under a random temporary
// name and renamed into place, never through a link. A file is read only through a descriptor
// opened without following a link, when it is a regular file of this user with no group or other
// access and at most MAX_FILE_BYTES; anything else is refused, never repaired. A directory on the
// way must be a real directory of this user (a link is refused); one with a looser mode is
// tightened to 0700 as the Console's other private directories are.
//
// The state carries a version: STATE_VERSION. A reader refuses a document whose `v` is newer,
// so an older Console fails closed on newer data instead of misreading it. The directory is
// bound to one project: `planner/project.json` records the id of the canonical root the first
// time, and a store opened for another root is refused, so state copied or moved between
// repositories never answers there.
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync, constants, fstatSync, futimesSync, linkSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { ensurePrivateDir } from '../secret.js';

export const STATE_VERSION = 1;
export const PLANNER_DIR = 'planner';
export const MAX_FILE_BYTES = 64 * 1024;
/** An opaque id: 16 random bytes as 32 lower-case hex characters. Nothing else names a file. */
export const OPAQUE_ID = /^[0-9a-f]{32}$/;
/** A lookup name: a SHA-256 in hex. */
export const LOOKUP = /^[0-9a-f]{64}$/;

/** Why the planner state cannot answer. `code` is the API error code; the message has no path. */
export class PlannerUnavailable extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** A fresh opaque id. */
export function newId() {
  return randomBytes(16).toString('hex');
}

/**
 * The id of a project: a SHA-256 over the real path of its canonical root, so two checkouts of
 * one machine never share planner state.
 * @param {string} root
 */
export function projectIdOf(root) {
  let real;
  try {
    real = realpathSync(root);
  } catch {
    throw new PlannerUnavailable('planner_unavailable', 'the project root cannot be resolved');
  }
  return createHash('sha256').update(`nogging-project\0${real}`).digest('hex').slice(0, 32);
}

/** The hex SHA-256 of a secret value under one project: the only form a key or a code is stored in. */
export function lookupOf(project, value) {
  return createHash('sha256').update(`${project}\0${value}`, 'utf8').digest('hex');
}

/**
 * Read one state document, or null when there is none. Throws PlannerUnavailable for an unsafe,
 * oversized, malformed or newer file.
 * @param {string} path
 */
export function readDoc(path) {
  let fd;
  try {
    // eslint-disable-next-line no-bitwise
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error.code === 'ELOOP') throw new PlannerUnavailable('state_unsafe', 'a planner state entry is a link');
    throw new PlannerUnavailable('planner_unavailable', 'the planner state cannot be read');
  }
  let text;
  try {
    // The checks run on the open file, so nothing can be swapped in between.
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new PlannerUnavailable('state_unsafe', 'a planner state entry is not a regular file');
    if ((stat.mode & 0o077) !== 0) throw new PlannerUnavailable('state_unsafe', 'a planner state file is readable by others');
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
      throw new PlannerUnavailable('state_unsafe', 'a planner state file belongs to another user');
    }
    if (stat.size > MAX_FILE_BYTES) throw new PlannerUnavailable('state_corrupt', 'a planner state file is too large');
    text = readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new PlannerUnavailable('state_corrupt', 'a planner state file is not JSON');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Number.isInteger(doc.v)) {
    throw new PlannerUnavailable('state_corrupt', 'a planner state file has no state version');
  }
  if (doc.v > STATE_VERSION) {
    throw new PlannerUnavailable('state_too_new', `the planner state is version ${doc.v}; this Console reads version ${STATE_VERSION}`);
  }
  if (doc.v < 1) throw new PlannerUnavailable('state_corrupt', 'a planner state file has no valid state version');
  return doc;
}

/**
 * Write one state document atomically: exclusive create under a random name, then rename.
 * @param {string} path
 * @param {object} doc without `v`; the current STATE_VERSION is added
 */
export function writeDoc(path, doc) {
  const text = JSON.stringify({ v: STATE_VERSION, ...doc });
  if (Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES) throw new PlannerUnavailable('too_large', 'the record is too large');
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  // eslint-disable-next-line no-bitwise
  const fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    try {
      writeSync(fd, text);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* already gone */ }
    throw error;
  }
}

/**
 * Write a document that must not exist yet (a lookup file, a lock): the whole text goes to a
 * random temporary name first and is then hard-linked under its name, which fails when the name
 * is taken. A failed write therefore leaves no file under the name, never a half-written one.
 * Returns false when the name is taken.
 */
export function createDoc(path, doc, { write = writeSync } = {}) {
  const text = JSON.stringify({ v: STATE_VERSION, ...doc });
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  // eslint-disable-next-line no-bitwise
  const fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    try {
      write(fd, text);
    } finally {
      closeSync(fd);
    }
    try {
      linkSync(temporary, path);
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    }
    return true;
  } finally {
    try { unlinkSync(temporary); } catch { /* already gone */ }
  }
}

export const LOCK_WAIT_MS = 2_000;
export const LOCK_STALE_MS = 30_000;

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Run `fn` while holding the lock file `lock` (design Decision 4). The lock is a whole document
 * (createDoc) naming its process. A lock whose process is gone, or older than `staleMs`, is stale;
 * its takeover is claimed in one atomic step, the exclusive create of `<lock>.taking` that only one
 * process can make, and the claimant removes the lock only when it is still the very file judged
 * stale.
 * The wait is bounded by `waitMs` and yields to the event loop between tries; past it the call
 * rejects with PlannerUnavailable code `busy`. `fn` may be async.
 * @template T
 * @param {string} lock
 * @param {() => T | Promise<T>} fn
 * @returns {T | Promise<T>} the uncontended result directly, or a promise when waiting is needed
 */
export function withFileLock(lock, fn, { waitMs = LOCK_WAIT_MS, staleMs = LOCK_STALE_MS } = {}) {
  const nonce = randomBytes(16).toString('hex');
  const release = () => {
    // Removed only while it is still ours: after a takeover the lock belongs to someone else.
    const current = lockIdentity(lock);
    if (current?.held?.nonce === nonce) removeDoc(lock);
  };
  const run = () => {
    let result;
    try { result = fn(); } catch (error) { release(); throw error; }
    if (result && typeof result.then === 'function') {
      let fd;
      let timer;
      try {
        fd = openSync(lock, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const held = fstatSync(fd);
        const current = lstatSync(lock);
        const document = JSON.parse(readFileSync(fd, 'utf8'));
        if (!held.isFile() || held.dev !== current.dev || held.ino !== current.ino || document.nonce !== nonce) {
          closeSync(fd);
          fd = undefined;
        } else {
          const refresh = () => {
            try {
              const pathStat = lstatSync(lock);
              if (pathStat.dev === held.dev && pathStat.ino === held.ino) {
                const at = new Date();
                futimesSync(fd, at, at);
              }
            } catch { /* release or takeover already replaced this lock */ }
          };
          timer = setInterval(refresh, Math.max(1, Math.floor(staleMs / 3)));
          timer.unref?.();
        }
      } catch {
        if (fd !== undefined) closeSync(fd);
        fd = undefined;
      }
      return Promise.resolve(result).finally(() => {
        if (timer) clearInterval(timer);
        if (fd !== undefined) closeSync(fd);
        release();
      });
    }
    release();
    return result;
  };
  const claim = () => createDoc(lock, { pid: process.pid, at: new Date().toISOString(), nonce });
  if (claim()) return run(); // The uncontended path never yields or waits.

  const until = Date.now() + waitMs;
  return (async () => {
    for (;;) {
    const judged = lockIdentity(lock);
    if (judged) {
      const { held } = judged;
      const age = Date.now() - judged.mtimeMs;
      const stale = age > staleMs || (held && Number.isInteger(held.pid) && !processAlive(held.pid));
      if (stale && takeOver(lock, judged, { staleMs })) continue;
    }
    if (Date.now() >= until) throw new PlannerUnavailable('busy', 'the planner state is being changed elsewhere; try again');
    await pause(5 + Math.floor(Math.random() * 15));
      if (claim()) return run();
    }
  })();
}

/** What identifies one lock file: its inode, its mtime and its content (with its nonce); null when gone. */
export function lockIdentity(lock) {
  let stat;
  try { stat = lstatSync(lock); } catch { return null; }
  let held = null;
  try { held = readDoc(lock); } catch { /* unreadable: judged by inode and mtime alone */ }
  return { ino: stat.ino, mtimeMs: stat.mtimeMs, held };
}

const sameLock = (a, b) => Boolean(a && b) && a.ino === b.ino && a.mtimeMs === b.mtimeMs
  && (a.held?.nonce ?? null) === (b.held?.nonce ?? null);

/**
 * Remove the stale lock `judged` (lockIdentity) when this process wins the claim; true when it did.
 * The lock is removed only when its inode, mtime and nonce are all still the ones judged stale, so a
 * newer lock that reuses the inode is never removed.
 */
export function takeOver(lock, judged, { staleMs = LOCK_STALE_MS } = {}) {
  const taking = `${lock}.taking`;
  if (!createDoc(taking, { pid: process.pid, at: new Date().toISOString() })) {
    // A claimant that died halfway leaves its claim behind; an old one is cleared.
    try { if (Date.now() - lstatSync(taking).mtimeMs > staleMs) removeDoc(taking); } catch { /* gone */ }
    return false;
  }
  try {
    return sameLock(lockIdentity(lock), judged) && removeDoc(lock);
  } finally {
    removeDoc(taking);
  }
}

/** Remove a file; true when this call removed it (of two racing removals only one wins). */
export function removeDoc(path) {
  try {
    unlinkSync(path);
    return true;
  } catch {
    return false;
  }
}

/** The names of a private directory, or [] when it does not exist yet. A link or a file there is refused. */
export function namesIn(dir) {
  let stat;
  try {
    stat = lstatSync(dir);
  } catch {
    return [];
  }
  if (!stat.isDirectory() || (typeof process.getuid === 'function' && stat.uid !== process.getuid())) {
    throw new PlannerUnavailable('state_unsafe', 'a planner state directory is not a private directory');
  }
  return readdirSync(dir);
}

/**
 * Open the planner state of one Console state directory for one project root.
 * @param {{stateDir: string, root: string}} options
 * @returns {{dir: string, project: string, path: (...parts: string[]) => string, ensure: (...parts: string[]) => string}}
 */
export function openPlannerState({ stateDir, root }) {
  if (typeof stateDir !== 'string' || !stateDir || typeof root !== 'string' || !root) {
    throw new PlannerUnavailable('planner_unavailable', 'this Console was started without its state directory');
  }
  const project = projectIdOf(root);
  const dir = join(stateDir, PLANNER_DIR);
  try {
    ensurePrivateDir(dir);
  } catch {
    throw new PlannerUnavailable('state_unsafe', 'the planner state directory is not a private directory');
  }
  const binding = join(dir, 'project.json');
  let bound = readDoc(binding);
  if (!bound) {
    createDoc(binding, { project });
    bound = readDoc(binding);
  }
  if (!bound || bound.project !== project) {
    throw new PlannerUnavailable('project_mismatch', 'this planner state belongs to another project');
  }
  // Every directory between the planner directory and an entry must be a real directory of this
  // user: a link anywhere on the way is refused, not followed. A missing one is fine (nothing is
  // there yet); ensure() creates it.
  const path = (...parts) => {
    let at = dir;
    for (const part of parts.slice(0, -1)) {
      at = join(at, part);
      let stat;
      try {
        stat = lstatSync(at);
      } catch {
        break;
      }
      if (!stat.isDirectory() || (typeof process.getuid === 'function' && stat.uid !== process.getuid())) {
        throw new PlannerUnavailable('state_unsafe', 'a planner state directory is not a private directory');
      }
    }
    return join(dir, ...parts);
  };
  const ensure = (...parts) => {
    let at = dir;
    for (const part of parts) {
      at = join(at, part);
      try {
        ensurePrivateDir(at);
      } catch {
        throw new PlannerUnavailable('state_unsafe', 'a planner state directory is not a private directory');
      }
    }
    return at;
  };
  return { dir, project, path, ensure };
}
