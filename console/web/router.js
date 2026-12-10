// The hash router. A view registers itself under a name with registerView(); the router maps
// the location's fragment to a view name and its parameters and asks that view to render.
//   #/              overview        #/agents        agents
//   #/session/<n>   session {name}  #/login, #login=<code>   login
//   #/board         board           #/roadmap       roadmap
//   #/ticket/<id>   ticket {id}
// parseRoute() is pure, so the routing table is tested without a browser.

/** The navigation entries of the shell, in order. */
export const NAV = Object.freeze([
  { view: 'overview', label: 'Overview', href: '#/' },
  { view: 'agents', label: 'Agents', href: '#/agents' },
  { view: 'board', label: 'Board', href: '#/board' },
  { view: 'roadmap', label: 'Roadmap', href: '#/roadmap' },
]);

const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** The Bead id pattern of `nogg api`: the server checks the same one before any process. */
const BEAD_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

/**
 * @param {string} hash the location's fragment, with or without its leading `#`
 * @returns {{view: string, params: Record<string, string>}}
 */
export function parseRoute(hash) {
  const fragment = String(hash ?? '').replace(/^#/, '');
  if (fragment.startsWith('login=') || fragment === '/login') return { view: 'login', params: {} };
  const path = fragment.split('?', 1)[0];
  if (path === '' || path === '/') return { view: 'overview', params: {} };
  if (path === '/agents') return { view: 'agents', params: {} };
  if (path === '/board') return { view: 'board', params: {} };
  if (path === '/roadmap') return { view: 'roadmap', params: {} };
  const ticket = /^\/ticket\/(.+)$/.exec(path);
  if (ticket) {
    let id;
    try {
      id = decodeURIComponent(ticket[1]);
    } catch {
      id = '';
    }
    if (BEAD_ID.test(id)) return { view: 'ticket', params: { id } };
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
