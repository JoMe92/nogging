// The Cockpit's pure model (console-observability Decisions 1 and 3): the rows of "Needs you",
// the number the navigation shows, and the sentences around them. No DOM and no read: the view
// (views/cockpit.js) and the shell (app.js) build nodes from what this returns, and every string
// from an answer stays text there.
import { formatAge } from './format.js';
import { parseRoute } from './router.js';

export const LEVELS = Object.freeze({
  act: { text: 'Act now', status: 'blocked' },
  watch: { text: 'Watch', status: 'in_progress' },
});

/** What each source of the list is called when it could not be read. */
export const SECTION_WORDS = Object.freeze({
  sessions: 'sessions', tickets: 'tickets', beads: 'blocked Beads', acceptance: 'acceptance reports', sync: 'develop',
});

/** How often the shell asks the Console for the count, the pace of the shared read (Decision 2). */
export const COUNT_POLL_MS = 30_000;

const asArray = (value) => (Array.isArray(value) ? value : []);

/**
 * A target is followed only when it is a Console address of a page the router knows: an answer
 * is data, and a link in it must not leave the Console or reach the login page.
 * @param {unknown} target
 * @returns {string | null}
 */
export function safeHref(target) {
  const href = target && typeof target === 'object' && target.kind === 'console' ? target.href : null;
  if (typeof href !== 'string' || !/^#\/[A-Za-z0-9/._~%-]{0,200}$/.test(href)) return null;
  const route = parseRoute(href);
  return route.view === 'not-found' || route.view === 'login' ? null : href;
}

/**
 * The rows of the list, in the order the verb gave them (act first, oldest first).
 * @param {{items?: unknown[]} | null | undefined} data the `data` of `attention`
 * @param {number} nowMs
 */
export function attentionRows(data, nowMs) {
  return asArray(data?.items).filter((item) => item && typeof item === 'object').map((item) => {
    const level = item.level === 'act' ? 'act' : 'watch';
    const age = formatAge(item.since, nowMs);
    return {
      key: `${String(item.kind)}:${String(item.ref)}`,
      level,
      levelText: LEVELS[level].text,
      status: LEVELS[level].status,
      title: String(item.title ?? item.ref ?? ''),
      detail: typeof item.detail === 'string' && item.detail ? item.detail : null,
      since: typeof item.since === 'string' ? item.since : null,
      ageText: age ? (age === 'now' ? 'just now' : `${age} ago`) : 'unknown',
      href: safeHref(item.target),
    };
  });
}

/**
 * The number of `act` items for the navigation, or 0 when nothing waits or nothing was read.
 * @param {{data?: {act?: unknown} | null} | null | undefined} reply a body of /api/v1/attention
 */
export function actCount(reply) {
  const count = reply?.data?.act;
  return typeof count === 'number' && Number.isInteger(count) && count > 0 ? count : 0;
}

/** The label of the Cockpit navigation entry's count, "" at zero (the badge is hidden then). */
export const countText = (count) => (count > 0 ? String(count > 99 ? '99+' : count) : '');

/** The words of the count for a screen reader: "3 items need you". */
export const countLabel = (count) => (count > 0 ? `${count} ${count === 1 ? 'item needs' : 'items need'} you` : '');

/**
 * The sentence above the list: how many wait, or that nothing does.
 * @param {{total?: number, act?: number, watch?: number, items?: unknown[]} | null | undefined} data
 */
export function summaryText(data) {
  const total = Number.isInteger(data?.total) ? data.total : asArray(data?.items).length;
  if (total === 0) return 'Nothing waits for the Product Owner right now.';
  const act = Number.isInteger(data?.act) ? data.act : 0;
  const watch = Number.isInteger(data?.watch) ? data.watch : total - act;
  const shown = asArray(data?.items).length;
  const parts = [`${total} ${total === 1 ? 'item waits' : 'items wait'} for the Product Owner`, `${act} to act on now`, `${watch} to watch`];
  const cut = shown < total ? ` Showing the first ${shown}.` : '';
  return `${parts[0]}: ${parts[1]}, ${parts[2]}.${cut}`;
}

/** The sources that could not be read, in words, or "" when all were. */
export function unavailableText(data) {
  const sections = data?.sections && typeof data.sections === 'object' ? data.sections : {};
  const names = Object.keys(SECTION_WORDS).filter((name) => sections[name]?.state === 'unavailable');
  if (names.length === 0) return '';
  return `Could not read ${names.map((name) => SECTION_WORDS[name]).join(', ')}; items from ${names.length === 1 ? 'that source are' : 'those sources are'} missing.`;
}
