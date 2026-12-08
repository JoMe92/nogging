// The bind policy (TASK-CON-008 fills it): a literal private address, never a hostname or a
// wildcard, and only from an operator terminal. Until then the Console binds loopback only.

export const DEFAULT_BIND = '127.0.0.1';
export const DEFAULT_PORT = 7480;

/**
 * @param {string} address the literal `--bind` value
 * @returns {{ok: true, address: string} | {ok: false, message: string}}
 */
export function checkBind(address) {
  if (address === DEFAULT_BIND) return { ok: true, address };
  return { ok: false, message: `refusing --bind ${address}: only ${DEFAULT_BIND} is available in this version` };
}
