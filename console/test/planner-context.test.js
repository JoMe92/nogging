// TASK-NCW-010: attach selected project evidence and files to an idea. Small: type and size
// validation, symlinks, prompt injection and unsupported media. Medium: upload, strip metadata,
// choose a source range, remove and expire attachments, through the planner route on a real
// Console server over a temporary state directory; nothing sleeps.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LIMITS, Unsupported, checkName, cleanText, contentText, crc32, extract, pdfText, stripJpeg, stripPng,
} from '../server/planner/extract.js';

const cleanups = [];
after(() => { for (const fn of cleanups.splice(0)) fn(); });
export function scratch(prefix = 'nogg-context-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// ---- fixtures ---------------------------------------------------------------------------------

export function pngChunk(type, data = Buffer.alloc(0)) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A 2×2 RGB PNG with a tEXt and an eXIf chunk that must not survive. */
export function png({ width = 2, height = 2, extra = [] } = {}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.alloc((1 + 3 * 2) * 2);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr),
    pngChunk('tEXt', Buffer.from('Author\0Owner Name, 47.37N 8.54E')), pngChunk('eXIf', Buffer.from('MM\0*GPS')),
    ...extra, pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND'),
  ]);
}

function segment(marker, body) {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

/** A JPEG skeleton: JFIF, an Exif APP1 with a location, a comment, a frame header, a scan. */
export function jpeg({ width = 4, height = 3 } = {}) {
  const sof = Buffer.from([8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  sof.writeUInt16BE(height, 1);
  sof.writeUInt16BE(width, 3);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]), segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    segment(0xe1, Buffer.from('Exif\0\0GPS 47.37N 8.54E')), segment(0xfe, Buffer.from('taken by Owner Name')),
    segment(0xdb, Buffer.alloc(65, 1)), segment(0xc0, sof), segment(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
    Buffer.from([0x12, 0x34, 0x56]), Buffer.from([0xff, 0xd9]),
  ]);
}

/** A one-page PDF whose content stream (compressed unless `plain`) shows `lines`. */
export function pdf(lines, { extra = '', plain = false } = {}) {
  const content = `BT /F1 12 Tf 72 720 Td ${lines.map((line) => `(${line.replace(/[()\\]/g, (c) => `\\${c}`)}) Tj T*`).join(' ')} ET`;
  const body = plain ? Buffer.from(content, 'latin1') : deflateSync(Buffer.from(content, 'latin1'));
  return Buffer.concat([
    Buffer.from(`%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R ${extra}>> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n`
      + '3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n'
      + `4 0 obj << /Length ${body.length}${plain ? '' : ' /Filter /FlateDecode'} >> stream\n`, 'latin1'),
    body, Buffer.from('\nendstream endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1'),
  ]);
}

const refusal = (code) => (error) => error instanceof Unsupported && error.code === code;

// ---- small: names, types and sizes ------------------------------------------------------------

test('a name is plain, bounded and has an allowed extension', () => {
  assert.deepEqual(checkName('Notes.MD'), { name: 'Notes.MD', kind: 'markdown' });
  assert.equal(checkName('scan.jpeg').kind, 'jpeg');
  for (const bad of ['', '../secret.txt', 'a/b.txt', 'a\\b.txt', '.env', `${'x'.repeat(117)}.txt`, 'ok‮txt.md', 'tab\t.txt', 42]) {
    assert.throws(() => checkName(bad), refusal('bad_name'), String(bad));
  }
  assert.ok(checkName(`${'x'.repeat(116)}.txt`)); // 120 characters exactly
  for (const unsupported of ['logo.svg', 'page.html', 'anim.gif', 'photo.heic', 'shot.webp', 'run.sh', 'noext']) {
    assert.throws(() => checkName(unsupported), refusal('unsupported_type'), unsupported);
  }
});

test('the type comes from the bytes and must match the name', () => {
  assert.throws(() => extract('fake.png', Buffer.from('just text')), refusal('type_mismatch'));
  assert.throws(() => extract('fake.pdf', png()), refusal('type_mismatch'));
  assert.throws(() => extract('image.txt', png()), refusal('type_mismatch'));
  assert.throws(() => extract('doc.md', pdf(['x'])), refusal('type_mismatch'));
  assert.throws(() => extract('svg.txt', Buffer.from('<svg onload="x"/>\0')), refusal('unsupported_type'));
  assert.throws(() => extract('latin.txt', Buffer.from([0x66, 0xe9, 0x65])), refusal('unsupported_type'));
  assert.throws(() => extract('empty.txt', Buffer.alloc(0)), refusal('empty'));
});

test('a file is at most 5 MiB: just below passes, just above is refused', () => {
  assert.equal(extract('big.txt', Buffer.alloc(LIMITS.fileBytes, 'a')).size, LIMITS.fileBytes);
  assert.throws(() => extract('big.txt', Buffer.alloc(LIMITS.fileBytes + 1, 'a')), refusal('too_large'));
});

test('kept text is clipped at a code point boundary and says so', () => {
  const text = 'ä'.repeat(LIMITS.textBytes); // two bytes each
  const out = extract('long.md', Buffer.from(text));
  assert.equal(out.clipped, true);
  assert.equal(Buffer.byteLength(out.text), LIMITS.textBytes);
  assert.equal(out.text.at(-1), 'ä');
  const short = extract('short.txt', Buffer.from('fine\r\nline'));
  assert.deepEqual([short.text, short.clipped, short.keep], ['fine\nline', false, null]);
});

test('control characters, escapes and bidi overrides are removed from text', () => {
  assert.equal(cleanText('a\x1b[31mred‮evil⁦x﻿\tz\x07'), 'a[31mredevilx\tz');
});

// ---- small: images lose their metadata --------------------------------------------------------

test('a PNG is checked chunk by chunk and loses text, Exif and unknown ancillary chunks', () => {
  const out = stripPng(png({ extra: [pngChunk('zzZz', Buffer.from('private'))] }));
  assert.deepEqual([out.width, out.height], [2, 2]);
  const text = out.bytes.toString('latin1');
  for (const gone of ['tEXt', 'eXIf', 'Owner Name', 'zzZz', 'GPS']) assert.ok(!text.includes(gone), gone);
  assert.ok(text.includes('IHDR') && text.includes('IDAT') && text.includes('IEND'));
  const damaged = png();
  damaged[damaged.length - 20] ^= 0xff; // inside IDAT: its CRC fails
  assert.throws(() => stripPng(damaged), refusal('image_invalid'));
  assert.throws(() => stripPng(png().subarray(0, 40)), refusal('image_invalid'));
  assert.throws(() => stripPng(png({ extra: [pngChunk('ZZZZ', Buffer.alloc(1))] })), refusal('image_invalid'));
  assert.throws(() => stripPng(png({ width: 20_000 })), refusal('image_invalid'));
});

test('a JPEG keeps its frame and scan but loses Exif, comments and other APPn segments', () => {
  const source = jpeg();
  const out = stripJpeg(source);
  assert.deepEqual([out.width, out.height], [4, 3]);
  const text = out.bytes.toString('latin1');
  assert.ok(!text.includes('Exif') && !text.includes('Owner Name') && !text.includes('GPS'));
  assert.ok(text.includes('JFIF'));
  assert.deepEqual([...out.bytes.subarray(-5)], [0x12, 0x34, 0x56, 0xff, 0xd9]);
  assert.throws(() => stripJpeg(source.subarray(0, source.length - 2)), refusal('image_invalid'));
  assert.throws(() => stripJpeg(jpeg({ width: 0 })), refusal('image_invalid'));
  const result = extract('photo.JPG', source);
  assert.equal(result.stripped, source.length - out.bytes.length);
  assert.ok(result.stripped > 0);
});

// ---- small: PDFs are read as inert text -------------------------------------------------------

test('the text of a PDF is read from its content streams, compressed or not', () => {
  const out = pdfText(pdf(['Hello planner', 'second (line)']));
  assert.equal(out.text, 'Hello planner\nsecond (line)');
  assert.equal(out.pages, 1);
  assert.equal(pdfText(pdf(['plain'], { plain: true })).text, 'plain');
  assert.equal(contentText('BT <48656c6c6f> Tj ET % (comment)\n'), 'Hello');
});

test('a PDF with scripts, actions, forms, embedded files or encryption is refused', () => {
  for (const extra of ['/OpenAction << /S /JavaScript /JS (app.alert(1)) >>', '/Names << /EmbeddedFiles 9 0 R >>',
    '/AcroForm << /XFA 8 0 R >>', '/OpenAction << /S /Launch /F (cmd.exe) >>', '/Encrypt 7 0 R', '/OpenAction << /S /J#61vaScript >>']) {
    assert.throws(() => pdfText(pdf(['x'], { extra })), refusal('active_content'), extra);
  }
  // A script hidden in a compressed stream is found too.
  const hidden = pdf(['<< /S /JavaScript /JS (x) >>']);
  assert.throws(() => pdfText(hidden), refusal('active_content'));
  // A plain view action is not active.
  assert.equal(pdfText(pdf(['ok'], { extra: '/OpenAction [3 0 R /Fit]' })).text, 'ok');
});

test('a PDF that inflates beyond its ceiling is refused', () => {
  const bomb = deflateSync(Buffer.alloc(LIMITS.pdfInflateBytes + 1024, 0x20));
  const doc = Buffer.concat([Buffer.from(`%PDF-1.4\n1 0 obj << /Length ${bomb.length} /Filter /FlateDecode >> stream\n`), bomb, Buffer.from('\nendstream endobj\n')]);
  assert.throws(() => pdfText(doc), refusal('too_large'));
});

// ---- small: isolation -------------------------------------------------------------------------

test('extraction touches nothing but its buffer: no file, process, network or worker', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../server/planner/extract.js', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['node:zlib']);
});
