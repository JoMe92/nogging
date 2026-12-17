// The notifier of console-agentic-ux Decision 10. While at least one subscription exists it reads
// the attention read at most once every READ_MS and pushes, to each device whose chosen kind a new
// row matches, one empty message, at most once per device every DEVICE_GAP_MS; rows that arrive
// inside that gap are folded into the next push. A device whose push service answers 404 or 410
// has its subscription dropped. The first read only learns which rows exist: rows already waiting
// at start notify nobody.
//
// It only reads. It writes no Bead, signals no session and is no part of dispatch, loops or
// session wake; the summary a device fetches on a push holds counts only.
//
// console-chat-ux-3 Decision 5: a device that also chose "Neue Antworten des Orchestrators" is owed
// a push when the selected Orchestrator conversation's newest agent message advances, read through
// the bounded chat-unread read; the same per-device gap folds several replies into one push, and
// the summary then counts them. The first read only learns the position.

import { visibleRows, waitingRows } from '../../web/waiting-model.js';

// What is new and what is counted are the rows of "Wartet auf dich" (architecture-improvements-11
// Decision 1): the list's own model, so a push, its count and the list the tap opens agree. A row
// of level `act` asks the owner to act ("Braucht dich"), a row of level `watch` only informs ("Info").
export const READ_MS = 60_000;
export const DEVICE_GAP_MS = 5 * 60_000;
const READ_SLACK_MS = 1_000;

/**
 * The waiting rows of the reads the Console holds; a missing delivery or tickets answer is left
 * out, as the phone does before its first read.
 * @param {{attention?: object | null, delivery?: object | null, tickets?: object | null} | null} reads
 */
export function rowsOf(reads, nowMs) {
  if (!reads?.attention) return [];
  return waitingRows(reads.attention, reads.delivery ?? null, nowMs, reads.tickets ?? null);
}

/**
 * The counts of the rows one owner still sees after that owner's own waiting record:
 * `{needs_you, info}`, nothing else.
 * @param {object[]} rows @param {Map<string, object> | null} [hidden] the owner's entries by row key
 */
export function summaryOf(rows, hidden = null, nowMs = Date.now()) {
  const shown = visibleRows(Array.isArray(rows) ? rows : [], hidden, nowMs);
  const needs = shown.filter((row) => row.level === 'act').length;
  return { needs_you: needs, info: shown.length - needs };
}

const seenKey = (row) => `${row.key}\n${row.revision}`;

/**
 * The position of the selected Orchestrator conversation's newest agent message in the bounded
 * chat-unread read (console-chat-ux-3 Decision 5): the first conversation of role orchestrator, as
 * the Chat selector opens it. Null when there is none or its position is unknown.
 * @param {{conversations?: Array<{identity?: object, newest?: number|null, unknown?: boolean}>} | null} data
 */
export function orchestratorPosition(data) {
  const list = Array.isArray(data?.conversations) ? data.conversations : [];
  const item = list.find((c) => c?.identity?.role === 'orchestrator');
  if (!item || item.unknown !== false || !Number.isSafeInteger(item.newest) || item.newest < 0) return null;
  const { session, agent, conversation } = item.identity;
  return { key: `${session}\n${agent}\n${conversation}`, newest: item.newest };
}

/**
 * @param {object} options
 * @param {() => Array<{owner: string, device: string, endpoint: string, kind: string}>} options.list the subscriptions
 * @param {() => Promise<{attention: object | null, delivery?: object | null, tickets?: object | null} | null>} options.read
 *   the held answers' `data`; null, or no attention, when it cannot be read
 * @param {(endpoint: string) => Promise<{status: number | null}>} options.send one empty push
 * @param {(sub: object) => void} options.drop remove a subscription the service no longer knows
 * @param {() => Promise<object | null>} [options.readReplies] the bounded chat-unread read, asked only
 *   while a device chose the Orchestrator's replies
 * @param {() => number} [options.now]
 */
export function createNotifier({ list, read, send, drop, readReplies = null, now = Date.now }) {
  let seen = null;
  let lastRead = -Infinity;
  let position = null; // the Orchestrator's newest reply last read, or null before the first read
  const pending = new Map(); // device -> true while a push is owed
  const lastPush = new Map(); // device -> time of its last push
  const waitingOwed = new Set(); // devices whose owed push carries a new waiting row
  const replies = new Map(); // device -> replies since its last push
  const announced = new Map(); // device -> replies its last push announced (0 when it was a waiting push)

  /**
   * 1 when the Orchestrator's position advanced since the last read, else 0; the first read only
   * learns it. The read gives a cursor, not a message count, so several replies between two reads
   * count as one: the count is of observed advances.
   */
  async function advances() {
    let data = null;
    try {
      data = await readReplies();
    } catch {
      return 0;
    }
    const found = orchestratorPosition(data);
    if (!found) return 0; // unknown: neither new nor a new baseline
    const before = position;
    position = found;
    return before && before.key === found.key && found.newest > before.newest ? 1 : 0;
  }

  async function tick() {
    let subs;
    try {
      subs = list();
    } catch {
      return { read: false, sent: 0 };
    }
    if (subs.length === 0) {
      seen = null; // rows that appear while nobody listens are not new to a later subscriber
      return { read: false, sent: 0 };
    }
    // A timer that fires a little early still reads: the slack keeps it from slipping to two minutes.
    if (now() - lastRead < READ_MS - READ_SLACK_MS) return { read: false, sent: 0 };
    lastRead = now();
    let data = null;
    try {
      data = await read();
    } catch {
      data = null;
    }
    let fresh = [];
    if (data?.attention) {
      const rows = rowsOf(data, now());
      fresh = seen === null ? [] : rows.filter((row) => !seen.has(seenKey(row)));
      seen = new Set(rows.map(seenKey));
    }
    const listening = subs.some((sub) => sub.replies === true);
    let advanced = 0;
    if (listening && readReplies) advanced = await advances();
    else position = null; // replies while nobody listens are not new to a later subscriber
    const devices = new Set(subs.map((sub) => sub.device));
    for (const map of [pending, lastPush, replies, announced]) for (const device of [...map.keys()]) if (!devices.has(device)) map.delete(device);
    for (const device of [...waitingOwed]) if (!devices.has(device)) waitingOwed.delete(device);
    let sent = 0;
    for (const sub of subs) {
      if (fresh.some((row) => sub.kind === 'all' || row.level === 'act')) {
        pending.set(sub.device, true);
        waitingOwed.add(sub.device);
      }
      if (sub.replies !== true) replies.delete(sub.device);
      else if (advanced > 0) {
        pending.set(sub.device, true);
        replies.set(sub.device, (replies.get(sub.device) ?? 0) + advanced);
      }
      if (!pending.has(sub.device) || now() - (lastPush.get(sub.device) ?? -Infinity) < DEVICE_GAP_MS) continue;
      pending.delete(sub.device);
      lastPush.set(sub.device, now());
      // A waiting push opens the list and announces no reply; replies it folded wait for the next push.
      if (waitingOwed.has(sub.device)) {
        announced.set(sub.device, 0);
        waitingOwed.delete(sub.device);
        if (replies.has(sub.device)) pending.set(sub.device, true);
      } else {
        announced.set(sub.device, replies.get(sub.device) ?? 0);
        replies.delete(sub.device);
      }
      sent += 1;
      const { status } = await send(sub.endpoint);
      if (status === 404 || status === 410) {
        try {
          drop(sub);
        } catch {
          // gone already, or the next tick drops it
        }
      }
    }
    return { read: true, sent };
  }

  /** The number of Orchestrator replies this device's last push announced; 0 for a waiting push. */
  const repliesOf = (device) => announced.get(device) ?? 0;

  return { tick, repliesOf };
}
