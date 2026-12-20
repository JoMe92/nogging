// TASK-CIM-002 (console-chat-images-and-model-switch Decision 1): images for the orchestrator chat.
// Small: the store's checks (magic bytes, size, pixels, unsent cap, metadata removal) and the audit's
// allow-list. Medium: the upload and send routes on a real server on 127.0.0.1 port 0 with a fake nogg.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import {
  IMAGE_MAX_BYTES, IMAGES_DIR, READ_TIDY_INTERVAL_MS, INDEX_FILE, INDEX_SAVE_FAILED, INDEX_TEMP_MAX_AGE_MS, STORE_MAX_BYTES, STORE_MAX_FILES, UNSENT_MAX, createImageStore, deviceHash, imageSize, parseImageBody, sniffType, stripMetadata,
} from '../server/chat-images.js';
import { appendChatAudit, textDigest } from '../server/chat-send.js';
import { createConsoleServer } from '../server/server.js';
import { csrfToken } from '../server/csrf.js';
import plannerRoute from '../server/routes/planner.js';
import chatSendRoute from '../server/routes/chat-send.js';
import chatImagesRoute from '../server/routes/chat-images.js';
import { AUDIT_FILE } from '../server/audit.js';
import { GRANTS_DIR } from '../server/grants.js';
import { ROUTES } from '../server/routes/index.js';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const SECRET = Buffer.alloc(32, 7);
const TARGET = 'nogg-orchestrator-demo';
const KEY = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const cleanups = [];
after(() => { for (const fn of cleanups.splice(0)) fn(); });

function project() {
  const root = mkdtempSync(join(tmpdir(), 'nogg-chat-images-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  return { root, stateDir };
}

// --- fixtures ----------------------------------------------------------------------------------

const seg = (marker, payload) => {
  const head = Buffer.alloc(4);
  head[0] = 0xff; head[1] = marker; head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
};
/** A JPEG with APP0, an Exif APP1 holding a GPS marker, a COM segment, SOF0 and a scan. */
export function jpeg({ width = 64, height = 48, exif = 'GPS-SECRET-48.1N' } = {}) {
  const sof = Buffer.alloc(15);
  sof[0] = 8; sof.writeUInt16BE(height, 1); sof.writeUInt16BE(width, 3); sof[5] = 3;
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    seg(0xe1, Buffer.from(`Exif\0\0${exif}`, 'latin1')), seg(0xfe, Buffer.from('COMMENT-SECRET')), seg(0xc0, sof),
    seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])), Buffer.from([1, 2, 3, 4]), Buffer.from([0xff, 0xd9])]);
}
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
/** A PNG with IHDR, tEXt, eXIf, tIME, IDAT and IEND. */
export function png({ width = 64, height = 48 } = {}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from('Author\0TEXT-SECRET')), chunk('eXIf', Buffer.from('EXIF-SECRET')),
    chunk('tIME', Buffer.alloc(7)), chunk('IDAT', Buffer.from([1, 2, 3])), chunk('IEND', Buffer.alloc(0))]);
}

// --- small -------------------------------------------------------------------------------------

test('metadata segments and chunks are removed from JPEG and PNG', () => {
  const j = stripMetadata(jpeg(), 'image/jpeg');
  assert.equal(sniffType(j), 'image/jpeg');
  for (const secret of ['GPS-SECRET', 'COMMENT-SECRET']) assert.ok(!j.includes(secret), secret);
  assert.ok(j.includes('JFIF'), 'APP0 stays');
  assert.deepEqual(imageSize(j, 'image/jpeg'), { width: 64, height: 48 });
  assert.ok(j.subarray(-6).equals(Buffer.from([1, 2, 3, 4, 0xff, 0xd9])), 'the scan data is kept');
  const trailed = stripMetadata(Buffer.concat([jpeg(), Buffer.from('TRAILER-SECRET')]), 'image/jpeg');
  assert.ok(!trailed.includes('TRAILER-SECRET') && trailed.subarray(-2).equals(Buffer.from([0xff, 0xd9])), 'nothing after EOI is kept');
  assert.ok(!stripMetadata(Buffer.concat([png(), Buffer.from('TRAILER-SECRET')]), 'image/png').includes('TRAILER-SECRET'), 'nothing after IEND is kept');
  // A progressive JPEG with an APP1 or COM marker after its first scan is refused, not passed on.
  const base = jpeg();
  for (const marker of [0xe1, 0xfe]) {
    const later = Buffer.concat([base.subarray(0, -2), seg(marker, Buffer.from('LATE-SECRET')), seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])), Buffer.from([5, 0xff, 0xd9])]);
    assert.equal(stripMetadata(later, 'image/jpeg'), null, `marker ${marker.toString(16)} after the first scan`);
  }
  const p = stripMetadata(png(), 'image/png');
  for (const secret of ['TEXT-SECRET', 'EXIF-SECRET', 'tIME']) assert.ok(!p.includes(secret), secret);
  assert.ok(p.includes('IDAT') && p.includes('IEND'));
  assert.deepEqual(imageSize(p, 'image/png'), { width: 64, height: 48 });
});

test('a type whose magic bytes differ, an image over 6 MiB or over 8192 px, and a 21st unsent upload are refused and store nothing', () => {
  const { stateDir } = project();
  const store = createImageStore({ stateDir, now: () => NOW });
  const dir = join(stateDir, IMAGES_DIR);
  const files = () => { try { return readdirSync(dir).filter((n) => n !== INDEX_FILE).length; } catch { return 0; } };
  assert.equal(store.put({ sessionHash: 'h', type: 'image/png', data: jpeg() }).code, 'type_mismatch');
  assert.equal(store.put({ sessionHash: 'h', type: 'image/jpeg', data: Buffer.from('GIF89a....') }).code, 'type_mismatch');
  const big = Buffer.concat([jpeg(), Buffer.alloc(IMAGE_MAX_BYTES)]);
  assert.equal(store.put({ sessionHash: 'h', type: 'image/jpeg', data: big }).code, 'too_large');
  assert.equal(store.put({ sessionHash: 'h', type: 'image/jpeg', data: jpeg({ width: 8193 }) }).code, 'too_many_pixels');
  assert.equal(store.put({ sessionHash: 'h', type: 'image/png', data: png({ height: 9000 }) }).code, 'too_many_pixels');
  // Malformed PNGs: a bad chunk CRC and an IHDR whose length is not 13.
  const badCrc = png();
  badCrc[badCrc.length - 20] ^= 0xff;
  assert.equal(store.put({ sessionHash: 'h', type: 'image/png', data: badCrc }).code, 'bad_image');
  const ihdr = Buffer.alloc(14);
  ihdr.writeUInt32BE(64, 0); ihdr.writeUInt32BE(48, 4);
  const longIhdr = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', Buffer.from([1])), chunk('IEND', Buffer.alloc(0))]);
  assert.equal(store.put({ sessionHash: 'h', type: 'image/png', data: longIhdr }).code, 'bad_image');
  assert.equal(files(), 0, 'nothing is stored');
  for (let i = 0; i < UNSENT_MAX; i += 1) assert.equal(store.put({ sessionHash: 'h', type: 'image/png', data: png() }).ok, true);
  assert.equal(store.put({ sessionHash: 'h', type: 'image/png', data: png() }).code, 'too_many_images');
  assert.equal(files(), UNSENT_MAX);
  assert.equal(store.put({ sessionHash: 'other', type: 'image/png', data: png() }).ok, true, 'the cap is per login session');
  const body = (doc) => Buffer.from(JSON.stringify(doc));
  assert.equal(parseImageBody(body({ type: 'image/gif', data: 'AAAA' })).code, 'unsupported_type');
  assert.equal(parseImageBody(body({ type: 'image/png', data: 'not base64!' })).code, 'bad_request');
  assert.equal(parseImageBody(body({ type: 'image/png', data: 'AAAA', path: '/x' })).code, 'bad_request');
});

// --- TASK-CIM-003: retention -------------------------------------------------------------------

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** A store on an injected clock that the test moves forward. */
function clocked(caps = {}) {
  const { stateDir } = project();
  const clock = { t: NOW };
  const ids = [];
  let n = 0;
  const store = createImageStore({ stateDir, now: () => clock.t, random: () => { n += 1; return n.toString(16).padStart(32, '0'); }, ...caps });
  const dir = join(stateDir, IMAGES_DIR);
  // The index file is the store's own bookkeeping, not an image.
  const names = () => { try { return readdirSync(dir).filter((n) => n !== INDEX_FILE).sort(); } catch { return []; } };
  return { stateDir, store, clock, dir, names, ids };
}

test('an unsent upload older than one hour is removed and its id is then refused', () => {
  const { store, clock, names } = clocked();
  const id = store.put({ sessionHash: 'h', type: 'image/png', data: png() }).id;
  clock.t += HOUR;
  assert.equal(store.owns('h', [id]), true, 'one hour is still within the limit');
  clock.t += 1;
  assert.equal(store.owns('h', [id]), false, 'an expired id is refused');
  assert.deepEqual(names(), [], 'its file is removed');
  assert.equal(store.unsent('h'), 0);
});

test('a sent image older than 14 days is removed', () => {
  const { store, clock, names } = clocked();
  const id = store.put({ sessionHash: 'h', type: 'image/png', data: png() }).id;
  clock.t += 30 * 60 * 1000;
  store.markSent([id]); // sent half an hour after its upload: the 14 days count from the send
  clock.t += 2 * HOUR;
  store.prune();
  assert.deepEqual(names(), [`${id}.png`], 'a sent image outlives the one-hour limit');
  clock.t = NOW + 30 * 60 * 1000 + 14 * DAY;
  store.prune();
  assert.deepEqual(names(), [`${id}.png`], '14 days after the send it is still kept');
  clock.t += 1;
  store.prune();
  assert.deepEqual(names(), []);
});

test('a file from an earlier Console process ages as unsent from its modification time, clamped to now, and can never be sent', () => {
  const { stateDir, dir, names } = clocked();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const old = `${'e'.repeat(32)}.jpg`;
  const young = `${'f'.repeat(32)}.png`;
  const future = `${'d'.repeat(32)}.png`;
  for (const name of [old, young, future]) writeFileSync(join(dir, name), png(), { mode: 0o600 });
  writeFileSync(join(dir, 'notes.txt'), 'kept: not an image name');
  const at = (name, t) => utimesSync(join(dir, name), t / 1000, t / 1000);
  at(old, NOW - 2 * HOUR);
  at(young, NOW - 30 * 60 * 1000);
  at(future, NOW + 30 * DAY);
  const clock = { t: NOW };
  const fresh = createImageStore({ stateDir, now: () => clock.t });
  assert.equal(fresh.prune(), 1, 'an orphan older than one hour goes, not after 14 days');
  assert.deepEqual(names(), ['notes.txt', young, future].sort());
  assert.equal(fresh.owns('h', ['f'.repeat(32)]), false);
  clock.t = NOW + HOUR + 1;
  fresh.prune();
  assert.deepEqual(names(), ['notes.txt'], 'a modification time in the future counts as now');
});

test('a link or a directory named like an image is never touched, and a linked image directory is not pruned', async () => {
  const { symlinkSync, lstatSync } = await import('node:fs');
  const { stateDir, dir, names } = clocked();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const outside = join(stateDir, 'outside.png');
  writeFileSync(outside, png());
  const old = (NOW - 30 * DAY) / 1000;
  utimesSync(outside, old, old);
  symlinkSync(outside, join(dir, `${'a'.repeat(32)}.png`));
  mkdirSync(join(dir, `${'b'.repeat(32)}.jpg`));
  utimesSync(join(dir, `${'b'.repeat(32)}.jpg`), old, old);
  const store = createImageStore({ stateDir, now: () => NOW, maxFiles: 0 });
  assert.equal(store.prune(), 0, 'nothing it may remove');
  assert.deepEqual(names(), [`${'a'.repeat(32)}.png`, `${'b'.repeat(32)}.jpg`]);
  assert.ok(lstatSync(outside).isFile(), 'the link target stays');
  // The image directory itself a link: prune refuses and removes nothing.
  const { stateDir: other } = clocked();
  const real = join(other, 'real');
  mkdirSync(real, { mode: 0o700 });
  writeFileSync(join(real, `${'c'.repeat(32)}.png`), png());
  utimesSync(join(real, `${'c'.repeat(32)}.png`), old, old);
  symlinkSync(real, join(other, IMAGES_DIR));
  assert.throws(() => createImageStore({ stateDir: other, now: () => NOW }).prune());
  assert.deepEqual(readdirSync(real), [`${'c'.repeat(32)}.png`]);
  assert.equal(chatImagesRoute.start({ stateDir: other, now: () => NOW }), null, 'the start hook skips it quietly');
  assert.deepEqual(readdirSync(real), [`${'c'.repeat(32)}.png`]);
});

test('the Console start prunes the store', () => {
  const { stateDir, dir, names } = clocked();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, `${'a'.repeat(32)}.png`), png(), { mode: 0o600 });
  const old = (NOW - 2 * HOUR) / 1000;
  utimesSync(join(dir, `${'a'.repeat(32)}.png`), old, old);
  chatImagesRoute.start({ stateDir, now: () => NOW });
  assert.deepEqual(names(), []);
});

test('a reserved image is never evicted, unsent go before sent, and a full store answers 507 store_full', () => {
  const { store, clock, names } = clocked({ maxFiles: 3, maxBytes: 1e9 });
  const put = (hash) => { const r = store.put({ sessionHash: hash, type: 'image/png', data: png() }); clock.t += 1; return r; };
  const sentOld = put('s').id;
  store.markSent([sentOld]);
  const inFlight = put('a').id;
  assert.equal(store.reserve('a', [inFlight]), true);
  const unsent = put('b').id;
  const next = put('c').id;
  assert.deepEqual(names(), [inFlight, sentOld, next].map((id) => `${id}.png`).sort(), 'the unsent one went before the older sent one');
  const later = put('d').id;
  assert.deepEqual(names(), [inFlight, sentOld, later].map((id) => `${id}.png`).sort(), 'the unsent one goes again; the reserved image stays');
  store.markSent([inFlight, later]);
  const last = put('e').id;
  assert.deepEqual(names(), [inFlight, later, last].map((id) => `${id}.png`).sort(), 'with no unsent one left the oldest sent one goes');
  assert.ok(unsent && later);
  // Only reserved images left: nothing may go, the upload is refused and nothing is written.
  const tight = clocked({ maxFiles: 1, maxBytes: 1e9 });
  const held = tight.store.put({ sessionHash: 'a', type: 'image/png', data: png() }).id;
  tight.store.reserve('a', [held]);
  const full = tight.store.put({ sessionHash: 'b', type: 'image/png', data: png() });
  assert.deepEqual([full.status, full.code], [507, 'store_full']);
  assert.deepEqual(tight.names(), [`${held}.png`]);
});

test('with 500 files or 200 MiB the oldest go first', () => {
  assert.equal(STORE_MAX_FILES, 500);
  assert.equal(STORE_MAX_BYTES, 200 * 1024 * 1024);
  // The same rule with small caps, so a few small files show it.
  const { store, clock, dir, names } = clocked({ maxFiles: 3, maxBytes: 1000 });
  const first = [];
  for (let i = 0; i < 3; i += 1) {
    const id = store.put({ sessionHash: 'h', type: 'image/png', data: png() }).id;
    store.markSent([id]);
    first.push(id);
    clock.t += 1;
  }
  const next = store.put({ sessionHash: 'h', type: 'image/png', data: png() }).id;
  assert.deepEqual(names(), [first[1], first[2], next].map((id) => `${id}.png`).sort(), 'the file cap holds, the oldest went');
  // The byte cap: old large files go first until the total is within the cap.
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { mode: 0o700 });
  const file = (name, bytes, ageHours) => {
    const path = join(dir, name);
    writeFileSync(path, Buffer.alloc(bytes), { mode: 0o600 });
    const t = (clock.t - ageHours * 10 * 60 * 1000) / 1000; // ten-minute steps: orphans live one hour
    utimesSync(path, t, t);
  };
  file(`${'a'.repeat(32)}.jpg`, 600, 3);
  file(`${'b'.repeat(32)}.jpg`, 300, 2);
  file(`${'c'.repeat(32)}.jpg`, 150, 1);
  assert.equal(store.prune(), 1);
  assert.deepEqual(names(), [`${'b'.repeat(32)}.jpg`, `${'c'.repeat(32)}.jpg`]);
});

test('the audit line holds images and image_bytes but no id, path or data', () => {
  const { stateDir } = project();
  const id = 'a'.repeat(32);
  const line = appendChatAudit(stateDir, { act: 'chat-send', sessionHash: 'a'.repeat(16), device: 'b'.repeat(16), target: TARGET,
    agent: 'claude', outcome: 'started', length: 0, digest: textDigest(''), images: 2, imageBytes: 1234, ids: [id], path: '/tmp/x' }, { now: () => NOW });
  assert.equal(line.images, 2);
  assert.equal(line.image_bytes, 1234);
  const stored = readFileSync(join(stateDir, AUDIT_FILE), 'utf8');
  assert.ok(!stored.includes(id) && !stored.includes('/tmp/x') && !stored.includes(IMAGES_DIR));
  const plain = appendChatAudit(stateDir, { act: 'chat-send', sessionHash: 'a'.repeat(16), device: 'b'.repeat(16), target: TARGET,
    agent: 'claude', outcome: 'started', length: 1, digest: textDigest('x') }, { now: () => NOW });
  assert.equal('images' in plain, false, 'a message without images keeps its old fields');
});

test('the upload route sits before the planner route and matches only its own path', () => {
  assert.ok(ROUTES.indexOf(chatImagesRoute) >= 0 && ROUTES.indexOf(chatImagesRoute) < ROUTES.indexOf(plannerRoute));
  assert.deepEqual(chatImagesRoute.match('/api/v1/planner/chat-images'), { kind: 'upload' });
  assert.equal(chatImagesRoute.match('/api/v1/planner/chat-images/x'), null);
});

// --- TASK-CAI-002: the index ------------------------------------------------------------------

const PHONE = deviceHash('device-phone');
const LAPTOP = deviceHash('device-laptop');

test('after a restart a sent image keeps its device and ages from its send; an unsent one still goes after one hour', () => {
  const { stateDir, store, clock, names } = clocked();
  const sent = store.put({ sessionHash: 'a'.repeat(16), deviceHash: PHONE, type: 'image/png', data: png() }).id;
  const unsent = store.put({ sessionHash: 'a'.repeat(16), deviceHash: PHONE, type: 'image/jpeg', data: jpeg() }).id;
  clock.t += 30 * 60 * 1000;
  store.markSent([sent]);
  // A new Console process on the same state directory.
  const again = createImageStore({ stateDir, now: () => clock.t });
  assert.equal(again.readOwn(PHONE, sent)?.type, 'image/png', 'the uploading device reads it after the restart');
  assert.equal(again.readOwn(LAPTOP, sent), null, 'another device does not');
  assert.equal(again.readOwn(PHONE, unsent), null, 'an unsent image is never read');
  clock.t = NOW + HOUR + 1;
  again.prune();
  assert.deepEqual(names(), [`${sent}.png`], 'the unsent upload went after one hour across the restart');
  clock.t = NOW + 30 * 60 * 1000 + 14 * DAY + 1;
  const third = createImageStore({ stateDir, now: () => clock.t });
  assert.equal(third.readOwn(PHONE, sent), null);
  assert.deepEqual(names(), [], 'the sent image went 14 days after its send');
});

// --- TASK-CHF-003: reads tidy at a bounded pace --------------------------------------------------

test('many reads within a minute tidy the store once; the next minute tidies again', () => {
  const { stateDir, clock, dir } = clocked();
  const store = createImageStore({ stateDir, now: () => clock.t });
  const id = store.put({ sessionHash: 'a'.repeat(16), deviceHash: PHONE, type: 'image/png', data: png() }).id;
  store.markSent([id]);
  const reader = createImageStore({ stateDir, now: () => clock.t });
  // An orphan file shows whether a read scanned the directory: a scan of an aged orphan removes it.
  const orphan = () => writeFileSync(join(dir, `${'f'.repeat(32)}.png`), png(), { mode: 0o600 });
  const old = (NOW - 2 * HOUR) / 1000;
  orphan(); utimesSync(join(dir, `${'f'.repeat(32)}.png`), old, old);
  assert.equal(reader.readOwn(PHONE, id)?.type, 'image/png');
  assert.equal(readdirSync(dir).includes(`${'f'.repeat(32)}.png`), false, 'the first read tidies');
  orphan(); utimesSync(join(dir, `${'f'.repeat(32)}.png`), old, old);
  for (let i = 0; i < 50; i += 1) {
    clock.t += 1000;
    assert.equal(reader.readOwn(PHONE, id)?.type, 'image/png');
  }
  assert.equal(readdirSync(dir).includes(`${'f'.repeat(32)}.png`), true, 'reads within the minute do not scan again');
  clock.t = NOW + READ_TIDY_INTERVAL_MS;
  reader.readOwn(PHONE, id);
  assert.equal(readdirSync(dir).includes(`${'f'.repeat(32)}.png`), false, 'a read a minute later tidies again');
});

test('an image that expires between tidies is refused at once', () => {
  const { stateDir, clock } = clocked();
  const store = createImageStore({ stateDir, now: () => clock.t });
  const id = store.put({ sessionHash: 'a'.repeat(16), deviceHash: PHONE, type: 'image/png', data: png() }).id;
  store.markSent([id]);
  clock.t = NOW + 14 * DAY - 1000;
  assert.equal(store.readOwn(PHONE, id)?.type, 'image/png', 'read (and tidied) just before expiry');
  clock.t = NOW + 14 * DAY + 1;
  assert.equal(store.readOwn(PHONE, id), null, 'refused within the minute, without a tidy');
});

test('a tidy removes an old temporary index file and keeps a fresh one (TASK-CHF-004)', () => {
  const { store, clock, dir } = clocked();
  store.put({ sessionHash: 'a'.repeat(16), deviceHash: PHONE, type: 'image/png', data: png() });
  const oldTemp = join(dir, `.index-${'1'.repeat(16)}.tmp`);
  const freshTemp = join(dir, `.index-${'2'.repeat(16)}.tmp`);
  writeFileSync(oldTemp, '{}', { mode: 0o600 });
  writeFileSync(freshTemp, '{}', { mode: 0o600 });
  const old = (NOW - INDEX_TEMP_MAX_AGE_MS - 1000) / 1000;
  utimesSync(oldTemp, old, old);
  utimesSync(freshTemp, NOW / 1000, NOW / 1000);
  clock.t = NOW;
  store.prune();
  const left = readdirSync(dir);
  assert.equal(left.includes(`.index-${'1'.repeat(16)}.tmp`), false, 'the old temporary file goes');
  assert.equal(left.includes(`.index-${'2'.repeat(16)}.tmp`), true, 'the fresh one stays');
});

test('a failed index save logs one safe line per failure streak (TASK-CHF-004)', () => {
  const { stateDir } = project();
  const lines = [];
  const store = createImageStore({ stateDir, now: () => NOW, logError: (line) => lines.push(line) });
  const first = store.put({ sessionHash: 'a'.repeat(16), deviceHash: PHONE, type: 'image/png', data: png() }).id;
  const index = join(stateDir, IMAGES_DIR, INDEX_FILE);
  rmSync(index, { force: true });
  mkdirSync(index);
  writeFileSync(join(index, 'keep'), 'x');
  const second = store.put({ sessionHash: 'a'.repeat(16), deviceHash: PHONE, type: 'image/png', data: png() }).id;
  store.markSent([first]);
  assert.deepEqual(lines, [INDEX_SAVE_FAILED], 'one line for the whole streak');
  for (const secret of [first, second, stateDir, IMAGES_DIR]) assert.equal(lines[0].includes(secret), false);
  assert.equal(store.readOwn(PHONE, first)?.type, 'image/png', 'the in-memory state stays');
  rmSync(index, { recursive: true });
  store.markSent([second]);
  assert.equal(lines.length, 1, 'a successful save ends the streak quietly');
  rmSync(index);
  mkdirSync(index);
  writeFileSync(join(index, 'keep'), 'x');
  store.put({ sessionHash: 'a'.repeat(16), deviceHash: PHONE, type: 'image/png', data: png() });
  assert.deepEqual(lines, [INDEX_SAVE_FAILED, INDEX_SAVE_FAILED], 'a new streak logs again');
});

test('a broken index makes every file an orphan that is never read and goes within the hour', () => {
  for (const broken of ['{not json', JSON.stringify({ version: 1, images: { ['a'.repeat(32)]: { ext: 'gif' } } }), '[]']) {
    const { stateDir, store, clock, dir, names } = clocked();
    const id = store.put({ sessionHash: 'a'.repeat(16), deviceHash: PHONE, type: 'image/png', data: png() }).id;
    store.markSent([id]);
    writeFileSync(join(dir, INDEX_FILE), broken, { mode: 0o600 });
    const again = createImageStore({ stateDir, now: () => clock.t });
    assert.equal(again.readOwn(PHONE, id), null, `no read with index ${broken}`);
    clock.t += HOUR + 1;
    again.prune();
    assert.deepEqual(names(), []);
  }
  // A linked or group-readable index counts as empty too.
  const { stateDir, store, dir } = clocked();
  const id = store.put({ sessionHash: 'a'.repeat(16), deviceHash: PHONE, type: 'image/png', data: png() }).id;
  store.markSent([id]);
  chmodSync(join(dir, INDEX_FILE), 0o644);
  assert.equal(createImageStore({ stateDir, now: () => NOW }).readOwn(PHONE, id), null);
});

test('the index is 0600 and holds hashes only, never a login session id, a device id or a path', () => {
  const { stateDir, store, dir } = clocked();
  const id = store.put({ sessionHash: 'a'.repeat(16), deviceHash: deviceHash('device-secret-id'), type: 'image/png', data: png() }).id;
  store.markSent([id]);
  assert.equal(statSync(join(dir, INDEX_FILE)).mode & 0o777, 0o600);
  const text = readFileSync(join(dir, INDEX_FILE), 'utf8');
  assert.ok(!text.includes('device-secret-id') && !text.includes(stateDir) && !text.includes('/'), text);
  const entry = JSON.parse(text).images[id];
  assert.deepEqual(Object.keys(entry).sort(), ['bytes', 'created', 'device', 'ext', 'sent_at', 'session']);
  assert.match(entry.device, /^[0-9a-f]{64}$/);
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.tmp')), [], 'no temporary file is left');
});

test('a read refuses a replaced, linked or widened file the same way as an unknown id', async () => {
  const { symlinkSync } = await import('node:fs');
  const { store, dir } = clocked();
  const put = () => { const id = store.put({ sessionHash: 'a'.repeat(16), deviceHash: PHONE, type: 'image/png', data: png() }).id; store.markSent([id]); return id; };
  const widened = put();
  chmodSync(join(dir, `${widened}.png`), 0o644);
  const swapped = put();
  writeFileSync(join(dir, `${swapped}.png`), jpeg(), { mode: 0o600 });
  const linked = put();
  rmSync(join(dir, `${linked}.png`));
  writeFileSync(join(dir, 'x.png'), png(), { mode: 0o600 });
  symlinkSync(join(dir, 'x.png'), join(dir, `${linked}.png`));
  for (const id of [widened, swapped, linked, 'f'.repeat(32), '../x']) assert.equal(store.readOwn(PHONE, id), null, id);
  assert.equal(store.readOwn(PHONE, put())?.data.subarray(0, 4).toString('latin1'), '\x89PNG');
});

// --- medium: a real server ---------------------------------------------------------------------

async function startConsole({ decode = null, routes = [chatSendRoute, chatImagesRoute, plannerRoute], now = () => NOW, deliver = async () => ({ result: 'started' }) } = {}) {
  const where = project();
  const sends = [];
  const nogg = {
    ticket: async (verb, args, options = {}) => {
      const grant = JSON.parse(readFileSync(join(where.stateDir, GRANTS_DIR, `${args[1]}.json`), 'utf8'));
      sends.push({ verb, params: grant.params, stdin: options.stdinText });
      return deliver();
    },
  };
  const sessionCheck = {
    check: (req) => (req.headers['x-test-session']
      ? { ok: true, session: { id: String(req.headers['x-test-session']) } }
      : { ok: false, status: 401, code: 'login_required', message: 'log in' }),
  };
  const deps = { stateDir: where.stateDir, root: where.root, secrets: { current: () => SECRET }, nogg, now };
  if (decode) {
    // A spy store: it records whether the body ever reached the decoding step.
    const real = createImageStore({ stateDir: where.stateDir, now: () => NOW });
    deps.imageStore = { ...real, put: (...a) => { decode.push(1); return real.put(...a); } };
  }
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck, routes, deps,
  });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  return { ...where, port, sends };
}

function browser(port, session = 'sess-1') {
  let cookie = null;
  const origin = `http://127.0.0.1:${port}`;
  const post = async (path, body, extra = {}) => {
    const headers = { 'x-test-session': session, origin, 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, session),
      ...(cookie ? { cookie } : {}), ...extra };
    for (const [k, v] of Object.entries(headers)) if (v === null) delete headers[k];
    const answer = await fetch(`${origin}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const set = answer.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: answer.status, body: await answer.json() };
  };
  return { post, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}
const upload = (data, type) => ({ type, data: data.toString('base64') });

test('a JPEG and a PNG upload are stored 0600 under chat-images and answer only an id', async () => {
  const where = await startConsole();
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const one = await b.post('/api/v1/planner/chat-images', upload(jpeg(), 'image/jpeg'));
  const two = await b.post('/api/v1/planner/chat-images', upload(png(), 'image/png'));
  for (const answer of [one, two]) {
    assert.equal(answer.status, 201);
    assert.deepEqual(Object.keys(answer.body), ['id']);
    assert.match(answer.body.id, /^[0-9a-f]{32}$/);
  }
  const dir = join(where.stateDir, IMAGES_DIR);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(dir).sort(), [`${one.body.id}.jpg`, `${two.body.id}.png`, INDEX_FILE].sort());
  for (const name of readdirSync(dir)) assert.equal(statSync(join(dir, name)).mode & 0o777, 0o600);
  assert.ok(!readFileSync(join(dir, `${one.body.id}.jpg`)).includes('GPS-SECRET'), 'stored without metadata');
});

test('an upload without login, enrolled device, CSRF or own Origin is refused before decoding', async () => {
  const decode = [];
  const where = await startConsole({ decode });
  const b = browser(where.port);
  const image = upload(jpeg(), 'image/jpeg');
  assert.equal((await b.post('/api/v1/planner/chat-images', image)).body.error.code, 'owner_required');
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  assert.equal((await b.post('/api/v1/planner/chat-images', image, { 'x-test-session': null })).status, 401);
  assert.equal((await b.post('/api/v1/planner/chat-images', image, { 'x-nogg-csrf': null })).body.error.code, 'csrf_required');
  const foreign = await b.post('/api/v1/planner/chat-images', image, { origin: 'http://evil.example' });
  assert.equal(foreign.status, 403);
  assert.equal(decode.length, 0, 'no refused request reached the image store');
  assert.equal(readdirSync(where.stateDir).includes(IMAGES_DIR), false, 'nothing was stored');
  assert.equal((await b.post('/api/v1/planner/chat-images', image)).status, 201);
  assert.equal(decode.length, 1);
});

test('a send carries its own images in the grant, and a send naming another session\'s image id is refused', async () => {
  const where = await startConsole();
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const mine = (await b.post('/api/v1/planner/chat-images', upload(jpeg(), 'image/jpeg'))).body.id;
  const other = browser(where.port, 'sess-2');
  other.cookie = b.cookie; // the same enrolled device, another login session
  const theirs = (await other.post('/api/v1/planner/chat-images', upload(png(), 'image/png'))).body.id;
  assert.match(theirs, /^[0-9a-f]{32}$/);
  const message = (images, over = {}) => ({ idempotency_key: KEY, text: 'Schau mal', confirmed: true, agent: 'claude', conversation: 'c-1', images, ...over });
  const refused = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message([mine, theirs]));
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'unknown_image');
  assert.equal(where.sends.length, 0, 'nothing reaches nogg');
  assert.equal((await b.post(`/api/v1/planner/chat-send/${TARGET}`, message([mine, mine]))).body.error.code, 'bad_request');
  const sent = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message([mine], { text: '' }));
  assert.equal(sent.status, 200, 'with an image the text may be empty');
  assert.deepEqual(where.sends[0].params.images, [mine]);
  assert.equal(where.sends[0].stdin, '');
  const resend = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message([mine], { idempotency_key: '1b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d' }));
  assert.equal(resend.body.error.code, 'unknown_image', 'an image already sent is refused');
  assert.equal(where.sends.length, 1);
  const audit = readFileSync(join(where.stateDir, AUDIT_FILE), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const done = audit.find((l) => l.act === 'chat-send' && l.outcome === 'started');
  assert.equal(done.images, 1);
  assert.ok(done.image_bytes > 0);
  assert.ok(!JSON.stringify(audit).includes(mine), 'the audit holds no image id');
});

test('a send carrying an image id older than one hour is refused and nothing is sent', async () => {
  const clock = { t: NOW };
  const where = await startConsole({ now: () => clock.t });
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const id = (await b.post('/api/v1/planner/chat-images', upload(jpeg(), 'image/jpeg'))).body.id;
  clock.t += 60 * 60 * 1000 + 1;
  const refused = await b.post(`/api/v1/planner/chat-send/${TARGET}`,
    { idempotency_key: KEY, text: 'Schau', confirmed: true, agent: 'claude', conversation: 'c-1', images: [id] });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'unknown_image');
  assert.equal(where.sends.length, 0);
  assert.deepEqual(readdirSync(join(where.stateDir, IMAGES_DIR)).filter((n) => n !== INDEX_FILE), [], 'the expired file is gone');
});

/** Uploads and sends one JPEG from an enrolled browser; returns its id and stored bytes. */
async function sentImage(where, b) {
  const id = (await b.post('/api/v1/planner/chat-images', upload(jpeg(), 'image/jpeg'))).body.id;
  const sent = await b.post(`/api/v1/planner/chat-send/${TARGET}`,
    { idempotency_key: KEY, text: 'x', confirmed: true, agent: 'claude', conversation: 'c-1', images: [id] });
  assert.equal(sent.status, 200);
  return { id, stored: readFileSync(join(where.stateDir, IMAGES_DIR, `${id}.jpg`)) };
}
const read = (where, path, { session = 'sess-1', cookie = null, csrf = true } = {}) => fetch(`http://127.0.0.1:${where.port}${path}`, {
  headers: { ...(session ? { 'x-test-session': session } : {}), ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-nogg-csrf': csrfToken(SECRET, session ?? 'none') } : {}) },
});

// TASK-CAI-002 rewrites the TASK-CIM-003 negative test: exactly one read serves an image, and only with all its conditions.
test('no route but the one read serves an image, by id, by name or by path, logged in or not', async () => {
  const where = await startConsole({ routes: ROUTES }); // every route the Console has
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const { id, stored } = await sentImage(where, b);
  const name = `${id}.jpg`;
  const path = join(where.stateDir, IMAGES_DIR, name);
  const paths = [
    `/api/v1/planner/chat-images/${name}`, `/api/v1/planner/chat-images?id=${id}`, `/api/v1/planner/chat-images/${id}/`,
    `/api/v1/planner/chat-images/${id.toUpperCase()}`, '/api/v1/planner/chat-images', `/chat-images/${name}`, `/${name}`,
    `/api/v1/chat-images/${id}`, `/api/v1/planner/chat-images/..%2f..%2f${name}`, encodeURI(path),
    `/api/v1/planner/file?path=${encodeURIComponent(path)}`, `/api/v1/planner/chat-images/${IMAGES_DIR}/${INDEX_FILE}`,
  ];
  const noImage = async (answer, what) => {
    const body = Buffer.from(await answer.arrayBuffer());
    assert.notEqual(answer.status, 200, what);
    assert.ok(!body.includes(stored.subarray(0, 24)) && !(answer.headers.get('content-type') ?? '').startsWith('image/'), `${what} returns no image`);
  };
  for (const logged of [true, false]) {
    for (const p of paths) await noImage(await read(where, p, logged ? { cookie: b.cookie } : { session: null, csrf: false }), `${logged} GET ${p}`);
  }
  const own = `/api/v1/planner/chat-images/${id}`;
  await noImage(await read(where, own, { session: null, cookie: b.cookie, csrf: false }), 'without a login');
  await noImage(await read(where, own, { cookie: b.cookie, csrf: false }), 'without the CSRF token');
  await noImage(await read(where, own, {}), 'without the device cookie');
  const ok = await read(where, own, { cookie: b.cookie });
  assert.equal(ok.status, 200);
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), stored);
});

test('the uploading device reads its sent image with nosniff, private no-store, the sandbox policy and same-origin', async () => {
  const where = await startConsole({ routes: ROUTES });
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const { id, stored } = await sentImage(where, b);
  // Another login session on the same enrolled device reads it too: the device is the binding.
  const answer = await read(where, `/api/v1/planner/chat-images/${id}`, { session: 'sess-later', cookie: b.cookie });
  assert.equal(answer.status, 200);
  assert.deepEqual(Buffer.from(await answer.arrayBuffer()), stored);
  const h = (k) => answer.headers.get(k);
  assert.equal(h('content-type'), 'image/jpeg');
  assert.equal(h('x-content-type-options'), 'nosniff');
  assert.equal(h('cache-control'), 'private, no-store');
  assert.equal(h('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(h('cross-origin-resource-policy'), 'same-origin');
  assert.equal(h('content-disposition'), 'inline');
  const audit = readFileSync(join(where.stateDir, AUDIT_FILE), 'utf8');
  assert.ok(!audit.includes(id), 'a read writes no id anywhere');
});

test('another device, an unknown, an unsent and an expired id answer the same 404', async () => {
  const clock = { t: NOW };
  const where = await startConsole({ routes: ROUTES, now: () => clock.t });
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const { id } = await sentImage(where, b);
  const unsent = (await b.post('/api/v1/planner/chat-images', upload(png(), 'image/png'))).body.id;
  const laptop = browser(where.port, 'sess-9');
  assert.equal((await laptop.post('/api/v1/planner/owner/enrol', { label: 'Laptop' })).status, 201);
  const answers = [
    await read(where, `/api/v1/planner/chat-images/${id}`, { session: 'sess-9', cookie: laptop.cookie }),
    await read(where, `/api/v1/planner/chat-images/${'f'.repeat(32)}`, { cookie: b.cookie }),
    await read(where, `/api/v1/planner/chat-images/${unsent}`, { cookie: b.cookie }),
  ];
  clock.t += 14 * 24 * 60 * 60 * 1000 + 1;
  answers.push(await read(where, `/api/v1/planner/chat-images/${id}`, { cookie: b.cookie }));
  const bodies = [];
  for (const answer of answers) { assert.equal(answer.status, 404); bodies.push(await answer.text()); }
  assert.equal(new Set(bodies).size, 1, 'every refusal is the same answer');
});

test('an ambiguous device identity (two owners\' cookies) and a revoked device answer the same 404', async () => {
  const where = await startConsole({ routes: ROUTES });
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const { id } = await sentImage(where, b);
  const path = `/api/v1/planner/chat-images/${id}`;
  assert.equal((await read(where, path, { cookie: b.cookie })).status, 200);
  const notFound = await (await read(where, `/api/v1/planner/chat-images/${'f'.repeat(32)}`, { cookie: b.cookie })).text();
  // Another owner's cookie next to this device's: ambiguous, so no image.
  const other = browser(where.port, 'sess-3');
  assert.equal((await other.post('/api/v1/planner/owner/enrol', { label: 'Other' })).status, 201);
  assert.notEqual(other.cookie, b.cookie);
  const both = await read(where, path, { cookie: `${b.cookie}; ${other.cookie}` });
  assert.equal(both.status, 404);
  assert.equal(await both.text(), notFound);
  // The device revokes itself: its old cookie reads nothing any more.
  const cookie = b.cookie;
  const devices = await (await fetch(`http://127.0.0.1:${where.port}/api/v1/planner/owner/devices`,
    { headers: { 'x-test-session': 'sess-1', cookie } })).json();
  const mine = devices.devices.find((d) => d.current) ?? devices.devices[0];
  assert.equal((await b.post(`/api/v1/planner/owner/devices/${mine.id}/revoke`, {})).status, 200);
  const revoked = await read(where, path, { cookie });
  assert.equal(revoked.status, 404);
  assert.equal(await revoked.text(), notFound);
});

// PR #1168 review follow-ups.
test('image ids are reserved before the send is awaited and given back when it is not delivered', async () => {
  let open;
  let gate = new Promise((resolve) => { open = resolve; });
  let fail = false;
  const where = await startConsole({ deliver: async () => {
    await gate;
    if (fail) throw Object.assign(new Error('the image is gone'), { code: 'missing_image' });
    return { result: 'started' };
  } });
  const b = browser(where.port);
  assert.equal((await b.post('/api/v1/planner/owner/enrol', { label: 'Phone' })).status, 201);
  const id = (await b.post('/api/v1/planner/chat-images', upload(jpeg(), 'image/jpeg'))).body.id;
  const message = (key) => ({ idempotency_key: key, text: 'x', confirmed: true, agent: 'claude', conversation: 'c-1', images: [id] });
  const K2 = '2b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
  const K3 = '3b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
  // A send that is not delivered gives the id back.
  fail = true;
  const first = b.post(`/api/v1/planner/chat-send/${TARGET}`, message(KEY));
  while (where.sends.length < 1) await new Promise((r) => setTimeout(r, 5));
  const parallel = await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(K2));
  assert.equal(parallel.body.error.code, 'unknown_image', 'a parallel send cannot use a reserved id');
  open();
  assert.equal((await first).status, 409);
  // Given back: a retry may carry it and is delivered once.
  fail = false;
  gate = Promise.resolve();
  assert.equal((await b.post(`/api/v1/planner/chat-send/${TARGET}`, message(K3))).status, 200);
  assert.equal(where.sends.length, 2);
});

const jfif = () => seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1'));
const adobe = () => seg(0xee, Buffer.from('Adobe\0\x64\0\0\0\0\x01', 'latin1'));
const dht = () => seg(0xc4, Buffer.concat([Buffer.from([0x00, 1]), Buffer.alloc(15), Buffer.from([0])]));
const sofSeg = () => { const p = Buffer.alloc(15); p[0] = 8; p.writeUInt16BE(48, 1); p.writeUInt16BE(64, 3); p[5] = 3; return seg(0xc0, p); };
const sosSeg = () => seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0]));
const soi = Buffer.from([0xff, 0xd8]);
const eoi = Buffer.from([0xff, 0xd9]);

test('JPEG keeps only allow-listed markers and ends at the first EOI after the last scan; PNG IEND must be empty', () => {
  const input = Buffer.concat([soi, jfif(), seg(0xe2, Buffer.from('ICC-SECRET')), seg(0xe0, Buffer.from('JFXX\0THUMB-SECRET', 'latin1')),
    adobe(), seg(0xdb, Buffer.alloc(65)), dht(), seg(0xdd, Buffer.from([0, 4])),
    seg(0xf0, Buffer.from('JPGn-SECRET')), sofSeg(), sosSeg(), Buffer.from([1, 0xff, 0x00, 2, 0xff, 0xd0, 3]),
    dht(), sosSeg(), Buffer.from([4, 5]), eoi, Buffer.from('AFTER-EOI'), eoi]);
  const out = stripMetadata(input, 'image/jpeg');
  for (const secret of ['ICC-SECRET', 'JPGn-SECRET', 'AFTER-EOI', 'THUMB-SECRET']) assert.ok(!out.includes(secret), secret);
  for (const kept of ['JFIF', 'Adobe']) assert.ok(out.includes(kept), kept);
  assert.ok(out.subarray(-4).equals(Buffer.from([4, 5, 0xff, 0xd9])), 'cut at the first EOI after the last scan');
  assert.deepEqual(imageSize(out, 'image/jpeg'), { width: 64, height: 48 });
  const between = (segment) => Buffer.concat([soi, sofSeg(), sosSeg(), Buffer.from([1, 2]), segment, sosSeg(), Buffer.from([4]), eoi]);
  assert.ok(stripMetadata(between(dht()), 'image/jpeg'), 'a DHT between scans stays');
  assert.equal(stripMetadata(between(seg(0xe3, Buffer.from('X'))), 'image/jpeg'), null);
  assert.equal(stripMetadata(between(sofSeg()), 'image/jpeg'), null, 'a second SOF between scans');
  const ok = png();
  const badEnd = Buffer.concat([ok.subarray(0, ok.length - 12), chunk('IEND', Buffer.from('X'))]);
  assert.equal(stripMetadata(badEnd, 'image/png'), null);
  assert.ok(stripMetadata(ok, 'image/png'));
});

test('a kept JPEG segment that carries more than its own structure, or a second SOF, refuses the image', () => {
  const image = (...segments) => Buffer.concat([soi, ...segments, sosSeg(), Buffer.from([1]), eoi]);
  assert.ok(stripMetadata(image(jfif(), sofSeg()), 'image/jpeg'), 'the plain image is kept');
  const refused = {
    'APP0 holding Exif': seg(0xe0, Buffer.from('Exif\0\0GPS-48.1N', 'latin1')),
    'APP0 holding GPS text': seg(0xe0, Buffer.from('GPS 48.1N 11.5E', 'latin1')),
    'JFIF with extra bytes': seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0SECRET', 'latin1')),
    'JFIF with a thumbnail': seg(0xe0, Buffer.concat([Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\x01\x01', 'latin1'), Buffer.alloc(3)])),
    'APP14 not Adobe': seg(0xee, Buffer.from('Secret\0\0\0\0\0\0', 'latin1')),
    'APP14 Adobe too long': seg(0xee, Buffer.from('Adobe\0\x64\0\0\0\0\x01SECRET', 'latin1')),
    'DRI too long': seg(0xdd, Buffer.from([0, 4, 0x53, 0x45])),
    'DQT with trailing data': seg(0xdb, Buffer.concat([Buffer.alloc(65), Buffer.from('SECRET')])),
    'DQT with a bad precision': seg(0xdb, Buffer.concat([Buffer.from([0x20]), Buffer.alloc(64)])),
    'DHT with trailing data': seg(0xc4, Buffer.concat([Buffer.from([0x00, 1]), Buffer.alloc(15), Buffer.from([0]), Buffer.from('SECRET')])),
    'DHT with a bad class': seg(0xc4, Buffer.concat([Buffer.from([0x20]), Buffer.alloc(16)])),
  };
  for (const [name, segment] of Object.entries(refused)) assert.equal(stripMetadata(image(segment, sofSeg()), 'image/jpeg'), null, name);
  assert.equal(stripMetadata(image(sofSeg(), sofSeg()), 'image/jpeg'), null, 'a second SOF');
  const huge = Buffer.alloc(15); huge[0] = 8; huge.writeUInt16BE(9000, 1); huge.writeUInt16BE(9000, 3); huge[5] = 3;
  assert.equal(stripMetadata(image(sofSeg(), seg(0xc2, huge)), 'image/jpeg'), null, 'a second SOF cannot hide a larger frame');
  assert.equal(stripMetadata(image(jfif()), 'image/jpeg'), null, 'no SOF at all');
});
