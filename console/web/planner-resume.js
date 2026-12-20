// Resuming the planning chat in the browser (console-product-workspace TASK-NCW-009). Pure: the
// chat panel feeds it the conversation answers of the Console and renders what it returns.
//
// The Console records every turn (server/planner/conversation.js); the browser keeps only what it
// was shown and the cursor it last read. A request id is derived from the chat, the number of
// turns the sender saw and the message, so two tabs that send the same message to the same chat
// state, after a restart or a lost answer, send the same id and the Console records one turn and
// starts the provider once. A message sent again after the chat moved on is a new turn.
import { message } from './messages.js';

/**
 * SHA-256 of `text`'s UTF-8 bytes (or of a Uint8Array, an attachment's) as hex; plain code, so it
 * works where crypto.subtle does not (http).
 */
export function sha256Hex(text) {
  const bytes = text instanceof Uint8Array ? text : new TextEncoder().encode(String(text));
  const K = [];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const primes = [];
  for (let n = 2; primes.length < 64; n += 1) if (primes.every((p) => n % p)) primes.push(n);
  for (const p of primes) K.push((Math.cbrt(p) % 1) * 2 ** 32 >>> 0);
  const length = ((bytes.length + 9 + 63) >> 6) << 6;
  const data = new Uint8Array(length);
  data.set(bytes);
  data[bytes.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(length - 8, Math.floor(bytes.length / 2 ** 29));
  view.setUint32(length - 4, (bytes.length << 3) >>> 0);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  const w = new Uint32Array(64);
  for (let at = 0; at < length; at += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(at + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) >>> 0, c, b, a, (t1 + t2) >>> 0];
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) >>> 0; });
  }
  return H.map((v) => v.toString(16).padStart(8, '0')).join('');
}

/** The request id of sending `message` to `chat` after its first `seen` turns. */
export function requestFor(chat, seen, message) {
  return `t${sha256Hex(`${chat}\u0000${seen}\u0000${message}`).slice(0, 32)}`;
}

const SHOWN = { pending: 'streaming', running: 'streaming' };

/**
 * The panel's turns from the recorded ones (`seq → turn`, both authors): one per request, the
 * owner's message with the planner's reply, in order. A reply recorded as running shows as
 * streaming; `unknown` is an interrupted reply the owner resolves.
 */
export function fromRecorded(recorded) {
  const byRequest = new Map();
  for (const turn of [...recorded.values()].sort((x, y) => x.seq - y.seq)) {
    const row = byRequest.get(turn.request) ?? { request: turn.request, message: '', status: 'sending', text: '', tool: null,
      model: null, thinking: null, usage: null, retry: null, code: null, error: null, seq: null };
    if (turn.author === 'owner') row.message = turn.text;
    else {
      Object.assign(row, {
        seq: turn.seq, status: SHOWN[turn.status] ?? turn.status, text: turn.text, code: turn.code,
        model: turn.model?.model ? { id: turn.model.model, name: turn.model.model } : null, thinking: turn.model?.thinking ?? null,
        usage: turn.usage ? { tokens: turn.usage.tokens ?? null, cost: turn.usage.cost ?? null, contextPercent: turn.usage.context_percent ?? null } : null,
        tool: (turn.tools ?? []).find((t) => t.state === 'running')?.name ?? null,
        error: turn.status === 'unknown' ? message('resume.unknown')
          : turn.status === 'abandoned' ? message('resume.abandoned') : null,
      });
    }
    byRequest.set(turn.request, row);
  }
  return [...byRequest.values()];
}

/**
 * The browser's copy of a chat after one conversation answer: a reset replaces it, a change
 * since the cursor updates the turns it names. Returns `{chat, recorded}`.
 */
export function applyConversation(copy, answer) {
  const recorded = answer.reset ? new Map() : new Map(copy?.recorded ?? []);
  for (const turn of answer.turns ?? []) recorded.set(turn.seq, turn);
  return { chat: answer.chat, recorded, moreBefore: answer.reset ? Boolean(answer.more_before) : Boolean(copy?.moreBefore) };
}

/** A lower-case version 4 UUID from `random` bytes, for a fork's idempotency key (no crypto.randomUUID on http). */
export function newUuid(random = () => globalThis.crypto.getRandomValues(new Uint8Array(16))) {
  const b = random();
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** How many turns a sender has seen: the chat's count, or what it shows when it has not read it yet. */
export function seenTurns(copy, shown) {
  return Math.max(copy?.chat?.turns ?? 0, 2 * shown.length);
}

/** Whether a turn can be the point a fork starts from: a finished reply. */
export function canFork(turn) {
  return Number.isInteger(turn.seq) && ['completed', 'cancelled'].includes(turn.status);
}

/**
 * The composer's unsent text of one draft, kept in this tab's session storage so a reload or a
 * lost connection does not lose it; it never leaves the browser.
 */
export function composerKeeper(storage, draftId) {
  const key = `nogg-planner-unsent-${draftId}`;
  return {
    read() { try { return storage?.getItem(key) ?? ''; } catch { return ''; } },
    write(text) { try { if (text) storage?.setItem(key, text); else storage?.removeItem(key); } catch { /* full or blocked */ } },
  };
}

/**
 * Whether a turn's result lets the composer forget its unsent text (TASK-HS3-011): only a turn the
 * Console accepted, a repeat included. A refusal (any 4xx or 5xx) or a lost connection keeps it.
 */
export function clearsUnsent(result) {
  return result?.ok === true;
}
