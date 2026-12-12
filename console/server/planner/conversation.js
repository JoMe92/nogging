// The planning chat's durable conversation (console-product-workspace TASK-NCW-009, design §3):
// the ordered turns of one draft, so a chat resumes exactly after a restart, a lost network or a
// second device, and a retry never becomes a second turn. Layout, all under the owner:
//
//   planner/owners/<owner>/chats/<chat>/head.json      the chat: pinned model, provider session
//                                                      ref, turn and event counters, requests
//   planner/owners/<owner>/chats/<chat>/turns/<seq>-<part>.json   one turn, its text in parts
//   planner/owners/<owner>/chats/<chat>.lock           the per-conversation lock
//   planner/owners/<owner>/tombstones/<chat>.json      a permanently deleted chat
//
// A chat id is its draft's id (drafts.js). Every change runs under the chat's lock and replaces
// whole files atomically (store.js). Each change of a turn takes the next event number, the
// cursor; head.json keeps the last EVENT_WINDOW of them, so a reader that names its cursor gets
// only what changed, and one whose cursor fell out of the window (or is ahead) is told to reload
// the authoritative, bounded snapshot instead.
//
// A message is one request: the owner's turn and the planner's reply turn. The request id is the
// client's; a repeat with the same content returns the recorded outcome and starts nothing, a
// repeat with other content is refused. A reply that was running when its Console went away is
// `unknown`: whether the provider finished (and charged) is not known, so the chat takes no new
// message until the owner resolves it, and it is never re-sent silently. The provider and model
// are pinned at the first message; another model is an explicit fork, never a silent switch.
import { createHash } from 'node:crypto';
import {
  closeSync, constants, lstatSync, openSync, rmSync, statSync, writeSync,
} from 'node:fs';
import {
  OPAQUE_ID, PlannerUnavailable, namesIn, readDoc, removeDoc, writeDoc,
} from './store.js';
import { DraftRefused } from './drafts.js';

export const MAX_TURNS = 400;
export const EVENT_WINDOW = 200;
export const SNAPSHOT_TURNS = 60;
export const PART_BYTES = 40 * 1024;
export const MAX_PARTS = 8;
export const CONTEXT_BYTES = 12 * 1024;
export const LOCK_STALE_MS = 30_000;
export const LOCK_WAIT_MS = 500;
export const ORPHAN_TEMP_MS = 60 * 60_000;
export const TOMBSTONE_KEEP_MS = 90 * 24 * 60 * 60_000;
export const RETENTION_DAYS_MAX = 3650;
/** An export holds at most this much turn text; the rest is left out and `truncated` says so. */
export const EXPORT_MAX_BYTES = 8 * 1024 * 1024;
/** Continuation lines of a replayed turn are indented by this, so none reads as a turn of its own. */
export const REPLAY_INDENT = '    ';
export const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
/** The statuses a reply ends in; `unknown` and `abandoned` are the two an interruption leads to. */
export const FINAL = Object.freeze(['completed', 'cancelled', 'failed', 'refused', 'abandoned']);
const STATUSES = new Set(['pending', 'running', 'unknown', ...FINAL]);
const TURN_FILE = /^([0-9]{6})-([0-9])\.json$/;

/** A refused conversation request; the route answers it like a DraftRefused. */
export class ConversationRefused extends DraftRefused {}

/** The SHA-256 of what a request asks for: the same id with other content is another request. */
export function requestDigest({ message, provider, model, thinking, runtime = 'pi' }) {
  const client = runtime === 'pi' ? '' : `${runtime}\0`; // a Pi request keeps the digest it always had
  return createHash('sha256').update(`${client}${provider}\0${model}\0${thinking}\0${message}`, 'utf8').digest('hex').slice(0, 32);
}

/** Text split into parts of at most `max` UTF-8 bytes, never inside a code point. */
export function splitBytes(text, max = PART_BYTES) {
  const parts = [];
  let part = '';
  let bytes = 0;
  for (const ch of text) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (bytes + size > max) {
      parts.push(part);
      part = '';
      bytes = 0;
    }
    part += ch;
    bytes += size;
  }
  if (part || parts.length === 0) parts.push(part);
  return parts;
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

/**
 * The conversations of one opened planner state.
 * @param {ReturnType<typeof import('./store.js').openPlannerState>} state
 * @param {{drafts: ReturnType<typeof import('./drafts.js').createDrafts>, now?: () => number,
 *          live?: (chat: string, request: string) => boolean}} deps
 *   `live` says whether this Console still runs a turn; a recorded one it does not run is unknown.
 */
export function createConversations(state, { drafts, now = Date.now, live = () => false, exportMaxBytes = EXPORT_MAX_BYTES }) {
  const iso = () => new Date(now()).toISOString();
  const chatPath = (owner, chat, ...rest) => state.path('owners', owner, 'chats', chat, ...rest);
  const tombPath = (owner, chat) => state.path('owners', owner, 'tombstones', `${chat}.json`);
  const turnName = (seq, part) => `${String(seq).padStart(6, '0')}-${part}.json`;

  function check(owner, chat) {
    if (!OPAQUE_ID.test(owner ?? '') || !OPAQUE_ID.test(chat ?? '')) throw new ConversationRefused(400, 'bad_draft', 'not a draft id');
    if (readDoc(tombPath(owner, chat))) throw new ConversationRefused(410, 'deleted', 'this chat was deleted permanently');
    return drafts.get(owner, chat); // 404 for a draft of another owner
  }

  function withLock(owner, chat, fn) {
    state.ensure('owners', owner, 'chats');
    const lock = state.path('owners', owner, 'chats', `${chat}.lock`);
    const until = Date.now() + LOCK_WAIT_MS; // real time: an injected clock may stand still
    for (;;) {
      let fd;
      try {
        // eslint-disable-next-line no-bitwise
        fd = openSync(lock, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      } catch (error) {
        if (error.code !== 'EEXIST') throw new PlannerUnavailable('planner_unavailable', 'the chat cannot be locked');
        let held = null;
        try { held = readDoc(lock); } catch { /* being written, or not ours: wait */ }
        let age = 0;
        try { age = Date.now() - lstatSync(lock).mtimeMs; } catch { continue; }
        // A lock of a dead process, an old one, or one that never got its content is stale.
        const stale = held ? (!Number.isInteger(held.pid) || !alive(held.pid) || now() - Date.parse(held.at) > LOCK_STALE_MS) : age > LOCK_STALE_MS;
        if (stale) { removeDoc(lock); continue; }
        if (Date.now() >= until) throw new ConversationRefused(409, 'busy', 'this chat is being changed on another device; try again');
        sleep(5);
        continue;
      }
      try {
        writeSync(fd, JSON.stringify({ v: 1, pid: process.pid, at: iso() }));
      } finally {
        closeSync(fd);
      }
      try {
        return fn();
      } finally {
        removeDoc(lock);
      }
    }
  }

  function readHead(owner, chat) {
    const head = readDoc(chatPath(owner, chat, 'head.json'));
    if (head && (head.chat !== chat || head.owner !== owner)) throw new PlannerUnavailable('state_corrupt', 'a chat record names another chat');
    return head ?? {
      chat, owner, project: state.project, revision: 0, seq: 0, cursor: 0, changes: [], requests: {},
      runtime: null, provider: null, model: null, thinking: null, session_ref: chat,
      forked_from: null, replay: null, active: null, unresolved: null, created_at: iso(), updated_at: iso(),
    };
  }

  function readTurn(owner, chat, seq) {
    const first = readDoc(chatPath(owner, chat, 'turns', turnName(seq, 0)));
    if (!first) return null;
    if (first.seq !== seq || !STATUSES.has(first.status)) throw new PlannerUnavailable('state_corrupt', 'a turn record names another turn');
    let text = first.text ?? '';
    for (let part = 1; part < (first.parts ?? 1); part += 1) {
      const more = readDoc(chatPath(owner, chat, 'turns', turnName(seq, part)));
      if (!more || more.seq !== seq || more.part !== part) throw new PlannerUnavailable('state_corrupt', 'a turn is missing a part');
      text += more.text;
    }
    const { parts, part, v, ...turn } = first;
    return { ...turn, text };
  }

  function writeTurn(owner, chat, head, turn) {
    state.ensure('owners', owner, 'chats', chat, 'turns');
    head.cursor += 1;
    head.changes = [...head.changes, [head.cursor, turn.seq]].slice(-EVENT_WINDOW);
    head.updated_at = iso();
    const pieces = splitBytes(turn.text ?? '').slice(0, MAX_PARTS);
    const { text, ...rest } = turn;
    const record = { ...rest, changed: head.cursor, updated_at: iso(), truncated: turn.truncated || pieces.join('') !== (text ?? '') };
    pieces.slice(1).forEach((piece, i) => writeDoc(chatPath(owner, chat, 'turns', turnName(turn.seq, i + 1)), { seq: turn.seq, part: i + 1, text: piece }));
    writeDoc(chatPath(owner, chat, 'turns', turnName(turn.seq, 0)), { ...record, part: 0, parts: pieces.length, text: pieces[0] });
    return { ...record, text: pieces.join('') };
  }

  function saveHead(owner, chat, head) {
    state.ensure('owners', owner, 'chats', chat);
    head.revision += 1;
    head.updated_at = iso();
    writeDoc(chatPath(owner, chat, 'head.json'), head);
  }

  // A recorded running reply this Console no longer runs became unknown: say so once, durably.
  function reconcile(owner, chat, head) {
    if (!head.active || live(chat, head.active)) return head;
    const seq = head.requests[head.active]?.reply;
    const turn = seq ? readTurn(owner, chat, seq) : null;
    if (turn && !FINAL.includes(turn.status)) {
      writeTurn(owner, chat, head, { ...turn, status: 'unknown', code: 'interrupted' });
      head.unresolved = head.active;
    }
    head.active = null;
    saveHead(owner, chat, head);
    return head;
  }

  const headView = (head) => ({
    chat: head.chat, revision: head.revision, cursor: head.cursor, turns: head.seq,
    runtime: head.runtime, provider: head.provider, model: head.model, thinking: head.thinking,
    forked_from: head.forked_from, active: head.active, unresolved: head.unresolved,
    replay_pending: Boolean(head.replay), created_at: head.created_at, updated_at: head.updated_at,
  });
  const turnView = (turn) => ({
    seq: turn.seq, request: turn.request, author: turn.author, status: turn.status, text: turn.text,
    truncated: turn.truncated === true, model: turn.model ?? null, tools: turn.tools ?? [], usage: turn.usage ?? null,
    code: turn.code ?? null, changed: turn.changed, created_at: turn.created_at, updated_at: turn.updated_at,
  });

  function snapshotOf(owner, chat, head, { before = null, limit = SNAPSHOT_TURNS } = {}) {
    const top = Number.isInteger(before) && before > 0 ? Math.min(before - 1, head.seq) : head.seq;
    const count = Math.max(1, Math.min(Number.isInteger(limit) ? limit : SNAPSHOT_TURNS, SNAPSHOT_TURNS));
    const turns = [];
    for (let seq = Math.max(1, top - count + 1); seq <= top; seq += 1) {
      const turn = readTurn(owner, chat, seq);
      if (turn) turns.push(turnView(turn));
    }
    return { chat: headView(head), turns, more_before: top - count >= 1 };
  }

  // The bounded transcript a fork's first message carries, newest turns kept, quoted as data.
  function replayText(owner, chat, through) {
    const lines = [];
    let bytes = 0;
    for (let seq = through; seq >= 1; seq -= 1) {
      const turn = readTurn(owner, chat, seq);
      if (!turn || !['completed', 'cancelled'].includes(turn.status) || !turn.text) continue;
      // Every line after the first is indented: a reply that writes "\n[Owner] …" stays the reply.
      const line = `[${turn.author === 'owner' ? 'Owner' : 'Planner'}] ${turn.text.replace(/\r\n?|\n/g, `\n${REPLAY_INDENT}`)}`;
      const size = Buffer.byteLength(line, 'utf8') + 1;
      if (bytes + size > CONTEXT_BYTES) break;
      lines.unshift(line);
      bytes += size;
    }
    return lines.join('\n');
  }

  function linkedForks(owner, chat) {
    return namesIn(state.path('owners', owner, 'chats'))
      .filter((name) => OPAQUE_ID.test(name) && name !== chat)
      .filter((name) => {
        try { return readDoc(chatPath(owner, name, 'head.json'))?.forked_from?.chat === chat; } catch { return false; }
      });
  }

  function previewOf(owner, chat) {
    const draft = check(owner, chat);
    // A reply left running by a crash must not block a deletion: it is reconciled first.
    const head = reconcile(owner, chat, readHead(owner, chat));
    const files = namesIn(chatPath(owner, chat, 'attachments')).length;
    const facts = {
      draft: chat, title: draft.title, turns: head.seq, attachments: files, provider_session: head.runtime,
      forks_kept: linkedForks(owner, chat), formal_records_kept: head.links ?? [],
    };
    const digest = createHash('sha256').update(JSON.stringify([draft.version, head.revision, facts])).digest('hex');
    return { ...facts, confirm: digest.slice(0, 32) };
  }

  function remove(owner, chat, reason) {
    const head = readHead(owner, chat);
    state.ensure('owners', owner, 'tombstones');
    writeDoc(tombPath(owner, chat), {
      chat, deleted_at: iso(), reason, formal_records_kept: head.links ?? [],
      provider_session: head.runtime ? { runtime: head.runtime, ref: head.session_ref, forgotten: false } : null,
    });
    const dir = chatPath(owner, chat);
    try {
      if (lstatSync(dir).isDirectory()) rmSync(dir, { recursive: true, force: true }); // a link is never followed
    } catch { /* nothing was recorded */ }
    removeDoc(state.path('owners', owner, 'drafts', `${chat}.json`));
  }

  /** The owner's retention: archived drafts older than `archived_days` are deleted by the sweep. */
  const retention = (owner) => readDoc(state.path('owners', owner, 'retention.json')) ?? { archived_days: null };

  return {
    /** The bounded snapshot: the newest turns (or those before `before`), and the cursor. */
    snapshot(owner, chat, options = {}) {
      check(owner, chat);
      return withLock(owner, chat, () => snapshotOf(owner, chat, reconcile(owner, chat, readHead(owner, chat)), options));
    },

    /** What changed after `cursor`, or `{reset: true, ...snapshot}` when that cannot be said exactly. */
    since(owner, chat, cursor) {
      check(owner, chat);
      return withLock(owner, chat, () => {
        const head = reconcile(owner, chat, readHead(owner, chat));
        const floor = head.changes.length ? head.changes[0][0] - 1 : head.cursor;
        if (!Number.isInteger(cursor) || cursor < floor || cursor > head.cursor) return { reset: true, ...snapshotOf(owner, chat, head) };
        const seqs = [...new Set(head.changes.filter(([at]) => at > cursor).map(([, seq]) => seq))].sort((a, b) => a - b);
        // A catch-up is bounded like the snapshot: past SNAPSHOT_TURNS changed turns it is one.
        if (seqs.length > SNAPSHOT_TURNS) return { reset: true, ...snapshotOf(owner, chat, head) };
        return { reset: false, chat: headView(head), turns: seqs.map((seq) => readTurn(owner, chat, seq)).filter(Boolean).map(turnView) };
      });
    },

    /**
     * Record one message before it is sent. Returns `{repeat: true, ...}` with the recorded turns
     * when this request was recorded already (nothing is to be sent then), or the new turns, the
     * provider session ref to continue and, for a fork's first message, the transcript to replay.
     */
    begin(owner, chat, fields) {
      check(owner, chat);
      const { request } = fields;
      if (typeof request !== 'string' || !REQUEST_ID.test(request)) throw new ConversationRefused(400, 'bad_request', 'a request id is 8 to 64 letters, digits, - or _');
      const digest = requestDigest(fields);
      return withLock(owner, chat, () => {
        const head = reconcile(owner, chat, readHead(owner, chat));
        const known = head.requests[request];
        if (known) {
          if (known.digest !== digest) throw new ConversationRefused(409, 'request_mismatch', 'this request id was used for another message');
          return { repeat: true, chat: headView(head), turns: [known.owner, known.reply].map((seq) => readTurn(owner, chat, seq)).filter(Boolean).map(turnView) };
        }
        if (head.active) throw new ConversationRefused(409, 'turn_running', 'this chat has a turn running; stop it or wait');
        if (head.unresolved) {
          throw new ConversationRefused(409, 'turn_unknown', 'the last reply was interrupted and may have finished; resolve it before sending again', { chat: headView(head) });
        }
        const runtime = fields.runtime ?? 'pi';
        if (head.provider && (head.provider !== fields.provider || head.model !== fields.model || (head.runtime ?? 'pi') !== runtime)) {
          throw new ConversationRefused(409, 'model_pinned', `this chat continues with ${head.runtime ?? 'pi'} ${head.provider}/${head.model}; fork it to use another client or model`);
        }
        if (head.seq + 2 > MAX_TURNS) throw new ConversationRefused(409, 'chat_full', `a chat holds at most ${MAX_TURNS} turns; fork it to continue`);
        const at = iso();
        const replay = head.replay ? replayText(owner, head.replay.chat, head.replay.through) : null;
        head.runtime = head.runtime ?? runtime;
        head.provider = fields.provider;
        head.model = fields.model;
        head.thinking = fields.thinking;
        const mine = writeTurn(owner, chat, head, { seq: head.seq + 1, request, author: 'owner', status: 'completed', text: fields.message, created_at: at });
        const reply = writeTurn(owner, chat, head, {
          seq: head.seq + 2, request, author: 'planner', status: 'pending', text: '', created_at: at,
          model: { provider: fields.provider, model: fields.model, thinking: fields.thinking },
        });
        head.seq += 2;
        head.requests[request] = { digest, owner: mine.seq, reply: reply.seq };
        head.active = request;
        saveHead(owner, chat, head);
        return { repeat: false, chat: headView(head), turns: [turnView(mine), turnView(reply)], session_ref: head.session_ref, replay };
      });
    },

    /** Record progress or the end of `request`'s reply: status, text so far, tools, usage. */
    record(owner, chat, request, { status, text, tools, usage, code, model } = {}) {
      if (!STATUSES.has(status) || status === 'unknown') throw new ConversationRefused(400, 'bad_request', 'not a reply status');
      return withLock(owner, chat, () => {
        const head = readHead(owner, chat);
        const seq = head.requests[request]?.reply;
        const turn = seq ? readTurn(owner, chat, seq) : null;
        if (!turn) throw new ConversationRefused(404, 'unknown_turn', 'there is no such turn');
        if (FINAL.includes(turn.status) || turn.status === 'unknown') return turnView(turn); // a late event changes nothing
        const next = writeTurn(owner, chat, head, {
          ...turn, status, text: typeof text === 'string' ? text : turn.text,
          tools: Array.isArray(tools) ? tools.slice(0, 32) : turn.tools, usage: usage ?? turn.usage, code: code ?? turn.code,
          model: model ? { ...turn.model, ...model } : turn.model,
        });
        if (FINAL.includes(status)) {
          if (head.active === request) head.active = null;
          if (status === 'completed' && head.replay) head.replay = null;
        }
        saveHead(owner, chat, head);
        return turnView(next);
      });
    },

    /** Resolve an interrupted reply: the owner abandons it (its partial text stays) and may send again. */
    resolve(owner, chat, { request, revision }) {
      check(owner, chat);
      return withLock(owner, chat, () => {
        const head = reconcile(owner, chat, readHead(owner, chat));
        if (revision !== head.revision) throw new ConversationRefused(409, 'stale_version', 'the chat changed; reload it first', { chat: headView(head) });
        if (!head.unresolved || head.unresolved !== request) throw new ConversationRefused(409, 'nothing_unresolved', 'that turn needs no resolution');
        const turn = readTurn(owner, chat, head.requests[request].reply);
        writeTurn(owner, chat, head, { ...turn, status: 'abandoned' });
        head.unresolved = null;
        saveHead(owner, chat, head);
        return snapshotOf(owner, chat, head);
      });
    },

    /**
     * A new draft continuing from turn `seq`: its turns are copies, its provider session is new,
     * and its first message replays a bounded transcript. The source stays as it is.
     */
    forkAt(owner, chat, { seq, revision, title, requestId, runtime, provider, model }) {
      const draft = check(owner, chat);
      return withLock(owner, chat, () => {
        const head = reconcile(owner, chat, readHead(owner, chat));
        if (revision !== head.revision) throw new ConversationRefused(409, 'stale_version', 'the chat changed; reload it first', { chat: headView(head) });
        if (!Number.isInteger(seq) || seq < 1 || seq > head.seq) throw new ConversationRefused(400, 'bad_request', 'fork names a turn of this chat');
        const repeat = drafts.byRequest(owner, requestId);
        const made = repeat ?? drafts.create(owner, { title: title ?? `${draft.title} (fork)`.slice(0, 120), requestId });
        if (repeat) return { draft: made, repeat: true };
        const copy = readHead(owner, made.id);
        Object.assign(copy, {
          forked_from: { chat, seq }, session_ref: made.id, replay: { chat: made.id, through: 0 },
          runtime: runtime ?? head.runtime, provider: provider ?? head.provider, model: model ?? head.model, thinking: head.thinking,
        });
        for (let at = 1; at <= seq; at += 1) {
          const turn = readTurn(owner, chat, at);
          if (!turn) continue;
          const kept = FINAL.includes(turn.status) ? turn.status : 'abandoned';
          writeTurn(owner, made.id, copy, { ...turn, seq: at, status: kept, request: `fork-${turn.request}` });
          if (turn.author === 'owner') copy.requests[`fork-${turn.request}`] = { digest: 'fork', owner: at, reply: at + 1 };
        }
        copy.seq = seq;
        copy.replay.through = seq;
        saveHead(owner, made.id, copy);
        return { draft: made, repeat: false, chat: headView(copy) };
      });
    },

    /**
     * What a fork from turn `seq` would carry to its new client (TASK-NCW-012): the client it leaves,
     * and how many turns and bytes of quoted transcript its first message replays.
     */
    forkPreview(owner, chat, { seq, revision }) {
      check(owner, chat);
      const head = readHead(owner, chat);
      if (revision !== head.revision) throw new ConversationRefused(409, 'stale_version', 'the chat changed; reload it first', { chat: headView(head) });
      if (!Number.isInteger(seq) || seq < 1 || seq > head.seq) throw new ConversationRefused(400, 'bad_request', 'fork names a turn of this chat');
      const replay = replayText(owner, chat, seq);
      return {
        from: { runtime: head.runtime ?? null, provider: head.provider, model: head.model },
        transfer: { turns: replay ? replay.split('\n').filter((line) => !line.startsWith(REPLAY_INDENT)).length : 0, bytes: Buffer.byteLength(replay, 'utf8') },
      };
    },

    /** The chat as a portable document: no owner, device, provider session or host detail. */
    export(owner, chat) {
      const draft = check(owner, chat);
      return withLock(owner, chat, () => {
        const head = readHead(owner, chat);
        const turns = [];
        let bytes = 0;
        let truncated = false;
        for (let seq = 1; seq <= head.seq; seq += 1) {
          const turn = readTurn(owner, chat, seq);
          if (!turn) continue;
          bytes += Buffer.byteLength(turn.text ?? '', 'utf8');
          if (bytes > exportMaxBytes) { truncated = true; break; }
          turns.push({ seq, author: turn.author, status: turn.status, text: turn.text, model: turn.model ?? null, usage: turn.usage ?? null, created_at: turn.created_at });
        }
        return {
          format: 'nogging-planner-chat', version: 1, exported_at: iso(), title: draft.title, created_at: draft.created_at,
          provider: head.provider, model: head.model, forked_from: head.forked_from ? { seq: head.forked_from.seq } : null, turns, truncated,
        };
      });
    },

    /**
     * Run `fn` under the chat's lock (TASK-NCW-010: its attachments share it). `fn` gets the
     * chat's formal-record links, `links()`, and `setLinks(list)`, which records them in the head:
     * a deletion lists them as kept and its preview changes with them.
     */
    locked(owner, chat, fn) {
      check(owner, chat);
      return withLock(owner, chat, () => fn({
        links: () => readHead(owner, chat).links ?? [],
        setLinks: (links) => {
          const head = readHead(owner, chat);
          head.links = links;
          saveHead(owner, chat, head);
        },
      }));
    },

    /** What a permanent deletion removes and keeps; its `confirm` value authorises exactly that. */
    deletionPreview(owner, chat) {
      return withLock(owner, chat, () => previewOf(owner, chat));
    },

    /** Delete the chat, its turns, attachments and draft for good; formal records and forks stay. */
    delete(owner, chat, { confirm }) {
      return withLock(owner, chat, () => {
        const preview = previewOf(owner, chat);
        if (confirm !== preview.confirm) throw new ConversationRefused(409, 'preview_stale', 'the chat changed since the preview; preview the deletion again', { preview });
        const head = readHead(owner, chat);
        if (head.active) throw new ConversationRefused(409, 'turn_running', 'stop the running turn first');
        remove(owner, chat, 'owner');
        // For the runtime to forget (never sent to a browser): which provider session this was.
        const session = head.runtime ? { runtime: head.runtime, ref: head.session_ref } : null;
        return { deleted: chat, provider_session: session, formal_records_kept: preview.formal_records_kept };
      });
    },

    retention,
    setRetention(owner, { archived_days: days }) {
      if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= RETENTION_DAYS_MAX)) {
        throw new ConversationRefused(400, 'bad_request', `archived_days is null or 1 to ${RETENTION_DAYS_MAX}`);
      }
      state.ensure('owners', owner);
      writeDoc(state.path('owners', owner, 'retention.json'), { archived_days: days });
      return { archived_days: days };
    },

    /**
     * Apply the retention and clean orphans of one owner: archived drafts past their retention,
     * chat directories without a draft, temporary files left by a crash, locks of dead processes
     * and old tombstones. Returns what it removed, by id; never a formal record.
     */
    sweep(owner) {
      const removed = { expired: [], orphans: [], temporary: 0, locks: 0, tombstones: 0 };
      const { archived_days: days } = retention(owner);
      if (days) {
        for (const draft of drafts.list(owner, { archived: true }).drafts) {
          if (now() - Date.parse(draft.updated_at) < days * 86_400_000) continue;
          try {
            withLock(owner, draft.id, () => { if (!reconcile(owner, draft.id, readHead(owner, draft.id)).active) { remove(owner, draft.id, 'retention'); removed.expired.push(draft.id); } });
          } catch (error) { if (!(error instanceof ConversationRefused)) throw error; }
        }
      }
      const chats = state.path('owners', owner, 'chats');
      for (const name of namesIn(chats)) {
        const at = state.path('owners', owner, 'chats', name);
        if (/^[0-9a-f]{32}\.lock$/.test(name)) {
          let held = null;
          try { held = readDoc(at); } catch { /* unreadable: left to the stale-lock rule */ }
          if (held && Number.isInteger(held.pid) && !alive(held.pid) && removeDoc(at)) removed.locks += 1;
          continue;
        }
        if (OPAQUE_ID.test(name) && !readDoc(state.path('owners', owner, 'drafts', `${name}.json`))) {
          try { if (lstatSync(at).isDirectory()) rmSync(at, { recursive: true, force: true }); } catch { /* gone */ }
          removed.orphans.push(name);
        } else if (OPAQUE_ID.test(name)) {
          for (const dir of [at, state.path('owners', owner, 'chats', name, 'turns')]) {
            for (const file of namesIn(dir).filter((n) => n.endsWith('.tmp'))) {
              try { if (now() - statSync(`${dir}/${file}`).mtimeMs > ORPHAN_TEMP_MS && removeDoc(`${dir}/${file}`)) removed.temporary += 1; } catch { /* gone */ }
            }
          }
        }
      }
      for (const name of namesIn(state.path('owners', owner, 'tombstones'))) {
        const path = state.path('owners', owner, 'tombstones', name);
        try {
          const tomb = readDoc(path);
          if (tomb && now() - Date.parse(tomb.deleted_at) > TOMBSTONE_KEEP_MS && tomb.provider_session?.forgotten !== false && removeDoc(path)) removed.tombstones += 1;
        } catch { /* left for the next sweep */ }
      }
      return removed;
    },

    /** Provider sessions of deleted chats that the runtime has not forgotten yet. */
    unforgotten(owner) {
      return namesIn(state.path('owners', owner, 'tombstones'))
        .map((name) => { try { return readDoc(state.path('owners', owner, 'tombstones', name)); } catch { return null; } })
        .filter((tomb) => tomb?.provider_session && tomb.provider_session.forgotten === false)
        .map((tomb) => ({ chat: tomb.chat, ...tomb.provider_session }));
    },

    /** Note that the runtime forgot the provider session of deleted `chat`. */
    forgotten(owner, chat) {
      const tomb = readDoc(tombPath(owner, chat));
      if (tomb?.provider_session) writeDoc(tombPath(owner, chat), { ...tomb, provider_session: { ...tomb.provider_session, forgotten: true } });
    },
  };
}
