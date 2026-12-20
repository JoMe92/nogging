// The JSON body rule shared by the Console's request parsers (chat send, dictation, consent,
// action): a body is one JSON object, or the request is refused with the 400 `bad_request`
// refusal. Every later check stays in its own parser. This module imports nothing.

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
  let doc;
  try {
    doc = JSON.parse(body ? body.toString('utf8') : '');
  } catch {
    return bad(`${noun} takes a JSON object`);
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return bad(`${noun} takes a JSON object`);
  return { ok: true, doc };
}
