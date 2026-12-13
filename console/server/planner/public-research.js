// TASK-NCW-015: opt-in public search and bounded page retrieval. Search results and retrieved
// excerpts remain separate, quoted records. A host key is read from the environment, never from
// a browser request or planner state.
import { URL } from 'node:url';

export const LIMITS = Object.freeze({ queryBytes: 500, results: 5, pageBytes: 256 * 1024, excerptChars: 4000, redirects: 3, timeoutMs: 8000 });
const CONTROL = /[\u0000-\u001f\u007f]/;

export class ResearchRefused extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function validateQuery(value) {
  if (typeof value !== 'string') throw new ResearchRefused('bad_query', 'Enter a public search query first.');
  const query = value.trim().replace(/\s+/g, ' ');
  if (!query || Buffer.byteLength(query, 'utf8') > LIMITS.queryBytes || CONTROL.test(query)) {
    throw new ResearchRefused('bad_query', `A query must be plain text of at most ${LIMITS.queryBytes} bytes.`);
  }
  return query;
}

function ipv4Public(address) {
  const n = address.split('.').map(Number);
  if (n.length !== 4 || n.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return false;
  const [a, b] = n;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51)
    || (a === 203 && b === 0));
}

export function publicAddress(address) {
  if (/^[0-9.]+$/.test(address)) return ipv4Public(address);
  // Fail closed on IPv6 until a reliable global-unicast classifier is available.
  return false;
}

export async function assertPublicUrl(value, resolve = async () => []) {
  let url;
  try { url = new URL(value); } catch { throw new ResearchRefused('unsafe_url', 'This search result is not a valid public web address.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hostname.endsWith('.local') || url.hostname === 'localhost') {
    throw new ResearchRefused('unsafe_url', 'Only public HTTPS pages can be retrieved.');
  }
  const literal = /^[0-9.]+$/.test(url.hostname) || url.hostname.includes(':');
  let addresses;
  try { addresses = literal ? [{ address: url.hostname }] : await resolve(url.hostname, { all: true, verbatim: true }); }
  catch { throw new ResearchRefused('unsafe_url', 'This search result host could not be verified as public.'); }
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) {
    throw new ResearchRefused('unsafe_url', 'This search result points to a non-public host.');
  }
  return url;
}

async function requestPublicPage(initial, { resolve = async () => [], request, signal } = {}) {
  let current = initial;
  for (let hop = 0; hop <= LIMITS.redirects; hop += 1) {
    if (signal?.aborted) throw new ResearchRefused('cancelled', 'Public research was cancelled.');
    const url = await assertPublicUrl(current, resolve);
    let addresses;
    try { addresses = /^[0-9.]+$/.test(url.hostname) || url.hostname.includes(':') ? [{ address: url.hostname }] : await resolve(url.hostname, { all: true, verbatim: true }); }
    catch { throw new ResearchRefused('unsafe_url', 'This search result host could not be verified as public.'); }
    if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) throw new ResearchRefused('unsafe_url', 'This search result points to a non-public host.');
    const result = await request(url, addresses, { signal, timeoutMs: LIMITS.timeoutMs, maxBytes: LIMITS.pageBytes });
    if ([301, 302, 303, 307, 308].includes(result.status)) {
      if (hop === LIMITS.redirects || typeof result.headers.location !== 'string') throw new ResearchRefused('redirect_limit', 'This page redirected too many times.');
      current = new URL(result.headers.location, url).href;
      continue;
    }
    if (result.status < 200 || result.status >= 300) throw new ResearchRefused('page_unavailable', 'This public page could not be retrieved.');
    const media = String(result.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (!['text/html', 'text/plain', 'application/xhtml+xml'].includes(media)) throw new ResearchRefused('unsupported_page', 'Only public text and HTML pages can be retrieved.');
    return { url: url.href, media, bytes: result.bytes };
  }
  throw new ResearchRefused('redirect_limit', 'This page redirected too many times.');
}

export function textExcerpt(bytes, media) {
  let text = bytes.toString('utf8');
  if (media !== 'text/plain') text = text.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]+>/g, ' ');
  return text.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ').trim().slice(0, LIMITS.excerptChars);
}

/** Search then fetch bounded public pages. Inject boundaries in tests; no project text is accepted. */
export async function runPublicResearch(queryValue, { apiKey, search, resolve = async () => [], request, signal } = {}) {
  const query = validateQuery(queryValue);
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new ResearchRefused('provider_unconfigured', 'Public search is not configured on this host; local planning can continue.');
  if (typeof search !== 'function' || typeof request !== 'function') throw new ResearchRefused('adapter_unavailable', 'The host public research adapter is unavailable.');
  const found = await search(query, { apiKey, signal, limit: LIMITS.results });
  const items = Array.isArray(found) ? found.slice(0, LIMITS.results) : [];
  const citations = [];
  for (const [index, item] of items.entries()) {
    if (signal?.aborted) throw new ResearchRefused('cancelled', 'Public research was cancelled.');
    const url = await assertPublicUrl(item.url, resolve);
    const snippet = String(item.snippet ?? '').slice(0, LIMITS.excerptChars);
    const page = await requestPublicPage(url.href, { resolve, request, signal });
    citations.push({ id: String(index + 1), title: String(item.title ?? '').slice(0, 300), url: page.url,
      accessed_at: new Date().toISOString(), search_snippet: snippet,
      retrieved_text: textExcerpt(page.bytes, page.media), media_type: page.media });
  }
  return { query, provider: 'brave', citations };
}
