// The planning chat's turns (console-product-workspace TASK-NCW-008, design §3 and §4). The
// Console starts no runtime itself: a turn is one `nogg planner turn --grant <id>` through
// nogg-client.js, and nogg starts the restricted Pi child. This module only decides who may start
// or cancel which turn, writes the single-use grant just before the call (its fields name the
// chat, the request, the model and effort and the SHA-256 of the message; the message itself goes
// to the child's standard input), and hands the turn's events to whoever streams them.
//
// One active turn per chat, at most MAX_TURNS_PER_OWNER per owner and MAX_TURNS_TOTAL across all owners; a turn is cancelled only by
// its own owner, and when its stream goes away (the browser closed the tab or lost the network) it
// is cancelled too: a turn nobody reads is not left running. The event stream is read-only; cancel
// is its own authorised action. The text of an event was sanitised by nogg already; this module
// passes on only the event fields of ALLOWED_FIELDS, so a newer nogg cannot leak a field the
// browser contract does not know.
import { createHash } from 'node:crypto';
import { removeGrant, writeGrant } from '../grants.js';

export const GRANT_ACTION = 'planner.turn';
export const MAX_TURNS_PER_OWNER = 2;
/** Planner turns running at once across all owners: each one is a Pi child on this host. */
export const MAX_TURNS_TOTAL = 6;
/** A message's UTF-8 bytes: the Console's 16 KiB request limit must hold it with its fields. */
export const MESSAGE_MAX_BYTES = 15 * 1024;
const CHAT_ID = /^[0-9a-f]{32}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
const PROVIDER_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
export const THINKING_LEVELS = Object.freeze(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
/** The planning clients (TASK-NCW-012): Pi, and Claude Code when the host offers it. */
export const RUNTIMES = Object.freeze(['pi', 'claude']);

/**
 * The capabilities of one client from `nogg planner capabilities`: its entry in `clients`, or for
 * Pi the top-level fields of a nogg that lists no clients. Unknown clients are null.
 */
export function clientOf(caps, runtime = 'pi') {
  if (!RUNTIMES.includes(runtime)) return null;
  const listed = Array.isArray(caps?.clients) ? caps.clients.find((c) => c?.runtime === runtime) : null;
  if (listed) return listed;
  return runtime === 'pi' && caps && !Array.isArray(caps.clients) ? caps : null;
}
/** The fields of each event type that reach the browser. */
export const ALLOWED_FIELDS = Object.freeze({
  started: ['request', 'model', 'thinking'],
  delta: ['text'],
  tool: ['name', 'state'],
  retry: ['attempt', 'max'],
  usage: ['tokens', 'cost', 'context_percent'],
  done: ['status', 'text', 'code', 'message'],
});

/** A refused turn request; `code` is the API error code, `status` the HTTP status. */
export class ChatRefused extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** One event as the browser receives it: a known type and only its known fields. */
export function browserEvent(event) {
  const fields = ALLOWED_FIELDS[event?.event];
  if (!fields) return null;
  const out = { event: event.event };
  for (const name of fields) if (event[name] !== undefined) out[name] = event[name];
  return out;
}

/** The turn fields of a request body, checked; the model must be one the host offers. */
export function turnFields(body, offered) {
  const { request, message, provider, model, thinking, runtime = 'pi' } = body ?? {};
  if (!RUNTIMES.includes(runtime)) throw new ChatRefused(400, 'bad_request', `a client is one of ${RUNTIMES.join(', ')}`);
  if (typeof request !== 'string' || !REQUEST_ID.test(request)) throw new ChatRefused(400, 'bad_request', 'a request id is 8 to 64 letters, digits, - or _');
  if (typeof message !== 'string' || !message.trim()) throw new ChatRefused(400, 'bad_request', 'a message is non-empty text');
  if (Buffer.byteLength(message, 'utf8') > MESSAGE_MAX_BYTES) throw new ChatRefused(413, 'too_large', `a message is at most ${MESSAGE_MAX_BYTES} bytes`);
  if (typeof provider !== 'string' || !PROVIDER_ID.test(provider) || typeof model !== 'string' || !MODEL_ID.test(model)) {
    throw new ChatRefused(400, 'bad_request', 'a model is a provider and a model id');
  }
  if (!THINKING_LEVELS.includes(thinking)) throw new ChatRefused(400, 'bad_request', `an effort is one of ${THINKING_LEVELS.join(', ')}`);
  if (!offered.some((row) => row.provider === provider && row.model === model)) {
    throw new ChatRefused(409, 'model_unavailable', 'that model is not offered for planning on this host');
  }
  return { request, message, provider, model, thinking, runtime };
}

/**
 * @param {{nogg: {plannerTurn: Function}, stateDir: string, now?: () => number,
 *          grants?: {write: Function, remove: Function}}} deps
 */
export function createChatTurns({ nogg, stateDir, now = Date.now, maxTotal = MAX_TURNS_TOTAL, grants = { write: writeGrant, remove: removeGrant } }) {
  /** chat id -> {owner, request, handle, listeners} */
  const active = new Map();
  const perOwner = (owner) => [...active.values()].filter((turn) => turn.owner === owner).length;

  /**
   * Start one turn of `chat` for `owner` and stream its events to `onEvent`; `onEnd` runs once.
   * The caller has checked that `owner` owns `chat`.
   * @returns {{detach: () => void}} detach is the stream going away: the turn is cancelled
   */
  /** Refuse what `start` would refuse before anything is recorded (TASK-NCW-009). */
  function check(owner, chat) {
    if (typeof owner !== 'string' || !owner) throw new ChatRefused(403, 'owner_required', 'only an enrolled device starts a planning turn');
    if (!CHAT_ID.test(chat)) throw new ChatRefused(400, 'bad_request', 'a chat id is 32 lower-case hex characters');
    if (active.has(chat)) throw new ChatRefused(409, 'turn_running', 'this chat has a turn running; stop it or wait');
    if (perOwner(owner) >= MAX_TURNS_PER_OWNER) {
      throw new ChatRefused(429, 'too_many_turns', `at most ${MAX_TURNS_PER_OWNER} planning turns run at once`);
    }
    if (active.size >= maxTotal) {
      throw new ChatRefused(429, 'planner_busy', `the planner already runs ${maxTotal} turns for all owners; try again in a moment`);
    }
  }

  function start({ owner, chat, fields, sessionHash }, { onEvent, onEnd }) {
    check(owner, chat);
    const digest = createHash('sha256').update(fields.message, 'utf8').digest('hex');
    const grant = grants.write(stateDir, {
      action: GRANT_ACTION, ticket: null, actionId: fields.request, sessionHash,
      // A Pi turn's grant stays as it was; another client is named, and nogg hands the turn to it.
      params: { chat, request: fields.request, provider: fields.provider, model: fields.model,
        thinking: fields.thinking, message_sha256: digest, ...(fields.runtime && fields.runtime !== 'pi' ? { runtime: fields.runtime } : {}) },
    }, { now });
    const turn = { owner, request: fields.request, handle: null, ended: false };
    active.set(chat, turn);
    const finish = (error) => {
      if (turn.ended) return;
      turn.ended = true;
      if (active.get(chat) === turn) active.delete(chat);
      try { grants.remove(stateDir, grant); } catch { /* nogg used it up, or it expires */ }
      onEnd(error);
    };
    try {
      turn.handle = nogg.plannerTurn({ grant, message: fields.message }, {
        onEvent: (event) => {
          const shown = browserEvent(event);
          if (shown && !turn.ended) onEvent(shown);
        },
        onEnd: finish,
      });
    } catch (error) {
      finish(error);
      throw new ChatRefused(503, 'unavailable', 'the planning chat could not be started');
    }
    return { detach: () => { if (!turn.ended) turn.handle?.stop(); } };
  }

  /** Cancel the running turn of `chat` when it is `owner`'s and has this `request` id. */
  function cancel({ owner, chat, request }) {
    const turn = active.get(chat);
    if (!turn || turn.owner !== owner || turn.request !== request) return false;
    turn.handle?.cancel();
    return true;
  }

  /** Whether `request`'s turn of `chat` runs in this server: the conversation's reconciliation asks. */
  function isLive(chat, request) {
    const turn = active.get(chat);
    return Boolean(turn && !turn.ended && turn.request === request);
  }

  return { start, check, cancel, isLive, get running() { return active.size; } };
}
