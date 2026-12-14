// The Cockpit's pure model (console-observability Decisions 1 and 3): the rows of "Needs you",
// the number the navigation shows, and the sentences around them. No DOM and no read: the view
// (views/cockpit.js) and the shell (app.js) build nodes from what this returns, and every string
// from an answer stays text there.
import { formatAge } from './format.js';
import { parseRoute } from './router.js';
import { message, relativeAgeText } from './messages.js';

export const LEVELS = Object.freeze({
  act: { text: message('cockpit.actLabel'), status: 'blocked' },
  watch: { text: message('cockpit.watchLabel'), status: 'in_progress' },
});

/** What each source of the list is called when it could not be read. */
export const SECTION_WORDS = Object.freeze({
  sessions: 'sessions', tickets: 'tickets', beads: 'blocked Beads', acceptance: 'acceptance reports', sync: 'develop',
  ci: 'pull request checks',
});
const SECTION_MESSAGE_KEYS = Object.freeze({
  sessions: 'source.sessions', tickets: 'source.tickets', beads: 'source.beads', acceptance: 'source.acceptance',
  sync: 'source.develop', ci: 'source.ci',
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
  if (target && typeof target === 'object' && target.kind === 'pull_request') return pullHref(target.href);
  const href = target && typeof target === 'object' && target.kind === 'console' ? target.href : null;
  if (typeof href !== 'string' || !/^#\/[A-Za-z0-9/._~%-]{0,200}$/.test(href)) return null;
  const route = parseRoute(href);
  return route.view === 'not-found' || route.view === 'login' ? null : href;
}

/**
 * A pull request link is followed only when it is a plain `https://` link to one pull request
 * (`/<owner>/<repo>/pull/<number>`), with no credentials, port, query or fragment. `nogg` has
 * already checked the host against the one it is configured for; this is the page's own check.
 * @param {unknown} url
 * @returns {string | null}
 */
export function pullHref(url) {
  return typeof url === 'string' && url.length <= 300
    && /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d{1,7}$/.test(url)
    ? url : null;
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
      ageText: relativeAgeText(age),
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
export const countLabel = (count) => (count > 0
  ? count === 1 ? message('nav.oneItemWaits') : message('nav.attentionCount', { count, items: message('nav.items') }) : '');

/**
 * The sentence above the list: how many wait, or that nothing does.
 * @param {{total?: number, act?: number, watch?: number, items?: unknown[]} | null | undefined} data
 */
export function summaryText(data) {
  const total = Number.isInteger(data?.total) ? data.total : asArray(data?.items).length;
  if (total === 0) return message('cockpit.noItems');
  const act = Number.isInteger(data?.act) ? data.act : 0;
  const watch = Number.isInteger(data?.watch) ? data.watch : total - act;
  const shown = asArray(data?.items).length;
  const parts = [total === 1 ? message('cockpit.oneItemWaits') : message('cockpit.itemWaits', { count: total, items: message('cockpit.items') }),
    message('cockpit.actNow', { count: act }), message('cockpit.watch', { count: watch })];
  const cut = shown < total ? message('cockpit.showing', { count: shown }) : '';
  return `${parts[0]}: ${parts[1]}, ${parts[2]}.${cut}`;
}

/** The sources that could not be read, in words, or "" when all were. */
export function unavailableText(data) {
  const sections = data?.sections && typeof data.sections === 'object' ? data.sections : {};
  const names = Object.keys(SECTION_WORDS).filter((name) => sections[name]?.state === 'unavailable');
  if (names.length === 0) return '';
  return message('cockpit.missing', { sources: names.map((name) => message(SECTION_MESSAGE_KEYS[name])).join(', '), which: message(names.length === 1 ? 'cockpit.sourceOne' : 'cockpit.sourceMany') });
}

// ---- Delivery (console-observability Decision 7) ----------------------------------------------------

/** How often the Delivery page asks the Console, the pace of its shared read (Decision 2). */
export const DELIVERY_POLL_MS = 60_000;

/** The words of a check state; a chip carries them, never colour alone. */
export const CI_TEXT = Object.freeze({
  passing: message('delivery.ci.passing'), failing: message('delivery.ci.failing'), pending: message('delivery.ci.pending'), none: message('delivery.ci.none'), unknown: message('delivery.ci.unknown'),
});

const BEAD_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const ciOf = (value) => (typeof value === 'string' && Object.hasOwn(CI_TEXT, value) ? value : 'unknown');
const ago = (iso, nowMs) => {
  const age = formatAge(iso, nowMs);
  return age ? relativeAgeText(age) : message('delivery.unknown');
};

/** The ticket page of a Bead token, or null when the token is not a Bead id. */
export const ticketHref = (bead) => (typeof bead === 'string' && BEAD_ID.test(bead) ? `#/ticket/${encodeURIComponent(bead)}` : null);

/** What a section that could not be read says, in words. */
export function unavailableWords(section) {
  const code = section?.error;
  if (code === 'gh_unavailable') return message('delivery.githubUnavailable');
  return message('delivery.sourceUnavailable');
}

const okSection = (data, name) => {
  const section = data?.sections?.[name];
  return section && typeof section === 'object' && section.state === 'ok' ? section : null;
};

const pullCells = (item, nowMs, extra) => ({
  key: `pr-${item.number}`,
  number: item.number,
  numberText: `#${item.number}`,
  title: String(item.title ?? ''),
  branch: typeof item.branch === 'string' ? item.branch : null,
  url: pullHref(item.url),
  bead: typeof item.bead === 'string' && BEAD_ID.test(item.bead) ? item.bead : null,
  beadHref: ticketHref(item.bead),
  ...extra,
});

/**
 * The rows of the open pull requests table, newest first as the verb gave them.
 * @param {{sections?: object} | null | undefined} data the `data` of `delivery`
 * @param {number} nowMs
 */
export function pullRows(data, nowMs) {
  const section = okSection(data, 'pulls');
  return asArray(section?.items).filter((item) => item && Number.isInteger(item.number)).map((item) => {
    const ci = ciOf(item.ci);
    return pullCells(item, nowMs, {
      draft: item.draft === true, ci, ciText: CI_TEXT[ci], ageText: ago(item.updated_at, nowMs),
      since: typeof item.updated_at === 'string' ? item.updated_at : null,
    });
  });
}

/** The rows of the recently merged table. */
export function mergedRows(data, nowMs) {
  const section = okSection(data, 'merged');
  return asArray(section?.items).filter((item) => item && Number.isInteger(item.number)).map((item) => pullCells(item, nowMs, {
    ageText: ago(item.merged_at, nowMs), since: typeof item.merged_at === 'string' ? item.merged_at : null,
  }));
}

/** The sentence above the open pull requests: how many are open and how many fail. */
export function pullSummary(data) {
  const section = okSection(data, 'pulls');
  if (!section) return '';
  const items = asArray(section.items);
  const total = Number.isInteger(section.total) ? section.total : items.length;
  if (total === 0) return message('delivery.noOpen');
  const failing = items.filter((item) => item?.ci === 'failing').length;
  return message(total === 1 ? 'delivery.openOne' : 'delivery.openMany', { total, failing });
}

/** The check state of the latest run on `develop`, as a chip and a sentence. */
export function developCi(data, nowMs) {
  const section = okSection(data, 'develop_ci');
  if (!section) return null;
  const ci = ciOf(section.ci);
  const commit = typeof section.commit === 'string' ? section.commit : null;
  const line = commit
    ? message('delivery.latestRun', { commit, age: ago(section.at, nowMs), status: ci === 'failing' ? message('delivery.failingLower') : CI_TEXT[ci] })
    : message('delivery.noRun');
  return { ci, ciText: CI_TEXT[ci], line };
}

const seconds = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? (n >= 100 ? `${Math.round(n)} s` : `${Math.round(n * 10) / 10} s`) : '0 s';
};

/** The rows of the test trend: runs, failures and the time spent waiting for a slot per stage. */
export function testRows(data) {
  const section = okSection(data, 'tests');
  return asArray(section?.stages).filter((row) => row && typeof row.stage === 'string').map((row) => ({
    key: row.stage,
    stage: row.stage,
    runs: Number.isInteger(row.runs) ? row.runs : 0,
    failures: Number.isInteger(row.failures) ? row.failures : 0,
    waitText: Number(row.waited_runs) > 0
      ? message(Number(row.waited_runs) === 1 ? 'delivery.waitOne' : 'delivery.waitMany', { runs: row.waited_runs, total: seconds(row.wait_seconds_total), longest: seconds(row.wait_seconds_max) })
      : message('delivery.noWaiting'),
  }));
}

/** The sentence above the test trend. */
export function testSummary(data) {
  const section = okSection(data, 'tests');
  if (!section) return '';
  const days = Number.isInteger(section.days) ? section.days : 7;
  const runs = Number.isInteger(section.runs) ? section.runs : 0;
  if (runs === 0) return message('delivery.noTestRuns', { days });
  const failures = Number.isInteger(section.failures) ? section.failures : 0;
  return message(runs === 1 ? 'delivery.testSummaryOne' : 'delivery.testSummaryMany', { runs, days, failures });
}

/** The sentence about local develop against origin/develop, or "" when it could not be read. */
export function syncSentence(data) {
  const section = okSection(data, 'sync');
  if (!section || !Number.isInteger(section.ahead) || !Number.isInteger(section.behind)) return '';
  if (section.ahead === 0 && section.behind === 0) return message('delivery.syncEqual');
  const part = (n, direction) => message('delivery.syncPart', { count: n, plural: n === 1 ? '' : 's', direction: message(`delivery.${direction}`) });
  return message('delivery.syncLine', { ahead: part(section.ahead, 'ahead'), behind: part(section.behind, 'behind') });
}
