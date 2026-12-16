// A small fake document for the pure view tests: it records what dom.js builds (tags, attributes,
// children, listeners) so a test can look at the result without a browser. Importing this file
// installs `document` once; `walk`, `find`, `findAll` and `textOf` read what a builder returned.

export class FakeNode {
  constructor(tag, text = null) {
    this.tag = tag;
    this.text = text;
    this.attrs = {};
    this.children = [];
    this.listeners = {};
  }

  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
  removeAttribute(name) { delete this.attrs[name]; }
  hasAttribute(name) { return name in this.attrs; }
  focus() {}
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  appendChild(child) { this.children.push(child); return child; }
  append(...nodes) { for (const node of nodes) this.children.push(typeof node === 'string' ? new FakeNode('#text', node) : node); }
  removeChild(child) { this.children.splice(this.children.indexOf(child), 1); return child; }
  insertBefore(child, before) {
    const was = this.children.indexOf(child);
    if (was >= 0) this.children.splice(was, 1);
    this.children.splice(this.children.indexOf(before), 0, child);
    return child;
  }
  get firstChild() { return this.children[0] ?? null; }
  get className() { return this.attrs.class ?? ''; }
  set className(value) { this.attrs.class = String(value); }
  contains(node) { return node === this || this.children.some((child) => child.contains?.(node)); }
  get textContent() { return this.tag === '#text' ? this.text : this.children.map((child) => child.textContent).join(''); }
  set textContent(value) { this.children = [new FakeNode('#text', String(value))]; }
}

globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createElementNS: (namespace, tag) => Object.assign(new FakeNode(tag), { namespaceURI: namespace }),
  createTextNode: (text) => new FakeNode('#text', text),
};

/** Visit `node` and every descendant. */
export function walk(node, visit) {
  visit(node);
  for (const child of node.children) walk(child, visit);
}

/** Every element under `root` (itself included) for which `test` is true. */
export function findAll(root, test) {
  const found = [];
  for (const node of Array.isArray(root) ? root : [root]) walk(node, (n) => n.tag !== '#text' && test(n) && found.push(n));
  return found;
}

export const find = (root, test) => findAll(root, test)[0] ?? null;
export const hasClass = (node, name) => node.className.split(/\s+/).includes(name);
export const textOf = (node) => (Array.isArray(node) ? node.map(textOf).join('') : node.textContent);
