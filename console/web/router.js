// The hash router. A view registers itself under a name with registerView(); the router maps
// the location's fragment to a view name and its parameters and asks that view to render.
//   #/, #/chat      chat {default}  #/cockpit       cockpit {page: today} ("Wartet auf dich")
//   #/more          more (the Mehr page: the rarely used pages, help and this device)
//   #/more/<tab>[?range=&group=]  delivery {page, range, group} (Lieferung & Verbrauch: delivery,
//                   usage, release, health)    #/more/discoveries  findings (Funde)
//   #/cockpit/<page>, #/dashboard[/usage][?q]  redirect {to} (the old addresses; replaced, not pushed)
//   #/agents        agents          #/settings[/<page>]   settings {page}
//   #/overview      agents (the old address of the same page)
//   #/session/<n>   session {name}  #/chat/<n>      chat {name}
//   #/chat/start/<key>  chat {start} (a pending start of this tab, TASK-SNC-006)
//   #/login, #login=<code>   login
//   #/inbox, #/reviews, #/inbox/<kind>/<ref>  cockpit {page: today, focus | kind, ref}: "Wartet auf dich"
//                   with the matching row expanded (the old Inbox and Reviews addresses, TASK-CAX-001)
//   #/board         board           #/roadmap       roadmap
//   #/queue         queue (the first tab of Mehr › Reihenfolge)
//   #/automation    automation (which releases may start automatically; a Reihenfolge tab)
//   #/graph         graph           #/graph/<id>    graph {node} (that Bead's cluster and panel)
//   #/ticket/<id>   ticket {id}  #/design  design (the reference page; in no section)
//   #/planner[?archived=1]  planner {archived}   #/planner/<id>  planner {id} (a private draft)
//   #/planner/new[?q=<text>]  planner {new, q} (the "Neue Idee" form, prefilled by cleanPrefill(); TASK-CAX-002)
//   #/plan/<change>[?tab=<tab>]  plan {change, tab} (the plan reader, a kebab-case change; TASK-CAX-004)
//   #/ticket/<id>/changes/<bead>  changes {id, bead} (a result's changed files and diffs; TASK-CAX-005)
// parseRoute() is pure, so the routing table is tested without a browser. SECTIONS, sectionOf()
// and segmentOf() are the route metadata of the shell: which destination a route keeps selected.

import { createMemory, invokerKey, newEntryId, restoreAttempt } from './navigation.js';
import { cleanPrefill } from './new-idea.js';
import { CHANGE_NAME, planTab } from './plan-reader.js';
import { SESSION_NAME } from './session-name.js';
import { BEAD_ID } from './bead-id.js';

/**
 * The four destinations (console-chat-first-stage-1 Decision 1): the bottom bar below 768 px, the
 * drawer from 768 px and the rail from 1024 px all show exactly these, in this order. Every route
 * marks one of them current, except login, the design reference page and not found.
 */
export const SECTIONS = Object.freeze([
  { id: 'chat', view: 'chat', label: 'Chat', href: '#/' },
  { id: 'attention', view: 'cockpit', label: 'Wartet auf dich', href: '#/cockpit' },
  { id: 'work', view: 'board', label: 'Arbeit', href: '#/board' },
  { id: 'more', view: 'more', label: 'Mehr', href: '#/more' },
]);

/**
 * The bottom bar of a phone (below 768 px): the same four destinations and addresses as the
 * drawer; only Wartet auf dich is shortened to "Wartet". Mehr opens the Mehr page.
 */
export const BOTTOM_BAR = Object.freeze(SECTIONS.map((section) => Object.freeze({
  id: section.id, section: section.id, label: section.id === 'attention' ? 'Wartet' : section.label, href: section.href,
})));

/** The parent destination of each view; a view that is in none (login, design, not-found) selects none. */
const SECTION_OF_VIEW = Object.freeze({
  chat: 'chat',
  board: 'work', ticket: 'work', plan: 'work', changes: 'work', planner: 'work', agents: 'work', session: 'work',
  more: 'more', queue: 'more', automation: 'more', roadmap: 'more', graph: 'more', settings: 'more', devices: 'more',
  delivery: 'more', findings: 'more', cockpit: 'attention',
});

/** The id of the parent destination a route belongs to, or null (login, the design page, not found). */
export function sectionOf(route) {
  return SECTION_OF_VIEW[route?.view] ?? null;
}

/** The entry of a destination by id. */
export function sectionById(id) {
  return SECTIONS.find((entry) => entry.id === id) ?? null;
}

/** Whether a navigation entry is the parent of the current route: a ticket keeps Arbeit selected. */
export function isCurrentNav(entry, route) {
  return entry.id === sectionOf(route);
}

/**
 * How an entry is current: 'page' on the destination's own landing page, 'true' deeper inside it
 * (a ticket, a session, a Mehr page), null when it is not the parent at all.
 */
export function navCurrent(entry, route, hash = '') {
  if (!isCurrentNav(entry, route)) return null;
  const path = `#${String(hash).replace(/^#/, '').split('?', 1)[0]}`;
  const landing = path === entry.href || (entry.id === 'chat' && (path === '#' || path === '#/chat'));
  return landing ? 'page' : 'true';
}

/**
 * The segment row of Arbeit (console-chat-first-stage-3 Decision 2): Aufgaben and Agenten, each
 * one tap from the other. `views` are the views that keep a segment current (a ticket, a plan and
 * the private drafts keep Aufgaben, a session Agenten).
 */
export const WORK_SEGMENTS = Object.freeze([
  Object.freeze({ id: 'tasks', label: 'Aufgaben', href: '#/board', views: Object.freeze(['board', 'ticket', 'plan', 'changes', 'planner']) }),
  Object.freeze({ id: 'agents', label: 'Agenten', href: '#/agents', views: Object.freeze(['agents', 'session']) }),
]);

/** The id of the Arbeit segment a route belongs to, or null outside Arbeit. */
export function segmentOf(route) {
  return WORK_SEGMENTS.find((segment) => segment.views.includes(route?.view))?.id ?? null;
}

/** The Settings sub-pages; `#/settings` shows the first. */
const SETTINGS_PAGE_NAMES = Object.freeze(['models', 'routing', 'defaults', 'capabilities']);

/**
 * The tabs of Mehr › Lieferung & Verbrauch (console-chat-first-stage-1 Decision 5), in order.
 * Lieferung and Verbrauch carry the Dashboard history under "Verlauf", so they keep its range and
 * grouping in the address.
 */
export const DELIVERY_TABS = Object.freeze([
  Object.freeze({ page: 'delivery', label: 'more.delivery.delivery', href: '#/more/delivery', history: true }),
  Object.freeze({ page: 'usage', label: 'more.delivery.usage', href: '#/more/usage', history: true }),
  Object.freeze({ page: 'release', label: 'more.delivery.release', href: '#/more/release', history: false }),
  Object.freeze({ page: 'health', label: 'more.delivery.health', href: '#/more/health', history: false }),
]);

/** The history ranges and groupings an address may carry; anything else falls back to the first. */
const RANGES = Object.freeze(['30d', '90d', 'all']);
const GROUPS = Object.freeze(['day', 'week']);

/**
 * The former Cockpit and Dashboard addresses and where each now lives. The router replaces the
 * address, so Back never lands on an old one; the Dashboard's query goes along unchanged.
 */
const REDIRECTS = Object.freeze({
  '/cockpit/delivery': '#/more/delivery',
  '/cockpit/usage': '#/more/usage',
  '/cockpit/release': '#/more/release',
  '/cockpit/discoveries': '#/more/discoveries',
  '/dashboard': '#/more/delivery',
  '/dashboard/usage': '#/more/usage',
});

/** The address of a Lieferung & Verbrauch tab with a range and grouping (the first of each by default). */
export function deliveryHref(page = 'delivery', range = '30d', group = 'day') {
  const known = DELIVERY_TABS.find((entry) => entry.page === page) ?? DELIVERY_TABS[0];
  if (!known.history) return known.href;
  return `${known.href}?range=${RANGES.includes(range) ? range : '30d'}&group=${GROUPS.includes(group) ? group : 'day'}`;
}

/** The Bead id pattern of `nogg api`: the server checks the same one before any process. */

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
  if (path === '/more') return { view: 'more', params: {} };
  // A waiting notification opens the newest card (console-chat-first-stage-2 Decision 6); `newest`
  // is the one value accepted, any other is ignored.
  if (path === '/cockpit') {
    const card = new URLSearchParams(fragment.slice(path.length)).get('card');
    return { view: 'cockpit', params: card === 'newest' ? { page: 'today', card } : { page: 'today' } };
  }
  if (path === '/agents' || path === '/overview') return { view: 'agents', params: {} };
  if (Object.hasOwn(REDIRECTS, path)) return { view: 'redirect', params: { to: REDIRECTS[path] + fragment.slice(path.length) } };
  if (path === '/more/discoveries') return { view: 'findings', params: {} };
  const tabbed = /^\/more\/([a-z]+)$/.exec(path);
  if (tabbed && DELIVERY_TABS.some((entry) => entry.page === tabbed[1])) {
    const query = new URLSearchParams(fragment.slice(path.length));
    const range = RANGES.includes(query.get('range')) ? query.get('range') : '30d';
    const group = GROUPS.includes(query.get('group')) ? query.get('group') : 'day';
    return { view: 'delivery', params: { page: tabbed[1], range, group } };
  }
  if (path.startsWith('/cockpit/') || path.startsWith('/more/')) return { view: 'not-found', params: { path } };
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
  // TASK-SNC-006: the starting conversation of this tab's pending start, by its key.
  const start = /^\/chat\/start\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(path);
  if (start) return { view: 'chat', params: { start: start[1] } };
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

// The address shown before the current one, so a page reached on the way (Geräte after an
// enrolment) can offer the way back (TASK-CS2-016).
let shownHash = null;
let previousHash = null;
/** Records that `hash` is now shown; the router calls it on every route. */
export function noteRoute(hash) {
  if (hash === shownHash) return;
  previousHash = shownHash;
  shownHash = hash;
}
/** The address shown before the current one, or null. */
export const cameFrom = () => previousHash;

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
    if (route.view !== 'redirect') noteRoute(window.location.hash);
    // An old address is replaced in place: no history entry, so Back skips it.
    if (route.view === 'redirect') {
      window.location.replace(route.params.to);
      return;
    }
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
