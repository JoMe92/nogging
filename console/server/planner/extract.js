// What a planning attachment may be (console-product-workspace TASK-NCW-010, design §3): bounded
// UTF-8 text and Markdown, the inert text of a PDF, and PNG or JPEG images without their metadata.
// The type is decided from the bytes and must agree with the file name's extension; the client's
// claim is never trusted. Everything else, and anything active, is refused before it is stored:
// an SVG, HTML or GIF, a PDF with JavaScript, actions, forms, embedded files or encryption, an
// image whose structure does not check out.
//
// Extraction is isolated by construction: pure functions over one bounded buffer, with no file,
// process, network or rendering access, and a ceiling on every step that can grow (the file, the
// kept text, the pixels, the inflated PDF bytes and the number of PDF streams), so a hostile file
// costs at most a bounded, linear pass. (The Console runs no worker or second process of its own:
// contract.test.js.) Nothing extracted is ever rendered, run or followed; it is quoted text.
import { inflateSync } from 'node:zlib';

export const LIMITS = Object.freeze({
  fileBytes: 5 * 1024 * 1024,
  textBytes: 256 * 1024,      // the extracted text that is kept
  nameChars: 120,
  imageSide: 16_384,
  imagePixels: 50_000_000,
  pdfInflateBytes: 8 * 1024 * 1024, // every stream of one PDF together
  pdfStreams: 4000,
});

/** The kinds an extension may name, by lower-case extension. */
export const EXTENSIONS = Object.freeze({
  txt: 'text', text: 'text', md: 'markdown', markdown: 'markdown', pdf: 'pdf', png: 'png', jpg: 'jpeg', jpeg: 'jpeg',
});
export const MEDIA = Object.freeze({
  text: 'text/plain', markdown: 'text/markdown', pdf: 'application/pdf', png: 'image/png', jpeg: 'image/jpeg',
});

/** A refused file: `code` is the API error code, the message is for the owner. */
export class Unsupported extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** The file name, checked: 1 to 120 characters, no path, no control, an allowed extension. */
export function checkName(raw) {
  const name = typeof raw === 'string' ? raw.normalize('NFC').trim() : '';
  // eslint-disable-next-line no-control-regex
  if (!name || name.length > LIMITS.nameChars || /[/\\\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(name) || name.startsWith('.')) {
    throw new Unsupported('bad_name', `a file name is 1 to ${LIMITS.nameChars} characters without a path`);
  }
  const ext = /\.([A-Za-z0-9]{1,10})$/.exec(name)?.[1]?.toLowerCase();
  const kind = ext ? EXTENSIONS[ext] : undefined;
  if (!kind) throw new Unsupported('unsupported_type', 'only .txt, .md, .pdf, .png and .jpg files can be attached');
  return { name, kind };
}

/** Text as the planner may quote it: no control but tab and line feed, no bidi override. */
export function cleanText(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufeff]/g, '');
}

function clip(text) {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= LIMITS.textBytes) return { text, clipped: false };
  // Back off to a code point boundary.
  let end = LIMITS.textBytes;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return { text: bytes.subarray(0, end).toString('utf8'), clipped: true };
}

function readText(bytes) {
  if (bytes.includes(0)) throw new Unsupported('unsupported_type', 'that file is not text');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Unsupported('unsupported_type', 'that text is not UTF-8');
  }
  return clip(cleanText(text));
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
export function crc32(bytes) {
  let c = -1;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function checkSize(width, height) {
  if (!width || !height || width > LIMITS.imageSide || height > LIMITS.imageSide || width * height > LIMITS.imagePixels) {
    throw new Unsupported('image_invalid', `an image is at most ${LIMITS.imageSide} pixels a side`);
  }
}

// PNG chunks an image keeps; every other ancillary chunk (text, time, Exif, colour profiles that
// could carry names, animation) is dropped.
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'pHYs']);

/** A PNG checked chunk by chunk (lengths, CRCs, IHDR first, IEND last) and rebuilt without metadata. */
export function stripPng(bytes) {
  const signature = bytes.subarray(0, 8);
  const kept = [signature];
  let at = 8;
  let width = 0;
  let height = 0;
  let ended = false;
  let first = true;
  let data = false;
  while (at < bytes.length) {
    if (ended || at + 12 > bytes.length) throw new Unsupported('image_invalid', 'that PNG is damaged');
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (length > bytes.length - at - 12 || !/^[A-Za-z]{4}$/.test(type)) throw new Unsupported('image_invalid', 'that PNG is damaged');
    const chunk = bytes.subarray(at, at + 12 + length);
    if (crc32(chunk.subarray(4, 8 + length)) !== chunk.readUInt32BE(8 + length)) throw new Unsupported('image_invalid', 'that PNG is damaged');
    if (first !== (type === 'IHDR')) throw new Unsupported('image_invalid', 'that PNG is damaged');
    if (type === 'IHDR') {
      if (length !== 13) throw new Unsupported('image_invalid', 'that PNG is damaged');
      width = chunk.readUInt32BE(8);
      height = chunk.readUInt32BE(12);
    }
    if (type === 'IDAT') data = true;
    if (type === 'IEND') ended = true;
    // An unknown critical chunk (upper-case first letter) is a format this reader does not know.
    if (!PNG_KEEP.has(type) && type[0] === type[0].toUpperCase()) throw new Unsupported('image_invalid', 'that PNG uses an unknown feature');
    if (PNG_KEEP.has(type)) kept.push(chunk);
    first = false;
    at += 12 + length;
  }
  if (!ended || !data) throw new Unsupported('image_invalid', 'that PNG is damaged');
  checkSize(width, height);
  return { bytes: Buffer.concat(kept), width, height };
}

/**
 * A JPEG walked marker by marker to its end, without Exif, XMP, ICC, comments or other APPn: also
 * between the scans of a progressive image, where a segment can follow entropy-coded data. Only
 * the scans' data is copied as it is; anything after EOI is dropped.
 */
export function stripJpeg(bytes) {
  const damaged = () => new Unsupported('image_invalid', 'that JPEG is damaged');
  const kept = [bytes.subarray(0, 2)];
  let at = 2;
  let width = 0;
  let height = 0;
  let scanned = false;
  for (;;) {
    if (scanned) {
      // Entropy-coded data up to the next marker: FF00 is a stuffed byte, FFD0-FFD7 a restart,
      // FFFF fill; any other FFxx ends the scan.
      let i = at;
      while (i < bytes.length - 1) {
        if (bytes[i] !== 0xff) { i += 1; continue; }
        const next = bytes[i + 1];
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { i += 2; continue; }
        if (next === 0xff) { i += 1; continue; }
        break;
      }
      if (i >= bytes.length - 1) throw damaged();
      kept.push(bytes.subarray(at, i));
      at = i;
      if (bytes[at + 1] === 0xd9) { kept.push(bytes.subarray(at, at + 2)); break; } // EOI: the rest is dropped
    }
    if (at + 4 > bytes.length || bytes[at] !== 0xff) throw damaged();
    const marker = bytes[at + 1];
    if (marker === 0xff) { at += 1; continue; } // fill byte
    if (marker === 0xd9 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0x00) throw damaged();
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2 || at + 2 + length > bytes.length) throw damaged();
    const segment = bytes.subarray(at, at + 2 + length);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 8) throw damaged();
      height = segment.readUInt16BE(5);
      width = segment.readUInt16BE(7);
    }
    // APP0 (JFIF) and APP14 (Adobe colour transform) stay; every other APPn and COM goes.
    const metadata = (marker >= 0xe1 && marker <= 0xef && marker !== 0xee) || marker === 0xfe;
    if (!metadata) kept.push(segment);
    at += 2 + length;
    if (marker === 0xda) scanned = true; // a scan's data follows
  }
  if (!scanned) throw damaged();
  checkSize(width, height);
  return { bytes: Buffer.concat(kept), width, height };
}

// PDF names that make a document active, or that this reader will not open.
// An /OpenAction or /AA alone is a view or a trigger; what it would run is one of these names.
const ACTIVE = /^(JavaScript|JS|Launch|EmbeddedFile|EmbeddedFiles|XFA|RichMedia|SubmitForm|ImportData|GoToE|Sound|Movie|Encrypt)$/;

function activeName(text) {
  for (const found of text.matchAll(/\/([A-Za-z0-9#._-]{1,64})/g)) {
    let name = found[1];
    try { name = name.replace(/#([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))); } catch { /* keep */ }
    if (ACTIVE.test(name)) return name;
  }
  return null;
}

function pdfString(source, at) {
  // A literal string from `(` at `at`: escapes and balanced parentheses. Returns [text, end].
  let depth = 0;
  let out = '';
  for (let i = at; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '\\') {
      const next = source[i + 1];
      const map = { n: '\n', r: '\n', t: '\t', b: '', f: '', '(': '(', ')': ')', '\\': '\\' };
      if (next in map) { out += map[next]; i += 1; } else if (/[0-7]/.test(next)) {
        const oct = /^[0-7]{1,3}/.exec(source.slice(i + 1, i + 4))[0];
        out += String.fromCharCode(parseInt(oct, 8));
        i += oct.length;
      } else if (next === '\n' || next === '\r') i += 1;
      continue;
    }
    if (ch === '(') { depth += 1; if (depth === 1) continue; }
    if (ch === ')') { depth -= 1; if (depth === 0) return [out, i + 1]; }
    out += ch;
  }
  return [out, source.length];
}

/** The text shown by the text operators of one decoded content stream. */
export function contentText(source) {
  let out = '';
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(') {
      const [text, end] = pdfString(source, i);
      out += text;
      i = end - 1;
    } else if (ch === '<' && source[i + 1] !== '<') {
      const end = source.indexOf('>', i);
      if (end < 0) break;
      const hex = source.slice(i + 1, end).replace(/\s+/g, '');
      if (/^[0-9A-Fa-f]*$/.test(hex)) out += Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex').toString('latin1');
      i = end;
    } else if ((ch === 'T' && (source[i + 1] === '*' || source[i + 1] === 'd' || source[i + 1] === 'D')) || ch === '\'' || ch === '"') {
      if (!out.endsWith('\n')) out += '\n';
    } else if (ch === 'E' && source[i + 1] === 'T') {
      if (!out.endsWith('\n')) out += '\n';
    } else if (ch === '%') {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end;
    }
  }
  // Text of a font with a custom encoding arrives as unreadable bytes: keep the readable lines.
  return out.split('\n').map((line) => line.replace(/[^\t\x20-\x7e\xa0-\xff]/g, '').trim()).filter(Boolean).join('\n');
}

// The stream filters this reader decodes. Any other filter (DCT, LZW, CCITT, JBIG2...) leaves a
// stream it cannot read: its raw bytes were already checked for active names with the whole file.
const FILTERS = new Set(['FlateDecode', 'Fl', 'ASCIIHexDecode', 'AHx', 'ASCII85Decode', 'A85']);

function filterChain(dict) {
  const at = /\/Filter\s*(\[[^\]]{0,1024}\]|\/[A-Za-z0-9#._-]{1,64})/.exec(dict);
  if (!at) return [];
  return [...at[1].matchAll(/\/([A-Za-z0-9#._-]{1,64})/g)].map((m) => m[1]);
}

function asciiHex(body) {
  const text = body.toString('latin1');
  const end = text.indexOf('>');
  const hex = (end < 0 ? text : text.slice(0, end)).replace(/[^0-9A-Fa-f]/g, '');
  return Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex');
}

function ascii85(body) {
  let text = body.toString('latin1').replace(/^\s*<~/, '');
  const end = text.indexOf('~>');
  if (end >= 0) text = text.slice(0, end);
  text = text.replace(/\s+/g, '');
  const out = [];
  let group = [];
  const flush = (count) => {
    let value = 0;
    for (let k = 0; k < 5; k += 1) value = value * 85 + (k < group.length ? group[k] : 84);
    const bytes = [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
    out.push(...bytes.slice(0, count));
    group = [];
  };
  for (const ch of text) {
    if (ch === 'z' && group.length === 0) { out.push(0, 0, 0, 0); continue; }
    const code = ch.charCodeAt(0) - 33;
    if (code < 0 || code > 84) throw new Error('bad ascii85');
    group.push(code);
    if (group.length === 5) flush(4);
  }
  if (group.length > 1) flush(group.length - 1);
  return Buffer.from(out);
}

/** The inert text of a PDF: no action, script, form, embedded file or encryption; never rendered. */
export function pdfText(bytes) {
  const raw = bytes.toString('latin1');
  const name = activeName(raw);
  if (name) throw new Unsupported('active_content', `that PDF holds active or protected content (/${name}); print it to a plain PDF or attach its text`);
  let inflated = 0;
  let streams = 0;
  let kept = 0;
  let after = 0; // where the previous stream ended: a dictionary lies between it and the next stream
  const texts = [];
  const pattern = /stream\r?\n/g;
  let found;
  while ((found = pattern.exec(raw))) {
    streams += 1;
    if (streams > LIMITS.pdfStreams) throw new Unsupported('too_large', 'that PDF has too many parts to read');
    const start = found.index + found[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    // The stream's dictionary lies after the previous stream ended: looking only there finds it
    // whatever its length, and reads no byte twice, so the cost stays linear in the file however
    // many streams it has.
    const between = raw.slice(after, found.index);
    // The dictionary starts at the last object header: a bare `obj` inside a string of the
    // dictionary (an image's long padding, say) does not cut its /Subtype off.
    // Linear: walk back over each `obj` and look at no more than 32 bytes before it.
    let header = -1;
    for (let at = between.lastIndexOf('obj'); at >= 0; at = at > 0 ? between.lastIndexOf('obj', at - 1) : -1) {
      if (/\w/.test(between[at + 3] ?? '')) continue;
      if (/\d\s+\d+\s+$/.test(between.slice(Math.max(0, at - 32), at))) { header = at; break; }
    }
    const dict = header < 0 ? between : between.slice(header);
    pattern.lastIndex = end + 9;
    after = end + 9;
    if (/\/Subtype\s*\/Image\b/.test(dict)) continue;
    let body = bytes.subarray(start, end);
    // Decode every filter of the chain this reader knows; stop at the first it does not.
    let readable = true;
    try {
      for (const filter of filterChain(dict)) {
        if (!FILTERS.has(filter)) { readable = false; break; }
        if (filter === 'FlateDecode' || filter === 'Fl') {
          body = inflateSync(body, { maxOutputLength: LIMITS.pdfInflateBytes - inflated, finishFlush: 2 });
        } else body = (filter === 'ASCIIHexDecode' || filter === 'AHx') ? asciiHex(body) : ascii85(body);
        inflated += body.length;
        if (inflated > LIMITS.pdfInflateBytes) throw new Unsupported('too_large', 'that PDF expands to too much to read');
      }
    } catch (error) {
      if (error instanceof Unsupported) throw error;
      if (error?.code === 'ERR_BUFFER_TOO_LARGE') throw new Unsupported('too_large', 'that PDF expands to too much to read');
      continue;
    }
    // What was decoded before an unknown filter is still checked for active names, never read as text.
    if (!readable) {
      const partial = activeName(body.toString('latin1'));
      if (partial) throw new Unsupported('active_content', `that PDF holds active or protected content (/${partial}); print it to a plain PDF or attach its text`);
      continue;
    }
    const decoded = body.toString('latin1');
    // A name can hide inside a compressed object stream.
    const hidden = activeName(decoded);
    if (hidden) throw new Unsupported('active_content', `that PDF holds active or protected content (/${hidden}); print it to a plain PDF or attach its text`);
    // Enough text is kept already: later streams are still checked for active names, not decoded.
    if (kept <= LIMITS.textBytes && /\bBT\b/.test(decoded)) {
      const text = contentText(decoded);
      kept += text.length;
      texts.push(text);
    }
  }
  const pages = Math.min(10_000, (raw.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length);
  return { ...clip(cleanText(texts.filter(Boolean).join('\n\n'))), pages };
}

/**
 * Check and extract one file. Returns what is stored: `kind`, `media`, the bytes kept (an image
 * without metadata, nothing else), the extracted `text` and the facts the owner sees.
 * @param {string} rawName
 * @param {Buffer} bytes
 */
export function extract(rawName, bytes) {
  const { name, kind } = checkName(rawName);
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Unsupported('empty', 'that file is empty');
  if (bytes.length > LIMITS.fileBytes) throw new Unsupported('too_large', `a file is at most ${LIMITS.fileBytes / 1024 / 1024} MiB`);
  const png = bytes.length >= 8 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a;
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const pdf = bytes.subarray(0, 1024).toString('latin1').includes('%PDF-');
  const sniffed = png ? 'png' : jpeg ? 'jpeg' : pdf ? 'pdf' : null;
  const base = { name, kind, media: MEDIA[kind], size: bytes.length };
  if (kind === 'text' || kind === 'markdown') {
    if (sniffed) throw new Unsupported('type_mismatch', `that file is a ${sniffed.toUpperCase()}, not text`);
    const { text, clipped } = readText(bytes);
    return { ...base, text, clipped, keep: null };
  }
  if (sniffed !== kind) throw new Unsupported('type_mismatch', `that file is not the ${kind.toUpperCase()} its name says`);
  if (kind === 'pdf') {
    const { text, clipped, pages } = pdfText(bytes);
    return { ...base, text, clipped, pages, keep: null };
  }
  const image = kind === 'png' ? stripPng(bytes) : stripJpeg(bytes);
  return { ...base, size: image.bytes.length, text: '', clipped: false, width: image.width, height: image.height, keep: image.bytes, stripped: bytes.length - image.bytes.length };
}
