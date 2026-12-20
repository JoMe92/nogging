// Preparing a photo or screenshot for the orchestrator chat in the browser
// (console-chat-images-and-model-switch Decision 1, TASK-CIM-002). For each picked file:
//
//   1. decode it; a format the browser cannot decode (HEIC on a browser without HEIC) is refused;
//   2. scale it so the longer side is at most 2048 px;
//   3. re-encode it as JPEG at quality 0.85, or as PNG when it has transparency. Re-encoding drops
//      EXIF and location data.
//
// Nothing is uploaded here: the composer uploads on Send. Decoding and encoding are passed in, so the
// module is testable without a browser; `browserImageTools()` gives the real ones.

export const IMAGE_MAX_SIDE = 2048;
export const JPEG_QUALITY = 0.85;
export const IMAGES_PER_MESSAGE = 4;

/** The scaled size: the longer side at most `max`, the aspect kept, never enlarged. */
export function scaledSize(width, height, max = IMAGE_MAX_SIDE) {
  const longer = Math.max(width, height);
  if (longer <= max) return { width, height };
  const factor = max / longer;
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}

/**
 * One prepared image, or `{ok: false}` when the file cannot be decoded or encoded.
 * @param {Blob} file
 * @param {{decode: (file: Blob) => Promise<{width: number, height: number, source: any, alpha?: boolean}>,
 *          encode: (source: any, size: {width: number, height: number}, type: string, quality?: number) => Promise<Blob>}} tools
 * @returns {Promise<{ok: true, type: string, blob: Blob, width: number, height: number} | {ok: false, code: string}>}
 */
export async function prepareImage(file, tools) {
  let decoded;
  try {
    decoded = await tools.decode(file);
  } catch {
    return { ok: false, code: 'undecodable' };
  }
  if (!decoded || !(decoded.width > 0) || !(decoded.height > 0)) return { ok: false, code: 'undecodable' };
  const size = scaledSize(decoded.width, decoded.height);
  const type = decoded.alpha ? 'image/png' : 'image/jpeg';
  try {
    const blob = await tools.encode(decoded.source, size, type, type === 'image/jpeg' ? JPEG_QUALITY : undefined);
    if (!blob || blob.type !== type) return { ok: false, code: 'unencodable' };
    return { ok: true, type, blob, ...size };
  } catch {
    return { ok: false, code: 'unencodable' };
  } finally {
    try { decoded.source?.close?.(); } catch { /* best effort */ }
  }
}

/** The base64 of a blob, without the data-URL prefix. */
export async function blobBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return globalThis.btoa(binary);
}

/** The browser's decoder and encoder: createImageBitmap and a canvas. Null where they are missing. */
export function browserImageTools(scope = globalThis) {
  if (typeof scope.createImageBitmap !== 'function' || !scope.document?.createElement) return null;
  const canvasOf = ({ width, height }) => {
    const canvas = scope.document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  };
  return {
    async decode(file) {
      const source = await scope.createImageBitmap(file, { imageOrientation: 'from-image' });
      let alpha = false;
      if (file.type === 'image/png' || file.type === 'image/webp' || file.type === 'image/gif') {
        // Transparency is looked for on a small copy, so a large screenshot costs little.
        const probe = canvasOf(scaledSize(source.width, source.height, 256));
        const context = probe.getContext('2d');
        context.drawImage(source, 0, 0, probe.width, probe.height);
        const { data } = context.getImageData(0, 0, probe.width, probe.height);
        for (let at = 3; at < data.length; at += 4) if (data[at] < 255) { alpha = true; break; }
      }
      return { width: source.width, height: source.height, source, alpha };
    },
    encode(source, size, type, quality) {
      const canvas = canvasOf(size);
      canvas.getContext('2d').drawImage(source, 0, 0, size.width, size.height);
      return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode'))), type, quality));
    },
  };
}
