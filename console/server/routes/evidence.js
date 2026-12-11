// GET /api/v1/evidence/<bead>/<sha256>: one screenshot a ticket's Lead attached (console-tickets
// Decision 9, TASK-TKT-006). Behind the session check like every API route. The Bead id and the
// hash are checked against their patterns before any process starts; `nogg api evidence` has
// already checked the file against its manifest, and the bytes are checked here once more by
// their magic bytes, so the answer's Content-Type is fixed from what the bytes are, never from a
// name or from what the store claims. The image is served with `nosniff`, a sandboxing CSP and
// no caching, and at most two such reads run at once.
import { BEAD_ID } from './ticket.js';
import { EVIDENCE_MAX_BYTES } from '../nogg-client.js';

export const SHA256 = /^[0-9a-f]{64}$/;
const PATH = /^\/api\/v1\/evidence\/([^/]+)\/([^/]+)$/;
/** Evidence reads running at once; more are told to try again. */
export const MAX_IN_FLIGHT = 2;
export const SHOT_MAX_BYTES = 5 * 1024 * 1024;

let inFlight = 0;

/**
 * The image type of `bytes` by its magic bytes: PNG, JPEG or WebP, else null.
 * @param {Uint8Array} bytes
 * @returns {'image/png' | 'image/jpeg' | 'image/webp' | null}
 */
export function sniffImage(bytes) {
  const at = (offset, ...values) => values.every((value, i) => bytes[offset + i] === value);
  if (bytes.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (bytes.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (bytes.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** The Bead id and hash a path names when both are well formed, else null. */
export function evidenceOf(pathname) {
  const found = PATH.exec(pathname);
  if (!found) return null;
  let bead;
  let sha;
  try {
    bead = decodeURIComponent(found[1]);
    sha = decodeURIComponent(found[2]);
  } catch {
    return null;
  }
  return BEAD_ID.test(bead) && SHA256.test(sha) ? { bead, sha } : null;
}

/**
 * The bytes of one `nogg api evidence` answer once they check out: base64 that decodes to at
 * most 5 MiB, whose magic bytes are the type the answer states. Otherwise null.
 * @param {any} data
 * @returns {{type: string, bytes: Buffer} | null}
 */
export function checkedImage(data) {
  if (!data || typeof data.data !== 'string' || data.data.length > Math.ceil(SHOT_MAX_BYTES / 3) * 4 + 4) return null;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data.data)) return null;
  const bytes = Buffer.from(data.data, 'base64');
  const type = sniffImage(bytes);
  if (type === null || type !== data.type || bytes.length > SHOT_MAX_BYTES || bytes.length !== data.size) return null;
  return { type, bytes };
}

const NOT_FOUND = { error: { code: 'unknown_evidence', message: 'no screenshot has that Bead and hash' } };

export default {
  name: 'evidence',
  auth: true,
  methods: ['GET'],
  // Any two segments under /api/v1/evidence/ are this route's; a malformed name is answered
  // below as unknown, before any process.
  match: (pathname) => (PATH.test(pathname) ? { evidence: evidenceOf(pathname) } : null),
  async handle(ctx) {
    const { evidence } = ctx.params;
    if (evidence === null) {
      ctx.sendJson(404, NOT_FOUND);
      return;
    }
    const nogg = ctx.deps.nogg;
    if (!nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'screenshots are not available' } });
      return;
    }
    if (inFlight >= MAX_IN_FLIGHT) {
      ctx.sendJson(429, { error: { code: 'busy', message: 'too many screenshot reads at once; try again' } }, { 'Retry-After': '1' });
      return;
    }
    inFlight += 1;
    try {
      const data = await nogg.call('evidence', [evidence.bead, evidence.sha], { maxBytes: EVIDENCE_MAX_BYTES });
      const image = checkedImage(data);
      if (!image) {
        ctx.sendJson(502, { error: { code: 'bad_evidence', message: 'the screenshot did not check out' } });
        return;
      }
      ctx.send(200, image.bytes, {
        'Content-Type': image.type,
        'Content-Length': String(image.bytes.length),
        'X-Content-Type-Options': 'nosniff',
        // `sandbox` first, as the spec names it; the rest keeps the base policy's refusals.
        'Content-Security-Policy': "sandbox; default-src 'none'; frame-ancestors 'none'",
        'Content-Disposition': 'inline',
        'Cache-Control': 'no-store',
      });
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'source_error';
      if (code === 'unknown_evidence') ctx.sendJson(404, NOT_FOUND);
      else ctx.sendJson(502, { error: { code: 'source_error', message: 'nogg could not read this screenshot' } });
    } finally {
      inFlight -= 1;
    }
  },
};
