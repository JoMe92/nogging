// The push sender of console-agentic-ux Decision 10: the one Console module that opens an outbound
// connection. It sends an empty Web Push message (no payload, so nothing to encrypt and nothing
// for the push service to read) with a TTL, the VAPID authorisation and a timeout, and only to an
// `https` endpoint of a known browser push service, so a crafted subscription cannot make the host
// call an address of an attacker's choosing.
//
// The VAPID key pair is generated on the host at the first start with notifications on and kept in
// `<console state>/notifications/vapid.json`, mode 0600 in a 0700 directory. Only the public key
// ever leaves this module; the private key is used to sign and is never returned or logged.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, writeSync } from 'node:fs';
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';
import { ensurePrivateDir } from '../secret.js';

/** The hosts of the known browser push services: exact names and name suffixes. */
export const PUSH_HOSTS = Object.freeze(['fcm.googleapis.com', 'updates.push.services.mozilla.com']);
export const PUSH_HOST_SUFFIXES = Object.freeze(['.push.apple.com', '.notify.windows.com']);
export const ENDPOINT_MAX = 1024;
/** How long a push service keeps an undelivered message, in seconds. */
export const PUSH_TTL_S = 60 * 60;
export const PUSH_TIMEOUT_MS = 10_000;
/** The JWT `sub`: a contact address for the push service, as RFC 8292 asks; it names no person. */
export const VAPID_SUBJECT = 'https://github.com/JoMe92/nogging';
const VAPID_FILE = 'vapid.json';
export const CONTACT_MAX = 256;
const CONTACT_HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;
/** Anything but printable ASCII without space, and a backslash (architecture-improvements-17 Decision 3). */
const CONTACT_BAD_CHAR = /[^\x21-\x7e]|\\/;
const CONTACT_LOCAL = /^[A-Za-z0-9._+-]{1,64}$/;

/**
 * The push contact (RFC 8292 `sub`) when `value` passes the rule `nogg api version` applies
 * (scripts/lib/console_api.py `valid_contact`, architecture-improvements-16 Decision 3), else null.
 */
export function validContact(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > CONTACT_MAX || CONTACT_BAD_CHAR.test(value)) return null;
  if (value.startsWith('mailto:')) {
    const rest = value.slice('mailto:'.length);
    const at = rest.indexOf('@');
    if (at < 1) return null;
    const local = rest.slice(0, at);
    return !CONTACT_LOCAL.test(local) || !CONTACT_HOST.test(rest.slice(at + 1)) ? null : value;
  }
  if (value.startsWith('https://')) {
    if (value.includes('@')) return null;
    const authority = value.slice('https://'.length).split('/', 1)[0];
    const colon = authority.indexOf(':');
    const host = colon < 0 ? authority : authority.slice(0, colon);
    if (!CONTACT_HOST.test(host)) return null;
    if (colon >= 0) {
      const port = authority.slice(colon + 1);
      if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return null;
    }
    return value;
  }
  return null;
}

const HOST_NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** The endpoint in its normal form when it may be called, else null. */
export function allowedEndpoint(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > ENDPOINT_MAX) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port !== '' || url.hash) return null;
  const host = url.hostname.toLowerCase();
  if (!HOST_NAME.test(host)) return null;
  const known = PUSH_HOSTS.includes(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
  return known ? url.href : null;
}

const b64url = (buffer) => Buffer.from(buffer).toString('base64url');

/**
 * The host's VAPID key pair: read, or generated once and stored 0600. A key file that is not a
 * private regular file of this user is refused, never used or rewritten.
 * @param {string} stateDir
 * @param {string|null} [contact] `console.notifications_contact`, used only when `validContact` accepts it; else the project URL
 * @returns {{publicKey: string, authorization: (endpoint: string, nowMs: number) => string}}
 */
export function loadVapid(stateDir, contact = null) {
  const subject = validContact(contact) ?? VAPID_SUBJECT;
  const dir = join(stateDir, 'notifications');
  ensurePrivateDir(dir);
  const path = join(dir, VAPID_FILE);
  let jwk = readKey(path);
  if (!jwk) {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const made = privateKey.export({ format: 'jwk' });
    let fd;
    try {
      // eslint-disable-next-line no-bitwise
      fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      writeSync(fd, JSON.stringify({ kty: made.kty, crv: made.crv, x: made.x, y: made.y, d: made.d }));
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    jwk = readKey(path); // another Console process may have written it first
  }
  if (!jwk) throw new Error('the VAPID key could not be stored');
  const key = createPrivateKey({ key: jwk, format: 'jwk' });
  const publicKey = b64url(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
  return {
    publicKey,
    authorization(endpoint, nowMs) {
      const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
      const claims = b64url(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 60 * 60, sub: subject }));
      const signature = sign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
      return `vapid t=${header}.${claims}.${b64url(signature)}, k=${publicKey}`;
    },
  };
}

function readKey(path) {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return null;
  }
  // eslint-disable-next-line no-bitwise
  if (!stat.isFile() || (stat.mode & 0o077) !== 0 || (typeof process.getuid === 'function' && stat.uid !== process.getuid())) {
    throw new Error('the VAPID key file is not a private file of this user');
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isFile()) throw new Error('the VAPID key file is not a regular file');
    const jwk = JSON.parse(readFileSync(fd, 'utf8'));
    if (jwk?.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.d !== 'string') throw new Error('the VAPID key file holds no P-256 key');
    return jwk;
  } finally {
    closeSync(fd);
  }
}

/**
 * The headers of one empty push message.
 * @param {string} endpoint an allowed endpoint
 * @param {ReturnType<typeof loadVapid>} vapid
 */
export function pushHeaders(endpoint, vapid, nowMs) {
  return { TTL: String(PUSH_TTL_S), 'Content-Length': '0', Urgency: 'normal', Authorization: vapid.authorization(endpoint, nowMs) };
}

/**
 * Send one empty push. Resolves `{status}` with the service's answer or `{status: null}` on a
 * refusal, a network failure or the timeout; it never throws and never follows a redirect.
 * @param {{request?: typeof httpsRequest, timeoutMs?: number, now?: () => number}} [options]
 */
export function sendPush(endpoint, vapid, { request = httpsRequest, timeoutMs = PUSH_TIMEOUT_MS, now = Date.now } = {}) {
  const target = allowedEndpoint(endpoint);
  if (!target) return Promise.resolve({ status: null });
  return new Promise((resolve) => {
    let done = false;
    const finish = (status) => {
      if (!done) {
        done = true;
        resolve({ status });
      }
    };
    let req;
    try {
      req = request(target, { method: 'POST', headers: pushHeaders(target, vapid, now()), timeout: timeoutMs }, (res) => {
        res.resume();
        finish(res.statusCode ?? null);
      });
    } catch {
      finish(null);
      return;
    }
    req.on('timeout', () => {
      req.destroy();
      finish(null);
    });
    req.on('error', () => finish(null));
    req.end();
  });
}
