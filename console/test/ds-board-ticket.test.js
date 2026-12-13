// TASK-CSP-007 (small, pure): the Board and the ticket page build their controls and fields from
// the shared components, so a running act says so and a refused value is explained in its field.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeNode, find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { getView } from '../web/router.js';

const { cardControlsNode, columnsNodes, newTicketForm, card, boardNotes, filterBar } = await import('../web/views/board.js');

const fire = (node, type, event = { preventDefault() {} }) => Promise.all((node.listeners[type] ?? []).map((listener) => listener(event)));
/** The fake DOM has no form state: give the form's controls the values a browser would hold. */
const prepare = (form) => {
  const [title, description] = [find(form, (n) => n.tag === 'input'), find(form, (n) => n.tag === 'textarea')];
  const [type, priority] = findAll(form, (n) => n.tag === 'select');
  Object.assign(title, { value: '' });
  Object.assign(description, { value: '' });
  Object.assign(type, { value: 'task' });
  Object.assign(priority, { value: '2' });
  return title;
};
const ticket = { id: 'SPEC-b1', kind: 'ticket', title: 'A ticket', status: 'open', stage: 'none', priority: 2, labels: [] };

test('A failed first Board read presents its diagnostic once with retry guidance', async () => {
  const realFetch = globalThis.fetch;
  globalThis.document.hidden = false;
  globalThis.fetch = async () => ({
    ok: false,
    status: 503,
    json: async () => ({ error: { message: 'The ticket source failed.' } }),
  });
  const container = new FakeNode('main');
  try {
    getView('board').render(container);
    await new Promise((resolve) => setImmediate(resolve));

    const text = textOf(container);
    assert.equal(text.match(/The ticket source failed\./g)?.length, 1);
    const status = find(container, (node) => hasClass(node, 'freshness'));
    assert.equal(textOf(status), '', 'the status line does not repeat the error');
    const state = find(container, (node) => hasClass(node, 'ds-state-error'));
    assert.ok(state, 'the first failed read uses the shared error state');
    assert.equal(state.getAttribute('role'), 'alert');
    assert.match(textOf(state), /The ticket source failed\./);
    assert.match(textOf(state), /tries again shortly/);
    assert.match(textOf(state), /nogg api tickets/);
  } finally {
    getView('board').leave();
    globalThis.fetch = realFetch;
  }
});

test('A successful response without Board data also presents one diagnostic', async () => {
  const realFetch = globalThis.fetch;
  globalThis.document.hidden = false;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ error: { message: 'The Board data is missing' } }),
  });
  const container = new FakeNode('main');
  try {
    getView('board').render(container);
    await new Promise((resolve) => setImmediate(resolve));

    const text = textOf(container);
    assert.equal(text.match(/The Board data is missing\./g)?.length, 1);
    assert.equal(textOf(find(container, (node) => hasClass(node, 'freshness'))), '');
    const state = find(container, (node) => hasClass(node, 'ds-state-error'));
    assert.equal(state.getAttribute('role'), 'alert');
    assert.match(textOf(state), /tries again shortly/);
    assert.match(textOf(state), /nogg api tickets/);
  } finally {
    getView('board').leave();
    globalThis.fetch = realFetch;
  }
});

test('A busy control says so on a running ticket action', () => {
  const idle = cardControlsNode(ticket, [ticket], () => {}, undefined);
  const idleButtons = findAll(idle, (n) => n.tag === 'button');
  assert.ok(idleButtons.length > 0);
  for (const node of idleButtons) {
    assert.ok(hasClass(node, 'ds-btn') && (hasClass(node, 'ds-btn-quiet') || hasClass(node, 'ds-btn-danger')) && !node.hasAttribute('disabled') && !node.hasAttribute('aria-busy'));
  }
  const running = cardControlsNode(ticket, [ticket], () => {}, 'next');
  const buttons = findAll(running, (n) => n.tag === 'button');
  const next = buttons.find((n) => n.getAttribute('aria-label')?.startsWith('Move to top'));
  assert.equal(next.getAttribute('aria-busy'), 'true');
  assert.equal(textOf(next), 'Move to top…', 'the label says what runs');
  for (const node of buttons) assert.ok(node.hasAttribute('disabled'), 'every control of the ticket waits');
  assert.ok(find(running, (n) => n.tag === 'select').hasAttribute('disabled'));
});

test('The Board tabs are the shared tabs and a card is a shared card', () => {
  const [strip] = columnsNodes([ticket], () => {});
  const nav = find(strip, (n) => n.tag === 'nav');
  assert.ok(hasClass(nav, 'ds-tabs'));
  const current = findAll(nav, (n) => n.getAttribute('aria-current') === 'page');
  assert.equal(current.length, 1);
  assert.match(textOf(current[0]), /^Open 1/);
  const article = card(ticket);
  assert.equal(article.tag, 'article');
  assert.ok(hasClass(article, 'ds-card') && hasClass(article, 'ticket-card'));
  assert.ok(findAll(article, (n) => hasClass(n, 'ds-chip')).length >= 1, 'its chips are the shared chip');
});

test('A busy control says so on the "New ticket" submit', async () => {
  const { form } = newTicketForm({ isClosed: () => false, onCreated: () => {} });
  const create = find(form, (n) => n.tag === 'button' && n.getAttribute('type') === 'submit');
  const title = prepare(form);
  title.value = 'A new ticket';
  await fire(title, 'input');
  const seen = [];
  const fetchStub = async (url) => {
    seen.push([create.getAttribute('aria-busy'), textOf(create)]);
    if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
    return { status: 202, json: async () => ({ action: { id: 'a1', state: 'done', message: 'created', result: { ticket: 'SPEC-new1' } } }) };
  };
  const real = globalThis.fetch;
  globalThis.fetch = fetchStub;
  try {
    await fire(form, 'submit');
  } finally {
    globalThis.fetch = real;
  }
  assert.ok(seen.length >= 2);
  for (const entry of seen) assert.deepEqual(entry, ['true', 'Creating…'], 'busy and labelled while the action runs');
  assert.equal(create.getAttribute('aria-busy'), null, 'and ready again once it ended');
  assert.equal(textOf(create), 'Create');
});

test('A field explains its problem on a refused new ticket', async () => {
  const { form } = newTicketForm({ isClosed: () => false, onCreated: () => {} });
  const title = prepare(form);
  await fire(title, 'input');
  const create = find(form, (n) => n.tag === 'button' && n.getAttribute('type') === 'submit');
  const problemOf = (id) => find(form, (n) => n.getAttribute('id') === `${id}-problem`);
  assert.equal(textOf(problemOf('new-ticket-title')), '', 'an untouched form stays quiet');
  title.value = 'x'.repeat(201);
  await fire(title, 'input');
  assert.equal(textOf(problemOf('new-ticket-title')), 'A title is at most 200 characters.');
  assert.equal(title.getAttribute('aria-invalid'), 'true');
  assert.match(title.getAttribute('aria-describedby'), /new-ticket-title-problem/);
  assert.equal(create.disabled, true, 'a refused form cannot be sent');
  assert.equal(textOf(find(form, (n) => n.getAttribute('id') === 'new-ticket-title-counter')), '201 / 200 characters');
  title.value = 'Short';
  await fire(title, 'input');
  assert.equal(textOf(problemOf('new-ticket-title')), '');
  assert.equal(title.getAttribute('aria-invalid'), null);
});

// TASK-NCW-004: a card names the owner's stage, marks a routine ticket and says where its next step is.
test('A card shows the owner stage, the routine mark and its next step', () => {
  const planned = { ...ticket, id: 'SPEC-p1', type: 'feature', stage: 'plan-review' };
  const routine = { ...ticket, id: 'SPEC-r1', type: 'bug', stage: 'none' };
  const done = { ...ticket, id: 'SPEC-d1', type: 'feature', status: 'closed', stage: 'done' };
  const chips = (node) => findAll(node, (n) => hasClass(n, 'ds-chip')).map(textOf);
  const next = (node) => textOf(find(node, (n) => hasClass(n, 'ticket-next')) ?? { children: [], tag: '#text', textContent: '' });
  assert.ok(chips(card(planned)).includes('Plan ready for approval'));
  assert.equal(next(card(planned)), 'Next: Release plan (on the ticket)');
  assert.ok(!chips(card(planned)).includes('Routine'));
  assert.ok(chips(card(routine)).includes('Worked directly') && chips(card(routine)).includes('Routine'));
  assert.equal(next(card(routine)), 'No plan needed');
  assert.equal(find(card(done), (n) => hasClass(n, 'ticket-next')), null, 'a closed ticket has no next step');
});

test('The notes say that moving starts nothing and that rank is not priority', () => {
  const text = textOf(boardNotes());
  assert.match(text, /never starts a planner or a Lead/);
  assert.match(text, /Order in a column is your rank/);
  assert.match(text, /Priority \(P0 to P4\) is the execution priority/);
  assert.match(text, /routine ticket .* no plan, release or review step/);
});

test('Technical tasks are a separate filter, hidden until the owner asks for them', () => {
  const task = { id: 'SPEC-x1', kind: 'execution', title: 'A technical task', status: 'open', priority: 2, labels: [], change: 'c' };
  const tickets = [ticket, task];
  const cardsOf = () => findAll(columnsNodes(tickets, () => {}), (n) => hasClass(n, 'ticket-card')).map((n) => textOf(find(n, (m) => hasClass(m, 'ticket-id'))));
  assert.deepEqual(cardsOf(), ['SPEC-b1'], 'requests only by default');
  const bar = filterBar(tickets, () => {});
  const kind = find(bar, (n) => n.tag === 'select' && n.getAttribute('name') === 'kind');
  assert.deepEqual(findAll(kind, (n) => n.tag === 'option').map(textOf),
    ['Hide technical tasks', 'Show with requests', 'Only technical tasks']);
  assert.ok(textOf(bar).includes('Technical tasks'), 'the filter is named for what it hides');
  try {
    kind.value = 'all';
    fire(kind, 'change');
    assert.deepEqual(cardsOf().sort(), ['SPEC-b1', 'SPEC-x1']);
    kind.value = 'execution';
    fire(kind, 'change');
    assert.deepEqual(cardsOf(), ['SPEC-x1']);
    const technical = findAll(columnsNodes(tickets, () => {}), (n) => hasClass(n, 'ticket-card'));
    assert.equal(findAll(technical, (n) => n.tag === 'button').length, 0, 'a technical task has no control');
  } finally {
    kind.value = 'ticket';
    fire(kind, 'change');
  }
  assert.deepEqual(cardsOf(), ['SPEC-b1']);
});

test('The picked column survives a repaint and Reopen stays on the Closed card', () => {
  const closed = { ...ticket, id: 'SPEC-c1', status: 'closed', stage: 'done' };
  const tickets = [ticket, closed];
  const current = (strip) => textOf(find(strip, (n) => n.getAttribute('aria-current') === 'page'));
  const [first] = columnsNodes(tickets, () => {});
  assert.match(current(first), /^Open 1/);
  const closedTab = findAll(first, (n) => n.tag === 'a').find((n) => /^Closed/.test(textOf(n)));
  let repainted = 0;
  const [again] = columnsNodes(tickets, () => { repainted += 1; });
  const tab = findAll(again, (n) => n.tag === 'a').find((n) => /^Closed/.test(textOf(n)));
  fire(tab, 'click');
  assert.equal(repainted, 1);
  assert.ok(closedTab);
  const [after, , grid] = columnsNodes(tickets, () => {});
  assert.match(current(after), /^Closed 1/, 'the picked column is shown again');
  const reopen = findAll(grid, (n) => n.tag === 'button').map(textOf);
  assert.deepEqual(reopen, [], 'a card without an act handler carries no control');
  const [, , withActs] = columnsNodes(tickets, () => {}, () => {});
  assert.ok(findAll(withActs, (n) => n.tag === 'button').some((n) => textOf(n) === 'Reopen'), 'Reopen is a button, so the keyboard reaches it');
  const [reset] = columnsNodes([ticket], () => {});
  const open = findAll(reset, (n) => n.tag === 'a').find((n) => /^Open/.test(textOf(n)));
  fire(open, 'click');
});
