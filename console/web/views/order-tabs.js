// Mehr › Reihenfolge (console-chat-first-stage-1 Decision 5): Queue, Roadmap and Automation keep their
// addresses and share one tab row, with a button that opens the Graph. The tabs replace the pages'
// former cross-links in their headings; no page gains or loses a control (feature freeze).
import { el } from '../dom.js';
import { tab, tabs } from '../components.js';
import { message } from '../messages.js';

export const ORDER_TABS = Object.freeze([
  Object.freeze({ page: 'queue', label: 'more.order.queue', href: '#/queue' }),
  Object.freeze({ page: 'roadmap', label: 'more.order.roadmap', href: '#/roadmap' }),
  Object.freeze({ page: 'automation', label: 'more.order.automation', href: '#/automation' }),
]);

/** The Reihenfolge tab row with the open page current, then the Graph button. */
export function orderTabs(page) {
  return el('div', { class: 'order-tabs' },
    tabs(message('more.order.tabs'), ORDER_TABS.map((entry) => tab({
      label: message(entry.label), href: entry.href, current: entry.page === page,
    }))),
    el('a', { href: '#/graph', class: 'ds-btn ds-btn-secondary order-graph' }, message('more.order.graph')));
}
