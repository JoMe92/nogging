// The dismissals of "Wartet auf dich" (TASK-CMF-002): kept in this browser's storage only, never
// sent to the Console or a Bead. A dismissal names a row key and the revision it was made at; the
// row comes back as soon as its source revision changes. Listeners hear every change, so the
// phone count and the list stay equal.
import { unavailableText } from './cockpit-model.js';
import { visibleRows, waitingRows } from './waiting-model.js';

export const STORAGE_KEY = 'nogg.console.waiting.dismissed';
export const MAX_ENTRIES = 200;

const defaultStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

/**
 * @param {{storage?: {getItem: (k: string) => string | null, setItem: (k: string, v: string) => void} | null}} [options]
 */
export function createDismissals({ storage = defaultStorage() } = {}) {
  const listeners = new Set();
  const load = () => {
    try {
      const parsed = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new Map();
      return new Map(Object.entries(parsed).filter(([, value]) => typeof value === 'string'));
    } catch {
      return new Map();
    }
  };
  let map = load();
  const save = () => {
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(map)));
    } catch {
      // A full or refused storage keeps the dismissal for this page only.
    }
    for (const listener of [...listeners]) listener(map);
  };
  return {
    current: () => map,
    /** Hide a row at its current revision. */
    dismiss(row) {
      map.delete(row.key);
      map.set(row.key, row.revision);
      while (map.size > MAX_ENTRIES) map.delete(map.keys().next().value);
      save();
    },
    /** Forget dismissals whose row is gone or changed, so storage does not grow without bound. */
    prune(rows) {
      const live = new Map(rows.map((row) => [row.key, row.revision]));
      const before = map.size;
      map = new Map([...map].filter(([key, revision]) => live.get(key) === revision));
      if (map.size !== before) save();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The page's one set of dismissals. */
export const dismissals = createDismissals();

/**
 * Keep the phone count equal to the visible rows: recount on every attention read, delivery read
 * and dismissal, and forget dismissals of rows that are gone once a complete read shows it.
 * @param {{attention: object, delivery: object, store: ReturnType<typeof createDismissals>, setCount: (n: number) => void, now?: () => number}} parts
 * @returns {() => void} stop listening
 */
export function bindWaitingCount({ attention, delivery, store, setCount, now = Date.now }) {
  const recount = () => {
    const reply = attention.state().reply;
    const rows = waitingRows(reply?.data, delivery.state().reply?.data ?? null, now());
    const complete = reply?.data && !reply.stale && unavailableText(reply.data) === '';
    if (complete) store.prune(rows);
    setCount(visibleRows(rows, store.current()).length);
  };
  const stops = [attention.subscribe(recount), delivery.subscribe(recount), store.subscribe(recount)];
  return () => stops.forEach((stop) => stop());
}
