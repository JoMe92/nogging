// Required and optional bodies share the same JSON object check. Each route owns
// its later checks and the refusal it sends for an invalid optional body.

/**
 * The 400 `bad_request` refusal.
 * @param {string} message
 * @returns {{ok: false, status: 400, code: 'bad_request', message: string}}
 */
export function bad(message) {
  return { ok: false, status: 400, code: 'bad_request', message };
}

/**
 * The body as a plain JSON object, or the refusal naming what the route takes. An absent body
 * counts as empty, so it is refused like a malformed one; so are `null`, a scalar and an array.
 * @param {Buffer | null} body
 * @param {string} noun e.g. "a message"
 */
export function jsonObject(body, noun) {
  const doc = body && parseObject(body);
  return doc ? { ok: true, doc } : bad(`${noun} takes a JSON object`);
}

/**
 * Only a missing or zero-byte body defaults to an empty object. Whitespace
 * is a supplied body and, like any invalid JSON, must not select defaults.
 * @param {Buffer | null | undefined} body
 */
export function optionalJsonObject(body) {
  return !body || body.length === 0 ? {} : parseObject(body);
}

function parseObject(body) {
  try {
    const doc = JSON.parse(body.toString('utf8'));
    return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : null;
  } catch {
    return null;
  }
}
