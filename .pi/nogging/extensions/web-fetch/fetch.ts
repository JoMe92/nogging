/**
 * Nogging web-fetch: one bounded GET with the policy of policy.ts applied to
 * every hop.
 *
 * Each hop resolves the host once, refuses it when any answer is refused, and
 * connects to the answer it checked: the Node transport pins that address
 * through `lookup`, so a DNS answer that changes after the check cannot be
 * reached. The resolver and transport are injected so tests need no network.
 * No cookie, authorization or proxy is used: the request headers are the fixed
 * set below, and each request has its own agent, which reads no proxy setting.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { pipeline, Readable } from "node:stream";
import zlib from "node:zlib";
import {
  addressRefusal, checkUrl, contentKind, decodeBody, hostOf, htmlToText, limitChars,
  DEFAULT_MAX_CHARS, MAX_BYTES, MAX_REDIRECTS, TIMEOUT_MS,
} from "./policy.ts";

export type Answer = { address: string; family: number };
export type Resolver = (hostname: string) => Promise<Answer[]>;
export type TransportRequest = { url: URL; address: string; family: number; headers: Record<string, string>; signal: AbortSignal };
export type TransportResponse = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: AsyncIterable<Uint8Array>;
  close: () => void;
};
export type Transport = (request: TransportRequest) => Promise<TransportResponse>;

export type FetchDeps = {
  resolve?: Resolver;
  transport?: Transport;
  timeoutMs?: number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
};

export type FetchResult = {
  url: string;
  status: number;
  contentType: string;
  text: string;
  redirects: number;
  bytes: number;
  truncatedBytes: boolean;
  truncatedChars: boolean;
};

// The only headers ever sent.
export const REQUEST_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "User-Agent": "nogging-web-fetch/1",
  Accept: "text/html, text/*;q=0.9, application/json;q=0.8",
  "Accept-Encoding": "gzip, deflate, br",
});

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export const systemResolver: Resolver = async (hostname) =>
  (await dnsLookup(hostname, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family }));

/** A `lookup` that answers every query with the checked address. */
export function pinnedLookup(address: string, family: number) {
  return (_hostname: string, options: any, callback?: any): void => {
    const cb = typeof options === "function" ? options : callback;
    if (typeof options === "object" && options?.all) cb(null, [{ address, family }]);
    else cb(null, address, family);
  };
}

export const nodeTransport: Transport = (request) =>
  new Promise((resolve, reject) => {
    const secure = request.url.protocol === "https:";
    const mod = secure ? https : http;
    // A fresh agent: no pooled socket from another host, no environment proxy.
    const agent = new mod.Agent({ keepAlive: false });
    const req = mod.request(
      {
        protocol: request.url.protocol,
        hostname: hostOf(request.url),
        port: request.url.port || (secure ? 443 : 80),
        path: `${request.url.pathname || "/"}${request.url.search}`,
        method: "GET",
        headers: { ...request.headers },
        agent,
        lookup: pinnedLookup(request.address, request.family) as any,
        signal: request.signal,
      },
      (res) => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: res,
          close: () => { res.destroy(); agent.destroy(); },
        });
      },
    );
    req.once("error", (err) => { agent.destroy(); reject(err); });
    req.end();
  });

class Refused extends Error {}

function header(headers: TransportResponse["headers"], name: string): string | undefined {
  const value = headers[name] ?? headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

/** `promise`, or the abort reason as soon as `signal` aborts; a late rejection is never left unhandled. */
function untilAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  promise.catch(() => {});
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
      (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
    );
  });
}

async function checkedAddress(url: URL, hop: string, resolve: Resolver, signal: AbortSignal): Promise<Answer> {
  const host = hostOf(url);
  const refuse = (address: string, why: string) =>
    new Refused(`web_fetch refused ${url.href}${hop}: ${host === address ? `${address} is` : `${host} resolves to ${address},`} a ${why} address; only public addresses are fetched`);
  if (isIP(host)) {
    const why = addressRefusal(host);
    if (why) throw refuse(host, why);
    return { address: host, family: isIP(host) };
  }
  let answers: Answer[];
  try {
    answers = await untilAbort(resolve(host), signal);
  } catch (err) {
    if (signal.aborted) throw err;
    throw new Error(`web_fetch could not resolve ${host}`);
  }
  if (!answers.length) throw new Error(`web_fetch could not resolve ${host}`);
  // Any refused answer refuses the host: a name that mixes public and private answers is not fetched.
  for (const a of answers) {
    const why = addressRefusal(a.address);
    if (why) throw refuse(a.address, why);
  }
  return { address: answers[0].address, family: isIP(answers[0].address) };
}

function decoded(res: TransportResponse): AsyncIterable<Uint8Array> {
  const encoding = (header(res.headers, "content-encoding") ?? "identity").trim().toLowerCase();
  const inflate =
    encoding === "gzip" || encoding === "x-gzip" ? zlib.createGunzip()
    : encoding === "deflate" ? zlib.createInflate()
    : encoding === "br" ? zlib.createBrotliDecompress()
    : undefined;
  if (inflate) return pipeline(Readable.from(res.body), inflate, () => {});
  if (encoding === "identity" || encoding === "") return res.body;
  throw new Refused(`web_fetch refused the response: the content encoding ${encoding} is not supported`);
}

/** The body up to MAX_BYTES after decompression; reading stops at the cap. */
async function readCapped(res: TransportResponse, signal: AbortSignal): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  let iterator: AsyncIterator<Uint8Array> | undefined;
  try {
    iterator = decoded(res)[Symbol.asyncIterator]();
    for (;;) {
      const { value, done } = await untilAbort(iterator.next(), signal);
      if (done) break;
      const chunk = typeof value === "string" ? new TextEncoder().encode(value) : value;
      if (total + chunk.length > MAX_BYTES) {
        chunks.push(chunk.subarray(0, MAX_BYTES - total));
        total = MAX_BYTES;
        truncated = true;
        break;
      }
      chunks.push(chunk);
      total += chunk.length;
    }
  } catch (err) {
    if (signal.aborted || err instanceof Refused) throw err;
    throw new Error("web_fetch could not read the response body");
  } finally {
    iterator?.return?.()?.catch?.(() => {});
    res.close();
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }
  return { bytes, truncated };
}

/** GET `rawUrl` under the web_fetch policy and return its text. Throws with a reason on refusal or failure. */
export async function fetchPage(rawUrl: string, options: { maxChars?: number; signal?: AbortSignal } = {}, deps: FetchDeps = {}): Promise<FetchResult> {
  const resolve = deps.resolve ?? systemResolver;
  const transport = deps.transport ?? nodeTransport;
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  const startTimer = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const stopTimer = deps.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const maxChars = Number.isInteger(options.maxChars) && (options.maxChars as number) > 0
    ? Math.min(options.maxChars as number, MAX_BYTES) : DEFAULT_MAX_CHARS;

  const controller = new AbortController();
  let timedOut = false;
  const timer = startTimer(() => { timedOut = true; controller.abort(new Error("timeout")); }, timeoutMs);
  const onCancel = () => controller.abort(new Error("cancelled"));
  if (options.signal?.aborted) onCancel();
  else options.signal?.addEventListener("abort", onCancel, { once: true });
  const signal = controller.signal;

  try {
    const first = checkUrl(rawUrl);
    if ("refused" in first) throw new Refused(`web_fetch refused ${rawUrl}: ${first.refused}`);
    let url = first.url;
    for (let redirects = 0; ; redirects++) {
      const hop = redirects ? ` at redirect ${redirects}` : "";
      const target = await checkedAddress(url, hop, resolve, signal);
      const res = await untilAbort(
        transport({ url, address: target.address, family: target.family, headers: { ...REQUEST_HEADERS }, signal }),
        signal,
      );
      if (REDIRECTS.has(res.status)) {
        res.close();
        const location = header(res.headers, "location");
        if (!location) throw new Error(`web_fetch got HTTP ${res.status} from ${url.href} without a Location`);
        if (redirects >= MAX_REDIRECTS) throw new Refused(`web_fetch refused ${url.href}: more than ${MAX_REDIRECTS} redirects`);
        const next = checkUrl(location, url);
        if ("refused" in next) throw new Refused(`web_fetch refused the redirect ${redirects + 1} from ${url.href}: ${next.refused}`);
        url = next.url;
        continue;
      }
      if (res.status < 200 || res.status > 299) {
        res.close();
        throw new Error(`web_fetch got HTTP ${res.status} from ${url.href}`);
      }
      const content = contentKind(header(res.headers, "content-type"));
      if ("refused" in content) {
        res.close();
        throw new Refused(`web_fetch refused ${url.href}: ${content.refused}`);
      }
      const body = await readCapped(res, signal);
      const raw = decodeBody(body.bytes, content.charset);
      const limited = limitChars(content.kind === "html" ? htmlToText(raw) : raw, maxChars);
      return {
        url: url.href,
        status: res.status,
        contentType: content.mime,
        text: limited.text,
        redirects,
        bytes: body.bytes.length,
        truncatedBytes: body.truncated,
        truncatedChars: limited.truncated,
      };
    }
  } catch (err) {
    if (timedOut) throw new Error(`web_fetch stopped after ${timeoutMs / 1000} s: ${rawUrl} did not finish in time`);
    if (signal.aborted) throw new Error("web_fetch was cancelled");
    if (err instanceof Error && err.message.startsWith("web_fetch")) throw err;
    const code = (err as { code?: unknown })?.code;
    throw new Error(`web_fetch could not fetch ${rawUrl}: ${typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? code : "network error"}`);
  } finally {
    stopTimer(timer);
    options.signal?.removeEventListener("abort", onCancel);
  }
}
