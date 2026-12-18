// The reader's response framing (architecture-improvements-31): a pure, incremental decoder of
// the reader's stdout. Each answer is one JSON header line `{"id", "length", ...}` and then
// exactly `length` body bytes. It starts no process and owns no pending call: the client hands
// it the lookup of waiting requests and settles each frame in `onFrame`. Anything out of frame —
// an over-long header, invalid JSON, an unknown or already-settled id, a bad length, a body
// larger than the request's cap plus `maxHeaderBytes` — makes `push` return false, and the
// client ends the reader.

/**
 * @param {object} options
 * @param {number} options.maxHeaderBytes
 * @param {(id: unknown) => ({ maxBytes: number } | undefined)} options.lookup the waiting request
 * @param {(header: object, body: Buffer) => void} options.onFrame called synchronously per frame,
 *   before the next header is checked, so a settled id is unknown to `lookup` afterwards
 */
export function createFrameDecoder({ maxHeaderBytes, lookup, onFrame }) {
  let buffer = Buffer.alloc(0);
  let header = null;
  let failed = false;

  /** Append `chunk` and emit every frame it completes; false once the stream is out of frame. */
  function push(chunk) {
    if (failed) return false;
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      if (!header) {
        const newline = buffer.indexOf(10);
        if (newline < 0) {
          if (buffer.length > maxHeaderBytes) failed = true;
          return !failed;
        }
        let parsed;
        try {
          parsed = JSON.parse(buffer.subarray(0, newline).toString('utf8'));
        } catch {
          parsed = null;
        }
        buffer = buffer.subarray(newline + 1);
        const entry = parsed ? lookup(parsed.id) : undefined;
        if (!entry || !Number.isSafeInteger(parsed.length) || parsed.length < 0
            || parsed.length > entry.maxBytes + maxHeaderBytes) {
          failed = true;
          return false;
        }
        header = parsed;
      }
      if (buffer.length < header.length) return true;
      const body = buffer.subarray(0, header.length);
      buffer = buffer.subarray(header.length);
      const done = header;
      header = null;
      onFrame(done, body);
    }
  }

  return { push };
}
