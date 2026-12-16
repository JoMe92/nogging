// The notifier of console-agentic-ux Decision 10. While at least one subscription exists it reads
// the attention read at most once every READ_MS and pushes, to each device whose chosen kind a new
// row matches, one empty message, at most once per device every DEVICE_GAP_MS; rows that arrive
// inside that gap are folded into the next push. A device whose push service answers 404 or 410
// has its subscription dropped. The first read only learns which rows exist: rows already waiting
// at start notify nobody.
//
// It only reads. It writes no Bead, signals no session and is no part of dispatch, loops or
// session wake; the summary a device fetches on a push holds counts only.

/** The attention groups that ask something of the owner ("Braucht dich"); `watch` rows only inform ("Info"). */
export const NEEDS_YOU_GROUPS = Object.freeze(['decision', 'review', 'problem']);
export const READ_MS = 60_000;
export const DEVICE_GAP_MS = 5 * 60_000;
const READ_SLACK_MS = 1_000;

const itemsOf = (data) => (Array.isArray(data?.items) ? data.items.filter((item) => item && typeof item === 'object') : []);
const rowKey = (item) => [item.kind, item.ref, item.instance ?? ''].map((part) => String(part ?? '')).join('|');
const needsYou = (item) => NEEDS_YOU_GROUPS.includes(item.group);

/** The counts of an attention answer's `data`: `{needs_you, info}`, nothing else. */
export function summaryOf(data) {
  const items = itemsOf(data);
  const needs = items.filter(needsYou).length;
  return { needs_you: needs, info: items.length - needs };
}

/**
 * @param {object} options
 * @param {() => Array<{owner: string, device: string, endpoint: string, kind: string}>} options.list the subscriptions
 * @param {() => Promise<object | null>} options.read the attention `data`, or null when it cannot be read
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
    if (!data) return { read: true, sent: 0 };
    const items = itemsOf(data);
    const keys = new Set(items.map(rowKey));
    const fresh = seen === null ? [] : items.filter((item) => !seen.has(rowKey(item)));
    seen = keys;
    const devices = new Set(subs.map((sub) => sub.device));
    for (const map of [pending, lastPush]) for (const device of [...map.keys()]) if (!devices.has(device)) map.delete(device);
    let sent = 0;
    for (const sub of subs) {
      if (fresh.some((item) => sub.kind === 'all' || needsYou(item))) pending.set(sub.device, true);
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
