// TASK-AKB-004: fake the browser boundaries, keeping decode, encode and preparation real.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blobBase64, browserImageTools, prepareImage } from '../web/chat-image-prepare.js';

function browser({ transparent = false, fail = false, rejectDecode = false, outputType } = {}) {
  const canvases = [];
  const bitmap = { width: 4096, height: 2048 };
  const reads = [];
  const tools = browserImageTools({
    async createImageBitmap(file, options) {
      reads.push({ file, options });
      if (rejectDecode) throw new Error('Unsupported photo');
      return bitmap;
    },
    document: {
      createElement(tag) {
        assert.equal(tag, 'canvas');
        const canvas = {
          draws: [],
          getContext(kind) {
            assert.equal(kind, '2d');
            return {
              drawImage(...args) {
                canvas.draws.push(args);
              },
              getImageData(x, y, width, height) {
                canvas.probe = [x, y, width, height];
                // Zero colour channels are not evidence of transparency.
                const data = new Uint8ClampedArray(width * height * 4);
                for (let i = 3; i < data.length; i += 4) data[i] = 255;
                if (transparent) data[data.length - 1] = 0;
                return { data };
              },
            };
          },
          toBlob(done, type, quality) {
            canvas.encoding = { type, quality };
            canvas.output = fail ? null : new Blob(['canvas pixels'], { type: outputType ?? type });
            done(canvas.output);
          },
        };
        canvases.push(canvas);
        return canvas;
      },
    },
  });
  return { tools, canvases, bitmap, reads };
}

const png = new Blob(['screenshot'], { type: 'image/png' });
const jpeg = new Blob(['photo with location metadata'], { type: 'image/jpeg' });

test('canvas support alone is insufficient without createImageBitmap', () => {
  assert.equal(browserImageTools({ document: { createElement() {} } }), null);
});

for (const transparent of [true, false]) {
  test(`PNG probe detects ${transparent ? 'one transparent pixel' : 'opaque black'} on a bounded copy`, async () => {
    const { tools, canvases, bitmap } = browser({ transparent });
    const decoded = await tools.decode(png);
    assert.equal(decoded.alpha, transparent);
    assert.equal(decoded.source, bitmap);
    assert.equal(decoded.width, 4096);
    assert.equal(decoded.height, 2048);
    assert.equal(canvases.length, 1);
    const [probe] = canvases;
    assert.equal(probe.width, 256);
    assert.equal(probe.height, 128);
    assert.deepEqual(probe.draws, [[bitmap, 0, 0, 256, 128]]);
    assert.deepEqual(probe.probe, [0, 0, 256, 128]);
  });
}

test('JPEG decoding uses the photo orientation and skips the alpha probe', async () => {
  const { tools, canvases, reads } = browser();
  const decoded = await tools.decode(jpeg);
  assert.equal(decoded.alpha, false);
  assert.equal(canvases.length, 0);
  assert.equal(reads[0].file, jpeg);
  assert.equal(reads[0].options.imageOrientation, 'from-image');
});

test('encoding draws at the requested size on a new canvas and forwards JPEG quality', async () => {
  const { tools, canvases, bitmap } = browser();
  const { source } = await tools.decode(png);
  const result = await tools.encode(source, { width: 640, height: 320 }, 'image/jpeg', 0.72);
  assert.equal(canvases.length, 2);
  const [probe, output] = canvases;
  assert.notEqual(output, probe);
  assert.equal(output.width, 640);
  assert.equal(output.height, 320);
  assert.deepEqual(output.draws, [[bitmap, 0, 0, 640, 320]]);
  assert.deepEqual(output.encoding, { type: 'image/jpeg', quality: 0.72 });
  assert.equal(result, output.output);
});

for (const [file, type, quality] of [[jpeg, 'image/jpeg', 0.85], [png, 'image/png', undefined]]) {
  test(`prepared ${type} contains only the re-encoded canvas blob`, async () => {
    const { tools, canvases, bitmap } = browser({ transparent: true });
    const prepared = await prepareImage(file, tools);
    assert.equal(prepared.ok, true);
    const output = canvases.at(-1);
    assert.deepEqual(output.draws, [[bitmap, 0, 0, 2048, 1024]]);
    assert.deepEqual(output.encoding, { type, quality });
    assert.equal(prepared.type, type);
    assert.equal(prepared.blob, output.output);
    assert.notEqual(prepared.blob, file);
  });
}

test('a rejected bitmap decode refuses the original photo before creating a canvas', async () => {
  const { tools, reads, canvases } = browser({ rejectDecode: true });
  assert.deepEqual(await prepareImage(jpeg, tools), { ok: false, code: 'undecodable' });
  assert.equal(reads[0].file, jpeg);
  assert.equal(canvases.length, 0);
});

test('a PNG fallback for JPEG closes the bitmap and returns neither blob', async () => {
  const { tools, bitmap, canvases } = browser({ outputType: 'image/png' });
  let closed = false;
  bitmap.close = () => { closed = true; };
  assert.deepEqual(await prepareImage(jpeg, tools), { ok: false, code: 'unencodable' });
  assert.equal(canvases[0].encoding.type, 'image/jpeg');
  assert.equal(canvases[0].output.type, 'image/png');
  assert.equal(closed, true);
});

test('a null toBlob result refuses the photo rather than falling back to the original', async () => {
  const { tools, canvases } = browser({ fail: true });
  assert.deepEqual(await prepareImage(jpeg, tools), { ok: false, code: 'unencodable' });
  assert.equal(canvases[0].output, null);
});

test('base64 preserves binary data across the 0x8000 byte chunk boundary', async () => {
  const bytes = Buffer.alloc(0x8000 + 17);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
  assert.equal(await blobBase64(new Blob([bytes])), bytes.toString('base64'));
});
