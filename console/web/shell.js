// The responsive shell (design Decision 1): one navigation, three layouts.
//   1024 px and up   a rail of 216 px beside the page; the header button collapses and restores it
//   768 to 1023 px   the same navigation as a drawer that the header button opens
//   below 768 px     a bottom bar (Chat, Wartet, Arbeit, Mehr) over one pane; Mehr opens the Mehr page
// The four destinations are the same at every width (console-chat-first-stage-1 Decision 1), and
// Arbeit adds the segment row Aufgaben · Ideen · Agenten above its pages.
// css/shell.css decides what shows at each width; this file builds the markup once and keeps the
// two bits of state (rail collapsed, drawer open) in createNavState(), which is pure so the rules
// are tested without a browser. app.js starts the shell; the router keeps the page itself.
import { el } from './dom.js';
import { badge } from './components.js';
import { tab, tabs } from './components.js';
import { BOTTOM_BAR, SECTIONS, WORK_SEGMENTS, navCurrent, sectionById, sectionOf, segmentOf } from './router.js';
import { message } from './messages.js';
import { captureButton } from './quick-capture.js';

/** The message of each destination in the drawer and the rail, of each bar entry and of each Arbeit segment. */
export const SECTION_MESSAGES = Object.freeze({ chat: 'nav.chat', attention: 'nav.attention', work: 'nav.work', more: 'nav.more' });
export const BAR_MESSAGES = Object.freeze({ chat: 'nav.chat', attention: 'nav.attentionShort', work: 'nav.work', more: 'nav.more' });
export const SEGMENT_MESSAGES = Object.freeze({ tasks: 'nav.tasks', ideas: 'nav.planner', agents: 'nav.agents' });

/** The width from which the rail replaces the drawer (a media query in css/shell.css says the same). */
export const DESKTOP_MIN_WIDTH = 1024;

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

/** The bottom-bar entry (by id) that stands for a route: Chat, Wartet, Arbeit or Mehr, or null on no destination. */
export function bottomCurrent(route) {
  return BOTTOM_BAR.find((item) => item.section === sectionOf(route))?.id ?? null;
}

/** The Arbeit segment row, current segment marked; it is shown only on an Arbeit route. */
export function segmentNodes(route) {
  const active = segmentOf(route);
  return tabs(message('nav.workSegments'), WORK_SEGMENTS.map((segment) =>
    tab({ label: message(SEGMENT_MESSAGES[segment.id]), href: segment.href, current: segment.id === active, 'data-segment': segment.id })), { bar: true });
}

/**
 * Build the shell. Nothing here reads the page or the clock: `env` brings the two things only a
 * browser knows (`desktop()`, whether the width is 1024 px or more, and `focus(node)`). The theme,
 * notification and install controls of this device are on the Mehr page (views/more.js).
 * The header's "+" opens the one capture sheet (quick-capture.js) through `onCapture` (TASK-CST-003).
 * @param {{brand: Node, main: Node, env: {desktop: () => boolean, focus: (node: any) => void}, onCapture?: (from: Node) => void}} parts
 */
export function buildShell({ brand, main, env, onCapture = () => {} }) {
  const sectionLinks = SECTIONS.map((section) => el('a', { class: 'nav-link', href: section.href, 'data-section': section.id }, message(SECTION_MESSAGES[section.id])));
  const closeButton = el('button', { type: 'button', class: 'nav-close' }, message('nav.close'));
  const rail = el('nav', { id: 'app-nav', class: 'app-rail', 'aria-label': message('nav.main') }, closeButton, ...sectionLinks);
  const bottomItems = BOTTOM_BAR.map((item) => el('a', { class: 'bottom-link', href: item.href, 'data-bottom': item.id }, message(BAR_MESSAGES[item.id])));
  const bottom = el('nav', { class: 'app-bottom', 'aria-label': message('nav.quick') }, ...bottomItems);
  const toggle = el('button', { type: 'button', class: 'nav-toggle', 'aria-controls': 'app-nav', 'aria-expanded': 'true' }, message('nav.menu'));
  const scrim = el('div', { class: 'app-scrim', 'aria-hidden': 'true' });
  const capture = captureButton('app-capture');
  capture.addEventListener('click', () => onCapture(capture));
  const header = el('header', { class: 'app-header' }, toggle, brand, capture);
  const segments = el('div', { class: 'app-segments', hidden: true });
  const column = el('div', { class: 'app-column' }, segments, main);
  const frame = el('div', { class: 'app-frame' }, rail, scrim, column);
  const shell = el('div', { class: 'app-shell', 'data-rail': 'open', 'data-drawer': 'closed' }, header, frame, bottom);
  const badges = new Map();
  const linkOf = (id) => sectionLinks.find((node) => node.getAttribute('data-section') === id);
  const barOf = (id) => bottomItems.find((node) => node.getAttribute('data-bottom') === id);

  /** Keep the buttons' `aria-expanded` in step with the state. */
  const sync = () => {
    toggle.setAttribute('aria-expanded', String(nav.expanded()));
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
  const trapped = () => [closeButton, ...sectionLinks];
  const opener = toggle;
  const openFrom = (button) => {
    if (nav.state.drawerOpen) nav.close();
    else nav.toggle();
    if (nav.state.drawerOpen) env.focus(sectionLinks.find((link) => link.getAttribute('aria-current')) ?? sectionLinks[0]);
    else env.focus(button);
  };
  toggle.addEventListener('click', () => openFrom(toggle));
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
    shell, rail, bottom, main, toggle, capture, nav, sectionLinks, bottomItems, segments,
    /** Mark the parent destination of `route` current in the rail, the drawer and the bottom bar, and show Arbeit's segment row. */
    setCurrent(route, hash = '') {
      for (const section of SECTIONS) {
        const current = navCurrent(section, route, hash);
        if (current) linkOf(section.id).setAttribute('aria-current', current);
        else linkOf(section.id).removeAttribute('aria-current');
      }
      const active = bottomCurrent(route);
      for (const [index, node] of bottomItems.entries()) {
        const own = navCurrent(sectionById(BOTTOM_BAR[index].section), route, hash);
        if (node.getAttribute('data-bottom') === active) node.setAttribute('aria-current', own ?? 'true');
        else node.removeAttribute('aria-current');
      }
      while (segments.firstChild) segments.removeChild(segments.firstChild);
      if (sectionOf(route) === 'work') {
        segments.appendChild(segmentNodes(route));
        segments.removeAttribute('hidden');
      } else {
        segments.setAttribute('hidden', '');
      }
      nav.routeChanged();
    },
    /** Show the number of things to act on at the Wartet auf dich entries, and nothing at zero. */
    setCount(count, { text, label }) {
      const targets = [[linkOf('attention'), message('nav.attention')], [barOf('attention'), message('nav.attentionShort')]];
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
      const targets = [[linkOf('chat'), message('nav.chat')], [barOf('chat'), message('nav.chat')]];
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
