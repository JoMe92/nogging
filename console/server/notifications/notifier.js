// The notifier of console-agentic-ux Decision 10. While at least one subscription exists it reads
// the attention read at most once every READ_MS and pushes, to each device whose chosen kind a new
// row matches, one empty message, at most once per device every DEVICE_GAP_MS; rows that arrive
// inside that gap are folded into the next push. A device whose push service answers 404 or 410
// has its subscription dropped. The first read only learns which rows exist: rows already waiting
// at start notify nobody.
//
// It only reads. It writes no Bead, signals no session and is no part of dispatch, loops or
// session wake; the summary a device fetches on a push holds counts only.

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
 * @param {object} options
 * @param {() => Array<{owner: string, device: string, endpoint: string, kind: string}>} options.list the subscriptions
 * @param {() => Promise<{attention: object | null, delivery?: object | null, tickets?: object | null} | null>} options.read
 *   the held answers' `data`; null, or no attention, when it cannot be read
 * @param {(endpoint: string) => Promise<{status: number | null}>} options.send one empty push
 * @param {(sub: object) => void} options.drop remove a subscription the service no longer knows
 * @param {() => number} [options.now]
 */
export function createNotifier({ list, read, send, drop, now = Date.now }) {
  let seen = null;
  let lastRead = -Infinity;
  const pending = new Map(); // device -> true while a push is owed
  const lastPush = new Map(); // device -> time of its last push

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
    if (!data?.attention) return { read: true, sent: 0 };
    const rows = rowsOf(data, now());
    const fresh = seen === null ? [] : rows.filter((row) => !seen.has(seenKey(row)));
    seen = new Set(rows.map(seenKey));
    const devices = new Set(subs.map((sub) => sub.device));
    for (const map of [pending, lastPush]) for (const device of [...map.keys()]) if (!devices.has(device)) map.delete(device);
    let sent = 0;
    for (const sub of subs) {
      if (fresh.some((row) => sub.kind === 'all' || row.level === 'act')) pending.set(sub.device, true);
      if (!pending.has(sub.device) || now() - (lastPush.get(sub.device) ?? -Infinity) < DEVICE_GAP_MS) continue;
      pending.delete(sub.device);
      lastPush.set(sub.device, now());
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

  return { tick };
}
