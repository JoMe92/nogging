// The Cockpit (console-observability Decision 1, read-only): the Console's start page. A submenu
// of the landed sub-pages and, on "Today", the "Needs you" list of /api/v1/attention: act-now
// items first, each with its level, title, age and a link to where it is handled, and the words
// when nothing waits. The answer comes from the shared feed (attention-feed.js), which the shell
// also uses for the navigation count, so the page asks the Console once per 30 seconds. Every
// string from an answer goes in as text (dom.js); a link is followed only when it is a Console
// address of a known page (cockpit-model.js).
import { registerView, COCKPIT_PAGES } from '../router.js';
import { el, clear } from '../dom.js';
import {
  chip, emptyState, errorState, loadingState, notice, pageHeading, panel, table, tab, tabs, time,
} from '../components.js';
import { attentionFeed } from '../attention-feed.js';
import { discoveriesFeed } from '../discoveries-feed.js';
import { DEFAULT_FILTERS } from '../discoveries-model.js';
import { discoveriesNodes } from './cockpit-discoveries.js';
import { attentionRows, summaryText, unavailableText } from '../cockpit-model.js';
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

let unsubscribe = null;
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
    const paint = (state) => {
      clear(body);
      body.append(...needsYouNodes(state, Date.now()));
    };
    unsubscribe = attentionFeed.subscribe(paint);
    attentionFeed.start();
  },
  leave() {
    unsubscribe?.();
    unsubscribe = null;
  },
});
