// Images for the orchestrator chat (console-chat-images-and-model-switch design Decision 1, TASK-CIM-002).
//
// The browser scales and re-encodes each photo or screenshot before it leaves the phone. The server
// trusts none of that: it checks the type by its magic bytes (whatever the `type` field says), the
// decoded size (6 MiB), the width and height from the header (8192 px per side) and how many unsent
// uploads the login session holds (20). It keeps only allow-listed JPEG segments (JPEG_KEPT)
// and PNG chunks (PNG_KEPT), so metadata such as Exif, XMP, ICC, COM, eXIf, tEXt or tIME is gone, and writes the file to
// `<console state>/chat-images/<32 hex>.<jpg|png>`: the directory 0700, the file 0600, created
// exclusively and never through a link. The id is 128 random bits; the store keeps
// `id -> (session hash, device hash, created, sent)`, so only the uploading login session can send it.
//
// The index (console-chat-images-for-agents Decision 2, TASK-CAI-002): that map also lives in
// `chat-images/index.json`, 0600, rewritten atomically on every change, holding per id the extension,
// the byte count, `created`, `sent_at` and the SHA-256 hashes of the uploading login session and
// enrolled device, never the ids themselves or a path. A new store loads it, so a sent image keeps
// its device and its age across a restart. An unreadable or malformed index counts as empty: every
// file is then an orphan, ages out within the hour and is never readable.
//
// Served once: only `GET /api/v1/planner/chat-images/<id>` reads a sent image back, to the device that
// uploaded it (`readOwn`). The upload answer holds the id, never the path.
//
// Retention (TASK-CIM-003): an unsent upload is removed after one hour, a sent image after 14 days, and
// the store keeps at most 200 MiB and 500 files, the oldest going first. Pruning runs on each upload and
// when the Console starts. A file the store does not know (left by an earlier Console process) can no
// longer be sent: it ages as unsent (one hour) from its modification time, clamped to now. A reserved
// image (its send in flight) is never evicted; unsent and orphan files go before sent ones.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, readdirSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { ensurePrivateDir } from './secret.js';
import { bad, jsonObject } from './body-doc.js';

export const IMAGES_DIR = 'chat-images';
export const IMAGE_MAX_BYTES = 6 * 1024 * 1024;
export const IMAGE_MAX_SIDE = 8192;
export const UNSENT_MAX = 20;
export const IMAGES_PER_MESSAGE = 4;
export const IMAGE_TYPES = Object.freeze({ 'image/jpeg': 'jpg', 'image/png': 'png' });
export const IMAGE_ID = /^[0-9a-f]{32}$/;
export const UNSENT_MAX_AGE_MS = 60 * 60 * 1000;
export const SENT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** A read tidies the store at most this often; uploads and sends tidy every time (TASK-CHF-003). */
export const READ_TIDY_INTERVAL_MS = 60 * 1000;
export const STORE_MAX_FILES = 500;
export const STORE_MAX_BYTES = 200 * 1024 * 1024;
const STORED_NAME = /^([0-9a-f]{32})\.(jpg|png)$/;
/** A temporary index file a crash left between create and rename; a tidy removes it once this old (TASK-CHF-004). */
const INDEX_TEMP = /^\.index-[0-9a-f]{16}\.tmp$/;
export const INDEX_TEMP_MAX_AGE_MS = 60 * 1000;
/** The one line a failed index save logs: no id, path or image data. */
export const INDEX_SAVE_FAILED = 'nogg console: the chat image index could not be saved';
export const INDEX_FILE = 'index.json';
const INDEX_MAX_BYTES = 2 * 1024 * 1024;
const HASH = /^[0-9a-f]{16,64}$/;
const DEVICE_HASH = /^[0-9a-f]{64}$/;

/** The SHA-256 of an enrolled device id, as the index keeps it. */
export function deviceHash(device) {
  return createHash('sha256').update(`nogg-console-image-device\0${device}`).digest('hex');
}

/** Writes all of `data` to `fd`. */
function writeAll(fd, data) {
  for (let at = 0; at < data.length;) {
    const wrote = writeSync(fd, data, at, data.length - at);
    if (!(wrote > 0)) throw new Error('short write');
    at += wrote;
  }
}

/** Reads a regular, non-link file of this user with mode 0600 and at most `max` bytes; null otherwise. */
function readPrivateFile(path, max) {
  let fd;
  try {
    // eslint-disable-next-line no-bitwise
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
  } catch { return null; }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || stat.size > max) return null;
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) return null;
    const data = Buffer.alloc(stat.size);
    let at = 0;
    while (at < data.length) {
      const got = readSync(fd, data, at, data.length - at, at);
      if (!(got > 0)) return null;
      at += got;
    }
    return data;
  } catch { return null; } finally { closeSync(fd); }
}

/** The index entries, or an empty map when the index is missing, unreadable or malformed in any part. */
function parseIndex(data) {
  const entries = new Map();
  if (!data) return entries;
  let doc;
  try { doc = JSON.parse(data.toString('utf8')); } catch { return entries; }
  if (!doc || typeof doc !== 'object' || doc.version !== 1 || !doc.images || typeof doc.images !== 'object' || Array.isArray(doc.images)) return entries;
  const number = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  for (const [id, e] of Object.entries(doc.images)) {
    if (!IMAGE_ID.test(id) || !e || typeof e !== 'object' || !['jpg', 'png'].includes(e.ext) || !number(e.bytes) || !number(e.created)
      || !(e.sent_at === null || number(e.sent_at)) || typeof e.session !== 'string' || !HASH.test(e.session)
      || typeof e.device !== 'string' || !DEVICE_HASH.test(e.device)) return new Map();
    entries.set(id, { sessionHash: e.session, deviceHash: e.device, created: e.created, sent: e.sent_at !== null,
      ...(e.sent_at !== null ? { sentAt: e.sent_at } : {}), ext: e.ext, bytes: e.bytes });
  }
  return entries;
}
/** The upload route's body limit: the base64 of the largest image and room for the JSON around it. */
export const UPLOAD_BODY_MAX_BYTES = Math.ceil(IMAGE_MAX_BYTES / 3) * 4 + 1024;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Only these chunks are kept; every other one (eXIf, tEXt, zTXt, iTXt, tIME, private chunks) is dropped.
const PNG_KEPT = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'sRGB', 'pHYs']);

/** The image directory under the Console state directory. */
export function imagesDir(stateDir) {
  return join(stateDir, IMAGES_DIR);
}

/** The type the magic bytes name, or null. */
export function sniffType(data) {
  if (!Buffer.isBuffer(data)) return null;
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 8 && data.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  return null;
}

/** JPEG segments up to the start of scan: `{marker, start, end}` per segment, or null when malformed. */
function jpegSegments(data) {
  const segments = [];
  let at = 2;
  while (at + 4 <= data.length) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1];
    if (marker === 0xff) { at += 1; continue; } // fill byte
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
    const length = data.readUInt16BE(at + 2);
    if (length < 2 || at + 2 + length > data.length) return null;
    segments.push({ marker, start: at, end: at + 2 + length });
    if (marker === 0xda) return { segments, scan: at };
    at += 2 + length;
  }
  return null;
}

/** PNG chunks: `{type, start, end}` per chunk up to IEND (nothing after it is kept), or null when malformed. */
function pngChunks(data) {
  const chunks = [];
  let at = 8;
  while (at + 12 <= data.length) {
    const length = data.readUInt32BE(at);
    const type = data.toString('latin1', at + 4, at + 8);
    const end = at + 12 + length;
    if (end > data.length) return null;
    if (type === 'IEND' && length !== 0) return null;
    if (crc32(data.subarray(at + 4, end - 4)) !== data.readUInt32BE(end - 4)) return null;
    chunks.push({ type, start: at, end });
    if (type === 'IEND') return chunks;
    at = end;
  }
  return null;
}

/** Width and height from the header, or null when the header cannot be read. */
export function imageSize(data, type) {
  if (type === 'image/png') {
    const chunks = pngChunks(data);
    if (!chunks || chunks[0]?.type !== 'IHDR' || chunks[0].end - chunks[0].start !== 12 + 13) return null;
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }
  if (type === 'image/jpeg') {
    const found = jpegSegments(data);
    if (!found) return null;
    // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC)
    const frame = found.segments.find(({ marker }) => marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker));
    if (!frame || frame.end - frame.start < 9) return null;
    return { width: data.readUInt16BE(frame.start + 7), height: data.readUInt16BE(frame.start + 5) };
  }
  return null;
}

/** JPEG markers kept: DQT, DHT, SOF0..SOF15 (not DHT C4, JPG C8, DAC CC), SOS, DRI, APP0, APP14. */
const isSof = (marker) => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
const JPEG_KEPT = (marker) => marker === 0xdb || marker === 0xc4 || marker === 0xda || marker === 0xdd || marker === 0xe0 || marker === 0xee
  || isSof(marker);

/** DQT: whole tables only (precision 0 or 1, id 0..3, 64 or 128 bytes each), nothing else. */
function validDqt(p) {
  let at = 0;
  while (at < p.length) {
    const precision = p[at] >> 4;
    if (precision > 1 || (p[at] & 0x0f) > 3) return false;
    at += 1 + 64 * (precision + 1);
  }
  return at === p.length && p.length > 0;
}

/** DHT: whole tables only (class 0 or 1, id 0..3, 16 counts, at most 256 values), nothing else. */
function validDht(p) {
  let at = 0;
  while (at < p.length) {
    if (at + 17 > p.length || (p[at] >> 4) > 1 || (p[at] & 0x0f) > 3) return false;
    let values = 0;
    for (let i = 1; i <= 16; i += 1) values += p[at + i];
    if (values > 256) return false;
    at += 17 + values;
  }
  return at === p.length && p.length > 0;
}

/**
 * Whether a kept segment holds exactly its own structure, so it cannot carry other data: APP0 is a
 * JFIF header without thumbnail, APP14 the 12-byte Adobe segment, DRI 4 bytes, DQT and DHT whole
 * tables, SOF and SOS sized by their component count.
 */
function validSegment(data, marker, start, end) {
  const p = data.subarray(start + 4, end);
  if (marker === 0xe0) {
    if (p.subarray(0, 5).equals(Buffer.from('JFIF\0', 'latin1'))) return p.length === 14 && p[12] === 0 && p[13] === 0;
    return false;
  }
  if (marker === 0xee) return p.length === 12 && p.subarray(0, 5).equals(Buffer.from('Adobe', 'latin1'));
  if (marker === 0xdd) return p.length === 2;
  if (marker === 0xdb) return validDqt(p);
  if (marker === 0xc4) return validDht(p);
  if (isSof(marker)) return p.length >= 6 && p[5] >= 1 && p[5] <= 4 && p.length === 6 + 3 * p[5];
  if (marker === 0xda) return p.length >= 1 && p[0] >= 1 && p[0] <= 4 && p.length === 4 + 2 * p[0];
  return false;
}
/** An APP0 JFXX extension only holds a thumbnail: it is dropped, never kept. */
const isJfxx = (data, start) => data[start + 1] === 0xe0 && data.subarray(start + 4, start + 9).equals(Buffer.from('JFXX\0', 'latin1'));

/**
 * The image without metadata. JPEG: only the allow-listed segments stay; before the first scan any
 * other segment is dropped, after it (a progressive JPEG's later tables and scans) any other segment
 * refuses the image. The image ends at the first EOI after the last scan; nothing after it is kept.
 * PNG: only the kept chunks (no eXIf, tEXt, zTXt, iTXt, tIME or private chunk).
 */
export function stripMetadata(data, type) {
  if (type === 'image/jpeg') {
    const found = jpegSegments(data);
    if (!found) return null;
    const kept = [data.subarray(0, 2)];
    let frames = 0;
    for (const { marker, start, end } of found.segments) {
      if (!JPEG_KEPT(marker) || isJfxx(data, start)) continue;
      // A kept marker whose segment is not exactly its own structure refuses the image.
      if (!validSegment(data, marker, start, end)) return null;
      if (isSof(marker)) frames += 1;
      if (marker === 0xda) break;
      kept.push(data.subarray(start, end));
    }
    // Exactly one frame: a second SOF would escape the pixel limit.
    if (frames !== 1) return null;
    // From the first SOS: entropy data (stuffed FF00, RSTn, fill bytes) and between scans only kept segments.
    let at = found.segments[found.segments.length - 1].start;
    const from = at;
    for (;;) {
      if (at + 1 >= data.length) return null; // no EOI
      if (data[at] !== 0xff) { at += 1; continue; }
      const next = data[at + 1];
      if (next === 0x00 || next === 0xff || (next >= 0xd0 && next <= 0xd7)) { at += next === 0xff ? 1 : 2; continue; }
      if (next === 0xd9) { kept.push(data.subarray(from, at + 2)); return Buffer.concat(kept); }
      if (at + 4 > data.length) return null;
      const end = at + 2 + data.readUInt16BE(at + 2);
      if (data.readUInt16BE(at + 2) < 2 || end > data.length) return null;
      if (at === from && next === 0xda) { at = end; continue; } // the scan header we start at
      if (!JPEG_KEPT(next) || isSof(next) || !validSegment(data, next, at, end)) return null;
      at = end;
    }
  }
  if (type === 'image/png') {
    const chunks = pngChunks(data);
    if (!chunks) return null;
    return Buffer.concat([PNG_SIGNATURE, ...chunks.filter(({ type: t }) => PNG_KEPT.has(t)).map(({ start, end }) => data.subarray(start, end))]);
  }
  return null;
}

const refusal = (status, code, message) => ({ ok: false, status, code, message });

/**
 * The fields of an upload: `{type, data}` with base64 data. Decoding happens here, after the route has
 * checked login, enrolled device, CSRF and Origin.
 * @param {Buffer | null} body
 */
export function parseImageBody(body) {
  const parsed = jsonObject(body, 'an image');
  if (!parsed.ok) return parsed;
  const { doc } = parsed;
  if (Object.keys(doc).some((key) => key !== 'type' && key !== 'data')) return bad('an image takes only type and data');
  if (!Object.hasOwn(IMAGE_TYPES, doc.type)) return refusal(415, 'unsupported_type', 'an image is image/jpeg or image/png');
  if (typeof doc.data !== 'string' || !doc.data || doc.data.length % 4 !== 0 || !BASE64.test(doc.data)) return bad('data must be base64');
  if (doc.data.length / 4 * 3 > IMAGE_MAX_BYTES + 2) return refusal(413, 'too_large', 'an image holds at most 6 MiB');
  const data = Buffer.from(doc.data, 'base64');
  return { ok: true, type: doc.type, data };
}

/** Checks one decoded image; returns the stripped bytes or a refusal. Writes nothing. */
export function checkImage(type, data) {
  if (data.length > IMAGE_MAX_BYTES) return refusal(413, 'too_large', 'an image holds at most 6 MiB');
  if (sniffType(data) !== type) return refusal(415, 'type_mismatch', 'the image bytes are not of the named type');
  const size = imageSize(data, type);
  if (!size || size.width < 1 || size.height < 1) return refusal(422, 'bad_image', 'the image header cannot be read');
  if (size.width > IMAGE_MAX_SIDE || size.height > IMAGE_MAX_SIDE) {
    return refusal(413, 'too_many_pixels', `an image is at most ${IMAGE_MAX_SIDE} px per side`);
  }
  const clean = stripMetadata(data, type);
  if (!clean) return refusal(422, 'bad_image', 'the image cannot be read');
  return { ok: true, data: clean, ...size };
}

/**
 * The image store of one Console process.
 * @param {{stateDir: string, now?: () => number, random?: () => string, maxFiles?: number, maxBytes?: number, logError?: (message: string) => void}} options
 * The caps are parameters only so a test can show the rule with a few small files.
 */
export function createImageStore({ stateDir, now = Date.now, random = () => randomBytes(16).toString('hex'),
  maxFiles = STORE_MAX_FILES, maxBytes = STORE_MAX_BYTES, logError = console.error }) {
  /** @type {Map<string, {sessionHash: string, deviceHash: string, created: number, sent: boolean, sentAt?: number, ext: string, bytes: number, reserved?: boolean}>} */
  const images = parseIndex(readPrivateFile(join(imagesDir(stateDir), INDEX_FILE), INDEX_MAX_BYTES));
  /** Orphans whose modification time lay in the future: when this process first saw them. */
  const firstSeen = new Map();
  /** When a read last tidied the store; null until the first read. */
  let readTidiedAt = null;
  /** Whether the last index save failed: a failure streak logs once. */
  let saveFailing = false;
  const unsentOf = (sessionHash) => [...images.values()].filter((e) => e.sessionHash === sessionHash && !e.sent).length;

  /** Throws unless the image directory is a real directory (not a link) of this user; false when absent. */
  function dirReady(dir) {
    let stat;
    try { stat = lstatSync(dir); } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
    if (!stat.isDirectory()) throw new Error(`${dir} is not a directory`);
    if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) throw new Error(`${dir} belongs to another user`);
    return true;
  }

  /** Rewrites the index atomically (temporary file, fsync, rename); a failure leaves the old one. */
  function save() {
    const dir = imagesDir(stateDir);
    try { if (!dirReady(dir)) return; } catch { return; }
    const doc = { version: 1, images: {} };
    for (const [id, e] of images) {
      doc.images[id] = { ext: e.ext, bytes: e.bytes, created: e.created, sent_at: e.sent ? (e.sentAt ?? e.created) : null,
        session: e.sessionHash, device: e.deviceHash };
    }
    const temp = join(dir, `.index-${randomBytes(8).toString('hex')}.tmp`);
    let fd;
    try {
      // eslint-disable-next-line no-bitwise
      fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      writeAll(fd, Buffer.from(JSON.stringify(doc)));
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
      renameSync(temp, join(dir, INDEX_FILE));
      saveFailing = false;
    } catch {
      if (fd !== undefined) try { closeSync(fd); } catch { /* closed */ }
      try { unlinkSync(temp); } catch { /* gone */ }
      if (!saveFailing) {
        saveFailing = true;
        try { logError(INDEX_SAVE_FAILED); } catch { /* logging never breaks a store */ }
      }
    }
  }

  /**
   * Remove what has aged out, then evict until the caps hold with room for `incoming` more bytes (and
   * one more file when `incoming` is given). Returns the number removed, or -1 when the caps cannot be
   * met. A reserved image (a send in flight) is never evicted; unsent and orphan files go before sent
   * ones, the oldest first. Only regular files named like a stored image, directly in the directory,
   * are touched; a link or a directory with such a name is left alone. Throws when the directory is
   * not a private directory of this user.
   */
  function prune(incoming = null) {
    const dir = imagesDir(stateDir);
    const at = now();
    const before = images.size;
    if (!dirReady(dir)) { images.clear(); return incoming !== null && (maxFiles < 1 || incoming > maxBytes) ? -1 : 0; }
    const files = [];
    for (const name of readdirSync(dir)) {
      if (INDEX_TEMP.test(name)) {
        try {
          const temp = lstatSync(join(dir, name));
          if (temp.isFile() && at - temp.mtimeMs > INDEX_TEMP_MAX_AGE_MS) unlinkSync(join(dir, name));
        } catch { /* gone or kept for the next tidy */ }
        continue;
      }
      const match = STORED_NAME.exec(name);
      if (!match) continue;
      let stat;
      try { stat = lstatSync(join(dir, name)); } catch { continue; }
      if (!stat.isFile()) continue;
      // An index entry counts only for the file of its own extension.
      const entry = images.get(match[1])?.ext === match[2] ? images.get(match[1]) : undefined;
      // An orphan (left by an earlier process) can never be sent: it ages as unsent from its
      // modification time, never later than the moment this process first saw it.
      if (!entry && stat.mtimeMs > at && !firstSeen.has(match[1])) firstSeen.set(match[1], at);
      const mtime = Math.min(stat.mtimeMs, firstSeen.get(match[1]) ?? at);
      files.push({ id: match[1], name, bytes: stat.size, created: entry?.created ?? mtime,
        aged: entry?.sentAt ?? entry?.created ?? mtime, sent: Boolean(entry?.sent), reserved: Boolean(entry?.reserved && !entry.sent) });
    }
    const removed = new Set();
    const remove = (file) => {
      try { unlinkSync(join(dir, file.name)); } catch (error) { if (error.code !== 'ENOENT') return; }
      removed.add(file.id);
      images.delete(file.id);
      firstSeen.delete(file.id);
    };
    for (const file of files) {
      if (file.reserved) continue;
      if (at - file.aged > (file.sent ? SENT_MAX_AGE_MS : UNSENT_MAX_AGE_MS)) remove(file);
    }
    const kept = files.filter((file) => !removed.has(file.id));
    let count = kept.length + (incoming === null ? 0 : 1);
    let bytes = kept.reduce((sum, file) => sum + file.bytes, 0) + (incoming ?? 0);
    const order = kept.filter((file) => !file.reserved)
      .sort((x, y) => (Number(x.sent) - Number(y.sent)) || (x.created - y.created));
    for (const file of order) {
      if (count <= maxFiles && bytes <= maxBytes) break;
      remove(file);
      if (removed.has(file.id)) { count -= 1; bytes -= file.bytes; }
    }
    // An entry whose file is gone can no longer be sent.
    const present = new Set(files.map((file) => file.id));
    for (const id of [...images.keys()]) {
      const file = files.find((f) => f.id === id);
      if (!present.has(id) || file.name !== `${id}.${images.get(id).ext}`) images.delete(id);
    }
    if (images.size !== before || removed.size) save();
    return count <= maxFiles && bytes <= maxBytes ? removed.size : -1;
  }

  return {
    /** Check and store one image for a login session: `{ok, id}` or a refusal; a refusal stores nothing. */
    put({ sessionHash, deviceHash: device = '0'.repeat(64), type, data }) {
      try { prune(); } catch { /* the check before the write below refuses */ }
      if (unsentOf(sessionHash) >= UNSENT_MAX) {
        return refusal(429, 'too_many_images', `at most ${UNSENT_MAX} unsent images per login session`);
      }
      const checked = checkImage(type, data);
      if (!checked.ok) return checked;
      const dir = imagesDir(stateDir);
      ensurePrivateDir(dir);
      // The caps are checked before the write: no room, or a prune that fails, stores nothing.
      let room;
      try { room = prune(checked.data.length); } catch {
        return refusal(507, 'store_unavailable', 'the image store cannot be tidied; nothing was stored');
      }
      if (room < 0) return refusal(507, 'store_full', 'the image store has no room for this image');
      const id = random();
      if (!IMAGE_ID.test(id) || images.has(id)) throw new Error('bad image id');
      const ext = IMAGE_TYPES[type];
      const path = join(dir, `${id}.${ext}`);
      // eslint-disable-next-line no-bitwise
      const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try {
        writeAll(fd, checked.data);
      } catch (error) {
        closeSync(fd);
        try { unlinkSync(path); } catch { /* gone */ }
        throw error;
      }
      closeSync(fd);
      images.set(id, { sessionHash, deviceHash: device, created: now(), sent: false, ext, bytes: checked.data.length });
      save();
      return { ok: true, id };
    },

    /** Whether every id is a stored, not yet sent image of this login session. */
    owns(sessionHash, ids) {
      try { prune(); } catch { /* an id whose file is gone still fails at send time */ }
      return ids.every((id) => images.get(id)?.sessionHash === sessionHash && !images.get(id).sent && !images.get(id).reserved);
    },

    /** The total stored bytes of these ids (for the audit). */
    bytesOf(ids) {
      return ids.reduce((sum, id) => sum + (images.get(id)?.bytes ?? 0), 0);
    },

    /** A message carried these ids: they no longer count as unsent. */
    markSent(ids) {
      for (const id of ids) { const entry = images.get(id); if (entry && !entry.sent) { entry.sent = true; entry.sentAt = now(); } }
      save();
    },

    /**
     * The bytes and type of a sent, unexpired image this device uploaded, checked again as delivery
     * checks it (regular, non-link, 0600, size, magic bytes of its extension); null for anything else,
     * so a caller cannot tell an unknown id from a refused one. A read never extends an image's life.
     */
    readOwn(device, id) {
      if (typeof id !== 'string' || !IMAGE_ID.test(id) || typeof device !== 'string' || !DEVICE_HASH.test(device)) return null;
      const at = now();
      if (readTidiedAt === null || at - readTidiedAt >= READ_TIDY_INTERVAL_MS || at < readTidiedAt) {
        try { prune(); } catch { return null; }
        readTidiedAt = at;
      }
      const entry = images.get(id);
      if (!entry || !entry.sent || /^0+$/.test(entry.deviceHash) || entry.deviceHash !== device) return null;
      // Between tidies an image past its 14 days is refused by its own age: the throttle never extends a life.
      if (at - (entry.sentAt ?? entry.created) > SENT_MAX_AGE_MS) return null;
      const data = readPrivateFile(join(imagesDir(stateDir), `${id}.${entry.ext}`), IMAGE_MAX_BYTES);
      const type = data && sniffType(data);
      if (!type || IMAGE_TYPES[type] !== entry.ext) return null;
      return { type, data };
    },

    /**
     * Reserve these ids for one send, synchronously, before anything is awaited: a second send naming
     * them is refused while this one runs. Returns false (and reserves nothing) unless all are owned.
     */
    reserve(sessionHash, ids) {
      if (!this.owns(sessionHash, ids)) return false;
      for (const id of ids) images.get(id).reserved = true;
      return true;
    },

    /** A send that was not delivered gives its ids back. */
    release(ids) {
      for (const id of ids) { const entry = images.get(id); if (entry) entry.reserved = false; }
    },

    unsent: unsentOf,
    prune,
  };
}
