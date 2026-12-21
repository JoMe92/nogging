// TASK-BRD-001: the action frame's per-action body rules, the grant's `params`, the
// `ticket.create` handler and its audit lines, and the "New ticket" form's model. Small (pure):
// the nogg client is a fake that records its argument vector and reads the grant it is given.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { grantsDir, writeGrant } from '../server/grants.js';
import { BODY_RULES, createActions, parseActionBody, stateAudit } from '../server/actions.js';
import { createHandler, createMessage } from '../server/actions/create.js';
import { runAction } from '../web/actions.js';
import {
  DESCRIPTION_MAX_BYTES, createFields, createKeys, createProgress, createdTicket, formFacts,
} from '../web/ticket-create.js';

const NOW = Date.parse('2026-12-11T09:30:00Z');
const KEY = '11111111-2222-4333-8444-555555555555';
const cleanups = [];
after(() => {
  for (const fn of cleanups) fn();
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'nogg-create-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const body = (doc) => Buffer.from(JSON.stringify(doc));
const create = (extra = {}) => ({ title: 'Dark mode for the Board', type: 'feature', priority: 1, idempotency_key: KEY, ...extra });

/** A fake nogg client: records each call and the grant file as nogg would read it. */
function fakeNogg(stateDir, answer = { outcome: 'created', ticket: 'SPEC-new1', note: 'done' }) {
  const calls = [];
  return {
    calls,
    ticket: async (verb, args) => {
      const grant = args[args.indexOf('--grant') + 1];
      calls.push({ verb, args, grant: JSON.parse(readFileSync(join(grantsDir(stateDir), `${grant}.json`), 'utf8')) });
      return answer;
    },
  };
}

test('A body key of another action is refused', () => {
  const refused = parseActionBody(body(create({ plan_commit: 'abc1234' })), 'ticket.create');
  assert.deepEqual([refused.ok, refused.status, refused.code], [false, 400, 'bad_request']);
  assert.equal(parseActionBody(body(create({ ticket: 'SPEC-ab12' })), 'ticket.create').ok, false, 'a create names no ticket');
  assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, title: 'x' }), 'ticket.plan').ok, false);
  assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, title: 'x' }), 'ticket.release').ok, false);
});

test('ticket.plan and ticket.release keep their rules exactly', () => {
  assert.deepEqual(Object.keys(BODY_RULES).sort(),
    ['orchestrator.model', 'session.intervene', 'session.start', 'session.stop', 'ticket.accept', 'ticket.answer', 'ticket.automation', 'ticket.create', 'ticket.move', 'ticket.order', 'ticket.plan', 'ticket.queue', 'ticket.reject', 'ticket.release', 'ticket.rework',
      'ticket.roadmap', 'ticket.settings']);
  assert.deepEqual(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, plan_commit: 'abc1234' }), 'ticket.release'),
    { ok: true, ticket: 'SPEC-ab12', key: KEY, planCommit: 'abc1234', params: {} });
  assert.equal(parseActionBody(body({ idempotency_key: KEY }), 'ticket.plan').ok, false, 'plan needs its ticket');
});

test('an action not in the table is unknown', () => {
  for (const name of ['session.send', 'ticket.link', 'ticket.constructor', 'ticket.erase']) {
    const refused = parseActionBody(body(create()), name);
    assert.deepEqual([refused.ok, refused.status, refused.code], [false, 404, 'unknown_action'], name);
  }
});

test('a create takes its fields within their limits and uses the per-ticket key new', () => {
  assert.deepEqual(parseActionBody(body(create({ description: 'Both themes.' })), 'ticket.create'), {
    ok: true, ticket: 'new', key: KEY, planCommit: null,
    params: { title: 'Dark mode for the Board', description: 'Both themes.', type: 'feature', priority: 1 },
  });
  assert.deepEqual(parseActionBody(body({ title: 'Only a title', idempotency_key: KEY }), 'ticket.create').params, { title: 'Only a title' });
  assert.equal(parseActionBody(body(create({ title: '🎉'.repeat(200) })), 'ticket.create').ok, true, 'an emoji is one character');
  for (const extra of [{ title: undefined }, { title: '   ' }, { title: 'x'.repeat(201) }, { title: 7 },
    { description: 'é'.repeat(4097) }, { type: 'story' }, { priority: 5 }, { priority: '1' }, { priority: 1.5 },
    { labels: ['openspec:change:x'] }, { idempotency_key: 'x' }, { title: 'safe\u202ename' }, { title: 'zero\u200bwidth' },
    { description: 'isolate\u2066here' }, { description: '\ufeffbom' }]) {
    assert.equal(parseActionBody(body(create(extra)), 'ticket.create').ok, false, JSON.stringify(extra));
  }
});

test('a create grant holds its fields and no ticket, and at most 32 KiB', () => {
  const stateDir = tempDir();
  const id = writeGrant(stateDir, { action: 'ticket.create', ticket: null, params: { title: 'T', key: KEY },
    actionId: 'a', sessionHash: 'h' }, { now: () => NOW });
  const doc = JSON.parse(readFileSync(join(grantsDir(stateDir), `${id}.json`), 'utf8'));
  assert.deepEqual([doc.ticket, doc.params], [null, { title: 'T', key: KEY }]);
  assert.throws(() => writeGrant(stateDir, { action: 'ticket.create', ticket: null,
    params: { description: 'x'.repeat(32 * 1024) }, actionId: 'a', sessionHash: 'h' }), /32 KiB/);
  assert.equal(readdirSync(grantsDir(stateDir)).length, 1, 'an oversized grant is never written');
});

test('the create handler sends no text on the command line', async () => {
  const stateDir = tempDir();
  const nogg = fakeNogg(stateDir);
  const params = { title: '--help $(touch /tmp/x)', description: 'Line one.\n', type: 'bug', priority: 0 };
  const outcome = await createHandler({ nogg, stateDir, now: () => NOW })({ params, key: KEY, actionId: 'a1', sessionHash: 'h1' });
  assert.equal(nogg.calls.length, 1);
  const [{ verb, args, grant }] = nogg.calls;
  assert.equal(verb, 'create');
  assert.deepEqual(args.slice(0, -1), ['--grant']);
  assert.equal(grant.action, 'ticket.create');
  assert.equal(grant.ticket, null);
  assert.deepEqual(grant.params, { ...params, key: KEY });
  assert.deepEqual([outcome.state, outcome.created, outcome.message], ['done', 'SPEC-new1', 'created SPEC-new1']);
  assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is removed after the call');
  assert.equal(createMessage({ outcome: 'existing', ticket: 'SPEC-old1' }),
    'SPEC-old1 was already created by this request; nothing new was made');
});

test('A create is audited without its text', async () => {
  const stateDir = tempDir();
  const nogg = fakeNogg(stateDir);
  const runner = createActions({
    handlers: new Map([['ticket.create', createHandler({ nogg, stateDir, now: () => NOW })]]),
    audit: stateAudit(stateDir, { now: () => NOW }),
    now: () => NOW,
  });
  const request = parseActionBody(body(create({ title: 'Secret plan title', description: 'Private details here' })), 'ticket.create');
  const started = runner.submit({ name: 'ticket.create', ticket: request.ticket, key: request.key, params: request.params, sessionHash: 'h1' });
  assert.equal(started.status, 202);
  assert.equal(runner.submit({ name: 'ticket.create', ticket: 'new', key: '11111111-2222-4333-8444-666666666666',
    params: { title: 'x' }, sessionHash: 'h1' }).error.code, 'ticket_busy', 'one create at a time');
  await runner.settled(started.action.id);
  const text = readFileSync(join(stateDir, 'audit.jsonl'), 'utf8');
  const lines = text.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((l) => [l.act, l.ticket, l.action]),
    [['action-start', 'new', 'ticket.create'], ['action-result', 'SPEC-new1', 'ticket.create']]);
  for (const forbidden of ['Secret plan title', 'Private details here', 'Secret', 'Private']) {
    assert.ok(!text.includes(forbidden), `the audit holds ${forbidden}`);
  }
  assert.equal(runner.get(started.action.id).result.ticket, 'SPEC-new1');
});

test('the browser sends a create without asking and with its fields', async () => {
  const posted = [];
  const deps = {
    fetch: async (url, init) => {
      if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
      posted.push([url, JSON.parse(init.body)]);
      return { status: 202, json: async () => ({ action: { id: 'a', state: 'done', result: { ticket: 'SPEC-new1' } } }) };
    },
    confirm: () => assert.fail('a create asks nothing'),
    randomUUID: () => KEY.toUpperCase(),
    wait: async () => {},
  };
  const ended = await runAction({ name: 'ticket.create', fields: { title: 'T', type: 'task', priority: 2 }, confirm: false }, deps);
  assert.deepEqual(posted, [['/api/v1/actions/ticket.create', { title: 'T', type: 'task', priority: 2, idempotency_key: KEY }]]);
  assert.equal(createdTicket(ended), 'SPEC-new1');
});

test('the create form counts what it sends and holds it within the limits', () => {
  const empty = formFacts({});
  assert.equal(empty.ready, false);
  assert.equal(empty.titleCount, '0 / 200 Zeichen');
  assert.deepEqual([formFacts({ title: '🎉'.repeat(200) }).ready, formFacts({ title: '🎉'.repeat(200) }).titleCount], [true, '200 / 200 Zeichen']);
  const fine = formFacts({ title: '  Dark mode  ', description: 'é\n\tok', type: 'feature', priority: 1 });
  assert.deepEqual([fine.ready, fine.titleCount, fine.descriptionCount], [true, '9 / 200 Zeichen', `6 / ${DESCRIPTION_MAX_BYTES} Bytes`]);
  for (const [values, field] of [[{ title: 'a\nb' }, 'title'], [{ title: 'x'.repeat(201) }, 'title'],
    [{ title: 't', description: 'é'.repeat(4097) }, 'description'], [{ title: 't', description: 'bell\u0007' }, 'description'],
    [{ title: 't\u202e' }, 'title'], [{ title: 't', description: 'a\u200bb' }, 'description'],
    [{ title: 't', type: 'story' }, 'type'], [{ title: 't', priority: 7 }, 'priority']]) {
    const facts = formFacts(values);
    assert.equal(facts.ready, false, JSON.stringify(values));
    assert.ok(facts.problems[field], `${field}: ${JSON.stringify(values)}`);
  }
  assert.deepEqual(createFields({ title: ' T ', description: '  ', type: 'bug', priority: '3' }), { title: 'T', type: 'bug', priority: 3 });
  assert.equal(createProgress({ state: 'refused', code: 'bad_field', message: 'a title is one line' }), 'Kein Ticket angelegt: Nogging hat es abgelehnt.');
  assert.equal(createdTicket({ state: 'refused', result: { ticket: 'SPEC-x' } }), '');
});

test('a retried create keeps its key until the fields change or it succeeds', () => {
  let n = 0;
  const keys = createKeys(() => `AAAAAAAA-0000-4000-8000-00000000000${(n += 1)}`);
  const first = keys.keyFor({ title: 'T' });
  assert.equal(keys.keyFor({ title: 'T' }), first, 'a retry of the same fields sends the same key');
  const changed = keys.keyFor({ title: 'T2' });
  assert.notEqual(changed, first);
  keys.done();
  assert.notEqual(keys.keyFor({ title: 'T2' }), changed, 'after a success the next create is a new act');
  assert.equal(first, first.toLowerCase());
});

test('a key whose action failed can start it again; a refused or done one cannot', async () => {
  const outcomes = [{ state: 'failed', code: 'timeout' }, { state: 'done', code: 'ok' }];
  const calls = [];
  const runner = createActions({
    handlers: new Map([['ticket.create', async () => { calls.push(1); return outcomes.shift(); }]]),
    audit: { start() {}, result() {} },
    now: () => NOW,
  });
  const request = { name: 'ticket.create', ticket: 'new', key: KEY, params: { title: 'T' }, sessionHash: 'h1' };
  const failed = runner.submit(request);
  await runner.settled(failed.action.id);
  const retried = runner.submit(request);
  assert.notEqual(retried.action.id, failed.action.id, 'the failed action does not hold its key');
  await runner.settled(retried.action.id);
  assert.equal(runner.submit(request).action.id, retried.action.id, 'a done action keeps its key');
  assert.equal(calls.length, 2);
});

test('the ticket choice opens the existing create form and nothing is created before its confirmation', async () => {
  const { findAll, textOf, FakeNode } = await import('./helpers/fake-dom.js');
  const { getView } = await import('../web/router.js');
  await import('../web/views/planner.js');
  const { newTicketForm } = await import('../web/views/board.js');
  const { takeForTicket } = await import('../web/new-idea.js');
  const calls = [];
  const store = new Map();
  const old = { window: globalThis.window, fetch: globalThis.fetch, crypto: globalThis.crypto };
  const fetchStub = async (path, init = {}) => {
    calls.push({ path, method: init.method ?? 'GET', body: init.body ?? null });
    if (path === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
    if (path === '/api/v1/planner/owner') return { status: 200, json: async () => ({ enrolled: false }) };
    return { status: 202, json: async () => ({ action: { id: 'a1', state: 'done', message: 'created', result: { ticket: 'SPEC-new1' } } }) };
  };
  globalThis.window = { location: { hash: '#/planner' }, fetch: fetchStub, crypto: { randomUUID: () => 'u' },
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) } };
  globalThis.fetch = fetchStub;
  try {
    const page = new FakeNode('main');
    getView('planner').render(page, { archived: '0' });
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
    const field = findAll(page, (n) => n.tag === 'textarea' && n.getAttribute('name') === 'idea')[0];
    field.value = 'CSV-Export für Tickets\nAlle Spalten, UTF-8.';
    for (const listener of field.listeners.input) listener({ target: field });
    findAll(page, (n) => n.tag === 'button').find((n) => textOf(n) === 'Direkt als Ticket anlegen').listeners.click[0]();
    assert.equal(globalThis.window.location.hash, '#/board', 'the Board and its New ticket form open');
    assert.deepEqual(calls.filter((c) => c.method === 'POST'), [], 'choosing the ticket path creates nothing');

    // The Board takes the idea once and opens its unchanged form filled in.
    const handed = takeForTicket(globalThis.window.sessionStorage);
    assert.deepEqual(handed, { title: 'CSV-Export für Tickets', description: 'CSV-Export für Tickets\nAlle Spalten, UTF-8.' });
    assert.equal(takeForTicket(globalThis.window.sessionStorage), null, 'read once');
    const creator = newTicketForm({ isClosed: () => false, onCreated: () => {} });
    creator.prefill(handed);
    assert.equal(creator.form.hidden, false);
    const named = (name) => findAll(creator.form, (n) => n.getAttribute('name') === name)[0];
    assert.equal(named('title').value, 'CSV-Export für Tickets');
    assert.equal(named('description').value, 'CSV-Export für Tickets\nAlle Spalten, UTF-8.');
    assert.equal(calls.filter((c) => c.method === 'POST').length, 0, 'nothing is created before Create');
    const [type, priority] = findAll(creator.form, (n) => n.tag === 'select');
    Object.assign(type, { value: 'task' });
    Object.assign(priority, { value: '2' }); // the fake DOM holds no select state
    for (const listener of creator.form.listeners.submit) await listener({ preventDefault() {} });
    const sent = calls.filter((c) => c.method === 'POST' && c.path.includes('/actions'));
    assert.equal(sent.length >= 1, true, 'Create sends the existing ticket.create action');
    assert.match(sent[0].path, /ticket\.create/);
    assert.match(sent[0].body, /"title":"CSV-Export für Tickets"/);
  } finally {
    globalThis.window = old.window;
    globalThis.fetch = old.fetch;
    getView('planner').leave();
  }
});

// TASK-CST-003 pins the request it reuses: the Board form's `ticket.create` body (createFields with a
// createKeys key) passes the server's allow-list, and one key holds while the fields are unchanged.
test('TASK-CST-003 pin: the ticket.create body built by createFields and createKeys passes parseActionBody', () => {
  let n = 0;
  const keys = createKeys(() => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`);
  const fields = createFields({ title: 'Login bricht ab', description: 'Login bricht ab\nzweiter Versuch', type: 'bug', priority: 0 });
  assert.deepEqual(fields, { title: 'Login bricht ab', type: 'bug', priority: 0, description: 'Login bricht ab\nzweiter Versuch' });
  const key = keys.keyFor(fields);
  assert.equal(keys.keyFor({ ...fields }), key, 'unchanged fields keep the key');
  const parsed = parseActionBody(JSON.stringify({ ...fields, idempotency_key: key }), 'ticket.create');
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  assert.equal(parseActionBody(JSON.stringify({ ...fields, idempotency_key: key, start: true }), 'ticket.create').ok, false,
    'an extra field is refused');
});

// TASK-CS2-007: the type choice names the types in German and posts the same values.
test('TASK-CS2-007: the new-ticket type options are German with unchanged values', async () => {
  const { findAll: all, textOf: text } = await import('./helpers/fake-dom.js');
  const { newTicketForm: form } = await import('../web/views/board.js');
  const creator = form({ isClosed: () => false, onCreated: () => {} });
  const type = all(creator.form, (n) => n.tag === 'select' && n.getAttribute('name') === 'type')[0];
  const options = all(type, (n) => n.tag === 'option').map((o) => [o.getAttribute('value'), text(o)]);
  assert.deepEqual(options, [['feature', 'Funktion'], ['bug', 'Fehler'], ['task', 'Aufgabe'], ['chore', 'Aufräumarbeit'], ['epic', 'Epic']]);
  assert.deepEqual(createFields({ title: 'T', type: 'chore', priority: 2 }), { title: 'T', type: 'chore', priority: 2 });
});
