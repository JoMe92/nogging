/**
 * Nogging web-fetch policy: the pure rules of `web_fetch` (pi-harness-parity
 * Decision 9). No I/O happens here; fetch.ts applies these rules to every hop.
 *
 * - Only `http` and `https` URLs without user info, on a web port, are fetched,
 *   and a redirect never goes from `https` down to `http`.
 * - An address is refused unless it is public unicast: loopback, private
 *   (RFC 1918), link-local, carrier-grade NAT, unique-local IPv6, multicast,
 *   unspecified, cloud-metadata and reserved ranges never are. An IPv6 form that
 *   embeds an IPv4 address (mapped, NAT64, 6to4) is judged by that address.
 * - HTML is reduced to readable text, other text and JSON pass unchanged, and
 *   every other content type is refused. Every kind then loses control, bidi
 *   and zero-width characters (sanitizeText).
 */
import { isIPv4, isIPv6 } from "node:net";

export const TIMEOUT_MS = 20_000;
export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 5;
export const DEFAULT_MAX_CHARS = 50_000;
// Web ports only, so the tool cannot probe other services on a public host.
export const ALLOWED_PORTS: readonly number[] = [80, 443, 8080, 8443];

export type Refusal =
  | "loopback"
  | "private"
  | "link-local"
  | "carrier-grade NAT"
  | "unique-local"
  | "multicast"
  | "unspecified"
  | "cloud-metadata"
  | "reserved";

// Instance-metadata endpoints. Most already fall in a refused range; the list
// names them so the refusal says what they are, and adds 192.0.0.192.
const METADATA = new Set([
  "169.254.169.254", // AWS, GCP, Azure, OCI, DigitalOcean and others
  "169.254.170.2", // AWS ECS task metadata
  "100.100.100.200", // Alibaba Cloud
  "192.0.0.192", // Oracle Cloud Classic
  "fd00:ec2:0:0:0:0:0:254", // AWS IMDS over IPv6
]);

function ipv4Refusal(o: number[]): Refusal | undefined {
  const [a, b, c] = o;
  if (METADATA.has(o.join("."))) return "cloud-metadata";
  if (a === 0) return "unspecified";
  if (a === 127) return "loopback";
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "private";
  if (a === 169 && b === 254) return "link-local";
  if (a === 100 && b >= 64 && b <= 127) return "carrier-grade NAT";
  if (a >= 224 && a <= 239) return "multicast";
  // 240/4 (with the broadcast address), IETF protocol assignments, benchmarking,
  // documentation and the retired 6to4 relay anycast range.
  if (a >= 240 || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19))) return "reserved";
  if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) || (a === 192 && b === 88 && c === 99)) return "reserved";
  return undefined;
}

/** The eight 16-bit groups of a valid IPv6 address (zone ignored). */
export function ipv6Groups(text: string): number[] {
  let s = text.toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  const lastColon = s.lastIndexOf(":");
  const tail = s.slice(lastColon + 1);
  if (tail.includes(".")) {
    const o = tail.split(".").map(Number);
    s = `${s.slice(0, lastColon + 1)}${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const halves = s.split("::");
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length > 1 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length > 1 ? new Array(8 - head.length - rest.length).fill("0") : [];
  return [...head, ...fill, ...rest].map((g) => parseInt(g, 16));
}

function ipv6Refusal(g: number[]): Refusal | undefined {
  const v4 = (hi: number, lo: number) => [hi >> 8, hi & 255, lo >> 8, lo & 255];
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  if (METADATA.has(g.map((x) => x.toString(16)).join(":"))) return "cloud-metadata";
  if (zero(0, 8)) return "unspecified";
  if (zero(0, 7) && g[7] === 1) return "loopback";
  if (zero(0, 5) && g[5] === 0xffff) return ipv4Refusal(v4(g[6], g[7])); // IPv4-mapped
  if (zero(0, 6)) return "reserved"; // deprecated IPv4-compatible
  if (g[0] === 0x64 && g[1] === 0xff9b) {
    if (zero(2, 6)) return ipv4Refusal(v4(g[6], g[7])); // NAT64 well-known prefix
    if (g[2] === 1) return "private"; // NAT64 local-use 64:ff9b:1::/48
  }
  if ((g[0] & 0xffc0) === 0xfe80) return "link-local";
  if ((g[0] & 0xffc0) === 0xfec0) return "private"; // deprecated site-local
  if ((g[0] & 0xfe00) === 0xfc00) return "unique-local";
  if ((g[0] & 0xff00) === 0xff00) return "multicast";
  if (g[0] === 0x2002) return ipv4Refusal(v4(g[1], g[2])); // 6to4
  // Teredo tunnels to an IPv4 address that cannot be checked; documentation.
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) return "reserved";
  if ((g[0] & 0xe000) !== 0x2000) return "reserved"; // outside global unicast 2000::/3
  return undefined;
}

/** Why `web_fetch` must not connect to this address, or undefined when it is public. */
export function addressRefusal(address: string): Refusal | undefined {
  if (isIPv4(address)) return ipv4Refusal(address.split(".").map(Number));
  if (isIPv6(address)) return ipv6Refusal(ipv6Groups(address));
  return "reserved";
}

/** The URL host as an address or name, without IPv6 brackets. */
export function hostOf(url: URL): string {
  return url.hostname.replace(/^\[(.*)\]$/, "$1");
}

/** A URL `web_fetch` may request, or the reason it may not (relative to `base` on a redirect). */
export function checkUrl(raw: string, base?: URL): { url: URL } | { refused: string } {
  let url: URL;
  try {
    url = base ? new URL(raw, base) : new URL(raw);
  } catch {
    return { refused: "it is not a valid absolute URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { refused: `the scheme ${url.protocol.replace(/:$/, "")} is not allowed; only http and https are fetched` };
  }
  if (url.username || url.password) {
    return { refused: "it carries user credentials; web_fetch sends none, so remove them from the URL" };
  }
  if (!hostOf(url)) return { refused: "it has no host" };
  // The URL parser leaves `port` empty for the scheme's default port.
  if (url.port && !ALLOWED_PORTS.includes(Number(url.port))) {
    return { refused: `port ${url.port} is not allowed; only ports ${ALLOWED_PORTS.join(", ")} are fetched` };
  }
  return { url };
}

/** Why a redirect from `from` to `to` is refused beyond `checkUrl`, or undefined. */
export function redirectRefusal(from: URL, to: URL): string | undefined {
  if (from.protocol === "https:" && to.protocol === "http:") {
    return "it goes from https down to http; only https or same-scheme redirects are followed";
  }
  return undefined;
}

export type Content = { kind: "html" | "text" | "json"; mime: string; charset?: string } | { refused: string };

/** How a response body is handled, from its Content-Type header. */
export function contentKind(header: string | undefined): Content {
  const parts = (header ?? "").split(";");
  const mime = parts[0].trim().toLowerCase();
  let charset: string | undefined;
  for (const p of parts.slice(1)) {
    const m = /^\s*charset\s*=\s*"?([^";\s]+)"?\s*$/i.exec(p);
    if (m) charset = m[1].toLowerCase();
  }
  if (!mime) return { refused: "the response has no content type" };
  if (mime === "text/html" || mime === "application/xhtml+xml") return { kind: "html", mime, charset };
  if (mime.startsWith("text/")) return { kind: "text", mime, charset };
  if (mime === "application/json" || /^application\/[a-z0-9.+-]+\+json$/.test(mime)) return { kind: "json", mime, charset };
  return { refused: `the content type ${mime} is not text, HTML or JSON` };
}

/** The body as text in its declared charset, UTF-8 when that is unknown. */
export function decodeBody(bytes: Uint8Array, charset?: string): string {
  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "",
  copy: "©", reg: "®", trade: "™", deg: "°", euro: "€", pound: "£", yen: "¥", cent: "¢",
  sect: "§", para: "¶", middot: "·", bull: "•", hellip: "…", times: "×", divide: "÷",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›", larr: "←", rarr: "→", uarr: "↑", darr: "↓",
  auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß",
  eacute: "é", egrave: "è", agrave: "à", ccedil: "ç",
};

/** Named (a common set) and numeric character references decoded; unknown names kept. */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,8})|#[xX]([0-9a-fA-F]{1,7})|([A-Za-z][A-Za-z0-9]{1,31}));/g, (m, dec, hex, name) => {
    if (name !== undefined) return Object.prototype.hasOwnProperty.call(ENTITIES, name) ? ENTITIES[name] : m;
    const cp = dec !== undefined ? parseInt(dec, 10) : parseInt(hex, 16);
    if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return "�";
    return String.fromCodePoint(cp);
  });
}

// Elements whose content is never readable text.
const DROPPED = /<(script|style|noscript|template|svg)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
// Every tag pattern may end at the end of input: an unclosed `<tag` must not make
// the engine rescan the rest of the page for each opening, which is quadratic.
// Elements that start and end a line; rows and list entries only start one.
const BLOCK =
  /<\/?(?:address|article|aside|blockquote|body|caption|details|div|dl|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|main|nav|ol|p|pre|section|summary|table|tbody|tfoot|thead|title|ul)\b[^>]*(?:>|$)/gi;
const ROW = /<(?:tr|dt|dd)\b[^>]*(?:>|$)/gi;

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

/** Where the element opened before `from` ends: after its matching close tag, nesting counted. */
function closeOf(html: string, name: string, from: number): number {
  // `name` is [A-Za-z][A-Za-z0-9-]*, so it is safe inside a pattern.
  const tag = new RegExp(`<(/?)${name}(?=[\\s/>]|$)[^>]*(?:>|$)`, "gi");
  tag.lastIndex = from;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = tag.exec(html))) {
    if (m[1]) depth--;
    else if (!/\/\s*>$/.test(m[0])) depth++;
    if (depth === 0) return tag.lastIndex;
  }
  return html.length;
}

/** The document without elements that carry the `hidden` attribute, content included.
 * One pass: a dropped element is skipped as a whole, so the cost stays linear. */
export function dropHidden(html: string): string {
  const open = /<([A-Za-z][A-Za-z0-9-]*)([^>]*)(?:>|$)/g;
  const out: string[] = [];
  let at = 0;
  let m: RegExpExecArray | null;
  while ((m = open.exec(html))) {
    // Quoted values are not attribute names: title="a hidden gem" is visible.
    const attrs = m[2].replace(/"[^"]*"|'[^']*'/g, '""');
    if (!/(?:^|\s)hidden(?=\s|=|\/|$)/i.test(attrs)) continue;
    out.push(html.slice(at, m.index), " ");
    const selfClosing = VOID.has(m[1].toLowerCase()) || /\/\s*$/.test(m[2]);
    at = selfClosing ? open.lastIndex : closeOf(html, m[1], open.lastIndex);
    open.lastIndex = at;
  }
  out.push(html.slice(at));
  return out.join("");
}

/** Readable text of an HTML document: scripts, styles, hidden elements and tags removed, entities decoded. */
export function htmlToText(html: string): string {
  const visible = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(DROPPED, " ");
  const text = dropHidden(visible)
    // Source line breaks are only whitespace in HTML; tags make the lines.
    .replace(/[\t\n\r\f ]+/g, " ")
    .replace(/<br\b[^>]*(?:>|$)/gi, "\n")
    .replace(/<li\b[^>]*(?:>|$)/gi, "\n- ")
    .replace(BLOCK, "\n")
    .replace(ROW, "\n")
    .replace(/<\/?(?:td|th)\b[^>]*(?:>|$)/gi, " ")
    .replace(/<\/?[A-Za-z][^>]*(?:>|$)/g, "")
    .replace(/<[!?][^>]*(?:>|$)/g, "");
  return decodeEntities(text)
    .split(/\r\n?|\n/)
    .map((line) => line.replace(/[\s ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Characters that can drive a terminal or hide and reorder text: C0 controls but
// tab and newline, DEL, C1 controls, bidirectional controls (U+061C, U+200E,
// U+200F, U+202A to U+202E, U+2066 to U+2069) and zero-width or invisible
// format characters (U+200B to U+200D, U+2060 to U+2064, U+FEFF).
const UNSAFE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFE00-\uFE0F\uFEFF]|[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

/** Fetched text made safe to show: line ends normalised to LF, unsafe characters removed. */
export function sanitizeText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(UNSAFE, "");
}

/** At most `max` UTF-16 units of `text`, never splitting a surrogate pair. */
export function limitChars(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), truncated: true };
}
