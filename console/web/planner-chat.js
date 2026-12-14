// The planning chat's turn state in the browser (console-product-workspace TASK-NCW-008). Pure:
// the view feeds it the stream's bytes and renders what it returns. A turn's stream is one JSON
// event per line (`started`, `delta`, `tool`, `retry`, `usage`, last `done`); all text was
// sanitised on the host and is only ever shown as text, never as markup. Nothing here acts on what
// the model says: the only actions are the owner's own send, stop and retry.

export const MAX_TEXT = 256 * 1024;
export const MAX_LINE = 512 * 1024;
export const DONE = Object.freeze(['completed', 'cancelled', 'failed', 'refused']);

/** Splits a byte stream into event objects on LF; a line that is not JSON ends the stream. */
export function createLineSplitter() {
  const decoder = new TextDecoder();
  let buffered = '';
  return {
    /** @param {Uint8Array | string} chunk @returns {object[]} */
    feed(chunk) {
      buffered += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
      const events = [];
      let at;
      while ((at = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, at);
        buffered = buffered.slice(at + 1);
        if (!line.trim()) continue;
        events.push(JSON.parse(line));
      }
      if (buffered.length > MAX_LINE) throw new Error(message('plannerChat.longLine'));
      return events;
    },
  };
}

/** A fresh turn for the owner's `message` with the client's `request` id. */
export function newTurn(request, message, model = null) {
  return { request, message, status: 'sending', text: '', tool: null, model, thinking: null, usage: null,
    retry: null, code: null, error: null };
}

/** The turn after one event. Unknown events change nothing; nothing follows `done`. */
export function reduceTurn(turn, event) {
  if (!event || DONE.includes(turn.status)) return turn;
  switch (event.event) {
    case 'started':
      return { ...turn, status: 'streaming', model: event.model ?? turn.model, thinking: event.thinking ?? null };
    case 'delta': {
      const text = typeof event.text === 'string' ? (turn.text + event.text).slice(0, MAX_TEXT) : turn.text;
      return { ...turn, status: 'streaming', text };
    }
    case 'tool':
      return { ...turn, tool: event.state === 'running' && typeof event.name === 'string' ? event.name : null };
    case 'retry':
      return { ...turn, retry: { attempt: event.attempt ?? null, max: event.max ?? null } };
    case 'usage':
      return { ...turn, usage: { tokens: event.tokens ?? null, cost: event.cost ?? null, contextPercent: event.context_percent ?? null } };
    case 'done': {
      const status = DONE.includes(event.status) ? event.status : 'failed';
      const text = typeof event.text === 'string' ? event.text.slice(0, MAX_TEXT) : turn.text;
      return { ...turn, status, text, tool: null, retry: null, code: event.code ?? null,
        error: status === 'completed' ? null : (typeof event.message === 'string' ? event.message : null) };
    }
    default:
      return turn;
  }
}

/** A turn whose stream broke before its `done`: the result is not known. */
export function interrupted(turn, detail = message('plannerChat.lostConnection')) {
  if (DONE.includes(turn.status)) return turn;
  return { ...turn, status: 'failed', tool: null, code: 'interrupted', error: detail };
}

/** Whether the owner may send the same message again as a new turn. */
export function canRetry(turn) {
  return turn.status === 'failed' || turn.status === 'cancelled'
    || (turn.status === 'refused' && turn.code !== 'not_allowed' && turn.code !== 'model_unavailable');
}

/** What the polite live region says: the state, never token by token. */
export function announce(turn) {
  if (turn.status === 'sending') return message('plannerChat.sending');
  if (turn.status === 'streaming') return turn.tool ? message('plannerChat.readingProject', { tool: turn.tool }) : message('plannerChat.answering');
  if (turn.status === 'completed') return message('plannerChat.answered');
  if (turn.status === 'cancelled') return message('plannerChat.cancelled');
  return message('plannerChat.failed', { reason: turn.error ?? message('common.unknown') });
}

/** A request id for a new turn. */
export function requestId(random = () => globalThis.crypto.getRandomValues(new Uint8Array(12))) {
  return `t${[...random()].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** A message's UTF-8 bytes; the Console's 16 KiB request limit must hold it with its fields. */
export const MESSAGE_MAX_BYTES = 15 * 1024;

/** How many UTF-8 bytes a message takes. */
export function messageBytes(text) {
  return new TextEncoder().encode(String(text ?? '')).length;
}

/** The Pi quota in words from the shared /api/v1/usage answer, or null when nothing is read. */
export function quotaText(usage) {
  const pi = (usage?.quota?.harnesses ?? []).find((item) => item?.harness === 'pi');
  if (!pi) return null;
  const windows = (Array.isArray(pi.windows) ? pi.windows : []).filter((w) => w?.state === 'known' && Number.isFinite(w.used_percent));
  if (!windows.length) return pi.state === 'not_sampled' ? message('plannerChat.notSampled') : message('plannerChat.unknown');
  return windows.map((w) => message('plannerChat.percentUsed', { percent: `${w.label ?? w.bucket ?? 'window'} ${Math.round(w.used_percent)}` })).join(', ');
}
import { message } from './messages.js';
