// Small tests of the reader's response framing (architecture-improvements-31): pure, in process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrameDecoder } from '../server/reader-frames.js';

function decoder(ids = { 1: 100, 2: 100 }, maxHeaderBytes = 64) {
  const pending = new Map(Object.entries(ids).map(([id, maxBytes]) => [Number(id), { maxBytes }]));
  const frames = [];
  const d = createFrameDecoder({ maxHeaderBytes, lookup: (id) => pending.get(id),
    onFrame: (header, body) => { pending.delete(header.id); frames.push([header.id, body.toString('utf8')]); } });
  return { push: (data) => d.push(Buffer.isBuffer(data) ? data : Buffer.from(data)), frames, pending };
}
const frame = (id, body, extra = {}) => JSON.stringify({ id, status: 0, error: null, length: Buffer.byteLength(body), ...extra }) + '\n' + body;

test('a frame split into single bytes is emitted once, whole', () => {
  const d = decoder();
  const bytes = frame(1, 'héllo');
  for (const byte of Buffer.from(bytes)) assert.equal(d.push(Buffer.from([byte])), true);
  assert.deepEqual(d.frames, [[1, 'héllo']]);
});

test('two frames in one chunk settle in order; a zero-length body is a frame', () => {
  const d = decoder();
  assert.equal(d.push(frame(2, 'b') + frame(1, '')), true);
  assert.deepEqual(d.frames, [[2, 'b'], [1, '']]);
});

test('a body split across chunks waits for its last byte', () => {
  const d = decoder();
  const text = frame(1, 'abcdef');
  assert.equal(d.push(text.slice(0, -3)), true);
  assert.deepEqual(d.frames, []);
  assert.equal(d.push(text.slice(-3)), true);
  assert.deepEqual(d.frames, [[1, 'abcdef']]);
});

test('unknown, duplicate and malformed headers put the stream out of frame for good', () => {
  for (const bad of ['not json\n', 'null\n', '7\n', frame(9, 'x'), frame(1, 'x') + frame(1, 'y'),
    JSON.stringify({ id: 1, length: -1 }) + '\n', JSON.stringify({ id: 1, length: 1.5 }) + '\n',
    JSON.stringify({ id: 1, length: '3' }) + '\n', JSON.stringify({ id: 1 }) + '\n']) {
    const d = decoder();
    assert.equal(d.push(bad), false, bad);
    assert.equal(d.push(frame(2, 'ok')), false, 'nothing is read after a failure');
    assert.ok(!d.frames.some(([id]) => id === 2));
  }
});

test('a length above the cap plus the header allowance fails; exactly at it passes', () => {
  assert.equal(decoder({ 1: 10 }, 64).push(JSON.stringify({ id: 1, length: 75 }) + '\n'), false);
  assert.equal(decoder({ 1: 10 }, 64).push(JSON.stringify({ id: 1, length: 74 }) + '\n'), true);
});

test('a header line longer than the allowance without a newline fails', () => {
  const d = decoder({ 1: 10 }, 16);
  assert.equal(d.push('{"id":1,"length":'), false);
  const ok = decoder({ 1: 10 }, 16);
  assert.equal(ok.push('{"id":1,"len'), true, 'at the allowance it still waits');
});
