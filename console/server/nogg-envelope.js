// The `nogg api` response envelope contract (architecture-improvements-32): the API version, the
// Console's error type and the interpretation of one envelope. Pure: no process, no I/O. The reader
// and the one-shot paths of nogg-client.js share it, and nogg-client.js re-exports every name.

/** The `nogg api` version this Console speaks. */
export const API_VERSION = 1;

/** A failed call: `code` is the API's error code or one of the client's own. */
export class NoggError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'NoggError';
    this.code = code;
  }
}

/** The refusal line of a version mismatch, naming both sides. */
export function versionMismatch(supported) {
  const theirs = supported.length ? supported.join(', ') : 'none';
  return `this Console speaks nogg api version ${API_VERSION}, but nogg supports version ${theirs}; ` +
    'update Nogging so both match';
}

/**
 * The `data` of an envelope, or a NoggError: exit 0 carries `data`, 1 an `error` document,
 * 2 a usage error. Anything else, or a different API version, is refused.
 * @param {string} verb @param {number | null} status @param {string} text
 * @param {boolean} [anyVersion] accept another envelope version (for `version` alone)
 */
export function unwrap(verb, status, text, anyVersion = false, word = 'api') {
  const label = word === 'api' ? `nogg api ${verb}` : `nogg ${verb}`;
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new NoggError('bad_output', `${label} exited ${status} without a JSON document`);
  }
  if (!doc || typeof doc !== 'object' || (!anyVersion && doc.api_version !== API_VERSION)) {
    throw new NoggError('api_version_mismatch',
      `${label} answered in version ${doc?.api_version}, the Console speaks ${API_VERSION}`);
  }
  if (status === 0 && 'data' in doc) return doc.data;
  if (doc.error && typeof doc.error.code === 'string') {
    throw new NoggError(doc.error.code, String(doc.error.message ?? ''));
  }
  throw new NoggError(status === 2 ? 'usage' : 'bad_output', `${label} exited ${status}`);
}
