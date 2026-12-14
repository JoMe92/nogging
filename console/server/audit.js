// The audit file of the gated Console acts (design Decision 12): every non-loopback bind,
// `service enable`, `service disable`, created login code and secret rotation appends one
// JSON line to `<console_state_dir>/audit.jsonl` (mode 0600, created exclusively, opened
// append-only and never followed through a link). A line names the time, the act, the caller
// class, the session name when there is one, and the address and port when there are any.
// It never holds a login code, a link or the secret: the fields are an allow-list, so there
// is no place for one. `service status` prints the last five lines.
import { closeSync, constants, fstatSync, openSync, readSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { ensurePrivateDir } from './secret.js';

export const AUDIT_FILE = 'audit.jsonl';
export const AUDIT_ACTS = Object.freeze(['bind', 'service-enable', 'service-disable', 'tailscale-serve-enable',
  'tailscale-serve-disable', 'login-code', 'rotate']);
const CLASSES = ['operator', 'orchestrator'];
/** The last lines read back are taken from at most this many trailing bytes. */
const TAIL_BYTES = 64 * 1024;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/g;

export class AuditRefused extends Error {}

/**
 * Append one line. Throws AuditRefused when the line cannot be written safely, so a caller
 * that records before it acts does not act unrecorded.
 * @param {string} stateDir
 * @param {{act: string, class: string, session?: string | null, address?: string | null, port?: number | null}} entry
 * @param {{now?: () => number}} [options]
 * @returns {object} the line as written
 */
export function appendAudit(stateDir, entry, { now = Date.now } = {}) {
  if (!AUDIT_ACTS.includes(entry.act)) throw new AuditRefused(`not an audited act: ${entry.act}`);
  if (!CLASSES.includes(entry.class)) throw new AuditRefused(`not a gated caller class: ${entry.class}`);
  const line = {
    at: new Date(now()).toISOString(),
    act: entry.act,
    class: entry.class,
    session: text(entry.session, 120),
    address: text(entry.address, 64),
    port: Number.isInteger(entry.port) && entry.port >= 0 && entry.port <= 65535 ? entry.port : null,
  };
  return appendAuditLine(stateDir, line);
}

/**
 * Append one already allow-listed line to the audit file with the care described above. Throws
 * AuditRefused when it cannot be written safely. Shared by the other Console audit writers.
 * @param {string} stateDir
 * @param {object} line
 * @returns {object} the line as written
 */
export function appendAuditLine(stateDir, line) {
  ensurePrivateDir(stateDir);
  const path = join(stateDir, AUDIT_FILE);
  // eslint-disable-next-line no-bitwise
  const append = constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW;
  let fd;
  try {
    // Created exclusively the first time; after that opened append-only, never through a link.
    try {
      // eslint-disable-next-line no-bitwise
      fd = openSync(path, append | constants.O_CREAT | constants.O_EXCL, 0o600);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      fd = openSync(path, append);
    }
  } catch (error) {
    throw new AuditRefused(`cannot open ${path}: ${error.code ?? error.message}`);
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new AuditRefused(`${path} is not a regular file`);
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw new AuditRefused(`${path} belongs to another user`);
    // eslint-disable-next-line no-bitwise
    if ((stat.mode & 0o077) !== 0) throw new AuditRefused(`${path} is readable or writable by others`);
    writeSync(fd, `${JSON.stringify(line)}\n`);
  } finally {
    closeSync(fd);
  }
  return line;
}

/**
 * The last `count` lines as readable text, newest last; [] when there is no audit file.
 * Every value is printed without control characters, whatever the file holds.
 * @param {string} stateDir
 * @param {number} [count]
 * @returns {string[]}
 */
export function auditTail(stateDir, count = 5) {
  const path = join(stateDir, AUDIT_FILE);
  let fd;
  try {
    // Never through a link, never blocking on a FIFO; only the trailing bytes are read.
    // eslint-disable-next-line no-bitwise
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    return [`cannot read ${path}: ${error.code ?? error.message}`];
  }
  let text;
  let cut;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return [`${path} is not a regular file`];
    const length = Math.min(stat.size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const got = readSync(fd, buffer, read, length - read, stat.size - length + read);
      if (got === 0) break;
      read += got;
    }
    text = buffer.subarray(0, read).toString('utf8');
    cut = stat.size > TAIL_BYTES;
  } finally {
    closeSync(fd);
  }
  const lines = text.split('\n').filter(Boolean);
  if (cut) lines.shift(); // the first one may be cut
  return lines.slice(-count).map(describe);
}

function describe(raw) {
  let line;
  try {
    line = JSON.parse(raw);
  } catch {
    return '(an unreadable line)';
  }
  if (!line || typeof line !== 'object') return '(an unreadable line)';
  const parts = [clean(line.at), clean(line.act), `class ${clean(line.class)}`];
  if (line.session) parts.push(`session ${clean(line.session)}`);
  if (line.address) parts.push(`address ${clean(line.address)}`);
  if (Number.isInteger(line.port)) parts.push(`port ${line.port}`);
  return parts.join(' ');
}

function text(value, limit) {
  return typeof value === 'string' && value ? clean(value).slice(0, limit) : null;
}

function clean(value) {
  return String(value ?? '?').replace(CONTROL, ' ').slice(0, 200);
}
