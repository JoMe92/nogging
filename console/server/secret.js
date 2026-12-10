// The Console secret (design Decision 4): 32 random bytes in `<console_state_dir>/secret`,
// created exclusively with mode 0600 in a 0700 directory. It signs every session cookie, so
// rotating it (`nogg console login --rotate`, an operator act) ends every session.
//
// The server and the `login --rotate` command are different processes, so the server never
// keeps the secret for good: createSecretSource() re-reads the file whenever its inode,
// size or time changes. A rotation replaces the file by rename, so a running server sees the
// new secret on the very next check, and every cookie signed under the old one is refused.
import { randomBytes } from 'node:crypto';
import {
  chmodSync, closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync,
} from 'node:fs';
import { join } from 'node:path';

export const SECRET_BYTES = 32;
export const SECRET_FILE = 'secret';

/** The secret file's path under the Console state directory. */
export function secretPath(stateDir) {
  return join(stateDir, SECRET_FILE);
}

/**
 * Create `dir` (and its parents) and make sure it is a real directory with mode 0700.
 * A symbolic link or a directory another user owns is refused, never followed or changed.
 * @param {string} dir
 */
export function ensurePrivateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory()) throw new Error(`${dir} is not a directory`);
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
    throw new Error(`${dir} belongs to another user`);
  }
  if ((stat.mode & 0o777) !== 0o700) chmodSync(dir, 0o700);
}

/**
 * The secret, created on first use. An existing file must be a regular file of this user
 * with no group or other access, holding exactly the secret; anything else is refused, so a
 * weakened file never signs a cookie.
 * @param {string} stateDir
 * @returns {Buffer}
 */
export function readOrCreateSecret(stateDir) {
  ensurePrivateDir(stateDir);
  const path = secretPath(stateDir);
  try {
    writeExclusive(path, randomBytes(SECRET_BYTES));
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return readSecret(path);
}

/**
 * Replace the secret with a fresh one. The new file is written exclusively under a random
 * name and renamed over the old one, so a reader sees either the old or the new secret,
 * never a partial one.
 * @param {string} stateDir
 * @returns {Buffer} the new secret
 */
export function rotateSecret(stateDir) {
  ensurePrivateDir(stateDir);
  const fresh = randomBytes(SECRET_BYTES);
  const temporary = join(stateDir, `.${SECRET_FILE}.${randomBytes(8).toString('hex')}.tmp`);
  writeExclusive(temporary, fresh);
  try {
    renameSync(temporary, secretPath(stateDir));
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* already gone */ }
    throw error;
  }
  return fresh;
}

/**
 * The current secret of a running server, re-read when the file changes. `current()` returns
 * null when the file is missing or unsafe: the caller then refuses every session.
 * @param {string} stateDir
 */
export function createSecretSource(stateDir) {
  const path = secretPath(stateDir);
  let seen = null;
  let secret = null;
  return {
    /** @returns {Buffer | null} */
    current() {
      let stat;
      try {
        stat = lstatSync(path);
      } catch {
        seen = null;
        secret = null;
        return null;
      }
      const key = `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.mode}`;
      if (key !== seen) {
        seen = key;
        try {
          secret = readSecret(path);
        } catch {
          secret = null;
        }
      }
      return secret;
    },
  };
}

function writeExclusive(path, bytes) {
  const fd = openSync(path, 'wx', 0o600);
  try {
    writeSync(fd, bytes);
  } finally {
    closeSync(fd);
  }
}

function readSecret(path) {
  const stat = lstatSync(path);
  if (!stat.isFile()) throw new Error(`${path} is not a regular file`);
  if ((stat.mode & 0o077) !== 0) throw new Error(`${path} is readable by others (mode ${(stat.mode & 0o777).toString(8)})`);
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
    throw new Error(`${path} belongs to another user`);
  }
  const bytes = readFileSync(path);
  if (bytes.length !== SECRET_BYTES) throw new Error(`${path} does not hold a ${SECRET_BYTES}-byte secret`);
  return bytes;
}
