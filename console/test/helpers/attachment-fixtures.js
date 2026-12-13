// Attachment fixtures for the planner context tests (TASK-NCW-010): a PNG and a JPEG that carry
// metadata to be stripped, and a PDF whose content stream shows given lines. Shared by
// planner-context.test.js and scripts/console-planner-context.test.sh.
import { deflateSync } from 'node:zlib';
import { crc32 } from '../../server/planner/extract.js';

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

