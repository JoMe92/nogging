// The hash router. A view registers itself under a name with registerView(); the router maps
// the location's fragment to a view name and its parameters and asks that view to render.
//   #/              cockpit {page: today}   #/cockpit[/<page>]   cockpit {page} (today, delivery)
//   #/agents        agents          #/settings[/<page>]   settings {page}
//   #/overview      agents (the old address of the same page)
//   #/session/<n>   session {name}  #/chat/<n>      chat {name}
//   #/login, #login=<code>   login
//   #/inbox, #/reviews, #/inbox/<kind>/<ref>  cockpit {page: today, focus | kind, ref}: "Wartet auf dich"
//                   with the matching row expanded (the old Inbox and Reviews addresses, TASK-CAX-001)
//   #/board         board           #/roadmap       roadmap
//   #/queue         queue (the landing page of Queue and Roadmap)
//   #/automation    automation (which releases may start automatically; under Queue and Roadmap)
//   #/graph         graph           #/graph/<id>    graph {node} (that Bead's cluster and panel)
//   #/ticket/<id>   ticket {id}  #/design  design (the reference page; in no section)
//   #/planner[?archived=1]  planner {archived}   #/planner/<id>  planner {id} (a private draft)
//   #/planner/new[?q=<text>]  planner {new, q} (the "Neue Idee" form, prefilled by cleanPrefill(); TASK-CAX-002)
//   #/plan/<change>[?tab=<tab>]  plan {change, tab} (the plan reader, a kebab-case change; TASK-CAX-004)
//   #/ticket/<id>/changes/<bead>  changes {id, bead} (a result's changed files and diffs; TASK-CAX-005)
// parseRoute() is pure, so the routing table is tested without a browser. SECTIONS and sectionOf()
// are the route metadata of the shell: which parent section a route keeps selected.

import { createMemory, invokerKey, newEntryId, restoreAttempt } from './navigation.js';
import { cleanPrefill } from './new-idea.js';
import { CHANGE_NAME, planTab } from './plan-reader.js';

/**
 * Desktop destinations retain their established order. Chat also appears in the phone bar; the
 * two phone-only destinations are appended for the More drawer. Each section's `group` determines
 * the active phone entry.
 */
export const SECTIONS = Object.freeze([
  { id: 'overview', view: 'cockpit', label: 'Overview', href: '#/cockpit', group: 'attention' },
  { id: 'planner', view: 'planner', label: 'Ideen', href: '#/planner', group: 'ideas' },
  { id: 'features', view: 'board', label: 'Features', href: '#/board', group: 'work' },
  { id: 'queue', view: 'queue', label: 'Queue and Roadmap', href: '#/queue', group: 'work' },
  { id: 'agents', view: 'agents', label: 'Agents', href: '#/agents', group: 'work' },
  { id: 'delivery', view: 'cockpit', label: 'Delivery and usage', href: '#/cockpit/delivery', group: 'more' },
  { id: 'dashboard', view: 'dashboard', label: 'Dashboard', href: '#/dashboard', group: 'more' },
  { id: 'settings', view: 'settings', label: 'Settings', href: '#/settings', group: 'more' },
  { id: 'chat', view: 'chat', label: 'Chat', href: '#/chat', group: 'chat' },
  { id: 'design', view: 'design', label: 'Design', href: '#/design', group: 'more' },
  { id: 'devices', view: 'devices', label: 'Devices', href: '#/devices', group: 'more' },
]);

/**
 * The bottom bar of a phone (below 768 px): Chat, Wartet auf dich, Arbeit, Ideen, then More, which opens the
 * drawer. Each direct entry stands for one drawer section (`section`) and takes that section's
 * name and address, so the bar and the drawer name and open the same page; `groups` are the
 * section groups each entry marks current.
 */
const barEntry = (id, sectionId, groups, label = null) => {
  const section = SECTIONS.find((entry) => entry.id === sectionId);
  return Object.freeze({ id, section: sectionId, label: label ?? section.label, href: section.href, groups });
};
export const BOTTOM_BAR = Object.freeze([
  barEntry('chat', 'chat', ['chat'], 'Chat'),
  barEntry('attention', 'overview', ['attention'], 'Wartet auf dich'),
  barEntry('work', 'features', ['work'], 'Arbeit'),
  barEntry('ideas', 'planner', ['ideas'], 'Ideen'),
  Object.freeze({ id: 'more', section: null, label: 'More', href: null, groups: ['more'] }),
]);

/** The parent section of each view; a view that is in none (login, design, not-found) selects none. */
const SECTION_OF_VIEW = Object.freeze({
  board: 'features', ticket: 'features', plan: 'features', changes: 'features', queue: 'queue', automation: 'queue', roadmap: 'queue', graph: 'queue',
  agents: 'agents', session: 'agents', chat: 'chat', devices: 'devices', settings: 'settings', planner: 'planner', design: 'design', dashboard: 'dashboard',
});

/** The Cockpit pages that are Delivery and usage rather than the Overview. */
const DELIVERY_PAGES = Object.freeze(['delivery', 'discoveries', 'usage', 'release']);

/** The id of the parent section a route belongs to, or null (login, the design page, not found). */
export function sectionOf(route) {
  if (route?.view === 'cockpit') return DELIVERY_PAGES.includes(route.params?.page) ? 'delivery' : 'overview';
  return SECTION_OF_VIEW[route?.view] ?? null;
}

/** The entry of a section by id. */
export function sectionById(id) {
  return SECTIONS.find((entry) => entry.id === id) ?? null;
}

/** Whether a navigation entry is the parent of the current route: a ticket keeps Features selected. */
export function isCurrentNav(entry, route) {
  return entry.id === sectionOf(route);
}

/**
 * How an entry is current: 'page' on the section's own landing page, 'true' deeper inside it (a
 * ticket, a session, a graph node, a Settings sub-page), null when it is not the parent at all.
 */
export function navCurrent(entry, route, hash = '') {
  if (!isCurrentNav(entry, route)) return null;
  const path = `#${String(hash).replace(/^#/, '').split('?', 1)[0]}`;
  const landing = path === entry.href || (entry.id === 'overview' && (path === '#/' || path === '#')) || (entry.id === 'chat' && (path === '#/' || path === '#'));
  return landing ? 'page' : 'true';
}

/** The Settings sub-pages; `#/settings` shows the first. */
const SETTINGS_PAGE_NAMES = Object.freeze(['models', 'routing', 'defaults']);

/**
 * The Cockpit sub-pages, in the order of its submenu (console-observability Decision 1). A page
 * is listed here only once its task has landed, so the submenu never links to a page that is
 * not there and `#/cockpit/<other>` is not found. "Today" is `#/cockpit` itself.
 */
export const COCKPIT_PAGES = Object.freeze([
  { page: 'today', label: 'Today', href: '#/cockpit' },
  { page: 'delivery', label: 'Delivery', href: '#/cockpit/delivery' },
  { page: 'discoveries', label: 'Discoveries', href: '#/cockpit/discoveries' },
  { page: 'usage', label: 'Usage', href: '#/cockpit/usage' },
  { page: 'release', label: 'Release', href: '#/cockpit/release' },
]);

const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** The Bead id pattern of `nogg api`: the server checks the same one before any process. */
const BEAD_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

/** A path part decoded, or '' when it is not valid percent-encoding. */
function decoded(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return '';
  }
}

/**
 * @param {string} hash the location's fragment, with or without its leading `#`
 * @returns {{view: string, params: Record<string, string>}}
 */
export function parseRoute(hash) {
  const fragment = String(hash ?? '').replace(/^#/, '');
  if (fragment.startsWith('login=') || fragment === '/login') return { view: 'login', params: {} };
  const path = fragment.split('?', 1)[0];
  if (path === '' || path === '/') return { view: 'chat', params: { default: '1' } };
  if (path === '/chat') return { view: 'chat', params: { default: '1' } };
  if (path === '/cockpit') return { view: 'cockpit', params: { page: 'today' } };
  if (path === '/agents' || path === '/overview') return { view: 'agents', params: {} };
  if (path === '/dashboard' || path === '/dashboard/usage') {
    const query = new URLSearchParams(fragment.slice(path.length));
    const range = ['30d', '90d', 'all'].includes(query.get('range')) ? query.get('range') : '30d';
    const group = ['day', 'week'].includes(query.get('group')) ? query.get('group') : 'day';
    return { view: 'dashboard', params: { page: path.endsWith('/usage') ? 'usage' : 'work', range, group } };
  }
  if (/^\/cockpit\/[^/]+$/.test(path)) {
    const known = COCKPIT_PAGES.find((entry) => entry.href === `#${path}`);
    return known ? { view: 'cockpit', params: { page: known.page } } : { view: 'not-found', params: { path } };
  }
  if (path === '/settings') return { view: 'settings', params: { page: 'models' } };
  if (path === '/devices') return { view: 'devices', params: {} };
  const settings = /^\/settings\/([a-z]+)$/.exec(path);
  if (settings && SETTINGS_PAGE_NAMES.includes(settings[1])) return { view: 'settings', params: { page: settings[1] } };
  if (path === '/inbox') return { view: 'cockpit', params: { page: 'today', focus: 'inbox' } };
  if (path === '/reviews') return { view: 'cockpit', params: { page: 'today', focus: 'reviews' } };
  const report = /^\/inbox\/([a-z-]{1,40})\/([^/]+)$/.exec(path);
  if (report) {
    const ref = decoded(report[2]);
    if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(ref)) return { view: 'cockpit', params: { page: 'today', focus: 'inbox', kind: report[1], ref } };
  }
  if (path === '/board') {
    const query = new URLSearchParams(fragment.slice(path.length));
    const status = ['open', 'in_progress', 'blocked', 'deferred', 'closed'].includes(query.get('status')) ? query.get('status') : undefined;
    const kind = ['all', 'ticket', 'execution'].includes(query.get('kind')) ? query.get('kind') : undefined;
    return { view: 'board', params: { ...(status ? { status } : {}), ...(kind ? { kind } : {}) } };
  }
  if (path.startsWith('/dashboard/')) return { view: 'not-found', params: { path } };
  if (path === '/planner') return { view: 'planner', params: { archived: /(?:^|[?&])archived=1(?:&|$)/.test(fragment.slice(path.length)) ? '1' : '0' } };
  // Draft ids are 32 hex characters, so `new` is never a draft. The query is decoded once here.
  if (path === '/planner/new') {
    let q = '';
    try { q = new URLSearchParams(fragment.slice(path.length + 1)).get('q') ?? ''; } catch { q = ''; }
    return { view: 'planner', params: { new: '1', archived: '0', q: cleanPrefill(q) } };
  }
  const draft = /^\/planner\/([0-9a-f]{32})$/.exec(path);
  if (draft) return { view: 'planner', params: { id: draft[1], archived: '0' } };
  const plan = /^\/plan\/([^/]+)$/.exec(path);
  if (plan) {
    const change = decoded(plan[1]);
    if (CHANGE_NAME.test(change) && change !== 'archive' && change.length <= 120) {
      const tab = new URLSearchParams(fragment.slice(path.length + 1)).get('tab');
      return { view: 'plan', params: { change, tab: planTab(tab).id } };
    }
  }
  if (path === '/roadmap') return { view: 'roadmap', params: {} };
  if (path === '/queue') return { view: 'queue', params: {} };
  if (path === '/automation') return { view: 'automation', params: {} };
  if (path === '/design') return { view: 'design', params: {} };
  if (path === '/graph') return { view: 'graph', params: {} };
  const changes = /^\/ticket\/([^/]+)\/changes\/([^/]+)$/.exec(path);
  if (changes) {
    const id = decoded(changes[1]);
    const bead = decoded(changes[2]);
    return BEAD_ID.test(id) && BEAD_ID.test(bead) ? { view: 'changes', params: { id, bead } } : { view: 'not-found', params: { path } };
  }
  const ticket = /^\/ticket\/(.+)$/.exec(path);
  if (ticket) {
    const id = decoded(ticket[1]);
    if (BEAD_ID.test(id)) return { view: 'ticket', params: { id } };
  }
  const node = /^\/graph\/(.+)$/.exec(path);
  if (node) {
    const id = decoded(node[1]);
    if (BEAD_ID.test(id)) return { view: 'graph', params: { node: id } };
  }
  const session = /^\/session\/(.+)$/.exec(path);
  if (session) {
    let name;
    try {
      name = decodeURIComponent(session[1]);
    } catch {
      name = '';
    }
    if (SESSION_NAME.test(name)) return { view: 'session', params: { name } };
  }
  const chat = /^\/chat\/(.+)$/.exec(path);
  if (chat) {
    const name = decoded(chat[1]);
    if (SESSION_NAME.test(name)) return { view: 'chat', params: { name } };
  }
  return { view: 'not-found', params: { path } };
}

/**
 * @typedef {{title: string, render: (container: HTMLElement, params: Record<string, string>) => void,
 *            leave?: () => void}} View
 */

/** @type {Map<string, View>} */
const views = new Map();

/** @param {string} name @param {View} view */
export function registerView(name, view) {
  if (views.has(name)) throw new Error(`router: the view ${name} is registered twice`);
  views.set(name, view);
}

/** @param {string} name */
export function getView(name) {
  return views.get(name);
}

/** How long a view may take to fill in before Back stops trying to restore its position. */
const RESTORE_WAIT_MS = 4000;

/**
 * Render the view of the current location into `container`, and again on every change. The
 * router also keeps what Back needs (navigation.js): each history entry is stamped once, the
 * outgoing page's scroll position and invoking link are remembered when it is left, and an entry
 * that is returned to gets both back as soon as its view has filled in. A new visit starts at the
 * top with the focus on the view, so a keyboard or screen reader starts at the new page.
 * @param {HTMLElement} container
 * @param {(route: {view: string, params: Record<string, string>}, view: View | undefined) => void} [onRoute]
 */
export function startRouter(container, onRoute = () => {}) {
  const memory = createMemory();
  let current = null;
  let entry = null;
  let invoker = null;
  let stopRestoring = () => {};
  let restoring = false;
  let first = true;
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  // The link used last, kept until the page is left; capture runs before the hash changes.
  container.addEventListener('click', (event) => { invoker = invokerKey(event.target); }, true);
  container.addEventListener('keydown', (event) => { if (event.key === 'Enter') invoker = invokerKey(event.target); }, true);

  const stamp = () => {
    const state = window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
    if (typeof state.nogg === 'string') return state.nogg;
    const id = newEntryId();
    window.history.replaceState({ ...state, nogg: id }, '');
    return id;
  };

  const restore = (record) => {
    const env = {
      findInvoker: (href) => [...container.querySelectorAll('a[href]')].find((link) => link.getAttribute('href') === href) ?? null,
      focus: (node) => node.focus({ preventScroll: true }),
      scrollTo: (y) => window.scrollTo(0, y),
      scrollY: () => window.scrollY,
      maxScroll: () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
    };
    const observer = new MutationObserver(() => attempt());
    const timer = window.setTimeout(() => stop(), RESTORE_WAIT_MS);
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      restoring = false;
      for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.removeEventListener(type, stop, true);
      stopRestoring = () => {};
    };
    const attempt = () => { if (restoreAttempt(record, env).done) stop(); };
    stopRestoring();
    stopRestoring = stop;
    restoring = true;
    observer.observe(container, { childList: true, subtree: true });
    for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.addEventListener(type, stop, true);
    attempt();
  };

  const show = () => {
    const route = parseRoute(window.location.hash);
    // A page left before it was fully restored keeps the position it was being restored to: the
    // scroll now is only as far as the half-built page reaches.
    const unfinished = restoring;
    stopRestoring();
    if (entry !== null && !unfinished) memory.save(entry, { scroll: window.scrollY, invoker });
    invoker = null;
    entry = stamp();
    const record = memory.recall(entry);
    current?.leave?.();
    current = views.get(route.view) ?? views.get('not-found') ?? null;
    while (container.firstChild) container.removeChild(container.firstChild);
    if (current) {
      document.title = `${current.title} · Nogging Console`;
      current.render(container, route.params);
    }
    if (record) restore(record);
    else if (!first) {
      window.scrollTo(0, 0);
      container.focus({ preventScroll: true });
    }
    first = false;
    onRoute(route, current ?? undefined);
  };
  window.addEventListener('hashchange', show);
  show();
}
