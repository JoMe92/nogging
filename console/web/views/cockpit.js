// The Cockpit (console-observability Decision 1, read-only): the Console's start page. A submenu
// of the landed sub-pages and, on "Today", the "Needs you" list of /api/v1/attention: act-now
// items first, each with its level, title, age and a link to where it is handled, and the words
// when nothing waits. The answer comes from the shared feed (attention-feed.js), which the shell
// also uses for the navigation count, so the page asks the Console once per 30 seconds. Every
// string from an answer goes in as text (dom.js); a link is followed only when it is a Console
// address of a known page (cockpit-model.js). "Delivery" (console-observability Decision 7) shows
// the open pull requests with their checks and Beads, the recent merges, CI on develop and the
// 7-day test trend from /api/v1/delivery, one read per 60 seconds while the page is open. Below
// "Needs you", the health panel (Decision 4) shows one line per part of the system with its level,
// from /api/v1/health, one read per 15 seconds while "Today" is open.
import { registerView, COCKPIT_PAGES } from '../router.js';
import { el, clear } from '../dom.js';
import {
  button, chip, emptyState, errorState, loadingState, notice, pageHeading, panel, setBusy, statusRow, table, tab, tabs, time, toolbar,
} from '../components.js';
import { attentionFeed, deliveryFeed, healthFeed, roadmapFeed } from '../attention-feed.js';
import { deepLinkNodes, developmentNodes, eligibleNodes, resultNodes } from './cockpit-overview.js';
import { usageFeed } from '../usage-feed.js';
import { discoveriesFeed } from '../discoveries-feed.js';
import { DEFAULT_FILTERS } from '../discoveries-model.js';
import { discoveriesNodes } from './cockpit-discoveries.js';
import { releaseFeed } from '../release-feed.js';
import { releaseNodes } from './cockpit-release.js';
import {
  attentionRows, developCi, mergedRows, pullRows, pullSummary, summaryText, syncSentence, testRows, testSummary,
  unavailableText, unavailableWords,
} from '../cockpit-model.js';
import { USAGE_POLL_MS, harnessViews, tokenRows, topBeadRows, tokensUnavailableText } from '../usage-model.js';
import { formatAge } from '../format.js';
import { healthLines, healthSummary } from '../health-model.js';
import { visibleRows, waitingRows } from '../waiting-model.js';
import { dismissals } from '../waiting-dismiss.js';
import { message, relativeAgeText } from '../messages.js';

/** The submenu: one entry per landed sub-page, the open one current. */
export function cockpitMenu(page) {
  return tabs(message('cockpit.menu'), COCKPIT_PAGES.map((entry) => tab({ label: entry.page === 'today' ? message('cockpit.title') : message(`cockpit.${entry.page}`), href: entry.href, current: entry.page === page })));
}

function rowCells(row, nowMs) {
  return [
    chip({ kind: 'status', value: row.status, text: row.levelText }),
    el('span', { class: 'cockpit-what' },
      row.href ? el('a', { href: row.href }, row.title) : row.title,
      row.detail ? el('span', { class: 'cockpit-detail' }, row.detail) : null),
    row.since ? time(row.since, { nowMs, text: row.ageText }) : row.ageText,
  ];
}

/** The "Needs you" panel for one answer of /api/v1/attention, or the state of not having one. */
export function needsYouNodes(state, nowMs) {
  const reply = state.reply;
  if (!reply?.data) {
    if (!state.loaded) return [loadingState({ title: message('cockpit.loading'), hint: 'nogg api attention' })];
    return [errorState({
      title: message('cockpit.unavailable'),
      text: `${state.failure ?? message('cockpit.readFailure')}. ${message('cockpit.retry')}`,
      hint: 'nogg api attention',
    })];
  }
  const data = reply.data;
  const age = formatAge(reply.fetched_at, nowMs);
  const freshness = [age ? message('cockpit.updated', { age: relativeAgeText(age) }) : message('cockpit.notRead')];
  if (reply.stale || state.failure) freshness.push(message('cockpit.stale'));
  const rows = attentionRows(data, nowMs);
  const missing = unavailableText(data);
  return [
    el('p', { class: reply.stale || state.failure ? 'freshness freshness-stale' : 'freshness', role: 'status' }, freshness.join(' · ')),
    missing ? notice({ kind: 'warning' }, missing) : null,
    panel({ title: message('cockpit.needs'), id: 'cockpit-needs-you' },
      el('p', { class: 'cockpit-summary' }, summaryText(data)),
      rows.length === 0
        ? emptyState({ title: message('cockpit.noItems'), text: message('cockpit.noItems') })
        : table({ caption: message('cockpit.waitingForOwner'), head: [message('cockpit.level'), message('cockpit.what'), message('cockpit.waiting')], rows: rows.map((row) => rowCells(row, nowMs)) })),
  ].filter(Boolean);
}

/**
 * "Wartet auf dich" (TASK-CMF-002): the owner's current decisions, reviews and failures, one row
 * per Bead, each with its distinct actions, a short role or purpose label and a Dismiss button that
 * hides the row in this browser until its source changes. `delivery` is the delivery feed's state,
 * used only to leave out work that is resolved there.
 * @param {{current: () => Map<string, string>, dismiss: (row: object) => void}} store
 */
export function waitingNodes(state, delivery, store, nowMs) {
  const reply = state.reply;
  if (!reply?.data) {
    if (!state.loaded) return [loadingState({ title: message('cockpit.loading'), hint: 'nogg api attention' })];
    return [errorState({
      title: message('cockpit.unavailable'),
      text: `${state.failure ?? message('cockpit.readFailure')}. ${message('cockpit.retry')}`,
      hint: 'nogg api attention',
    })];
  }
  const age = formatAge(reply.fetched_at, nowMs);
  const freshness = [age ? message('cockpit.updated', { age: relativeAgeText(age) }) : message('cockpit.notRead')];
  if (reply.stale || state.failure) freshness.push(message('cockpit.stale'));
  const all = waitingRows(reply.data, delivery?.reply?.data ?? null, nowMs);
  const rows = visibleRows(all, store.current());
  const hidden = all.length - rows.length;
  const missing = unavailableText(reply.data);
  const summary = rows.length === 0
    ? message('cockpit.noItems')
    : rows.length === 1 ? message('cockpit.oneItemWaits') : message('cockpit.itemWaits', { count: rows.length, items: message('cockpit.items') }) + ' auf dich.';
  const rowNode = (row) => {
    const dismiss = button({ label: message('waiting.dismiss'), variant: 'secondary', 'aria-label': message('waiting.dismissLabel', { title: row.title }) });
    dismiss.addEventListener('click', () => store.dismiss(row));
    return el('li', { class: 'waiting-row', 'data-key': row.key },
      el('div', { class: 'waiting-head' },
        chip({ kind: 'status', value: row.level === 'act' ? 'blocked' : 'in_progress', text: row.label }),
        row.href ? el('a', { href: row.href }, row.title) : el('strong', null, row.title)),
      el('ul', { class: 'waiting-actions' }, ...row.actions.map((action) => el('li', null,
        action.href ? el('a', { href: action.href }, action.text) : action.text,
        action.detail ? el('span', { class: 'cockpit-detail' }, ` ${action.detail}`) : null,
        ' · ', action.since ? time(action.since, { nowMs, text: action.ageText }) : action.ageText))),
      dismiss);
  };
  return [
    el('p', { class: reply.stale || state.failure ? 'freshness freshness-stale' : 'freshness', role: 'status' }, freshness.join(' · ')),
    missing ? notice({ kind: 'warning' }, missing) : null,
    panel({ title: message('nav.attention'), id: 'cockpit-needs-you' },
      el('p', { class: 'cockpit-summary' }, summary, hidden > 0 ? ` ${message('waiting.dismissed', { count: hidden })}` : ''),
      rows.length === 0
        ? emptyState({ title: message('cockpit.noItems'), text: message('cockpit.noItems') })
        : el('ul', { class: 'waiting-list', 'aria-label': message('cockpit.needs') }, ...rows.map(rowNode))),
  ].filter(Boolean);
}

/**
 * The health panel for one answer of /api/v1/health, or the state of not having one: one line per
 * section with its level in words, and an unread section said as unknown.
 * @param {string} [timeZone] the zone a time of day is told in (the browser's own by default)
 */
export function healthNodes(state, nowMs, timeZone) {
  const reply = state.reply;
  if (!reply?.data) {
    if (!state.loaded) return [loadingState({ title: message('delivery.healthLoading'), hint: 'nogg api health' })];
    return [errorState({
      title: message('delivery.healthUnavailable'),
      text: `${state.failure ?? message('delivery.healthReadFailure')}. ${message('usage.tryAgain')}`,
      hint: 'nogg api health',
    })];
  }
  const lines = healthLines(reply.data, nowMs, timeZone);
  const age = formatAge(reply.fetched_at, nowMs);
  const stale = reply.stale || state.failure;
  const freshness = [age ? message('delivery.healthRead', { age: relativeAgeText(age) }) : message('delivery.notRead')];
  if (stale) freshness.push(message('delivery.staleHealth'));
  return [
    panel({ title: message('delivery.health'), id: 'cockpit-health' },
      el('p', { class: stale ? 'freshness freshness-stale' : 'freshness', role: 'status' }, freshness.join(' · ')),
      el('p', { class: 'cockpit-summary' }, healthSummary(lines)),
      table({
        caption: message('delivery.healthCaption'),
        head: ['delivery.level', 'delivery.part', 'delivery.state'].map((key) => message(key)),
        rows: lines.map((line) => [chip({ kind: 'status', value: line.status, text: line.levelText }), line.label, line.text]),
      })),
  ];
}

function windowNode(view, nowMs) {
  return el('div', { class: 'usage-window' },
    el('div', { class: 'usage-window-line' },
      el('strong', null, view.label),
      el('span', null, view.usedText, view.resetText ? ' · ' : null,
        view.resetText ? (view.resetAt ? time(view.resetAt, { nowMs, text: view.resetText }) : view.resetText) : null)),
    view.known
      ? el('progress', { class: 'usage-bar', max: 100, value: view.bar, 'aria-label': `${view.label}: ${view.usedText}` }, view.usedText)
      : null,
    el('span', { class: 'usage-note' }, view.note),
    view.hint ? el('span', { class: 'usage-note' }, view.hint) : null);
}

function harnessNode(view, nowMs) {
  return el('section', { class: 'ds-card usage-harness', 'aria-label': `${view.label} ${message('usage.quota').toLowerCase()}` },
    el('div', { class: 'usage-head' },
      el('h3', null, view.label),
      chip({ kind: 'status', value: view.state === 'ok' ? 'working' : view.state === 'unavailable' ? 'failed' : 'idle', text: view.stateText }),
      view.group ? el('span', { class: 'usage-note' }, view.group) : null),
    view.summary ? el('p', { class: 'usage-note' }, view.summary) : null,
    ...view.windows.map((window) => windowNode(window, nowMs)),
    view.command ? el('p', { class: 'usage-note' }, message('usage.sampleTerminal'), el('code', { class: 'usage-command' }, view.command)) : null);
}

function tokenTable(caption, window) {
  const rows = tokenRows(window);
  if (rows.length === 0) return emptyState({ title: message('usage.noTokens'), text: message('usage.noSessionTokens') });
  return table({
    caption,
    head: ['usage.runtimeModel', 'usage.input', 'usage.output', 'usage.cacheRead', 'usage.total'].map((key) => message(key)),
    rows: rows.map((row) => [
      row.model ? el('span', { class: 'usage-model' }, row.model) : el('strong', null, row.runtime),
      row.input, row.output, row.cache, row.total]),
  });
}

/** The Usage page for one answer of /api/v1/usage, or the state of not having one. */
export function usageNodes(state, nowMs) {
  const reply = state.reply;
  if (!reply?.data) {
    if (!state.loaded) return [loadingState({ title: message('usage.reading'), hint: 'nogg api usage' })];
    return [errorState({
      title: message('usage.unavailablePage'),
      text: `${state.failure ?? message('delivery.healthReadFailure')}. ${message('usage.tryAgain')}`,
      hint: 'nogg api usage',
    })];
  }
  const data = reply.data;
  const age = formatAge(reply.fetched_at, nowMs);
  const stale = Boolean(reply.stale || state.failure);
  const missing = tokensUnavailableText(data);
  const beads = topBeadRows(data);
  return [
    statusRow([
      age ? message('usage.updated', { age: relativeAgeText(age) }) : message('delivery.notRead'),
      stale ? message('delivery.stale') : null,
      message('usage.readsEvery', { seconds: USAGE_POLL_MS / 1000 }),
    ], { stale }),
    panel({ title: message('usage.quota'), id: 'usage-quota' },
      el('p', { class: 'cockpit-summary' }, message('usage.quotaIntro')),
      el('p', { class: 'cockpit-summary' }, message('usage.scope')),
      el('div', { class: 'usage-harnesses' }, ...harnessViews(data, nowMs).map((view) => harnessNode(view, nowMs)))),
    missing
      ? notice({ kind: 'warning' }, missing)
      : el('div', { class: 'usage-tokens' },
        panel({ title: message('usage.tokensToday'), id: 'usage-today' }, tokenTable(message('usage.tokensTodayCaption'), data.tokens?.today)),
        panel({ title: message('usage.tokensWeek'), id: 'usage-week' }, tokenTable(message('usage.tokensWeekCaption'), data.tokens?.week)),
        panel({ title: message('usage.topBeads'), id: 'usage-beads' },
          beads.length === 0
            ? emptyState({ title: message('usage.noBead'), text: message('usage.noBeadTokens') })
            : table({
              caption: message('usage.topBeadsCaption'), head: [message('usage.bead'), message('usage.runtimes'), message('usage.total')],
              rows: beads.map((row) => [row.href ? el('a', { href: row.href }, row.bead) : row.bead, row.runtimes, row.total]),
            }))),
    el('p', { class: 'usage-note' }, message('usage.tokenNote')),
    el('p', { class: 'usage-note' }, el('a', { href: '#/dashboard/usage?range=30d&group=day' }, message('usage.history'))),
  ].filter(Boolean);
}

// ---- Delivery -------------------------------------------------------------------------------

/** A pull request: its number and title as one link to GitHub, the branch under it, all text. */
function pullCell(row) {
  const label = `${row.numberText} ${row.title}`;
  return el('span', { class: 'cockpit-what' },
    row.url ? el('a', { href: row.url, rel: 'noopener noreferrer' }, label) : label,
    row.branch ? el('span', { class: 'cockpit-detail' }, row.branch) : null);
}

const beadCell = (row) => (row.beadHref ? el('a', { href: row.beadHref }, row.bead) : 'none');

/** The panel of one section that could not be read, in words. */
const missing = (title, section) => panel({ title }, notice({ kind: 'warning' }, unavailableWords(section)));

/** The page of one answer of /api/v1/delivery, or the state of not having one. */
export function deliveryNodes(state, nowMs) {
  const reply = state.reply;
  if (!reply?.data) {
    if (!state.loaded) return [loadingState({ title: message('delivery.loading'), hint: 'nogg api delivery' })];
    return [errorState({
      title: message('delivery.unavailable'),
      text: `${state.failure ?? message('delivery.healthReadFailure')}. ${message('usage.tryAgain')}`,
      hint: 'nogg api delivery',
    })];
  }
  const data = reply.data;
  const sections = data.sections ?? {};
  const age = formatAge(data.github_read_at ?? reply.fetched_at, nowMs);
  const stale = reply.stale || state.failure;
  const freshness = [age ? message('delivery.githubRead', { age: relativeAgeText(age) }) : message('delivery.notRead')];
  if (stale) freshness.push(message('delivery.stale'));
  const pulls = pullRows(data, nowMs);
  const merged = mergedRows(data, nowMs);
  const develop = developCi(data, nowMs);
  const trend = testRows(data);
  const sync = syncSentence(data);
  return [
    el('p', { class: stale ? 'freshness freshness-stale' : 'freshness', role: 'status' }, freshness.join(' · ')),
    sections.pulls?.state !== 'ok' ? missing(message('delivery.openPulls'), sections.pulls)
      : panel({ title: message('delivery.openPulls'), id: 'delivery-pulls' },
        el('p', { class: 'cockpit-summary' }, pullSummary(data)),
        pulls.length === 0 ? null : table({
          caption: message('delivery.openPullCaption'),
          head: ['delivery.pullRequest', 'delivery.checks', 'delivery.ticket', 'delivery.updated'].map((key) => message(key)),
          rows: pulls.map((row) => [pullCell(row), chip({ kind: 'ci', value: row.ci, text: row.draft ? message('delivery.draft', { status: row.ciText.toLowerCase() }) : row.ciText }), beadCell(row), row.ageText]),
        })),
    sections.merged?.state !== 'ok' ? missing(message('delivery.recentlyMerged'), sections.merged)
      : panel({ title: message('delivery.recentlyMerged'), id: 'delivery-merged' },
        merged.length === 0 ? emptyState({ title: message('delivery.nothingMerged'), text: message('delivery.noRecentlyMerged') }) : table({
          caption: message('delivery.mergedCaption'),
          head: [message('delivery.pullRequest'), message('delivery.ticket'), message('delivery.merged')],
          rows: merged.map((row) => [pullCell(row), beadCell(row), row.ageText]),
        })),
    sections.develop_ci?.state !== 'ok' ? missing(message('delivery.ciDevelop'), sections.develop_ci)
      : panel({ title: message('delivery.ciDevelop'), id: 'delivery-develop' },
        el('p', { class: 'cockpit-summary' }, chip({ kind: 'ci', value: develop.ci, text: develop.ciText }), ' ', develop.line)),
    sections.tests?.state !== 'ok' ? missing(message('delivery.tests'), sections.tests)
      : panel({ title: message('delivery.testsWeek'), id: 'delivery-tests' },
        el('p', { class: 'cockpit-summary' }, testSummary(data)),
        trend.length === 0 ? null : table({
          caption: message('delivery.testTrendCaption'),
          head: [message('delivery.stage'), message('delivery.runs'), message('delivery.failed'), message('delivery.waitingSlot')],
          rows: trend.map((row) => [row.stage, String(row.runs), String(row.failures), row.waitText]),
        })),
    sections.sync?.state !== 'ok' ? missing(message('delivery.develop'), sections.sync)
      : panel({ title: message('delivery.develop'), id: 'delivery-sync' }, el('p', { class: 'cockpit-summary' }, sync)),
    el('p', { class: 'usage-note' }, el('a', { href: '#/dashboard/usage?range=30d&group=day' }, message('usage.history'))),
  ].filter(Boolean);
}

let unsubscribe = null;
let leaveFeed = null;
/** The Discoveries filters, kept while the operator follows a link and comes back. */
let discoveryFilters = { ...DEFAULT_FILTERS };

/** "Discoveries": its own shared feed and the two filters; a change of filter paints again. */
function showDiscoveries(body) {
  const paint = (state) => {
    clear(body);
    body.append(...discoveriesNodes(state, Date.now(), discoveryFilters, (next) => {
      discoveryFilters = next;
      paint(discoveriesFeed.state());
    }));
  };
  unsubscribe = discoveriesFeed.subscribe(paint);
  discoveriesFeed.start();
}

registerView('cockpit', {
  title: 'Cockpit',
  render(container, params) {
    const page = COCKPIT_PAGES.some((entry) => entry.page === params.page) ? params.page : 'today';
    const body = el('div', { class: 'cockpit' });
    container.append(pageHeading('Cockpit'), cockpitMenu(page));
    if (page === 'usage') {
      const refresh = button({ label: message('common.refresh'), variant: 'secondary', 'aria-describedby': 'usage-refresh-note' });
      refresh.addEventListener('click', async () => {
        setBusy(refresh, true, message('common.refreshing'));
        await usageFeed.refresh();
        setBusy(refresh, false);
      });
      container.append(toolbar(message('usage.readingsTitle'), refresh),
        el('p', { id: 'usage-refresh-note', class: 'ds-hint display-note' }, message('usage.refreshNote')));
    }
    container.append(body);
    if (page === 'discoveries') {
      showDiscoveries(body);
      return;
    }
    if (page === 'usage') {
      unsubscribe = usageFeed.subscribe((state) => {
        clear(body);
        body.append(...usageNodes(state, Date.now()));
      });
      usageFeed.start();
      leaveFeed = () => usageFeed.stop();
      return;
    }
    const paged = { delivery: [deliveryFeed, deliveryNodes], release: [releaseFeed, releaseNodes] }[page];
    if (paged) {
      const [feed, nodes] = paged;
      unsubscribe = feed.subscribe((state) => {
        clear(body);
        body.append(...nodes(state, Date.now()));
      });
      feed.start();
      leaveFeed = () => feed.stop();
      return;
    }
    // "Today" (the Overview): decisions, running work, next eligible work, recent results and
    // health, each painted from its own shared feed so one failing source leaves the rest usable.
    // The shell keeps the attention feed running for its count; the others run only while open.
    const boxes = ['cockpit-needs', 'cockpit-development', 'cockpit-next', 'cockpit-results', 'cockpit-health'].map((name) => el('div', { class: name }));
    const [needs, development, next, results, health] = boxes;
    body.append(...boxes, ...deepLinkNodes());
    const paint = (box, build) => {
      clear(box);
      box.append(...build());
    };
    const paintResults = () => paint(results, () => resultNodes(deliveryFeed.state(), roadmapFeed.state(), Date.now()));
    const paintNeeds = () => paint(needs, () => waitingNodes(attentionFeed.state(), deliveryFeed.state(), dismissals, Date.now()));
    const stops = [
      attentionFeed.subscribe(paintNeeds),
      dismissals.subscribe(paintNeeds),
      roadmapFeed.subscribe((state) => {
        paint(development, () => developmentNodes(state, Date.now()));
        paint(next, () => eligibleNodes(state, Date.now()));
        paintResults();
      }),
      deliveryFeed.subscribe(() => {
        paintResults();
        paintNeeds();
      }),
      healthFeed.subscribe((state) => paint(health, () => healthNodes(state, Date.now()))),
    ];
    unsubscribe = () => stops.forEach((stop) => stop());
    for (const feed of [attentionFeed, roadmapFeed, deliveryFeed, healthFeed]) feed.start();
    leaveFeed = () => {
      for (const feed of [roadmapFeed, deliveryFeed, healthFeed]) feed.stop();
    };
  },
  leave() {
    unsubscribe?.();
    unsubscribe = null;
    leaveFeed?.();
    leaveFeed = null;
  },
});
