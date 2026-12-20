// Sending one confirmed message to the recorded Claude or Codex orchestrator
// (console-chat-send-and-voice design Decision 2, TASK-CVS-002) or to a recorded Planner or Lead
// session (console-agent-chat design Decision 2, TASK-CAG-002) through the same protected flow.
//
// Authority (console-chat-copyable-commands Decision 5, TASK-CCC-004). A send needs the valid login
// session, the enrolled device's owner cookie, the CSRF token, the same Origin and the owner's explicit
// in-app confirmation of this one message (`confirmed: true`); it no longer needs a terminal-code
// step-up. Dictation needs none either (TASK-CVD-001), and the Console keeps no step-up grant (TASK-AIP-002).
//
// Sending. The single-use file grant of grants.js (0600, removed after the call) holds the target,
// the length and SHA-256 of the text and the idempotency key, never the text. The text travels to nogg
// only on the child's standard input (console-chat-ux TASK-CCU-001): no file, argument, environment
// variable, receipt, audit line or log holds it. `nogg ticket chat-send` checks the recorded target and its readiness last and
// attempts delivery once. A repeated idempotency key of the same session returns the first result and
// never sends again. A transport that cannot acknowledge the message is `unverified`, never retried.
//
// Audit. One line per send in `<state>/audit.jsonl`: time, session hash, a short
// device id, the target, the outcome, the length and the SHA-256 of the text. Its fields are an
// allow-list; there is no place for the text.
//
// Images (console-chat-images-and-model-switch Decision 1, TASK-CIM-002). A message to the orchestrator may
// carry up to four ids of images this login session uploaded (`images`). The ids travel in the grant;
// `nogg ticket chat-send` turns each into a checked path line. The audit gains the count (`images`) and
// the total bytes (`image_bytes`), never an id or a path.
import { createHash, randomBytes } from 'node:crypto';
import { appendAuditLine } from './audit.js';
import { removeGrant, writeGrant } from './grants.js';
import { IDEMPOTENCY_KEY, SESSION_NAME, sessionHash } from './actions.js';
import { hasHidden } from '../web/hidden-chars.js';
import { bad, jsonObject } from './body-doc.js';
import { IMAGES_PER_MESSAGE, IMAGE_ID } from './chat-images.js';
import { CHAT_SEND_IDEMPOTENCY_MS, CHAT_TEXT_MAX_BYTES, COMMAND_PREFIX as SHARED_COMMAND_PREFIX, textBytes } from '../web/chat-text-rules.js';

export const TEXT_MAX_BYTES = CHAT_TEXT_MAX_BYTES;
export const SEND_KEEP = 200;
// Shared with the client: its hand resend (web/chat-pending.js RESEND_UNTIL_MS) stops 2 min before this.
export const SEND_IDEMPOTENCY_MS = CHAT_SEND_IDEMPOTENCY_MS;
export const AGENTS = Object.freeze(['claude', 'codex']);
/**
 * The runtimes a message may name (console-agent-chat Decision 2, TASK-CAG-002): an orchestrator is
 * Claude or Codex, a recorded Planner or Lead may also be Pi. `nogg ticket chat-send` checks the
 * recorded role and runtime last, before its single delivery attempt; any other role is refused there.
 */
export const SEND_AGENTS = Object.freeze(['claude', 'codex', 'pi']);
export const OUTCOMES = Object.freeze(['started', 'queued', 'unverified']);
const CONVERSATION = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** The first non-blank character switches Claude Code into shell (`!`) or slash-command (`/`) mode. */
export const COMMAND_PREFIX = SHARED_COMMAND_PREFIX;
/** nogg client codes after which the message may have arrived: reported as `unverified`. */
const MAYBE_SENT = new Set(['timeout', 'bad_output', 'output_too_large', 'exited', 'internal']);

/** The SHA-256 of a message, hex: the only form the Console keeps of it. */
export function textDigest(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** A short audit name of an enrolled device. */
export function deviceHash(device) {
  return createHash('sha256').update(`nogg-console-device\0${device}`).digest('hex').slice(0, 16);
}

/**
 * The fields of a send request, or a refusal.
 * @param {Buffer | null} body
 * @returns {{ok: true, key: string, text: string, agent: string, conversation: string, images: string[]}
 *         | {ok: false, status: number, code: string, message: string}}
 */
export function parseSendBody(body) {
  const parsed = jsonObject(body, 'a message');
  if (!parsed.ok) return parsed;
  const { doc } = parsed;
  const allowed = ['idempotency_key', 'text', 'confirmed', 'agent', 'conversation', 'images'];
  if (Object.keys(doc).some((key) => !allowed.includes(key))) return bad(`a message takes only ${allowed.join(', ')}`);
  if (doc.confirmed !== true) return { ok: false, status: 400, code: 'confirmation_required', message: 'confirm this message before it is sent' };
  if (typeof doc.idempotency_key !== 'string' || !IDEMPOTENCY_KEY.test(doc.idempotency_key)) return bad('idempotency_key must be a lower-case UUID');
  if (!SEND_AGENTS.includes(doc.agent)) {
    return { ok: false, status: 400, code: 'unsupported_agent', message: 'only a Claude or Codex orchestrator or a Claude, Codex or Pi Planner or Lead takes a Console message' };
  }
  if (typeof doc.conversation !== 'string' || !CONVERSATION.test(doc.conversation)) return bad('conversation must name the recorded conversation');
  const images = doc.images ?? [];
  if (!Array.isArray(images) || images.length > IMAGES_PER_MESSAGE || images.some((id) => typeof id !== 'string' || !IMAGE_ID.test(id))
    || new Set(images).size !== images.length) {
    return bad(`images lists at most ${IMAGES_PER_MESSAGE} distinct image ids`);
  }
  const text = doc.text;
  // With at least one image the text may be empty.
  if (typeof text !== 'string' || (!text.trim() && (!images.length || text !== ''))) return bad('the message is empty');
  if (textBytes(text) > TEXT_MAX_BYTES) {
    return { ok: false, status: 413, code: 'too_long', message: `a message holds at most ${TEXT_MAX_BYTES} bytes` };
  }
  if (hasHidden(text, { keepNewline: true, keepTab: true })) return bad('the message holds hidden or control characters');
  // Claude Code reads a leading `!` as a shell command and a leading `/` as a slash command.
  if (COMMAND_PREFIX.test(text)) {
    return { ok: false, status: 400, code: 'command_prefix', message: 'a message may not start with ! or /: the agent would run it as a command, not read it' };
  }
  return { ok: true, key: doc.idempotency_key, text,
    agent: doc.agent, conversation: doc.conversation, images: [...images] };
}

/**
 * Append one chat line to the audit: an allow-list of fields, never the text.
 * @param {string} stateDir
 * @param {{act: 'chat-send', sessionHash: string, device: string, target?: string | null,
 *          agent?: string | null, outcome: string, length?: number | null, digest?: string | null,
 *          images?: number, imageBytes?: number}} entry
 */
export function appendChatAudit(stateDir, entry, { now = Date.now } = {}) {
  if (entry.act !== 'chat-send') throw new Error(`not a chat act: ${entry.act}`);
  return appendAuditLine(stateDir, {
    at: new Date(now()).toISOString(),
    act: entry.act,
    class: 'browser',
    session_hash: short(entry.sessionHash, /^[0-9a-f]{16}$/),
    device: short(entry.device, /^[0-9a-f]{16}$/),
    target: typeof entry.target === 'string' && SESSION_NAME.test(entry.target) ? entry.target : null,
    agent: SEND_AGENTS.includes(entry.agent) ? entry.agent : null,
    outcome: short(entry.outcome, /^[a-z_]{1,40}$/),
    length: Number.isInteger(entry.length) && entry.length >= 0 && entry.length <= TEXT_MAX_BYTES ? entry.length : null,
    digest: short(entry.digest, /^[0-9a-f]{64}$/),
    // only with images: a count and a total, never an id or a path
    ...(Number.isInteger(entry.images) && entry.images > 0 && entry.images <= IMAGES_PER_MESSAGE
      ? { images: entry.images, image_bytes: Number.isInteger(entry.imageBytes) && entry.imageBytes >= 0 ? entry.imageBytes : null } : {}),
  });
}

function short(value, pattern) {
  return typeof value === 'string' && pattern.test(value) ? value : null;
}

/**
 * The sender of one Console process: idempotency, one granted `nogg ticket chat-send`, the audit.
 * @param {{nogg: {ticket: Function}, stateDir: string, now?: () => number, audit?: Function}} deps
 */
export function createChatSender({ nogg, stateDir, now = Date.now, audit = (entry) => appendChatAudit(stateDir, entry, { now }) }) {
  /** @type {Map<string, {at: number, target: string, digest: string, done: Promise<object>}>} */
  const sends = new Map();

  function prune(at) {
    for (const [key, entry] of sends) if (at - entry.at >= SEND_IDEMPOTENCY_MS) sends.delete(key);
    while (sends.size > SEND_KEEP) sends.delete(sends.keys().next().value);
  }

  return {
    /** The earlier send of this session's key, or null; a key reused for another message conflicts. */
    existing({ sessionId, key, target, text, images = [] }) {
      prune(now());
      const entry = sends.get(`${sessionHash(sessionId)}\0${key}`);
      if (!entry) return null;
      if (entry.target !== target || entry.digest !== textDigest(text) || entry.images !== images.join(',')) {
        return { conflict: true };
      }
      return { done: entry.done.then((result) => ({ ...result, repeat: true })) };
    },

    /** Send once. Resolves to `{status, body}`; the text appears in neither. */
    send({ sessionId, device, key, target, agent, conversation, text, images = [], imageBytes = 0 }) {
      const hash = sessionHash(sessionId);
      const digest = textDigest(text);
      const length = textBytes(text);
      const pictures = images.length ? { images: images.length, imageBytes } : {};
      const record = (outcome) => {
        try {
          audit({ act: 'chat-send', sessionHash: hash, device: deviceHash(device), target, agent, outcome, length, digest, ...pictures });
        } catch {
          // the send is decided; a lost line does not undo it
        }
      };
      const done = (async () => {
        // The attempt is on record before anything can reach the agent, or nothing is sent.
        try {
          audit({ act: 'chat-send', sessionHash: hash, device: deviceHash(device), target, agent, outcome: 'attempt', length, digest, ...pictures });
        } catch {
          return { status: 503, body: { error: { code: 'audit_unavailable', message: 'the audit file cannot be written, so nothing was sent' } } };
        }
        let grant;
        try {
          grant = writeGrant(stateDir, {
            action: 'chat.send', ticket: null, params: { session: target, agent, conversation, length, digest, key, ...(images.length ? { images: [...images] } : {}) },
            actionId: randomBytes(16).toString('hex'), sessionHash: hash,
          }, { now });
        } catch {
          record('grant_unavailable');
          return { status: 503, body: { error: { code: 'grant_unavailable', message: 'the Console could not prepare the send; nothing was sent' } } };
        }
        try {
          const data = await nogg.ticket('chat-send', ['--grant', grant], { stdinText: text });
          const result = OUTCOMES.includes(data?.result) ? data.result : 'unverified';
          record(result);
          return { status: 200, body: { result, target, agent, length, digest, repeat: false } };
        } catch (error) {
          const code = typeof error?.code === 'string' ? error.code : 'internal';
          if (MAYBE_SENT.has(code)) {
            record('unverified');
            return { status: 200, body: { result: 'unverified', target, agent, length, digest, repeat: false } };
          }
          record(/^[a-z_]{1,40}$/.test(code) ? code : 'refused');
          const status = code === 'unknown_session' ? 404 : code === 'spawn_failed' || code === 'source_error' ? 503 : 409;
          return { status, body: { error: { code, message: String(error?.message ?? 'nothing was sent').slice(0, 300) } } };
        } finally {
          removeGrant(stateDir, grant);
        }
      })();
      prune(now());
      const slot = `${hash}\0${key}`;
      const entry = { at: now(), target, digest, images: images.join(','), done };
      sends.set(slot, entry);
      // Only an attempt that may have reached the agent (started, queued, unverified) answers a repeat;
      // a refusal sent nothing, so the key is free again for a retry.
      done.then((sent) => { if (sent.status !== 200 && sends.get(slot) === entry) sends.delete(slot); });
      return done;
    },
  };
}
