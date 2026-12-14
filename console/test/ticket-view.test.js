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
    this.handlers = {};
  }

  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener(type, handler) { this.listeners.push(type); this.handlers[type] = handler; }
  appendChild(child) { this.children.push(child); return child; }
  append(...nodes) { this.children.push(...nodes); }
  get firstChild() { return this.children[0] ?? null; }
}
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => new FakeNode('#text', text),
};

const { ticketNodes, stageSection } = await import('../web/views/ticket.js');
const { card, columnsNodes } = await import('../web/views/board.js');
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

test('the desktop Board offers a visible horizontal-scroll instruction', () => {
  const [, hint, grid] = columnsNodes([], () => {});
  assert.equal(hint.attrs.class, 'board-scroll-hint');
  assert.match(texts([hint]).join(''), /Scroll horizontally to see all columns/);
  assert.equal(grid.attrs.class, 'board-columns');
});

test('the ticket page has no control that edits a Bead', () => {
  const found = [];
  for (const node of [...ticketNodes(ticket), card(ticket)]) walk(node, (n) => found.push(n.tag));
  for (const control of ['button', 'input', 'select', 'textarea', 'form']) assert.ok(!found.includes(control), control);
});

test('Ticket section navigation scrolls to and focuses each existing section', () => {
  const nodes = ticketNodes(unplanned('feature', { description: 'Long description' }));
  const all = [];
  for (const node of nodes) walk(node, (n) => all.push(n));
  const nav = all.find((node) => node.tag === 'nav' && node.attrs['aria-label'] === 'Ticket sections');
  assert.ok(nav, 'the section links have a navigation landmark');
  const links = all.filter((node) => node.tag === 'a' && node.attrs.href?.startsWith('#ticket-'));
  assert.ok(links.length >= 8, 'links cover the long Ticket sections');
  const labels = links.map((link) => texts([link]).join(''));
  assert.deepEqual(labels, ['Where this stands', 'Fields', 'Description', 'Notes', 'Dependencies', 'Dependents', 'Parent', 'Children',
    'Plan', 'Release and progress', 'Results']);
  assert.equal(new Set(links.map((link) => link.attrs.href)).size, links.length, 'each section has one distinct destination');
  for (const link of links) {
    const target = all.find((node) => node.tag === 'details' && node.attrs.id === link.attrs.href.slice(1));
    assert.ok(target, `${link.attrs.href} targets a section disclosure`);
    assert.equal(target.attrs.tabindex, '-1', 'the target can receive focus');
    assert.equal(target.children[0].tag, 'summary', 'its heading uses a native disclosure control');
    assert.equal(target.children[0].children[0].tag, 'h2', 'the section heading remains semantic');
    assert.equal(target.open, true, 'sections start expanded');
    let prevented = false;
    let scrolled = false;
    let focused = false;
    target.scrollIntoView = ({ block }) => { scrolled = block === 'start'; };
    target.focus = ({ preventScroll }) => { focused = preventScroll === true; };
    document.getElementById = (id) => id === target.attrs.id ? target : null;
    link.handlers.click({ preventDefault() { prevented = true; } });
    assert.ok(prevented && scrolled && focused, 'the link scrolls to and focuses its section without changing the route');
    const before = texts([target]).join('');
    target.open = false;
    assert.equal(target.open, false, 'native expanded state changes when collapsed');
    target.open = true;
    assert.equal(target.open, true, 'native expanded state changes when reopened');
    assert.equal(texts([target]).join(''), before, 'collapsing does not discard section content');
  }
});

test('Ticket section navigation omits sections that are not rendered', () => {
  const nodes = ticketNodes({ ...unplanned('task'), kind: 'execution', stage: 'in-work' });
  const all = [];
  for (const node of nodes) walk(node, (n) => all.push(n));
  const links = all.filter((node) => node.tag === 'a' && node.attrs.href?.startsWith('#ticket-'));
  const targets = new Set(all.filter((node) => node.tag === 'details').map((node) => `#${node.attrs.id}`));
  assert.ok(links.length > 0);
  assert.ok(links.every((link) => targets.has(link.attrs.href)), 'every link names a heading that is present');
  assert.ok(!links.some((link) => texts([link]).join('') === 'Where this stands'), 'execution Beads omit the human-ticket stage');
});

// A routine ticket (a bug, a chore, a task such as preparing a release) is worked without an
// OpenSpec change. With no change linked and no planner, its plan, release and results sections
// say no change is needed instead of reading as an unplanned ticket, and "Hand to planner" is a
// secondary action. A feature, or a routine ticket a planner has already worked on, keeps the
// texts that wait for a change.
const unplanned = (type, extra = {}, plan = {}) => ({
  ...ticket, title: 'Prepare a release', type, stage: 'none', labels: [], description: '', notes: '', parent_ticket: null,
  dependencies: [], plan: { change: null, on_develop: false, plan_commit: null, tasks: [], planners: [], release: null, ...plan },
  progress: { beads: [] }, review: { rounds: [] }, results: { beads: [] }, ...extra,
});
const sectionText = (nodes, marker) => {
  const section = nodes.find((node) => marker in node.attrs);
  assert.ok(section, `the ${marker} section is shown`);
  return texts([section]).join('');
};
const buttonsOf = (nodes) => {
  const found = [];
  for (const node of nodes) walk(node, (n) => n.tag === 'button' && found.push(n));
  return found;
};
const WAITING = ['No change is linked yet', 'Nothing to release until a change is linked', 'No results until a change is linked',
  'No planner has worked on this ticket yet'];

test('a routine ticket with no change says it needs none and offers the planner only as a secondary action', () => {
  for (const type of ['bug', 'chore', 'task']) {
    const nodes = ticketNodes(unplanned(type), { onHandToPlanner: () => {} });
    const all = texts(nodes).join('');
    for (const waiting of WAITING) assert.ok(!all.includes(waiting), `${type}: no "${waiting}"`);
    assert.match(sectionText(nodes, 'data-plan'), /No change needed for a routine ticket/, type);
    assert.match(sectionText(nodes, 'data-release'), /No change needed, so there is nothing to release/, type);
    assert.match(sectionText(nodes, 'data-results'), /No change needed, so there are no Lead results/, type);
    const hands = buttonsOf(nodes);
    assert.equal(hands.length, 1, type);
    assert.equal(hands[0].attrs['data-action'], 'ticket.plan', type);
    assert.match(hands[0].attrs.class, /\bds-btn-secondary\b/, type);
    assert.deepEqual(hands[0].listeners, ['click'], type);
  }
  // Closed, it still needs no change and offers nothing.
  const closed = ticketNodes(unplanned('bug', { status: 'closed', stage: 'done' }));
  assert.match(sectionText(closed, 'data-plan'), /No change needed for a routine ticket/);
  assert.equal(buttonsOf(closed).length, 0);
});

test('a feature ticket, or a routine one a planner worked on, still waits for a change', () => {
  for (const type of ['feature', 'epic', null]) {
    const nodes = ticketNodes(unplanned(type), { onHandToPlanner: () => {} });
    const all = texts(nodes).join('');
    for (const waiting of WAITING) assert.ok(all.includes(waiting), `${type}: "${waiting}"`);
    assert.ok(!all.includes('No change needed'), String(type));
    assert.match(buttonsOf(nodes)[0].attrs.class, /\bds-btn-primary\b/, String(type));
  }
  const planner = { name: 'sf-planning-ticket-spec-ab12-tmux', role: 'planning', status: 'stopped', lifecycle_state: 'stopped',
    started_at: '2026-12-11T09:00:00Z', ended_at: '2026-12-11T10:00:00Z' };
  const handed = ticketNodes(unplanned('bug', { stage: 'planner-ended' }, { planners: [planner] }), { onHandToPlanner: () => {} });
  assert.match(sectionText(handed, 'data-plan'), /No change is linked yet/);
  assert.match(sectionText(handed, 'data-plan'), /sf-planning-ticket-spec-ab12-tmux/);
  assert.ok(!texts(handed).join('').includes('No change needed'));
  assert.match(buttonsOf(handed)[0].attrs.class, /\bds-btn-primary\b/);
});

// TASK-WDT-001: the linked ticket's plan counts tasks from the same resolver as the Roadmap.
test('A linked ticket shows closed tasks of the total with the unresolved ones and why', () => {
  const unresolved = { id: 'TASK-P-002', done: false, text: 'Foreign', bead_id: null, bead_status: null, mirror: 'unknown', unresolved: 'foreign',
    unresolved_text: 'Only a Bead of another change carries this task id.', candidates: ['SPEC-x9'] };
  const exact = { id: 'TASK-P-001', done: true, text: 'Exact', bead_id: 'SPEC-p1', bead_status: 'closed', mirror: 'matches', unresolved: null, candidates: [] };
  const linked = unplanned('feature', { stage: 'in-work' }, { change: 'partial', on_develop: true, tasks: [exact, unresolved],
    tasks_done: 1, tasks_total: 2, tasks_unresolved: 1, tasks_reopened: 0, tasks_mirror_pending: 0 });
  const text = sectionText(ticketNodes(linked), 'data-plan');
  assert.match(text, /1 of 2 tasks closed · 1 unresolved\./);
  assert.match(text, /Only a Bead of another change carries this task id\. Inspect: SPEC-x9/);
  assert.match(text, /Pull request, CI, owner acceptance and archive are separate facts/);
});

test('A linked ticket from an older answer shows its tasks without counters', () => {
  const linked = unplanned('feature', { stage: 'in-work' }, { change: 'partial', on_develop: true,
    tasks: [{ id: 'TASK-P-001', done: true, text: 'Exact', bead_id: 'SPEC-p1', bead_status: 'closed' }] });
  const text = sectionText(ticketNodes(linked), 'data-plan');
  assert.doesNotMatch(text, /tasks closed/);
  assert.match(text, /TASK-P-001/);
});

// TASK-NCW-004: the stage section says where the ticket stands, which step applies and why a
// transition is not offered; it holds no control, so an action keeps its one place.
const stageText = (node) => texts([node]).join('');
const attrsOf = (node) => {
  const found = [];
  walk(node, (n) => found.push(n.attrs));
  return found;
};

test('a planned feature shows its timeline, one next step and the transitions it cannot make', () => {
  const planned = unplanned('feature', { stage: 'plan-review', plan: { change: 'a-change', on_develop: true, tasks: [], planners: [], release: null } });
  const section = stageSection(planned);
  const shown = stageText(section);
  assert.match(shown, /Plan ready for approval/);
  for (const step of ['Request: done', 'Plan: done', 'Approve plan: now', 'Development: to come', 'Accept result: to come', 'Done: to come']) {
    assert.ok(shown.includes(step), step);
  }
  assert.equal(attrsOf(section).filter((a) => a['aria-current'] === 'step').length, 1, 'one current step');
  assert.match(shown, /Next step: Release plan \(in the Release and progress section below\)/);
  assert.match(shown, /Only a release starts the Leads/);
  assert.match(shown, /Hand to planner: A plan exists/);
  assert.match(shown, /Accept: Nothing to accept until the work reaches review/);
  assert.equal(buttonsOf([section]).length, 0, 'the section holds no control: the buttons stay in their sections');
});

test('a routine ticket shows which steps do not apply and offers no primary step', () => {
  const nodes = ticketNodes(unplanned('chore'), { onHandToPlanner: () => {} });
  const section = nodes.find((node) => 'data-stage' in node.attrs);
  const shown = stageText(section);
  assert.match(shown, /Worked directly/);
  assert.match(shown, /Routine ticket/);
  for (const step of ['Plan: not needed', 'Approve plan: not needed', 'Development: not needed', 'Accept result: not needed']) {
    assert.ok(shown.includes(step), step);
  }
  assert.match(shown, /Next step: none/);
  assert.match(shown, /Nothing to approve/);
  assert.match(shown, /Release plan: A routine ticket has no plan to release/);
  assert.equal(buttonsOf(nodes).length, 1, 'still exactly one control: "Hand to planner", secondary');
});

test('the stage section is left out for an execution Bead and a closed ticket has nothing next', () => {
  assert.equal(stageSection({ ...unplanned('task'), kind: 'execution' }), null);
  const closed = stageText(stageSection(unplanned('feature', { status: 'closed', stage: 'done' })));
  assert.match(closed, /Next step: none/);
  assert.match(closed, /the ticket is closed/);
  assert.match(closed, /Done: now/);
});
