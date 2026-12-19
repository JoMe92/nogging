// The Mehr page, `#/more` (console-chat-first-stage-1 Decision 2): the rarely used pages in groups,
// the five-step guide that is always shown here, and this device's theme, notification and install
// controls, collapsed under "Dieses Gerät". It only links and switches this browser's theme: it
// starts, wakes or sends nothing.
import { registerView } from '../router.js';
import { el } from '../dom.js';
import { button, pageHeading } from '../components.js';
import { message } from '../messages.js';
import { guideNodes } from '../onboarding.js';
import { nextTheme, setTheme, storedTheme } from '../theme.js';

/**
 * The groups of Mehr, in order. Until Lieferung & Verbrauch and Funde have their own pages
 * (TASK-CFS-002) they link the Cockpit and Dashboard pages that hold that content today.
 */
export const MORE_GROUPS = Object.freeze([
  Object.freeze({ id: 'delivery', title: 'more.delivery', links: Object.freeze([
    { label: 'more.delivery.delivery', href: '#/cockpit/delivery' },
    { label: 'more.delivery.usage', href: '#/cockpit/usage' },
    { label: 'more.delivery.release', href: '#/cockpit/release' },
    { label: 'more.delivery.history', href: '#/dashboard' },
  ]) }),
  Object.freeze({ id: 'order', title: 'more.order', links: Object.freeze([
    { label: 'more.order.queue', href: '#/queue' },
    { label: 'more.order.roadmap', href: '#/roadmap' },
    { label: 'more.order.automation', href: '#/automation' },
    { label: 'more.order.graph', href: '#/graph' },
  ]) }),
  Object.freeze({ id: 'findings', title: 'more.findings', links: Object.freeze([{ label: 'more.findings', href: '#/cockpit/discoveries' }]) }),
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
  const groups = MORE_GROUPS.map((group) => el('section', { class: 'more-group', 'data-group': group.id },
    el('h2', { class: 'more-group-title' }, message(group.title)),
    el('ul', { class: 'more-links' }, ...group.links.map((link) => el('li', null, el('a', { class: 'more-link', href: link.href }, message(link.label)))))));
  const help = el('section', { class: 'more-group more-help', 'data-group': 'help' },
    el('h2', { class: 'more-group-title' }, message('more.help')), guideNodes({ hidable: false }));
  const device = el('details', { class: 'more-device', 'data-group': 'device' },
    el('summary', null, message('more.device')),
    themeControl(), ...deviceExtras(), el('p', { class: 'more-install' }, message('nav.install')));
  return [pageHeading(message('nav.more')), ...groups, help, device];
}

registerView('more', {
  title: message('nav.more'),
  render(container) {
    container.append(...moreNodes());
  },
});
