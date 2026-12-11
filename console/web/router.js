// The hash router. A view registers itself under a name with registerView(); the router maps
// the location's fragment to a view name and its parameters and asks that view to render.
//   #/              cockpit {page: today}   #/cockpit[/<page>]   cockpit {page} (today, delivery)
//   #/overview      overview        #/settings[/<page>]   settings {page}
//   #/agents        settings {page: routing}
//   #/session/<n>   session {name}  #/login, #login=<code>   login
//   #/board         board           #/roadmap       roadmap
//   #/graph         graph           #/graph/<id>    graph {node} (that Bead's cluster and panel)
//   #/ticket/<id>   ticket {id}  #/design  design (the reference page; not in NAV)
// parseRoute() is pure, so the routing table is tested without a browser.

/** The navigation entries of the shell, in order. */
export const NAV = Object.freeze([
  { view: 'cockpit', label: 'Cockpit', href: '#/cockpit' },
  { view: 'overview', label: 'Overview', href: '#/overview' },
  { view: 'board', label: 'Board', href: '#/board' },
  { view: 'roadmap', label: 'Roadmap', href: '#/roadmap' },
  { view: 'graph', label: 'Graph', href: '#/graph' },
  { view: 'settings', label: 'Settings', href: '#/settings' },
]);

/** The Settings sub-pages; `#/settings` shows the first. `#/agents`, the old address, shows Routing. */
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
]);

/** Whether a navigation entry is the current one: Settings is current on every Settings route. */
export function isCurrentNav(entry, route) {
  return entry.view === route.view;
}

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
  if (path === '' || path === '/' || path === '/cockpit') return { view: 'cockpit', params: { page: 'today' } };
  if (path === '/overview') return { view: 'overview', params: {} };
  if (/^\/cockpit\/[^/]+$/.test(path)) {
    const known = COCKPIT_PAGES.find((entry) => entry.href === `#${path}`);
    return known ? { view: 'cockpit', params: { page: known.page } } : { view: 'not-found', params: { path } };
  }
  if (path === '/agents') return { view: 'settings', params: { page: 'routing' } };
  if (path === '/settings') return { view: 'settings', params: { page: 'models' } };
  const settings = /^\/settings\/([a-z]+)$/.exec(path);
  if (settings && SETTINGS_PAGE_NAMES.includes(settings[1])) return { view: 'settings', params: { page: settings[1] } };
  if (path === '/board') return { view: 'board', params: {} };
  if (path === '/roadmap') return { view: 'roadmap', params: {} };
  if (path === '/design') return { view: 'design', params: {} };
  if (path === '/graph') return { view: 'graph', params: {} };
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

/**
 * Render the view of the current location into `container`, and again on every change.
 * @param {HTMLElement} container
 * @param {(route: {view: string, params: Record<string, string>}, view: View | undefined) => void} [onRoute]
 */
export function startRouter(container, onRoute = () => {}) {
  let current = null;
  const show = () => {
    const route = parseRoute(window.location.hash);
    current?.leave?.();
    current = views.get(route.view) ?? views.get('not-found') ?? null;
    while (container.firstChild) container.removeChild(container.firstChild);
    if (current) {
      document.title = `${current.title} · Nogging Console`;
      current.render(container, route.params);
    }
    onRoute(route, current ?? undefined);
  };
  window.addEventListener('hashchange', show);
  show();
}
