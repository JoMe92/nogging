// The only way the Console builds markup. Every value enters the page as a text node or an
// attribute value, never as markup: no file under console/web/ uses an HTML sink, and a
// contract test scans for them. The policy forbids inline style and handlers, so `style` and
// `on*` attributes are refused; classes carry every look and `on` takes listeners. svg() builds
// the Graph's SVG elements by the same rules, in the SVG namespace.

// The SVG namespace is a name, not an address: nothing is ever loaded from it.
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * @param {string} tag
 * @param {Record<string, unknown> | null} [attrs]
 * @param {...unknown} children strings become text nodes; nullish and false are skipped
 * @returns {HTMLElement}
 */
export function el(tag, attrs, ...children) {
  return build(document.createElement(tag), attrs, children);
}

/**
 * An SVG element (the Graph's map), built as el() builds HTML: every value an attribute value,
 * every label a text node, no `style` and no `on*` attribute.
 * @param {string} tag
 * @param {Record<string, unknown> | null} [attrs]
 * @param {...unknown} children
 * @returns {SVGElement}
 */
export function svg(tag, attrs, ...children) {
  return build(document.createElementNS(SVG_NAMESPACE, tag), attrs, children);
}

function build(node, attrs, children) {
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

// The empty state is a shared component (components.js); it is re-exported here so every caller
// that imports it from this file keeps working.
export { emptyState } from './components.js';
