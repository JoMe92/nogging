// The responsive shell (design Decision 1): one navigation, three layouts.
//   1024 px and up   a rail of 216 px beside the page; the header button collapses and restores it
//   768 to 1023 px   the same navigation as a drawer that the header button opens
//   below 768 px     a bottom bar (Chat, Wartet auf dich, Arbeit, Ideen, More) over one pane; More opens the drawer
// css/shell.css decides what shows at each width; this file builds the markup once and keeps the
// two bits of state (rail collapsed, drawer open) in createNavState(), which is pure so the rules
// are tested without a browser. app.js starts the shell; the router keeps the page itself.
import { el } from './dom.js';
import { badge } from './components.js';
import { BOTTOM_BAR, SECTIONS, navCurrent, sectionById, sectionOf } from './router.js';
import { message } from './messages.js';

const SECTION_MESSAGES = Object.freeze({
  overview: 'nav.overview', planner: 'nav.planner',
  features: 'nav.features', queue: 'nav.queue', agents: 'nav.agents', delivery: 'nav.delivery',
  dashboard: 'nav.dashboard', settings: 'nav.settings', chat: 'nav.chat', design: 'nav.design', devices: 'nav.devices',
});
const sectionMessage = (id, fallback) => SECTION_MESSAGES[id] ? message(SECTION_MESSAGES[id]) : fallback;

/** The width from which the rail replaces the drawer (a media query in css/shell.css says the same). */
export const DESKTOP_MIN_WIDTH = 1024;
const PHONE_ONLY_SECTIONS = new Set(['design', 'devices']);

/**
 * The state of the navigation. On a desktop the header button collapses and restores the rail;
 * anywhere else it opens and closes the drawer. A route change and a resize to a desktop close
 * the drawer, so it never stays open over a page the owner moved to.
 * @param {{desktop: () => boolean, onChange?: (state: {railCollapsed: boolean, drawerOpen: boolean}) => void}} options
 */
export function createNavState({ desktop, onChange = () => {} }) {
  const state = { railCollapsed: false, drawerOpen: false };
  const set = (change) => {
    const before = `${state.railCollapsed}|${state.drawerOpen}`;
    Object.assign(state, change);
    if (before !== `${state.railCollapsed}|${state.drawerOpen}`) onChange({ ...state });
  };
  return {
    state,
    toggle() {
      if (desktop()) set({ railCollapsed: !state.railCollapsed, drawerOpen: false });
      else set({ drawerOpen: !state.drawerOpen });
    },
    /** The bottom bar's More: the drawer, on a width that has no rail. */
    openDrawer() {
      if (!desktop()) set({ drawerOpen: true });
    },
    close() {
      set({ drawerOpen: false });
    },
    /** Escape closes the drawer; true when it did, so the caller returns the focus. */
    escape() {
      if (!state.drawerOpen) return false;
      set({ drawerOpen: false });
      return true;
    },
    routeChanged() {
      set({ drawerOpen: false });
    },
    resized() {
      if (desktop()) set({ drawerOpen: false });
    },
    /** What the header button reports as `aria-expanded`. */
    expanded() {
      return desktop() ? !state.railCollapsed : state.drawerOpen;
    },
  };
}

/** Whether a focused element takes text, so the phone's keyboard is probably up. */
export function takesText(target) {
  const tag = String(target?.tagName ?? '').toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag !== 'input') return target?.isContentEditable === true;
  return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(String(target.type ?? 'text').toLowerCase());
}

/** The bottom-bar entry (by id) that stands for a route: Chat, Wartet auf dich, Arbeit, Ideen or More, or null on no section. */
export function bottomCurrent(route) {
  const section = sectionById(sectionOf(route));
  return section ? BOTTOM_BAR.find((item) => item.groups.includes(section.group))?.id ?? null : null;
}

/**
 * Build the shell. Nothing here reads the page or the clock: `env` brings the two things only a
 * browser knows (`desktop()`, whether the width is 1024 px or more, and `focus(node)`).
 * @param {{brand: Node, themeButton: Node, moreThemeButton: Node, main: Node, env: {desktop: () => boolean, phone?: () => boolean, focus: (node: any) => void}}} parts
 */
export function buildShell({ brand, themeButton, moreThemeButton, main, env, moreExtras = [] }) {
  const sectionLinks = SECTIONS.map((section) => el('a', { class: 'nav-link', href: section.href, 'data-section': section.id }, sectionMessage(section.id, section.label)));
  const closeButton = el('button', { type: 'button', class: 'nav-close' }, message('nav.close'));
  moreThemeButton.setAttribute('class', 'nav-theme');
  // Mehr says how to put the Console on the home screen (console-agentic-ux Decision 9).
  const install = el('p', { class: 'nav-install' }, message('nav.install'));
  const rail = el('nav', { id: 'app-nav', class: 'app-rail', 'aria-label': message('nav.main') }, closeButton, ...sectionLinks, moreThemeButton, install, ...moreExtras);
  const bottomLabel = (item) => ({ chat: message('nav.chat'), attention: message('nav.attention'), work: message('nav.work'), ideas: message('nav.planner'), more: message('nav.more') })[item.id] ?? item.label;
  const bottomItems = BOTTOM_BAR.map((item) => (item.href
    ? el('a', { class: 'bottom-link', href: item.href, 'data-bottom': item.id }, bottomLabel(item))
    : el('button', { type: 'button', class: 'bottom-link', 'data-bottom': item.id, 'aria-controls': 'app-nav', 'aria-expanded': 'false' }, message('nav.more'))));
  const bottom = el('nav', { class: 'app-bottom', 'aria-label': message('nav.quick') }, ...bottomItems);
  const toggle = el('button', { type: 'button', class: 'nav-toggle', 'aria-controls': 'app-nav', 'aria-expanded': 'true' }, message('nav.menu'));
  const scrim = el('div', { class: 'app-scrim', 'aria-hidden': 'true' });
  const header = el('header', { class: 'app-header' }, toggle, brand);
  const frame = el('div', { class: 'app-frame' }, rail, scrim, main);
  const shell = el('div', { class: 'app-shell', 'data-rail': 'open', 'data-drawer': 'closed' }, header, frame, bottom);
  const badges = new Map();
  const moreButton = bottomItems.find((node) => node.getAttribute('data-bottom') === 'more');
  const linkOf = (id) => sectionLinks.find((node) => node.getAttribute('data-section') === id);
  const visibleSectionLinks = () => sectionLinks.filter((node) =>
    env.phone?.() || !PHONE_ONLY_SECTIONS.has(node.getAttribute('data-section')));

  /** Keep the buttons' `aria-expanded` in step with the state. */
  const sync = () => {
    toggle.setAttribute('aria-expanded', String(nav.expanded()));
    moreButton.setAttribute('aria-expanded', String(nav.state.drawerOpen));
  };
  const nav = createNavState({
    desktop: env.desktop,
    onChange(state) {
      shell.setAttribute('data-rail', state.railCollapsed ? 'collapsed' : 'open');
      shell.setAttribute('data-drawer', state.drawerOpen ? 'open' : 'closed');
      sync();
    },
  });

  /** The drawer's controls in order, for the focus trap. */
  const trapped = () => [closeButton, ...visibleSectionLinks(), ...(env.phone?.() ? [moreThemeButton] : [])];
  let opener = toggle;
  const openFrom = (button) => {
    opener = button;
    if (nav.state.drawerOpen) nav.close();
    else if (button === moreButton) nav.openDrawer();
    else nav.toggle();
    if (nav.state.drawerOpen) {
      const links = visibleSectionLinks();
      env.focus(links.find((link) => link.getAttribute('aria-current')) ?? links[0]);
    }
    else env.focus(button);
  };
  toggle.addEventListener('click', () => openFrom(toggle));
  moreButton.addEventListener('click', () => openFrom(moreButton));
  closeButton.addEventListener('click', () => { nav.close(); env.focus(opener); });
  scrim.addEventListener('click', () => nav.close());
  for (const link of sectionLinks) link.addEventListener('click', () => nav.close());
  shell.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && nav.escape()) {
      env.focus(opener);
      return;
    }
    if (event.key === 'Tab' && nav.state.drawerOpen && !env.desktop()) {
      const items = trapped();
      const edge = event.shiftKey ? items[0] : items[items.length - 1];
      if (event.target === edge) {
        event.preventDefault?.();
        env.focus(event.shiftKey ? items[items.length - 1] : items[0]);
      }
    }
  });
  // The phone's keyboard covers the bottom bar, so the bar steps aside while a field has the focus.
  shell.addEventListener('focusin', (event) => {
    if (takesText(event.target)) shell.setAttribute('data-keyboard', 'open');
  });
  shell.addEventListener('focusout', () => shell.removeAttribute('data-keyboard'));

  sync();

  return {
    shell, rail, bottom, main, toggle, nav, sectionLinks, bottomItems,
    /** Mark the parent section of `route` current in the rail, the drawer and the bottom bar. */
    setCurrent(route, hash = '') {
      for (const section of SECTIONS) {
        const current = navCurrent(section, route, hash);
        if (current) linkOf(section.id).setAttribute('aria-current', current);
        else linkOf(section.id).removeAttribute('aria-current');
      }
      const active = bottomCurrent(route);
      for (const [index, node] of bottomItems.entries()) {
        const item = BOTTOM_BAR[index];
        const own = item.section ? navCurrent(sectionById(item.section), route, hash) : null;
        if (node.getAttribute('data-bottom') === active) node.setAttribute('aria-current', own ?? 'true');
        else node.removeAttribute('aria-current');
      }
      nav.routeChanged();
    },
    /** Show the number of things to act on at the Overview entries, and nothing at zero. */
    setCount(count, { text, label }) {
      const targets = [[linkOf('overview'), message('nav.overview')], [bottomItems.find((node) => node.getAttribute('data-bottom') === 'attention'), message('nav.attention')]];
      for (const [link, name] of targets) {
        const old = badges.get(link);
        if (old) link.removeChild(old);
        badges.delete(link);
        if (count > 0) {
          badges.set(link, link.appendChild(badge(text)));
          link.setAttribute('aria-label', `${name}, ${label}`);
        } else {
          link.removeAttribute('aria-label');
        }
      }
    },
    /** TASK-CX3-004: how many conversations hold unread agent messages, at the Chat entries; nothing at zero. */
    setChatCount(count, { text, label }) {
      const targets = [[linkOf('chat'), message('nav.chat')], [bottomItems.find((node) => node.getAttribute('data-bottom') === 'chat'), message('nav.chat')]];
      for (const [link, name] of targets) {
        if (!link) continue;
        const old = badges.get(link);
        if (old) link.removeChild(old);
        badges.delete(link);
        if (count > 0) {
          badges.set(link, link.appendChild(badge(text)));
          link.setAttribute('aria-label', `${name}, ${label}`);
        } else {
          link.removeAttribute('aria-label');
        }
      }
    },
    resized() {
      nav.resized();
      sync();
    },
  };
}
