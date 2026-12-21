// Mehr › Lieferung & Verbrauch and Mehr › Funde (console-chat-first-stage-1 Decision 5, read-only).
// One page with four tabs: Lieferung (the delivery sections, then the Dashboard Work history under
// "Verlauf"), Verbrauch (the quota and tokens, then the Usage history under "Verlauf"), Release (the
// checklist) and Zustand (the full health table). Present and history share a tab, so no page links
// in a circle. Funde (`#/more/discoveries`) is the discoveries list with its two filters. Each feed
// runs only while its tab is open; the shell starts the insights feed for the history (app.js).
import { registerView, DELIVERY_TABS, deliveryHref } from '../router.js';
import { el, clear } from '../dom.js';
import { button, pageHeading, panel, setBusy, tab, tabs, toolbar } from '../components.js';
import { deliveryFeed, healthFeed } from '../attention-feed.js';
import { usageFeed } from '../usage-feed.js';
import { releaseFeed } from '../release-feed.js';
import { discoveriesFeed } from '../discoveries-feed.js';
import { dashboardFeed } from '../dashboard-feed.js';
import { DEFAULT_FILTERS } from '../discoveries-model.js';
import { deliveryNodes, healthNodes, usageNodes } from './cockpit.js';
import { releaseNodes } from './cockpit-release.js';
import { discoveriesNodes } from './cockpit-discoveries.js';
import { dashboardNodes } from './dashboard.js';
import { message } from '../messages.js';

/** The tab row; each tab keeps the range and grouping in force, the open one is current. */
export function deliveryTabs(page, range, group) {
  return tabs(message('more.delivery.tabs'), DELIVERY_TABS.map((entry) => tab({
    label: message(entry.label), href: deliveryHref(entry.page, range, group), current: entry.page === page,
  })));
}

/** The present of each tab: its feed and the nodes it paints. */
const PRESENT = Object.freeze({
  delivery: [deliveryFeed, deliveryNodes],
  usage: [usageFeed, usageNodes],
  release: [releaseFeed, releaseNodes],
  health: [healthFeed, healthNodes],
});

/** "Verlauf": the Dashboard history of a tab that has one, under its own heading. */
export function historyNodes(state, params) {
  return [panel({ title: message('more.delivery.history'), id: 'delivery-history', class: 'delivery-history' },
    ...dashboardNodes(state, { page: params.page === 'usage' ? 'usage' : 'work', range: params.range, group: params.group }))];
}

let stops = [];

registerView('delivery', {
  title: message('more.delivery'),
  render(container, params) {
    const known = DELIVERY_TABS.find((entry) => entry.page === params.page) ?? DELIVERY_TABS[0];
    const present = el('div', { class: 'cockpit' });
    container.append(pageHeading(message('more.delivery')), deliveryTabs(known.page, params.range, params.group));
    if (known.page === 'usage') {
      const refresh = button({ label: message('common.refresh'), variant: 'secondary', 'aria-describedby': 'usage-refresh-note' });
      refresh.addEventListener('click', async () => {
        setBusy(refresh, true, message('common.refreshing'));
        await usageFeed.refresh();
        setBusy(refresh, false);
      });
      container.append(toolbar(message('usage.readingsTitle'), refresh),
        el('p', { id: 'usage-refresh-note', class: 'ds-hint display-note' }, message('usage.refreshNote')));
    }
    container.append(present);
    const [feed, nodes] = PRESENT[known.page];
    stops.push(feed.subscribe((state) => {
      clear(present);
      present.append(...nodes({ ...state, retry: () => feed.refresh() }, Date.now()));
    }));
    feed.start();
    stops.push(() => feed.stop());
    if (known.history) {
      const history = el('div', { class: 'delivery-verlauf' });
      container.append(history);
      stops.push(dashboardFeed.subscribe((state) => {
        clear(history);
        history.append(...historyNodes(state, { ...params, page: known.page }));
      }));
    }
  },
  leave() {
    for (const stop of stops) stop();
    stops = [];
  },
});

/** The Funde filters, kept while the owner follows a link and comes back. */
let filters = { ...DEFAULT_FILTERS };

registerView('findings', {
  title: message('more.findings'),
  render(container) {
    const body = el('div', { class: 'cockpit' });
    container.append(pageHeading(message('more.findings')), body);
    const paint = (state) => {
      clear(body);
      body.append(...discoveriesNodes(state, Date.now(), filters, (next) => {
        filters = next;
        paint(discoveriesFeed.state());
      }));
    };
    stops.push(discoveriesFeed.subscribe(paint));
    discoveriesFeed.start();
  },
  leave() {
    for (const stop of stops) stop();
    stops = [];
  },
});
