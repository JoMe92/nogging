// TASK-TKT-002: the views build their pages from text nodes only. A small fake document records
// what a view creates, so a hostile description can be checked to end up as characters in a
// text node and as no element of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';

class FakeNode {
  constructor(tag, text = null) {
    this.tag = tag;
    this.text = text;
    this.attrs = {};
    this.children = [];
    this.listeners = [];
  }

  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener(type) { this.listeners.push(type); }
  appendChild(child) { this.children.push(child); return child; }
  append(...nodes) { this.children.push(...nodes); }
  get firstChild() { return this.children[0] ?? null; }
}
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => new FakeNode('#text', text),
};

const { ticketNodes } = await import('../web/views/ticket.js');
const { card } = await import('../web/views/board.js');
const { roadmapNodes } = await import('../web/views/roadmap.js');

const walk = (node, visit) => {
  visit(node);
  for (const child of node.children) walk(child, visit);
};
const tags = (nodes) => {
  const found = [];
  for (const node of nodes) walk(node, (n) => found.push(n.tag));
  return found;
};
const texts = (nodes) => {
  const found = [];
  for (const node of nodes) walk(node, (n) => n.tag === '#text' && found.push(n.text));
  return found;
};

const HOSTILE = '<img src=x onerror=alert(1)>';
const ticket = {
  id: 'SPEC-ab12', title: HOSTILE, status: 'open', priority: 2, type: 'task', labels: [HOSTILE], kind: 'ticket', stage: 'planning',
  ready: false, blocker_count: 0, dependent_count: 0, change: null, task_id: null,
  description: `${HOSTILE}\nline two`, description_truncated: false, notes: '<script>alert(1)</script>', notes_truncated: false,
  created_at: null, updated_at: null, closed_at: null, parent_ticket: { id: 'SPEC-p', title: HOSTILE, status: 'open' },
  dependencies: [{ id: 'SPEC-d', title: HOSTILE, status: 'weird<status>' }], dependents: [], children: [],
};

test('Markup in a description stays text and no element is created', () => {
  const nodes = ticketNodes(ticket);
  const created = tags(nodes);
  for (const forbidden of ['img', 'script']) assert.ok(!created.includes(forbidden), `no <${forbidden}> element`);
  const all = texts(nodes);
  assert.ok(all.some((t) => t.includes(`${HOSTILE}\nline two`)), 'the description is one text node, line breaks kept');
  assert.ok(all.includes('<script>alert(1)</script>'));
  let attributeValues = [];
  for (const node of nodes) walk(node, (n) => { attributeValues = attributeValues.concat(Object.values(n.attrs)); });
  assert.ok(!attributeValues.some((v) => v.includes('<')), 'no attribute carries markup, the status class included');
  const pre = [];
  for (const node of nodes) walk(node, (n) => n.tag === 'pre' && pre.push(n));
  assert.equal(pre.length, 2, 'description and notes sit in pre-wrapped blocks');
});

test('a card and a roadmap keep hostile text as text too', () => {
  const nodes = [card(ticket), ...roadmapNodes({
    changes: [{ name: HOSTILE, summary: HOSTILE, state: 'open', tasks_done: 0, tasks_total: 1, linked_tickets: [HOSTILE],
      tasks: [{ id: 'TASK-X-001', done: false, text: HOSTILE, tier: 'standard', security: false, size: null, bead_id: HOSTILE, bead_status: 'open' }] }],
    archived: [{ name: HOSTILE, date: HOSTILE }],
  })];
  assert.ok(!tags(nodes).some((tag) => !['article', 'p', 'a', 'span', 'section', 'h2', 'progress', 'details', 'summary', 'ul', 'li', 'time', '#text'].includes(tag)));
  assert.ok(texts(nodes).filter((t) => t.includes(HOSTILE)).length >= 6);
});

test('the ticket page has no control that edits a Bead', () => {
  const found = [];
  for (const node of [...ticketNodes(ticket), card(ticket)]) walk(node, (n) => found.push(n.tag));
  for (const control of ['button', 'input', 'select', 'textarea', 'form']) assert.ok(!found.includes(control), control);
});
