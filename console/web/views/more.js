// The Mehr page, `#/more` (console-simple-new-chat TASK-SNC-013): the rarely used pages in one flat
// list, where only a group of several links keeps a title; the five-step guide behind a closed
// "Hilfe" row; the theme switch as a visible row; and this device's notification and install
// controls, collapsed under "Dieses Gerät". It only links and switches this browser's theme: it
// starts, wakes or sends nothing.
import { registerView } from '../router.js';
import { el } from '../dom.js';
import { button, pageHeading } from '../components.js';
import { message } from '../messages.js';
import { guideNodes } from '../onboarding.js';
import { nextTheme, setTheme, storedTheme } from '../theme.js';

/** The groups of Mehr, in order: Lieferung & Verbrauch has a link per tab, Funde its own page. */
export const MORE_GROUPS = Object.freeze([
  Object.freeze({ id: 'delivery', title: 'more.delivery', links: Object.freeze([
    { label: 'more.delivery.delivery', href: '#/more/delivery' },
    { label: 'more.delivery.usage', href: '#/more/usage' },
    { label: 'more.delivery.release', href: '#/more/release' },
    { label: 'more.delivery.health', href: '#/more/health' },
  ]) }),
  Object.freeze({ id: 'order', title: 'more.order', links: Object.freeze([
    { label: 'more.order.queue', href: '#/queue' },
    { label: 'more.order.roadmap', href: '#/roadmap' },
    { label: 'more.order.automation', href: '#/automation' },
    { label: 'more.order.graph', href: '#/graph' },
  ]) }),
  Object.freeze({ id: 'findings', title: 'more.findings', links: Object.freeze([{ label: 'more.findings', href: '#/more/discoveries' }]) }),
  Object.freeze({ id: 'settings', title: 'nav.settings', links: Object.freeze([{ label: 'nav.settings', href: '#/settings' }]) }),
  Object.freeze({ id: 'devices', title: 'nav.devices', links: Object.freeze([{ label: 'nav.devices', href: '#/devices' }]) }),
]);

/** Every address Mehr links, in page order. */
export const MORE_HREFS = Object.freeze(MORE_GROUPS.flatMap((group) => group.links.map((link) => link.href)));

const THEME_LABELS = Object.freeze({ system: 'nav.theme.system', light: 'nav.theme.light', dark: 'nav.theme.dark' });

// The notification opt-in is built once by app.js, which holds the browser's push interfaces.
let deviceExtras = () => [];
/** app.js hands over the nodes of this device's further controls (the notification opt-in). */
export function provideDeviceControls(nodes) {
  deviceExtras = typeof nodes === 'function' ? nodes : () => nodes;
}

/** The theme switch of this browser: one press moves to the next theme. */
export function themeControl() {
  const node = button({ label: message(THEME_LABELS[storedTheme()]), class: 'more-theme' });
  node.addEventListener('click', () => { node.textContent = message(THEME_LABELS[setTheme(nextTheme(storedTheme()))]); });
  return node;
}

/** The Mehr page's nodes. */
export function moreNodes() {
  const linkRow = (link) => el('li', null, el('a', { class: 'more-link', href: link.href }, message(link.label)));
  const rows = MORE_GROUPS.flatMap((group) => (group.links.length > 1
    ? [el('li', { class: 'more-group-title', 'data-group': group.id }, message(group.title)), ...group.links.map(linkRow)]
    : group.links.map(linkRow)));
  const list = el('ul', { class: 'more-links' }, ...rows,
    el('li', { class: 'more-theme-row' }, themeControl()));
  const help = el('details', { class: 'more-help', 'data-group': 'help' },
    el('summary', null, message('more.help')), guideNodes({ hidable: false }));
  // Dieses Gerät is shown, not collapsed: its rows are what a phone owner looks for (TASK-CS2-016).
  const device = el('section', { class: 'more-device', 'data-group': 'device' },
    el('h2', { class: 'more-device-title' }, message('more.device')),
    ...deviceExtras(), el('p', { class: 'more-install' }, message('nav.install')));
  return [pageHeading(message('nav.more')), list, help, device];
}

registerView('more', {
  title: message('nav.more'),
  render(container) {
    container.append(...moreNodes());
  },
});
