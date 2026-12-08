// The only way the Console builds markup. Every value enters the page as a text node or an
// attribute value, never as markup: no file under console/web/ uses an HTML sink, and a
// contract test scans for them. The policy forbids inline style and handlers, so `style` and
// `on*` attributes are refused; classes carry every look and `on` takes listeners.

/**
 * @param {string} tag
 * @param {Record<string, unknown> | null} [attrs]
 * @param {...unknown} children strings become text nodes; nullish and false are skipped
 * @returns {HTMLElement}
 */
export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (name === 'style' || (/^on/i.test(name) && name !== 'on')) {
      throw new Error(`dom: the attribute ${name} is not allowed`);
    }
    if (name === 'on') {
      for (const [type, listener] of Object.entries(value)) node.addEventListener(type, listener);
    } else {
      node.setAttribute(name, value === true ? '' : String(value));
    }
  }
  append(node, children);
  return node;
}

/** Append children: nodes as they are, everything else as text. */
export function append(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else if (typeof child === 'object') node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

/** Remove every child of `node`. */
export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/**
 * The empty or waiting state of a view: a heading, a line of text and an optional hint.
 * @param {{title: string, text: string, hint?: string}} state
 */
export function emptyState({ title, text, hint }) {
  return el('section', { class: 'empty-state' },
    el('h2', null, title),
    el('p', null, text),
    hint ? el('p', { class: 'empty-hint' }, el('code', null, hint)) : null);
}
