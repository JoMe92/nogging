// Planner owners and their paired devices (console-product-workspace design §3). A Console login
// says only that someone opened a login link; it does not say who. Private planning drafts
// therefore belong to an owner, and a browser acts as that owner only with an owner key:
//
// - Enrolment is an explicit act of a logged-in browser. It makes a new owner with an empty
//   history and one device; it never adopts an existing owner or history.
// - A device key is 32 random bytes, sent to the browser once in an HttpOnly cookie. The host
//   keeps only `devices/<lookup>.json`, named by the SHA-256 of the project id and the key, so a
//   key looks up exactly one name and a key of another project matches nothing here.
// - Another device joins only through a pairing code: made by an enrolled device, single use,
//   valid PAIR_TTL_MS, stored as a lookup name too, and consumed before its expiry is judged.
//   A new code supersedes the owner's earlier unredeemed codes.
// - A device is revoked by an enrolled device of the same owner: its lookup file is removed and
//   its entry marked, so the key stops working at once and is never accepted again.
//
// An owner record changes only under `owners/<owner>.lock` (store.js withFileLock), so two
// Console processes sharing one state folder lose no device entry. An owner with no active
// device and no draft, untouched for OWNER_GRACE_MS, is removed when enrolment would otherwise be
// refused at MAX_OWNER_DIRS; an owner that holds a draft is always kept.
//
// `planner/audit.jsonl` records each act with an allow-list of fields: the act, the time and
// short owner and device ids. It never holds a key, a code, a label or a draft title.
import { closeSync, rmSync, constants, fstatSync, openSync, writeSync } from 'node:fs';
import { randomBytes, randomInt } from 'node:crypto';
import {
  LOOKUP, OPAQUE_ID, PlannerUnavailable, createDoc, withFileLock, namesIn, newId, readDoc, removeDoc, writeDoc, lookupOf,
} from './store.js';

export const PAIR_TTL_MS = 5 * 60_000;
export const MAX_OWNERS = 16;
/** Owner directories kept at most, active or not: enrolment reads each one to count the active. */
export const MAX_OWNER_DIRS = 256;
/** How long an owner with no active device and no draft is kept before it may be pruned. */
export const OWNER_GRACE_MS = 24 * 60 * 60_000;
export const MAX_ACTIVE_DEVICES = 8;
export const MAX_DEVICE_ENTRIES = 32;
export const MAX_PENDING_CODES = 64;
export const LABEL_MAX = 60;
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** Crockford base32: no I, L, O or U, so a code read from one screen is typed without doubt. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 10;
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
export const AUDIT_ACTS = Object.freeze(['enrol', 'pair-code', 'pair', 'pair-refused', 'revoke']);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/g;

/** A refusal the route answers with `status` and `code`; the message never echoes a secret. */
export class OwnerRefused extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** A device label: printable, trimmed, at most LABEL_MAX characters, or the fallback. */
export function cleanLabel(value, fallback = 'Device') {
  if (typeof value !== 'string') return fallback;
  const text = value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX);
  return text || fallback;
}

/** A typed pairing code in its stored form: upper case without spaces or hyphens, or null. */
export function normalizeCode(value) {
  if (typeof value !== 'string' || value.length > 32) return null;
  const code = value.replace(/[\s-]/g, '').toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}

/** A code for a screen: two groups of five. */
export function displayCode(code) {
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

function freshCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/**
 * The owners and devices of one opened planner state.
 * @param {ReturnType<typeof import('./store.js').openPlannerState>} state
 * @param {{now?: () => number}} [options]
 */
export function createOwners(state, { now = Date.now, lockWaitMs } = {}) {
  const { project } = state;
  const iso = () => new Date(now()).toISOString();
  const ownerPath = (owner) => state.path('owners', owner, 'owner.json');

  function readOwner(owner) {
    if (!OPAQUE_ID.test(owner)) return null;
    const doc = readDoc(ownerPath(owner));
    if (!doc || doc.owner !== owner || doc.project !== project || !Array.isArray(doc.devices)) return null;
    return doc;
  }

  /** Run `fn(record)` on the owner's current record under its lock; null record when it is gone. */
  function locked(owner, fn) {
    return Promise.resolve(withFileLock(state.path('owners', `${owner}.lock`), () => fn(readOwner(owner)), lockWaitMs ? { waitMs: lockWaitMs } : {})).catch((error) => {
      if (error instanceof PlannerUnavailable && error.code === 'busy') {
        throw new OwnerRefused(409, 'busy', 'this owner is being changed on another device; try again');
      }
      throw error;
    });
  }

  function addDevice(record, label, pairedBy) {
    const key = randomBytes(32).toString('base64url');
    const lookup = lookupOf(project, key);
    const device = newId();
    state.ensure('devices');
    if (!createDoc(state.path('devices', `${lookup}.json`), { owner: record.owner, device, project })) {
      throw new PlannerUnavailable('planner_unavailable', 'a device key could not be stored');
    }
    record.devices.push({ id: device, label, lookup, created_at: iso(), paired_by: pairedBy, revoked_at: null });
    // Keep the list bounded: the oldest revoked entries go first.
    while (record.devices.length > MAX_DEVICE_ENTRIES) {
      const at = record.devices.findIndex((d) => d.revoked_at);
      if (at < 0) break;
      record.devices.splice(at, 1);
    }
    try {
      writeDoc(ownerPath(record.owner), record);
    } catch (error) {
      removeDoc(state.path('devices', `${lookup}.json`));
      throw error;
    }
    return { owner: record.owner, device, key };
  }

  const active = (record) => record.devices.filter((d) => !d.revoked_at);
  const hasDraft = (owner) => namesIn(state.path('owners', owner, 'drafts')).some((name) => /^[0-9a-f]{32}\.json$/.test(name));
  // The newest change of a record. A date that cannot be read counts as now, never as long ago, so
  // a damaged record is kept rather than pruned.
  const lastTouch = (record) => {
    const times = [record.created_at];
    for (const d of record.devices) times.push(d.created_at, d.revoked_at);
    let last = 0;
    for (const value of times) {
      if (value === undefined || value === null) continue;
      const at = typeof value === 'string' ? Date.parse(value) : NaN;
      if (!Number.isFinite(at)) return Infinity;
      last = Math.max(last, at);
    }
    return Number.isFinite(Date.parse(record.created_at)) ? last : Infinity;
  };

  /** Remove empty owners past the grace period; returns how many went. Never one with a draft. */
  async function prune(names) {
    let removed = 0;
    for (const name of names) {
      let record = null;
      try { record = readOwner(name); } catch { continue; } // unreadable: never guessed empty
      if (!record || active(record).length > 0 || hasDraft(name) || now() - lastTouch(record) < OWNER_GRACE_MS) continue;
      const gone = await locked(name, (current) => {
        // Judged again under the lock: a device paired meanwhile keeps the owner.
        if (!current || active(current).length > 0 || hasDraft(name) || now() - lastTouch(current) < OWNER_GRACE_MS) return false;
        rmSync(state.path('owners', name), { recursive: true, force: true });
        return true;
      }).catch(() => false);
      if (gone) removed += 1;
    }
    return removed;
  }

  return {
    /**
     * The owner and device a key stands for, or null. A malformed, unknown, revoked or foreign key
     * is null; nothing about it reaches the file system but its lookup name.
     * @param {unknown} key
     * @returns {{owner: string, device: string} | null}
     */
    identify(key) {
      if (typeof key !== 'string' || !KEY_PATTERN.test(key)) return null;
      const lookup = lookupOf(project, key);
      const doc = readDoc(state.path('devices', `${lookup}.json`));
      if (!doc || doc.project !== project || !OPAQUE_ID.test(doc.owner ?? '') || !OPAQUE_ID.test(doc.device ?? '')) return null;
      const record = readOwner(doc.owner);
      const entry = record?.devices.find((d) => d.id === doc.device && d.lookup === lookup && !d.revoked_at);
      return entry ? { owner: doc.owner, device: doc.device } : null;
    },

    /** Enrol a new owner with this one device. @returns {{owner: string, device: string, key: string}} */
    async enrol(label) {
      // Only an owner with an active device counts: one whose last device was revoked or lost its
      // cookie holds no slot, so a lost browser never uses up the limit for good.
      const listOwners = () => namesIn(state.path('owners')).filter((name) => OPAQUE_ID.test(name));
      let owners = listOwners();
      if (owners.length >= MAX_OWNER_DIRS && (await prune(owners)) > 0) owners = listOwners();
      if (owners.length >= MAX_OWNER_DIRS) throw new OwnerRefused(409, 'owner_limit', 'this project has too many owner records');
      let live = 0;
      for (const name of owners) {
        let record = null;
        try {
          record = readOwner(name);
        } catch (error) {
          if (error instanceof PlannerUnavailable && error.code === 'state_too_new') throw error;
        }
        if (record && active(record).length > 0) live += 1;
      }
      if (live >= MAX_OWNERS) throw new OwnerRefused(409, 'owner_limit', `this project has ${MAX_OWNERS} owners already`);
      const owner = newId();
      state.ensure('owners', owner);
      const record = { owner, project, created_at: iso(), devices: [] };
      const made = addDevice(record, cleanLabel(label), null);
      audit(state, 'enrol', { owner, device: made.device }, now);
      return made;
    },

    /** A fresh pairing code for another device of this owner. @returns {{code: string, expiresAt: number}} */
    createPairCode(identity) {
      const record = readOwner(identity.owner);
      if (!record) throw new OwnerRefused(403, 'owner_required', 'this device is not enrolled');
      if (active(record).length >= MAX_ACTIVE_DEVICES) {
        throw new OwnerRefused(409, 'device_limit', `an owner pairs at most ${MAX_ACTIVE_DEVICES} devices; revoke one first`);
      }
      const dir = state.ensure('pairing');
      const time = now();
      let pending = 0;
      for (const name of namesIn(dir)) {
        const path = `${dir}/${name}`;
        let doc = null;
        try {
          doc = LOOKUP.test(name.replace(/\.json$/, '')) ? readDoc(path) : null;
        } catch {
          doc = null;
        }
        // Expired, foreign or unreadable entries go, and so do this owner's earlier codes.
        if (!doc || !(doc.expires_at > time) || doc.owner === identity.owner) removeDoc(path);
        else pending += 1;
      }
      if (pending >= MAX_PENDING_CODES) throw new OwnerRefused(429, 'too_many_codes', 'too many pairing codes are open; try again later');
      const code = freshCode();
      const expiresAt = time + PAIR_TTL_MS;
      if (!createDoc(`${dir}/${lookupOf(project, code)}.json`, { owner: identity.owner, by_device: identity.device, expires_at: expiresAt })) {
        throw new OwnerRefused(409, 'code_collision', 'try again');
      }
      audit(state, 'pair-code', identity, now);
      return { code, expiresAt };
    },

    /**
     * Redeem a pairing code for a new device key of the code's owner. The code file is removed
     * before anything is judged, so a code works once even when it has expired or fails.
     * @returns {{owner: string, device: string, key: string}}
     */
    async redeemPairCode(typed, label) {
      const code = normalizeCode(typed);
      const refused = () => {
        audit(state, 'pair-refused', null, now);
        return new OwnerRefused(401, 'bad_code', 'this pairing code was used, has expired or was never issued');
      };
      if (!code) throw refused();
      const path = state.path('pairing', `${lookupOf(project, code)}.json`);
      let doc = null;
      try {
        doc = readDoc(path);
      } catch {
        doc = null;
      }
      if (!doc || !OPAQUE_ID.test(doc.owner ?? '')) {
        removeDoc(path);
        throw refused();
      }
      // The code is burnt under the owner's lock, so a busy owner leaves it usable; of two
      // redemptions only the one whose removal wins goes on.
      const made = await locked(doc.owner, (record) => {
        if (!removeDoc(path) || !(doc.expires_at > now())) throw refused();
        if (!record || !active(record).some((d) => d.id === doc.by_device)) throw refused();
        if (active(record).length >= MAX_ACTIVE_DEVICES) {
          throw new OwnerRefused(409, 'device_limit', `an owner pairs at most ${MAX_ACTIVE_DEVICES} devices`);
        }
        return addDevice(record, cleanLabel(label), doc.by_device);
      });
      audit(state, 'pair', { owner: made.owner, device: made.device }, now);
      return made;
    },

    /** This owner's devices, without any key material. */
    devices(identity) {
      const record = readOwner(identity.owner);
      if (!record) throw new OwnerRefused(403, 'owner_required', 'this device is not enrolled');
      return record.devices.map((d) => ({
        id: d.id, label: d.label, created_at: d.created_at, revoked_at: d.revoked_at ?? null,
        paired_by: d.paired_by ?? null, current: d.id === identity.device,
      }));
    },

    /** Revoke one device of this owner (the calling device included). */
    async revoke(identity, deviceId) {
      if (typeof deviceId !== 'string' || !OPAQUE_ID.test(deviceId)) throw new OwnerRefused(400, 'bad_device', 'not a device id');
      return locked(identity.owner, (record) => revokeIn(record, identity, deviceId));
    },
  };

  function revokeIn(record, identity, deviceId) {
    if (!record) throw new OwnerRefused(403, 'owner_required', 'this device is not enrolled');
    const entry = record.devices.find((d) => d.id === deviceId);
    if (!entry) throw new OwnerRefused(404, 'unknown_device', 'this owner has no such device');
    if (entry.revoked_at) return { id: entry.id, revoked_at: entry.revoked_at };
    // The lookup goes first: once it is gone the key is refused, whatever happens next.
    removeDoc(state.path('devices', `${entry.lookup}.json`));
    entry.revoked_at = iso();
    // Its push subscription goes with it (console-agentic-ux Decision 10).
    removeDoc(state.path('owners', record.owner, 'push', `${entry.id}.json`));
    writeDoc(ownerPath(record.owner), record);
    audit(state, 'revoke', { owner: identity.owner, device: identity.device, target: entry.id }, now);
    return { id: entry.id, revoked_at: entry.revoked_at };
  }
}

/** Append one audit line: an allow-list of fields, short ids only. A failure to record is not fatal. */
export function audit(state, act, who, now = Date.now) {
  if (!AUDIT_ACTS.includes(act)) throw new Error(`not a planner act: ${act}`);
  const short = (id) => (typeof id === 'string' && OPAQUE_ID.test(id) ? id.slice(0, 8) : null);
  const line = `${JSON.stringify({
    at: new Date(now()).toISOString(), act, owner: short(who?.owner), device: short(who?.device), target: short(who?.target),
  })}\n`;
  let fd;
  try {
    // eslint-disable-next-line no-bitwise
    fd = openSync(state.path('audit.jsonl'), constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
    if (fstatSync(fd).isFile()) writeSync(fd, line);
  } catch {
    // the act stands; the audit line is evidence, not a gate
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
