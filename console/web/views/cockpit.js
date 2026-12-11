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
import { usageFeed } from '../usage-feed.js';
import { attentionRows, summaryText, unavailableText } from '../cockpit-model.js';
import { harnessViews, tokenRows, topBeadRows, tokensUnavailableText } from '../usage-model.js';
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
  return el('section', { class: 'ds-card usage-harness', 'aria-label': `${view.label} quota` },
    el('div', { class: 'usage-head' },
      el('h3', null, view.label),
      chip({ kind: 'status', value: view.state === 'ok' ? 'working' : view.state === 'unavailable' ? 'failed' : 'idle', text: view.stateText }),
      view.group ? el('span', { class: 'usage-note' }, view.group) : null),
    view.summary ? el('p', { class: 'usage-note' }, view.summary) : null,
    ...view.windows.map((window) => windowNode(window, nowMs)),
    view.command ? el('p', { class: 'usage-note' }, 'Sample it in a terminal: ', el('code', { class: 'usage-command' }, view.command)) : null);
}

function tokenTable(caption, window) {
  const rows = tokenRows(window);
  if (rows.length === 0) return emptyState({ title: 'No tokens counted', text: `No supervised session reported tokens in this window (${caption.toLowerCase()}).` });
  return table({
    caption,
    head: ['Runtime / model', 'Input', 'Output', 'Cache read', 'Total'],
    rows: rows.map((row) => [
      row.model ? el('span', { class: 'usage-model' }, row.model) : el('strong', null, row.runtime),
      row.input, row.output, row.cache, row.total]),
  });
}

/** The Usage page for one answer of /api/v1/usage, or the state of not having one. */
export function usageNodes(state, nowMs) {
  const reply = state.reply;
  if (!reply?.data) {
    if (!state.loaded) return [loadingState({ title: 'Reading the usage…', hint: 'nogg api usage' })];
    return [errorState({
      title: 'The usage is not available',
      text: `${state.failure ?? 'The Console could not read it'}. The Console tries again shortly.`,
      hint: 'nogg api usage',
    })];
  }
  const data = reply.data;
  const age = formatAge(reply.fetched_at, nowMs);
  const freshness = [age ? `Updated ${age === 'now' ? 'just now' : `${age} ago`}` : 'Not read yet'];
  if (reply.stale || state.failure) freshness.push('the last refresh failed; showing the last good reading');
  const missing = tokensUnavailableText(data);
  const beads = topBeadRows(data);
  return [
    el('p', { class: reply.stale || state.failure ? 'freshness freshness-stale' : 'freshness', role: 'status' }, freshness.join(' · ')),
    panel({ title: 'Quota windows', id: 'usage-quota' },
      el('p', { class: 'cockpit-summary' }, 'What each provider says is used, read from local files only. The Console never asks a provider; an unknown or stale reading is said so, never shown as zero.'),
      el('div', { class: 'usage-harnesses' }, ...harnessViews(data, nowMs).map((view) => harnessNode(view, nowMs)))),
    missing
      ? notice({ kind: 'warning' }, missing)
      : el('div', { class: 'usage-tokens' },
        panel({ title: 'Tokens today (UTC)', id: 'usage-today' }, tokenTable('Tokens today per runtime and model', data.tokens?.today)),
        panel({ title: 'Tokens, last 7 days (UTC)', id: 'usage-week' }, tokenTable('Tokens in the last 7 days per runtime and model', data.tokens?.week)),
        panel({ title: 'Beads with the most tokens, last 7 days', id: 'usage-beads' },
          beads.length === 0
            ? emptyState({ title: 'No Bead is named', text: 'No counted tokens belong to a Bead in the last 7 days.' })
            : table({
              caption: 'The ten Beads with the most tokens in 7 days', head: ['Bead', 'Runtimes', 'Total'],
              rows: beads.map((row) => [row.href ? el('a', { href: row.href }, row.bead) : row.bead, row.runtimes, row.total]),
            }))),
    el('p', { class: 'usage-note' }, 'Tokens are counts the sessions reported; a plus marks a total that is at least that, because a count was missing. See docs/usage-limits.md and docs/token-usage.md.'),
  ].filter(Boolean);
}

let unsubscribe = null;
let stopFeed = null;

registerView('cockpit', {
  title: 'Cockpit',
  render(container, params) {
    const page = COCKPIT_PAGES.some((entry) => entry.page === params.page) ? params.page : 'today';
    const body = el('div', { class: 'cockpit' });
    container.append(pageHeading('Cockpit'), cockpitMenu(page), body);
    if (page === 'usage') {
      unsubscribe = usageFeed.subscribe((state) => {
        clear(body);
        body.append(...usageNodes(state, Date.now()));
      });
      usageFeed.start();
      stopFeed = () => usageFeed.stop();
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
    stopFeed?.();
    stopFeed = null;
  },
});
