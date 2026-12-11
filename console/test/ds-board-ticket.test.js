// TASK-CSP-007 (small, pure): the Board and the ticket page build their controls and fields from
// the shared components, so a running act says so and a refused value is explained in its field.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';

const { cardControlsNode, columnsNodes, newTicketForm, card } = await import('../web/views/board.js');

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

test('A busy control says so on a running ticket action', () => {
  const idle = cardControlsNode(ticket, [ticket], () => {}, undefined);
  const idleButtons = findAll(idle, (n) => n.tag === 'button');
  assert.ok(idleButtons.length > 0);
  for (const node of idleButtons) {
    assert.ok(hasClass(node, 'ds-btn') && (hasClass(node, 'ds-btn-quiet') || hasClass(node, 'ds-btn-danger')) && !node.hasAttribute('disabled') && !node.hasAttribute('aria-busy'));
  }
  const running = cardControlsNode(ticket, [ticket], () => {}, 'next');
  const buttons = findAll(running, (n) => n.tag === 'button');
  const next = buttons.find((n) => n.getAttribute('aria-label')?.startsWith('Make next'));
  assert.equal(next.getAttribute('aria-busy'), 'true');
  assert.equal(textOf(next), 'Make next…', 'the label says what runs');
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
