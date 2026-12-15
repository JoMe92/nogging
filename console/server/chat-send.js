// Sending one confirmed message to the recorded Claude or Codex orchestrator
// (console-chat-send-and-voice design Decision 2, TASK-CVS-002) or to a recorded Planner or Lead
// session (console-agent-chat design Decision 2, TASK-CAG-002) through the same protected flow.
//
// Authority (console-chat-copyable-commands Decision 5, TASK-CCC-004). A send needs the valid login
// session, the enrolled device's owner cookie, the CSRF token, the same Origin and the owner's explicit
// in-app confirmation of this one message (`confirmed: true`); it no longer needs a terminal-code
// step-up. The step-up grants below remain for the other privileged acts that use them (dictation).
// A grant lives only in this process's memory, lasts STEP_UP_TTL_MS, is bound to the browser session
// (by hash), the enrolled device and the request Origin.
//
// Sending. The single-use file grant of grants.js (0600, removed after the call) holds the target,
// the length and SHA-256 of the text and the idempotency key, never the text. The text travels to nogg
// only on the child's standard input (console-chat-ux TASK-CCU-001): no file, argument, environment
// variable, receipt, audit line or log holds it. `nogg ticket chat-send` checks the recorded target and its readiness last and
// attempts delivery once. A repeated idempotency key of the same session returns the first result and
// never sends again. A transport that cannot acknowledge the message is `unverified`, never retried.
//
// Audit. One line per step-up and per send in `<state>/audit.jsonl`: time, session hash, a short
// device id, the target, the outcome, the length and the SHA-256 of the text. Its fields are an
// allow-list; there is no place for the text.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { appendAuditLine } from './audit.js';
import { removeGrant, writeGrant } from './grants.js';
import { IDEMPOTENCY_KEY, SESSION_NAME, sessionHash } from './actions.js';

export const STEP_UP_TTL_MS = 3 * 60_000;
export const STEP_UP_MAX = 64;
export const TEXT_MAX_BYTES = 4096;
export const SEND_KEEP = 200;
export const SEND_IDEMPOTENCY_MS = 10 * 60_000;
export const AGENTS = Object.freeze(['claude', 'codex']);
/**
 * The runtimes a message may name (console-agent-chat Decision 2, TASK-CAG-002): an orchestrator is
 * Claude or Codex, a recorded Planner or Lead may also be Pi. `nogg ticket chat-send` checks the
 * recorded role and runtime last, before its single delivery attempt; any other role is refused there.
 */
export const SEND_AGENTS = Object.freeze(['claude', 'codex', 'pi']);
export const OUTCOMES = Object.freeze(['started', 'queued', 'unverified']);
const STEP_UP_ID = /^[0-9a-f]{64}$/;
const CONVERSATION = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const INVISIBLE = /\p{Cf}/u;
/** The first non-blank character switches Claude Code into shell (`!`) or slash-command (`/`) mode. */
export const COMMAND_PREFIX = /^\s*[!/]/;
// eslint-disable-next-line no-control-regex
const TEXT_CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029]/;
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
 * The step-up grants of one Console process.
 * @param {{now?: () => number, ttlMs?: number}} [options]
 */
export function createStepUps({ now = Date.now, ttlMs = STEP_UP_TTL_MS } = {}) {
  /** @type {Map<string, {session: string, device: string, origin: string, expiresAt: number}>} */
  const grants = new Map();
  const prune = (at) => {
    for (const [id, grant] of grants) if (grant.expiresAt <= at) grants.delete(id);
  };
  return {
    /** Issue a grant for this session, device and origin; an older one of the same session is replaced. */
    issue({ sessionId, device, origin }) {
      const at = now();
      prune(at);
      const session = sessionHash(sessionId);
      for (const [id, grant] of grants) if (grant.session === session) grants.delete(id);
      while (grants.size >= STEP_UP_MAX) grants.delete(grants.keys().next().value);
      const id = randomBytes(32).toString('hex');
      const expiresAt = at + ttlMs;
      grants.set(id, { session, device, origin, expiresAt });
      return { id, expiresAt };
    },
    /**
     * Consume a grant. Any presented, known grant is removed first, so a refused one is gone too.
     * @returns {{ok: true} | {ok: false, reason: string}}
     */
    consume(id, { sessionId, device, origin }) {
      const at = now();
      if (typeof id !== 'string' || !STEP_UP_ID.test(id)) return { ok: false, reason: 'missing' };
      const grant = grants.get(id);
      grants.delete(id);
      prune(at);
      if (!grant) return { ok: false, reason: 'unknown' };
      if (grant.expiresAt <= at) return { ok: false, reason: 'expired' };
      if (!same(grant.session, sessionHash(sessionId))) return { ok: false, reason: 'wrong_session' };
      if (!same(grant.device, String(device ?? ''))) return { ok: false, reason: 'wrong_device' };
      if (!same(grant.origin, String(origin ?? ''))) return { ok: false, reason: 'wrong_origin' };
      return { ok: true };
    },
    /**
     * Check a grant without consuming it: dictation into the composer (TASK-CVS-003) needs the
     * live step-up of this session, device and origin; a successful transcription then consumes it.
     * @returns {{ok: true} | {ok: false, reason: string}}
     */
    check(id, { sessionId, device, origin }) {
      if (typeof id !== 'string' || !STEP_UP_ID.test(id)) return { ok: false, reason: 'missing' };
      const grant = grants.get(id);
      if (!grant) return { ok: false, reason: 'unknown' };
      if (grant.expiresAt <= now()) return { ok: false, reason: 'expired' };
      if (!same(grant.session, sessionHash(sessionId)) || !same(grant.device, String(device ?? ''))
        || !same(grant.origin, String(origin ?? ''))) return { ok: false, reason: 'wrong_binding' };
      return { ok: true };
    },
    /**
     * Take a grant out for one dictation (SPEC-fmt6x): it is removed at once, so nothing else can
     * use it while the utterance is recognized. A failed recognition hands the returned ticket to
     * restore(); a successful one simply drops it.
     * @returns {{ok: true, ticket: {id: string, grant: object}} | {ok: false, reason: string}}
     */
    take(id, who) {
      const verdict = this.check(id, who);
      if (!verdict.ok) return verdict;
      const grant = grants.get(id);
      grants.delete(id);
      return { ok: true, ticket: { id, grant } };
    },
    /**
     * Put a taken grant back after a failed dictation, unchanged TTL. Not when it has expired or a
     * newer grant was issued for the same session meanwhile (one grant per session).
     */
    restore(ticket) {
      if (!ticket || ticket.grant.expiresAt <= now() || grants.has(ticket.id)) return false;
      for (const grant of grants.values()) if (grant.session === ticket.grant.session) return false;
      if (grants.size >= STEP_UP_MAX) return false;
      grants.set(ticket.id, ticket.grant);
      return true;
    },
    get size() { return grants.size; },
  };
}

function same(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The fields of a send request, or a refusal.
 * @param {Buffer | null} body
 * @returns {{ok: true, key: string, text: string, agent: string, conversation: string}
 *         | {ok: false, status: number, code: string, message: string}}
 */
export function parseSendBody(body) {
  let doc;
  try {
    doc = JSON.parse(body ? body.toString('utf8') : '');
  } catch {
    return bad('a message takes a JSON object');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return bad('a message takes a JSON object');
  const allowed = ['idempotency_key', 'text', 'confirmed', 'agent', 'conversation'];
  if (Object.keys(doc).some((key) => !allowed.includes(key))) return bad(`a message takes only ${allowed.join(', ')}`);
  if (doc.confirmed !== true) return { ok: false, status: 400, code: 'confirmation_required', message: 'confirm this message before it is sent' };
  if (typeof doc.idempotency_key !== 'string' || !IDEMPOTENCY_KEY.test(doc.idempotency_key)) return bad('idempotency_key must be a lower-case UUID');
  if (!SEND_AGENTS.includes(doc.agent)) {
    return { ok: false, status: 400, code: 'unsupported_agent', message: 'only a Claude or Codex orchestrator or a Claude, Codex or Pi Planner or Lead takes a Console message' };
  }
  if (typeof doc.conversation !== 'string' || !CONVERSATION.test(doc.conversation)) return bad('conversation must name the recorded conversation');
  const text = doc.text;
  if (typeof text !== 'string' || !text.trim()) return bad('the message is empty');
  if (Buffer.byteLength(text, 'utf8') > TEXT_MAX_BYTES) {
    return { ok: false, status: 413, code: 'too_long', message: `a message holds at most ${TEXT_MAX_BYTES} bytes` };
  }
  if (INVISIBLE.test(text) || TEXT_CONTROL.test(text)) return bad('the message holds hidden or control characters');
  // Claude Code reads a leading `!` as a shell command and a leading `/` as a slash command.
  if (COMMAND_PREFIX.test(text)) {
    return { ok: false, status: 400, code: 'command_prefix', message: 'a message may not start with ! or /: the agent would run it as a command, not read it' };
  }
  return { ok: true, key: doc.idempotency_key, text,
    agent: doc.agent, conversation: doc.conversation };
}

function bad(message) {
  return { ok: false, status: 400, code: 'bad_request', message };
}

/**
 * Append one chat line to the audit: an allow-list of fields, never the text.
 * @param {string} stateDir
 * @param {{act: 'chat-step-up' | 'chat-send', sessionHash: string, device: string, target?: string | null,
 *          agent?: string | null, outcome: string, length?: number | null, digest?: string | null}} entry
 */
export function appendChatAudit(stateDir, entry, { now = Date.now } = {}) {
  if (entry.act !== 'chat-step-up' && entry.act !== 'chat-send') throw new Error(`not a chat act: ${entry.act}`);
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
    existing({ sessionId, key, target, text }) {
      prune(now());
      const entry = sends.get(`${sessionHash(sessionId)}\0${key}`);
      if (!entry) return null;
      if (entry.target !== target || entry.digest !== textDigest(text)) {
        return { conflict: true };
      }
      return { done: entry.done.then((result) => ({ ...result, repeat: true })) };
    },

    /** Send once. Resolves to `{status, body}`; the text appears in neither. */
    send({ sessionId, device, key, target, agent, conversation, text }) {
      const hash = sessionHash(sessionId);
      const digest = textDigest(text);
      const length = Buffer.byteLength(text, 'utf8');
      const record = (outcome) => {
        try {
          audit({ act: 'chat-send', sessionHash: hash, device: deviceHash(device), target, agent, outcome, length, digest });
        } catch {
          // the send is decided; a lost line does not undo it
        }
      };
      const done = (async () => {
        // The attempt is on record before anything can reach the agent, or nothing is sent.
        try {
          audit({ act: 'chat-send', sessionHash: hash, device: deviceHash(device), target, agent, outcome: 'attempt', length, digest });
        } catch {
          return { status: 503, body: { error: { code: 'audit_unavailable', message: 'the audit file cannot be written, so nothing was sent' } } };
        }
        let grant;
        try {
          grant = writeGrant(stateDir, {
            action: 'chat.send', ticket: null, params: { session: target, agent, conversation, length, digest, key },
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
      const entry = { at: now(), target, digest, done };
      sends.set(slot, entry);
      // Only an attempt that may have reached the agent (started, queued, unverified) answers a repeat;
      // a refusal sent nothing, so the key is free again for a retry.
      done.then((sent) => { if (sent.status !== 200 && sends.get(slot) === entry) sends.delete(slot); });
      return done;
    },
  };
}
