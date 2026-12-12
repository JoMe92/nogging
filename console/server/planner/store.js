// The private planner state (console-product-workspace design §3): files under
// `<console_state_dir>/planner/`, which is the canonical checkout's private state, never Git.
// Every directory is 0700 and every file 0600 of this user, written under a random temporary
// name and renamed into place, never through a link. A file is read only when it is a regular
// file of this user with no group or other access and at most MAX_FILE_BYTES; anything else is
// refused, never repaired.
//
// The state carries a version: STATE_VERSION. A reader refuses a document whose `v` is newer,
// so an older Console fails closed on newer data instead of misreading it. The directory is
// bound to one project: `planner/project.json` records the id of the canonical root the first
// time, and a store opened for another root is refused, so state copied or moved between
// repositories never answers there.
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync, constants, lstatSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeSync,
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
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new PlannerUnavailable('planner_unavailable', 'the planner state cannot be read');
  }
  if (!stat.isFile()) throw new PlannerUnavailable('state_unsafe', 'a planner state entry is not a regular file');
  if ((stat.mode & 0o077) !== 0) throw new PlannerUnavailable('state_unsafe', 'a planner state file is readable by others');
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
    throw new PlannerUnavailable('state_unsafe', 'a planner state file belongs to another user');
  }
  if (stat.size > MAX_FILE_BYTES) throw new PlannerUnavailable('state_corrupt', 'a planner state file is too large');
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, 'utf8'));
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
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(temporary, path);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* already gone */ }
    throw error;
  }
}

/**
 * Write a document that must not exist yet (a lookup file): exclusive create, never a link.
 * Returns false when the name is taken.
 */
export function createDoc(path, doc) {
  const text = JSON.stringify({ v: STATE_VERSION, ...doc });
  let fd;
  try {
    // eslint-disable-next-line no-bitwise
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
  return true;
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

/** The names of a private directory, or [] when it does not exist yet. */
export function namesIn(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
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
  const path = (...parts) => join(dir, ...parts);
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
