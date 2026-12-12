// The planning chat's HTTP side (console-product-workspace TASK-NCW-008), used by
// routes/planner.js once it has the request's owner from the owner cookie:
//
//   GET  /api/v1/planner/chat                         what the chat offers here (models, efforts, tools)
//   POST /api/v1/planner/drafts/<id>/turn             {request, message, provider, model, thinking}
//                                                     streams the turn as NDJSON, one event per line
//   POST /api/v1/planner/drafts/<id>/turn/cancel      {request}  stop that turn of this owner
//
// The stream is read-only; cancel is its own authorised POST. A stream that goes away, cannot keep
// up, or outlives its login cancels the turn. Every line is one JSON event of chat.js's
// ALLOWED_FIELDS; blank lines are keepalives.
import { responseHeaders } from '../policy.js';
import { ChatRefused, clientOf, createChatTurns, turnFields } from './chat.js';
import { sessionHash } from '../actions.js';
import { DraftRefused } from './drafts.js';

export const CAPABILITIES_TTL_MS = 30_000;
export const STREAM_HEARTBEAT_MS = 15_000;
const MAX_BACKLOG_BYTES = 1024 * 1024;
const caches = new WeakMap();
const managers = new WeakMap();

/** The turn manager of one server (its deps), made on first use. */
export function turnsFor(deps) {
  if (!managers.has(deps)) {
    managers.set(deps, deps.plannerTurns ?? createChatTurns({ nogg: deps.nogg, stateDir: deps.stateDir, now: deps.now ?? Date.now }));
  }
  return managers.get(deps);
}

/** `nogg planner capabilities`, kept for CAPABILITIES_TTL_MS so a page load does not start Pi each time. */
export async function chatCapabilities(deps) {
  const now = (deps.now ?? Date.now)();
  const cached = caches.get(deps);
  if (cached && now - cached.at < CAPABILITIES_TTL_MS) return cached.value;
  if (!deps.nogg?.plannerCapabilities) return { runtime: 'pi', available: false, reason: 'the planning chat is not wired on this Console', models: [], efforts: [], tools: [] };
  const value = await deps.nogg.plannerCapabilities();
  caches.set(deps, { at: now, value });
  return value;
}

/**
 * Start a turn of `chat` for `owner` and stream it. Resolves when the stream ends. A refusal
 * before the stream starts is a JSON error answer from `refuse`. With a `ledger`
 * (conversation-route.js turnLedger, TASK-NCW-009) the message is recorded first: a request id
 * recorded already answers `200 {"repeat": true, "chat", "turns"}` as JSON and starts nothing,
 * and every event is recorded as it streams. `deviceActive` is asked on every heartbeat: a device
 * revoked meanwhile ends the stream and cancels the turn.
 */
export async function streamTurn(ctx, { owner, chat, body, refuse, ledger = null, deviceActive = () => true }) {
  let caps;
  try {
    caps = await chatCapabilities(ctx.deps);
  } catch {
    return refuse(503, 'unavailable', 'the planning chat cannot say what it offers right now');
  }
  if (!caps?.available) return refuse(503, 'unavailable', caps?.reason ?? 'the planning chat is off on this host');
  // The client the turn names (Pi when none): unavailable is refused with its own reason, never another client.
  const client = clientOf(caps, body?.runtime ?? 'pi');
  if (!client) return refuse(400, 'bad_request', 'that planning client does not exist');
  if (!client.available) return refuse(503, 'unavailable', client.reason ?? 'that planning client is not available on this host');
  const { req, res } = ctx;
  let started = false;
  return new Promise((resolve) => {
    let ended = false;
    let timer = null;
    let detach = () => {};
    const end = () => {
      if (ended) return;
      ended = true;
      clearInterval(timer);
      if (!res.writableEnded) res.end();
      resolve();
    };
    const write = (text) => {
      if (ended) return;
      if (res.writableLength > MAX_BACKLOG_BYTES) {
        detach();
        res.destroy(); // a reader that does not read is cut off, not buffered
        end();
        return;
      }
      res.write(text);
    };
    let begun = false;
    try {
      const fields = turnFields(body, client.models ?? []);
      const turns = turnsFor(ctx.deps);
      let { message } = fields;
      if (ledger) {
        // Refused before anything is recorded; a running turn is left to the ledger, which answers
        // a repeat of that very request with its recorded turns and refuses any other.
        try { turns.check?.(owner, chat); } catch (error) { if (error?.code !== 'turn_running') throw error; }
        const recorded = ledger.begin(fields);
        if (recorded.repeat) {
          ended = true;
          ctx.sendJson(200, { repeat: true, chat: recorded.chat, turns: recorded.turns });
          resolve();
          return;
        }
        begun = true;
        message = recorded.message;
      }
      ({ detach } = turns.start({ owner, chat, fields: { ...fields, message }, sessionHash: sessionHash(ctx.session?.id ?? '') }, {
        onEvent: (event) => {
          ledger?.event(event);
          write(`${JSON.stringify(event)}\n`);
        },
        onEnd: (error) => {
          if (!started) return; // refused while starting: the catch below answers
          ledger?.end(error);
          if (error && !ended) write(`${JSON.stringify({ event: 'done', status: 'failed', code: 'interrupted', message: 'the planner stopped before it finished' })}\n`);
          end();
        },
      }));
    } catch (error) {
      ended = true;
      if (begun) ledger.failed(error instanceof ChatRefused ? error.code : 'unavailable');
      if (error instanceof ChatRefused) refuse(error.status, error.code, error.message);
      else if (error instanceof DraftRefused) refuse(error.status, error.code, error.message, error.extra ?? {});
      else refuse(503, 'unavailable', 'the planning chat could not be started');
      resolve();
      return;
    }
    started = true;
    res.writeHead(200, responseHeaders(ctx.pathname, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    }));
    req.socket?.setTimeout?.(0);
    req.socket?.setNoDelay?.(true);
    res.on('close', () => {
      if (!ended) {
        detach(); // the browser went away: the turn is cancelled, not left running
        end();
      }
    });
    timer = setInterval(() => {
      let stillIn = false;
      try { stillIn = ctx.checkSession().ok && deviceActive() === true; } catch { /* fail closed */ }
      if (!stillIn) {
        detach();
        end();
        return;
      }
      write('\n');
    }, ctx.deps.streamHeartbeatMs ?? STREAM_HEARTBEAT_MS);
    timer.unref?.();
  }).then(() => started);
}
