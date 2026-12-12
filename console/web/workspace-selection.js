// The change selected in the workspace (console-product-workspace, "Use the roadmap and dependency graph
// as two views of the same work"): the Roadmap and the Graph read and write this one value, so choosing a
// change in either view keeps it chosen in the other. It is a view preference only: it is never sent to
// the server and grants no authority. It survives a reload through `sessionStorage` when there is one.

const KEY = 'nogging.console.selected-change';
/** The shape of an OpenSpec change name; anything else is not a selection. */
export const CHANGE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The Graph's cluster id of one change. */
export const CLUSTER_PREFIX = 'change:';

let current = null;
let loaded = false;
const listeners = new Set();

const clean = (name) => (typeof name === 'string' && CHANGE_NAME.test(name) ? name : null);

function store() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** The selected change name, or null. */
export function selectedChange() {
  if (!loaded) {
    loaded = true;
    current = clean(store()?.getItem(KEY));
  }
  return current;
}

/** Select a change (null or an unknown shape clears it) and tell every listener once when it changed. */
export function selectChange(name) {
  const before = selectedChange();
  const next = clean(name);
  if (next === before) return false;
  current = next;
  try {
    if (next) store()?.setItem(KEY, next);
    else store()?.removeItem(KEY);
  } catch { /* a private window keeps it in memory only */ }
  for (const listener of [...listeners]) listener(next);
  return true;
}

/** Listen to selection changes; returns the function that stops listening. */
export function onSelectionChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const changeClusterId = (name) => `${CLUSTER_PREFIX}${name}`;

/** The change name of a Graph cluster id, or null for any other cluster. */
export const changeOfCluster = (id) => (typeof id === 'string' && id.startsWith(CLUSTER_PREFIX) ? clean(id.slice(CLUSTER_PREFIX.length)) : null);

/** Forget the selection and the listeners (tests). */
export function resetSelection() {
  current = null;
  loaded = true;
  listeners.clear();
  try { store()?.removeItem(KEY); } catch { /* nothing to remove */ }
}
