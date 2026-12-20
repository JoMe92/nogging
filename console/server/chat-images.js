// Images for the orchestrator chat (console-chat-images-and-model-switch design Decision 1, TASK-CIM-002).
//
// The browser scales and re-encodes each photo or screenshot before it leaves the phone. The server
// trusts none of that: it checks the type by its magic bytes (whatever the `type` field says), the
// decoded size (6 MiB), the width and height from the header (8192 px per side) and how many unsent
// uploads the login session holds (20). It removes what metadata is left (JPEG APP1..APP15 and COM
// segments; PNG eXIf, tEXt, zTXt, iTXt and tIME chunks) and writes the file to
// `<console state>/chat-images/<32 hex>.<jpg|png>`: the directory 0700, the file 0600, created
// exclusively and never through a link. The id is 128 random bits; the store keeps
// `id -> (session hash, created, sent)` in memory, so only the uploading login session can send it.
//
// Never served: no route reads a stored image back. The upload answer holds the id, never the path.
import { randomBytes } from 'node:crypto';
import { closeSync, constants, openSync, unlinkSync, writeSync } from 'node:fs';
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

/** The image without metadata: JPEG APP1..APP15 and COM segments, PNG eXIf/tEXt/zTXt/iTXt/tIME chunks. */
export function stripMetadata(data, type) {
  if (type === 'image/jpeg') {
    const found = jpegSegments(data);
    if (!found) return null;
    const kept = [data.subarray(0, 2)];
    for (const { marker, start, end } of found.segments) {
      if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) continue;
      if (marker === 0xda) break;
      kept.push(data.subarray(start, end));
    }
    // The scan data up to the last EOI; anything an encoder appended after it is dropped.
    // After the first scan (a progressive JPEG has several) no APP1..APP15 or COM marker may follow:
    // such an image is refused rather than passed on with its metadata.
    const sos = found.segments[found.segments.length - 1];
    for (let at = sos.end; at + 1 < data.length; at += 1) {
      if (data[at] !== 0xff) continue;
      const next = data[at + 1];
      if ((next >= 0xe1 && next <= 0xef) || next === 0xfe) return null;
    }
    const scan = data.subarray(found.scan);
    const eoi = scan.lastIndexOf(Buffer.from([0xff, 0xd9]));
    if (eoi < 0) return null;
    kept.push(scan.subarray(0, eoi + 2));
    return Buffer.concat(kept);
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
 * @param {{stateDir: string, now?: () => number, random?: () => string}} options
 */
export function createImageStore({ stateDir, now = Date.now, random = () => randomBytes(16).toString('hex') }) {
  /** @type {Map<string, {sessionHash: string, created: number, sent: boolean, ext: string, bytes: number}>} */
  const images = new Map();
  const unsentOf = (sessionHash) => [...images.values()].filter((e) => e.sessionHash === sessionHash && !e.sent).length;

  return {
    /** Check and store one image for a login session: `{ok, id}` or a refusal; a refusal stores nothing. */
    put({ sessionHash, type, data }) {
      if (unsentOf(sessionHash) >= UNSENT_MAX) {
        return refusal(429, 'too_many_images', `at most ${UNSENT_MAX} unsent images per login session`);
      }
      const checked = checkImage(type, data);
      if (!checked.ok) return checked;
      const dir = imagesDir(stateDir);
      ensurePrivateDir(dir);
      const id = random();
      if (!IMAGE_ID.test(id) || images.has(id)) throw new Error('bad image id');
      const ext = IMAGE_TYPES[type];
      const path = join(dir, `${id}.${ext}`);
      // eslint-disable-next-line no-bitwise
      const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try {
        for (let at = 0; at < checked.data.length;) {
          const wrote = writeSync(fd, checked.data, at, checked.data.length - at);
          if (!(wrote > 0)) throw new Error('short write');
          at += wrote;
        }
      } catch (error) {
        closeSync(fd);
        try { unlinkSync(path); } catch { /* gone */ }
        throw error;
      }
      closeSync(fd);
      images.set(id, { sessionHash, created: now(), sent: false, ext, bytes: checked.data.length });
      return { ok: true, id };
    },

    /** Whether every id is a stored, not yet sent image of this login session. */
    owns(sessionHash, ids) {
      return ids.every((id) => images.get(id)?.sessionHash === sessionHash && !images.get(id).sent);
    },

    /** The total stored bytes of these ids (for the audit). */
    bytesOf(ids) {
      return ids.reduce((sum, id) => sum + (images.get(id)?.bytes ?? 0), 0);
    },

    /** A message carried these ids: they no longer count as unsent. */
    markSent(ids) {
      for (const id of ids) { const entry = images.get(id); if (entry) entry.sent = true; }
    },

    unsent: unsentOf,
  };
}
