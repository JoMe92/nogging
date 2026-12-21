// Bounded, cursor-ordered message history for one transcript (console-chat-ux TASK-CCU-004).
//
// Messages are keyed by their transcript cursor, so a snapshot, a live update and an older page
// merge without duplicates and in order. Ranges known to be missing are kept explicitly:
// `older` is the boundary at or below which messages were not loaded yet (null at the start of the
// transcript), and each gap `{after, before}` holds messages with `after < cursor <= before` that
// were reported but not fetched. A reader's unread cursor never moves past the start of an open gap
// (`readLimit`), so a missing page is never marked read. Memory stays bounded at `max` messages:
// live and recovered messages push the oldest out (they become `older` again, or stay inside the
// gap they cut, TASK-HS6-006); paging older pushes
// the newest out into a gap that can be loaded back.

export const MAX_RETAINED_MESSAGES = 1000;
export const MAX_RECOVERY_PAGES = 10;

const whole = (value) => Number.isSafeInteger(value) && value >= 0;

const SOURCE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/** The recorded source time (UTC ISO 8601 from the API), or null: never derived or guessed. */
export function sourceTime(value) {
  return typeof value === 'string' && SOURCE_TIME.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
}

// TASK-CPX-003: the API names who a row is from; `system` is a machine-made user-role row.
// TASK-CCA-004: one frozen table holds everything the view decides by sender.
const entry = (e) => Object.freeze({ ...e, kinds: Object.freeze(e.kinds) });
export const SENDERS = Object.freeze({
  owner: entry({ label: 'chat.you', hint: null, folds: false, unread: true, sharesByline: true, kinds: ['answer'], settlesPending: true }),
  // TASK-CX5-003: a user-role text this Console did not send is an input, never "Du".
  input: entry({ label: 'chat.input', hint: 'chat.inputHint', folds: false, unread: true, sharesByline: true, kinds: [], settlesPending: false }),
  agent: entry({ label: null, hint: null, folds: false, unread: true, sharesByline: true, kinds: ['question', 'runtime'], settlesPending: false }),
  system: entry({ label: null, hint: null, folds: true, unread: false, sharesByline: false, kinds: [], settlesPending: false }),
});
export const senderOf = (sender) => (Object.hasOwn(SENDERS, sender) ? SENDERS[sender] : null);

function clean(item, safeText) {
  if (!item || !whole(item.cursor) || !senderOf(item.sender)) return null;
  const message = { cursor: item.cursor, sender: item.sender, text: safeText(item.text), time: sourceTime(item.time) };
  // TASK-CX3-003: a runtime question (an agent row) and its answer (an owner row) keep their mark.
  if (senderOf(item.sender).kinds.includes(item.kind)) message.kind = item.kind;
  // TASK-CX5-004: only the number of images (never their data) and whether the text was cut.
  if (Number.isSafeInteger(item.images) && item.images > 0) message.images = Math.min(item.images, 20);
  if (item.cut === true) message.cut = true;
  return message;
}

export function createChatHistory({ max = MAX_RETAINED_MESSAGES, safeText = (text) => String(text ?? '') } = {}) {
  let byCursor = new Map();
  let older = null;
  let gaps = [];
  let cursor = null;

  // TASK-AIK-001: the ordered list is rebuilt only after a change and handed out frozen.
  let ordered = null;
  const sorted = () => ordered ??= Object.freeze([...byCursor.values()].sort((a, b) => a.cursor - b.cursor));

  function merge(items, keep = () => true) {
    let added = 0;
    for (const item of Array.isArray(items) ? items : []) {
      const message = clean(item, safeText);
      if (!message || !keep(message.cursor)) continue;
      if (!byCursor.has(message.cursor)) added += 1;
      ordered = null;
      byCursor.set(message.cursor, message);
    }
    return added;
  }

  function addGap(after, before) {
    if (!whole(after) || !whole(before) || before <= after) return;
    const merged = [];
    for (const gap of [...gaps, { after, before }].sort((a, b) => a.after - b.after)) {
      const last = merged.at(-1);
      if (last && gap.after <= last.before) merged[merged.length - 1] = { after: last.after, before: Math.max(last.before, gap.before) };
      else merged.push(gap);
    }
    gaps = merged;
  }

  /** Drop what exceeds `max`: the oldest after a newer read, the newest after an older page. */
  function trim(direction) {
    const list = sorted();
    if (list.length <= max) return;
    if (direction === 'older') {
      const kept = list.slice(0, max);
      for (const message of list.slice(max)) byCursor.delete(message.cursor);
      ordered = null;
      // TASK-HS5-001: a gap above the dropped messages joins the new one, so it still runs to the newest.
      const end = Math.max(list.at(-1).cursor, ...gaps.map((gap) => gap.before));
      gaps = gaps.filter((gap) => gap.after < kept.at(-1).cursor);
      addGap(kept.at(-1).cursor, end);
    } else {
      const dropped = list.slice(0, list.length - max);
      for (const message of dropped) byCursor.delete(message.cursor);
      ordered = null;
      // TASK-HS6-006: the dropped range stays missing, so the read limit stops at its start.
      // Dropped messages below every gap were held and become `older` history again.
      older = Math.max(older ?? 0, dropped.at(-1).cursor);
      const cut = gaps.filter((gap) => gap.after < older);
      if (cut.length) addGap(Math.min(...cut.map((gap) => gap.after)), older);
    }
  }

  return {
    /** A fresh snapshot (first load or a reset): everything before is discarded. A reader whose
     * unread cursor `readFrom` lies below the snapshot's `older` boundary never saw that range, so
     * it is recorded as a gap and holds the unread cursor until it is read back. */
    snapshot(data, readFrom = null) {
      byCursor = new Map();
      ordered = null;
      gaps = [];
      merge(data?.messages);
      older = whole(data?.older) ? data.older : null;
      if (whole(readFrom) && older !== null && readFrom < older) addGap(readFrom, older);
      if (whole(data?.cursor)) cursor = data.cursor;
      trim('newer');
    },
    /** Messages after the transport cursor; with `gap: true`, the range between the old cursor and the
     * snapshot's `older` boundary is recorded as missing instead of being skipped. */
    resume(data) {
      const known = cursor ?? 0;
      merge(data?.messages, (at) => at > known);
      if (data?.gap && whole(data.older) && data.older > known) addGap(known, data.older);
      if (whole(data?.cursor) && data.cursor > known) cursor = data.cursor;
      trim('newer');
    },
    /** One older page that answered `before`; `range` is the gap it fills, or null for the top. */
    page(range, data) {
      const next = whole(data?.older) ? data.older : null;
      if (range === null) {
        merge(data?.messages, (at) => older === null || at <= older);
        older = next;
        trim('older');
        return;
      }
      merge(data?.messages, (at) => at > range.after && at <= range.before);
      gaps = gaps.filter((gap) => gap !== range);
      if (next !== null && next > range.after) addGap(range.after, next);
      trim('newer');
    },
    /** TASK-HS5-001: the latest snapshot joins the loaded messages without moving any read state;
     * everything between them and the snapshot's `older` boundary stays (or becomes) a gap. */
    latest(data) {
      const floor = whole(data?.older) ? data.older : null;
      const below = sorted().filter((m) => floor === null || m.cursor <= floor).at(-1)?.cursor ?? older ?? 0;
      gaps = gaps.map((gap) => ({ after: gap.after, before: floor === null ? gap.after : Math.min(gap.before, floor) }))
        .filter((gap) => gap.before > gap.after);
      merge(data?.messages, (at) => floor === null || at > floor);
      if (floor !== null) addGap(below, floor);
      if (whole(data?.cursor) && data.cursor > (cursor ?? 0)) cursor = data.cursor;
      trim('newer');
    },
    get messages() { return sorted(); },
    get older() { return older; },
    get gaps() { return gaps.map((gap) => gap); },
    get cursor() { return cursor; },
    get max() { return max; },
    /** The furthest an unread cursor at `from` may advance: the start of the first open gap above it. */
    readLimit(from = 0) {
      const open = gaps.filter((gap) => gap.before > from).map((gap) => gap.after);
      return open.length ? Math.max(from, Math.min(...open)) : Infinity;
    },
  };
}
