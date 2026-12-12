// What the shell remembers of a page so that Back returns to it (workspace-experience, "Navigate
// the responsive workspace without losing context"): the scroll position and the link the owner
// used to leave it, kept per history entry. A fresh visit to an address is a new entry and starts
// at the top; Back or Forward returns to an entry that was stamped before and restores it. The
// functions here are pure so the rules are tested without a browser; router.js holds the glue.

/** How many history entries are remembered; the oldest is forgotten first. */
export const MEMORY_LIMIT = 50;

let counter = 0;
/** A new id for a history entry (the clock plus a counter, so a reload never reuses one). */
export function newEntryId() {
  counter += 1;
  return `e${Date.now().toString(36)}${counter.toString(36)}`;
}

/** A bounded map from history-entry id to `{scroll, invoker}`. */
export function createMemory(limit = MEMORY_LIMIT) {
  const entries = new Map();
  return {
    save(id, record) {
      if (typeof id !== 'string' || id === '') return;
      entries.delete(id);
      entries.set(id, { scroll: Math.max(0, Number(record?.scroll) || 0), invoker: typeof record?.invoker === 'string' ? record.invoker : null });
      while (entries.size > limit) entries.delete(entries.keys().next().value);
    },
    recall(id) {
      return entries.get(id) ?? null;
    },
    get size() {
      return entries.size;
    },
  };
}

/**
 * The key of the control the owner used to leave a page: the `href` of the nearest link, or null
 * for anything else (a button cannot be found again after the page is rebuilt).
 * @param {{closest?: (selector: string) => any} | null} target
 */
export function invokerKey(target) {
  const link = typeof target?.closest === 'function' ? target.closest('a[href]') : null;
  const href = link?.getAttribute('href');
  return typeof href === 'string' && href.startsWith('#/') ? href : null;
}

/**
 * One attempt to bring a page back: focus the invoking link if it is there and scroll to the saved
 * position if the page is tall enough. A view fills in after a fetch, so the caller tries again
 * on every change of the page until `done`.
 * @param {{scroll: number, invoker: string | null}} record
 * @param {{findInvoker: (href: string) => any, focus: (node: any) => void, scrollTo: (y: number) => void,
 *          scrollY: () => number, maxScroll: () => number}} env
 * @returns {{done: boolean, focused: boolean, scrolled: boolean}}
 */
export function restoreAttempt(record, env) {
  const node = record.invoker ? env.findInvoker(record.invoker) : null;
  if (node) env.focus(node);
  const focused = record.invoker === null || Boolean(node);
  const reachable = Math.min(record.scroll, env.maxScroll());
  if (Math.abs(env.scrollY() - reachable) > 1) env.scrollTo(reachable);
  const scrolled = record.scroll === 0 || env.maxScroll() >= record.scroll;
  return { done: focused && scrolled, focused, scrolled };
}
