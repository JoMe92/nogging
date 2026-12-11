// Single-use grants (console-tickets design Decision 5). Just before the Console runs
// `nogg ticket <verb> --grant <id>`, it writes `<console_state_dir>/grants/<id>.json`: the id is
// 32 lower-case hex characters from 16 random bytes, the file is created exclusively with mode
// 0600 (never through a link) in a 0700 directory, and it holds the action, the ticket, the plan
// commit of a release, the creation and expiry times (120 s), the action id and the session
// hash. Since console-board-actions Decision 2 it also holds the act's own fields (`params`,
// the text of a create), so text never appears in an argument vector; `ticket` is null for an
// act that makes a new ticket, and a grant holds at most 32 KiB. `nogg` claims the file by an atomic rename, checks every field and deletes it, so a grant
// works once. The Console removes its own grant after the call and sweeps expired ones when it
// starts and every ten minutes.
import { randomBytes } from 'node:crypto';
import { closeSync, constants, lstatSync, openSync, readFileSync, readdirSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { ensurePrivateDir } from './secret.js';

export const GRANTS_DIR = 'grants';
export const GRANT_TTL_MS = 120_000;
export const SWEEP_INTERVAL_MS = 10 * 60_000;
export const GRANT_MAX_BYTES = 32 * 1024;
const GRANT_NAME = /^([0-9a-f]{32})\.json$/;

/** The grant directory under the Console state directory. */
export function grantsDir(stateDir) {
  return join(stateDir, GRANTS_DIR);
}

/**
 * Write one grant and return its id.
 * @param {string} stateDir
 * @param {{action: string, ticket: string | null, planCommit?: string | null, params?: object | null,
 *          actionId: string, sessionHash: string}} grant
 * @param {{now?: () => number}} [options]
 */
export function writeGrant(stateDir, { action, ticket, planCommit = null, params = null, actionId, sessionHash },
  { now = Date.now } = {}) {
  const created = now();
  const doc = {
    action,
    ticket: ticket ?? null,
    ...(planCommit ? { plan_commit: planCommit } : {}),
    ...(params && Object.keys(params).length ? { params } : {}),
    created_at: new Date(created).toISOString(),
    expires_at: new Date(created + GRANT_TTL_MS).toISOString(),
    action_id: actionId,
    session_hash: sessionHash,
  };
  const text = JSON.stringify(doc);
  if (Buffer.byteLength(text, 'utf8') > GRANT_MAX_BYTES) throw new Error('a grant holds at most 32 KiB');
  const dir = grantsDir(stateDir);
  ensurePrivateDir(dir);
  const id = randomBytes(16).toString('hex');
  // eslint-disable-next-line no-bitwise
  const fd = openSync(join(dir, `${id}.json`), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
  return id;
}

/** Remove one grant if it is still there (nogg deletes a grant it claimed). */
export function removeGrant(stateDir, id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return;
  try {
    unlinkSync(join(grantsDir(stateDir), `${id}.json`));
  } catch {
    // already claimed or swept
  }
}

/**
 * Remove every grant that has expired, and anything in the directory that is not a grant this
 * Console could have written (a link, a malformed file, a claimed leftover past its time).
 * @param {string} stateDir
 * @param {{now?: () => number}} [options]
 * @returns {number} how many entries were removed
 */
export function sweepGrants(stateDir, { now = Date.now } = {}) {
  const dir = grantsDir(stateDir);
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return 0;
  }
  let removed = 0;
  const nowMs = now();
  for (const name of names) {
    const path = join(dir, name);
    let stale = true;
    try {
      const stat = lstatSync(path);
      if (stat.isFile() && GRANT_NAME.test(name)) {
        const doc = JSON.parse(readFileSync(path, 'utf8'));
        const expires = Date.parse(doc?.expires_at);
        stale = !Number.isFinite(expires) || expires <= nowMs;
      } else if (stat.isFile()) {
        stale = nowMs - stat.mtimeMs > GRANT_TTL_MS;
      }
    } catch {
      stale = true;
    }
    if (!stale) continue;
    try {
      unlinkSync(path);
      removed += 1;
    } catch {
      // a directory or a file another process removed first
    }
  }
  return removed;
}
