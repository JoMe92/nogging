// The Cockpit (console-observability Decision 1, read-only): the Console's start page. A submenu
// of the landed sub-pages and, on "Today", the "Needs you" list of /api/v1/attention: act-now
// items first, each with its level, title, age and a link to where it is handled, and the words
// when nothing waits. The answer comes from the shared feed (attention-feed.js), which the shell
// also uses for the navigation count, so the page asks the Console once per 30 seconds. Every
// string from an answer goes in as text (dom.js); a link is followed only when it is a Console
// address of a known page (cockpit-model.js). "Delivery" (console-observability Decision 7) shows
// the open pull requests with their checks and Beads, the recent merges, CI on develop and the
// 7-day test trend from /api/v1/delivery, one read per 60 seconds while the page is open.
import { registerView, COCKPIT_PAGES } from '../router.js';
import { el, clear } from '../dom.js';
import {
  chip, emptyState, errorState, loadingState, notice, pageHeading, panel, table, tab, tabs, time,
} from '../components.js';
import { attentionFeed, deliveryFeed } from '../attention-feed.js';
import { discoveriesFeed } from '../discoveries-feed.js';
import { DEFAULT_FILTERS } from '../discoveries-model.js';
import { discoveriesNodes } from './cockpit-discoveries.js';
import { releaseFeed } from '../release-feed.js';
import { releaseNodes } from './cockpit-release.js';
import {
  attentionRows, developCi, mergedRows, pullRows, pullSummary, summaryText, syncSentence, testRows, testSummary,
  unavailableText, unavailableWords,
} from '../cockpit-model.js';
import { formatAge } from '../format.js';

/** The submenu: one entry per landed sub-page, the open one current. */
export function cockpitMenu(page) {
  return tabs('Cockpit', COCKPIT_PAGES.map((entry) => tab({ label: entry.label, href: entry.href, current: entry.page === page })));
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
    if (!state.loaded) return [loadingState({ title: 'Reading what needs you…', hint: 'nogg api attention' })];
    return [errorState({
      title: 'The list is not available',
      text: `${state.failure ?? 'The Console could not read it'}. The Console tries again shortly.`,
      hint: 'nogg api attention',
    })];
  }
  const data = reply.data;
  const age = formatAge(reply.fetched_at, nowMs);
  const freshness = [age ? `Updated ${age === 'now' ? 'just now' : `${age} ago`}` : 'Not read yet'];
  if (reply.stale || state.failure) freshness.push('the last refresh failed; showing the last good list');
  const rows = attentionRows(data, nowMs);
  const missing = unavailableText(data);
  return [
    el('p', { class: reply.stale || state.failure ? 'freshness freshness-stale' : 'freshness', role: 'status' }, freshness.join(' · ')),
    missing ? notice({ kind: 'warning' }, missing) : null,
    panel({ title: 'Needs you', id: 'cockpit-needs-you' },
      el('p', { class: 'cockpit-summary' }, summaryText(data)),
      rows.length === 0
        ? emptyState({ title: 'Nothing waits', text: 'No session, ticket, Bead, report or branch needs the Product Owner right now.' })
        : table({ caption: 'What waits for the Product Owner', head: ['Level', 'What', 'Waiting'], rows: rows.map((row) => rowCells(row, nowMs)) })),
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
    if (!state.loaded) return [loadingState({ title: 'Reading delivery…', hint: 'nogg api delivery' })];
    return [errorState({
      title: 'Delivery is not available',
      text: `${state.failure ?? 'The Console could not read it'}. The Console tries again shortly.`,
      hint: 'nogg api delivery',
    })];
  }
  const data = reply.data;
  const sections = data.sections ?? {};
  const age = formatAge(data.github_read_at ?? reply.fetched_at, nowMs);
  const stale = reply.stale || state.failure;
  const freshness = [age ? `GitHub read ${age === 'now' ? 'just now' : `${age} ago`}` : 'Not read yet'];
  if (stale) freshness.push('the last refresh failed; showing the last good answer');
  const pulls = pullRows(data, nowMs);
  const merged = mergedRows(data, nowMs);
  const develop = developCi(data, nowMs);
  const trend = testRows(data);
  const sync = syncSentence(data);
  return [
    el('p', { class: stale ? 'freshness freshness-stale' : 'freshness', role: 'status' }, freshness.join(' · ')),
    sections.pulls?.state !== 'ok' ? missing('Open pull requests', sections.pulls)
      : panel({ title: 'Open pull requests', id: 'delivery-pulls' },
        el('p', { class: 'cockpit-summary' }, pullSummary(data)),
        pulls.length === 0 ? null : table({
          caption: 'Open pull requests against develop',
          head: ['Pull request', 'Checks', 'Ticket', 'Updated'],
          rows: pulls.map((row) => [pullCell(row), chip({ kind: 'ci', value: row.ci, text: row.draft ? `Draft, ${row.ciText.toLowerCase()}` : row.ciText }), beadCell(row), row.ageText]),
        })),
    sections.merged?.state !== 'ok' ? missing('Recently merged', sections.merged)
      : panel({ title: 'Recently merged', id: 'delivery-merged' },
        merged.length === 0 ? emptyState({ title: 'Nothing merged', text: 'No pull request was merged into develop recently.' }) : table({
          caption: 'The last pull requests merged into develop',
          head: ['Pull request', 'Ticket', 'Merged'],
          rows: merged.map((row) => [pullCell(row), beadCell(row), row.ageText]),
        })),
    sections.develop_ci?.state !== 'ok' ? missing('CI on develop', sections.develop_ci)
      : panel({ title: 'CI on develop', id: 'delivery-develop' },
        el('p', { class: 'cockpit-summary' }, chip({ kind: 'ci', value: develop.ci, text: develop.ciText }), ' ', develop.line)),
    sections.tests?.state !== 'ok' ? missing('Tests', sections.tests)
      : panel({ title: 'Tests, last 7 days', id: 'delivery-tests' },
        el('p', { class: 'cockpit-summary' }, testSummary(data)),
        trend.length === 0 ? null : table({
          caption: 'Test runs per stage over the last 7 days',
          head: ['Stage', 'Runs', 'Failed', 'Waiting for a test slot'],
          rows: trend.map((row) => [row.stage, String(row.runs), String(row.failures), row.waitText]),
        })),
    sections.sync?.state !== 'ok' ? missing('Develop', sections.sync)
      : panel({ title: 'Develop', id: 'delivery-sync' }, el('p', { class: 'cockpit-summary' }, sync)),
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
    container.append(pageHeading('Cockpit'), cockpitMenu(page), body);
    if (page === 'discoveries') {
      showDiscoveries(body);
      return;
    }
    const feed = { delivery: deliveryFeed, release: releaseFeed }[page] ?? attentionFeed;
    const nodes = { delivery: deliveryNodes, release: releaseNodes }[page] ?? needsYouNodes;
    const paint = (state) => {
      clear(body);
      body.append(...nodes(state, Date.now()));
    };
    unsubscribe = feed.subscribe(paint);
    feed.start();
    // The shell keeps the attention feed running for its count; the other feeds run only here.
    leaveFeed = feed === attentionFeed ? null : () => feed.stop();
  },
  leave() {
    unsubscribe?.();
    unsubscribe = null;
    leaveFeed?.();
    leaveFeed = null;
  },
});
