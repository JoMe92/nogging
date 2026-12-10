// The bind policy (design Decisions 4 and 12): loopback by default; any other bind takes one
// literal address from the private list of the dashboard spec, and only for the caller class
// `operator` (a login terminal) or `orchestrator` (the proven Orchestration Agent). The address
// rules are the same for both classes.
//
//   IPv4: 127.0.0.0/8 (loopback), 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16,
//         100.64.0.0/10 (carrier-grade NAT, which Tailscale uses)
//   IPv6: ::1 (loopback), fc00::/7 (unique-local), fe80::/10 (link-local, with a zone)
//
// Refused before any socket opens: a hostname (`localhost` included), a wildcard (`0.0.0.0`,
// `::`), an IPv4-mapped IPv6 address, and every address outside the list. The list is explicit:
// no "is private" helper decides, since such helpers disagree on carrier-grade NAT.
//
// IPv6 only on IPv6 sockets: an accepted IPv6 address is a specific one, never `::` or an
// IPv4-mapped form, so the socket the server opens for it is IPv6-only by construction and no
// IPv4 peer reaches it through a dual-stack mapping.
//
// The parsing is done by hand: the Console imports no socket module (a contract test).

export const DEFAULT_BIND = '127.0.0.1';
export const DEFAULT_PORT = 7480;

const V4_LOOPBACK = [[0x7f000000, 8]];
const V4_PRIVATE = [[0x0a000000, 8], [0xac100000, 12], [0xc0a80000, 16], [0xa9fe0000, 16], [0x64400000, 10]];
const ZONE = /^[A-Za-z0-9._-]{1,15}$/;

/**
 * The verdict on a literal `--bind` value. Pure: it decides from the text alone.
 * @param {string} text
 * @returns {{ok: true, address: string, loopback: boolean, family: 4 | 6}
 *         | {ok: false, message: string}}
 *   `address` is the canonical form the server listens on and a browser sends in `Host`
 *   (IPv6 compressed and in lower case, a link-local zone kept).
 */
export function checkBind(text) {
  const value = String(text);
  const refuse = (why) => ({ ok: false, message: `refusing --bind ${value}: ${why}` });
  const [literal, zone, ...extra] = value.split('%');
  const v4 = parseIPv4(literal);
  if (v4 !== null) {
    if (zone !== undefined) return refuse('only a link-local IPv6 address takes a zone');
    const address = formatIPv4(v4);
    if (v4 === 0) return refuse('a wildcard address covers every interface, public ones included');
    if (inV4(v4, V4_LOOPBACK)) return { ok: true, address, loopback: true, family: 4 };
    if (inV4(v4, V4_PRIVATE)) return { ok: true, address, loopback: false, family: 4 };
    return refuse('it is not a private address (loopback, 10/8, 172.16/12, 192.168/16, 169.254/16 or 100.64/10)');
  }
  const v6 = parseIPv6(literal);
  if (v6 === null) return refuse('give a literal IP address, not a hostname');
  const address = formatIPv6(v6);
  if (v6.every((part) => part === 0)) return refuse('a wildcard address covers every interface, public ones included');
  if (v6.slice(0, 5).every((part) => part === 0) && v6[5] === 0xffff) {
    return refuse('an IPv4-mapped address is refused; give the IPv4 address itself');
  }
  if ((v6[0] & 0xffc0) === 0xfe80) {
    if (zone === undefined || extra.length || !ZONE.test(zone)) {
      return refuse('a link-local address needs a zone, as in fe80::1%eth0');
    }
    return { ok: true, address: `${address}%${zone}`, loopback: false, family: 6 };
  }
  if (zone !== undefined) return refuse('only a link-local IPv6 address takes a zone');
  if (v6.slice(0, 7).every((part) => part === 0) && v6[7] === 1) return { ok: true, address, loopback: true, family: 6 };
  if ((v6[0] & 0xfe00) === 0xfc00) return { ok: true, address, loopback: false, family: 6 };
  return refuse('it is not a private address (::1, fc00::/7 or fe80::/10 with a zone)');
}

/**
 * Whether this command may bind `bind`: loopback always; any other address only when `gate()`
 * (the caller gate over `nogg api caller`, run from this command's own process) admits the
 * caller class. Nothing is bound or written before this answers.
 * @param {{address: string, loopback: boolean}} bind an accepted checkBind() result
 * @param {() => Promise<{ok: boolean, reason: string, class?: string, name?: string | null}>} gate
 * @returns {Promise<{ok: true, gate: {ok: true, reason: string, class?: string, name?: string | null} | null}
 *         | {ok: false, message: string}>} `gate` is the admitting answer, null for loopback
 */
export async function authorizeBind(bind, gate) {
  if (bind.loopback) return { ok: true, gate: null };
  let answer;
  try {
    answer = await gate();
  } catch (error) {
    answer = { ok: false, reason: error.message };
  }
  if (answer.ok) return { ok: true, gate: answer };
  return {
    ok: false,
    message: `refusing --bind ${bind.address}: ${answer.reason}; a network bind is an act of the operator at a login ` +
      'terminal or of the Orchestration Agent',
  };
}

/** A dotted quad of four decimal numbers 0-255 without leading zeros, as a 32-bit number. */
function parseIPv4(text) {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part) || Number(part) > 255) return null;
    value = value * 256 + Number(part);
  }
  return value;
}

function formatIPv4(value) {
  return [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join('.');
}

function inV4(value, networks) {
  return networks.some(([base, bits]) => Math.floor(value / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)));
}

/** Eight 16-bit groups, `::` and a dotted-quad tail allowed; null for anything else. */
function parseIPv6(text) {
  if (!/^[0-9A-Fa-f:.]+$/.test(text) || text.split('::').length > 2) return null;
  const toGroups = (side) => {
    if (side === '') return [];
    const groups = [];
    const pieces = side.split(':');
    for (const [index, piece] of pieces.entries()) {
      if (index === pieces.length - 1 && piece.includes('.')) {
        const v4 = parseIPv4(piece);
        if (v4 === null) return null;
        groups.push(Math.floor(v4 / 65536), v4 % 65536);
      } else if (/^[0-9A-Fa-f]{1,4}$/.test(piece)) {
        groups.push(parseInt(piece, 16));
      } else {
        return null;
      }
    }
    return groups;
  };
  const [head, tail] = text.split('::');
  const before = toGroups(head);
  const after = tail === undefined ? [] : toGroups(tail);
  if (before === null || after === null) return null;
  if (tail === undefined) return before.length === 8 ? before : null;
  if (before.length + after.length > 7) return null;
  return [...before, ...Array(8 - before.length - after.length).fill(0), ...after];
}

/** RFC 5952 text: lower case, no leading zeros, the longest run of two or more zero groups as `::`. */
function formatIPv6(groups) {
  let best = { at: -1, length: 1 };
  for (let at = 0; at < 8;) {
    if (groups[at] !== 0) { at += 1; continue; }
    let end = at;
    while (end < 8 && groups[end] === 0) end += 1;
    if (end - at > best.length) best = { at, length: end - at };
    at = end;
  }
  const hex = groups.map((group) => group.toString(16));
  if (best.at < 0) return hex.join(':');
  return `${hex.slice(0, best.at).join(':')}::${hex.slice(best.at + best.length).join(':')}`;
}
