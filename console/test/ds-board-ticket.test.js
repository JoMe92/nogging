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
    assert.match(textOf(state), /versucht es gleich erneut/);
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
    assert.match(textOf(state), /versucht es gleich erneut/);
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
  assert.equal(idle.getAttribute('role'), 'group');
  assert.equal(idle.getAttribute('aria-label'), 'Board-Steuerung für SPEC-b1');
  assert.ok(idleButtons.every((node) => hasClass(node, 'ds-btn')), 'card actions are shared buttons');
  assert.ok(idleButtons.some((node) => hasClass(node, 'ds-btn-secondary')), 'ordinary actions have a visible button surface');
  assert.ok(idleButtons.every((node) => hasClass(node, 'ds-btn-secondary') || hasClass(node, 'ds-btn-danger')),
    'only destructive actions use the danger treatment');
  for (const node of idleButtons) {
    assert.equal(node.getAttribute('type'), 'button', 'a card action cannot accidentally submit a surrounding form');
    assert.ok(node.getAttribute('aria-label')?.endsWith(': SPEC-b1'), 'each control has an accessible ticket-specific name');
  }
  assert.ok(find(idle, (n) => n.tag === 'select').getAttribute('aria-label') === 'Priorität von SPEC-b1');
  for (const node of idleButtons) {
    const waitsForReason = hasClass(node, 'ds-btn-danger');
    assert.equal(node.hasAttribute('disabled'), waitsForReason, 'only the drop waits for its reason');
    assert.ok(!node.hasAttribute('aria-busy'));
  }
  const running = cardControlsNode(ticket, [ticket], () => {}, 'next');
  const buttons = findAll(running, (n) => n.tag === 'button');
  const next = buttons.find((n) => n.getAttribute('aria-label')?.startsWith('Nach oben'));
  assert.equal(next.getAttribute('aria-busy'), 'true');
  assert.equal(textOf(next), 'Nach oben…', 'the label says what runs');
  for (const node of buttons) assert.ok(node.hasAttribute('disabled'), 'every control of the ticket waits');
  assert.ok(find(running, (n) => n.tag === 'select').hasAttribute('disabled'));
});

test('The Board tabs are the shared tabs and a card is a shared card', () => {
  const [strip] = columnsNodes([ticket], () => {});
  const nav = find(strip, (n) => n.tag === 'nav');
  assert.ok(hasClass(nav, 'ds-tabs'));
  const current = findAll(nav, (n) => n.getAttribute('aria-current') === 'page');
  assert.equal(current.length, 1);
  assert.match(textOf(current[0]), /^Offen 1/);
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
  for (const entry of seen) assert.deepEqual(entry, ['true', 'Wird erstellt …'], 'busy and labelled while the action runs');
  assert.equal(create.getAttribute('aria-busy'), null, 'and ready again once it ended');
  assert.equal(textOf(create), 'Erstellen');
});

test('A field explains its problem on a refused new ticket', async () => {
  const { form } = newTicketForm({ isClosed: () => false, onCreated: () => {} });
  const title = prepare(form);
  await fire(title, 'input');
  const create = find(form, (n) => n.tag === 'button' && n.getAttribute('type') === 'submit');
  const problemOf = (id) => find(form, (n) => n.getAttribute('id') === `${id}-problem`);
  assert.equal(textOf(problemOf('new-ticket-title')), 'Ein Titel fehlt.', 'the unavailable create is explained before input');
  title.value = 'x'.repeat(201);
  await fire(title, 'input');
  assert.equal(textOf(problemOf('new-ticket-title')), 'Ein Titel hat höchstens 200 Zeichen.');
  assert.equal(title.getAttribute('aria-invalid'), 'true');
  assert.match(title.getAttribute('aria-describedby'), /new-ticket-title-problem/);
  assert.equal(create.disabled, true, 'a refused form cannot be sent');
  assert.equal(textOf(find(form, (n) => n.getAttribute('id') === 'new-ticket-title-counter')), '201 / 200 Zeichen');
  title.value = 'Short';
  await fire(title, 'input');
  assert.equal(textOf(problemOf('new-ticket-title')), '');
  assert.equal(title.getAttribute('aria-invalid'), null);
});

test('Opening the ticket form explains the missing title and valid fields enable Create', async () => {
  const { toggle, form } = newTicketForm({ isClosed: () => false, onCreated: () => {} });
  const title = prepare(form);
  const create = find(form, (n) => n.tag === 'button' && n.getAttribute('type') === 'submit');
  const problem = () => textOf(find(form, (n) => n.getAttribute('id') === 'new-ticket-title-problem'));

  assert.ok(form.hasAttribute('hidden'));
  assert.equal(problem(), 'Ein Titel fehlt.');
  assert.ok(create.disabled);
  await fire(toggle, 'click');
  assert.equal(problem(), 'Ein Titel fehlt.', 'the open form explains why creation is unavailable');
  assert.equal(title.getAttribute('aria-invalid'), 'true');
  assert.ok(create.disabled);

  title.value = 'A valid title';
  await fire(title, 'input');
  assert.equal(problem(), '');
  assert.equal(title.getAttribute('aria-invalid'), null);
  assert.equal(create.disabled, false, 'valid ticket fields enable Create');
});

test('An invalid description explains the requirement and keeps Create disabled until corrected', async () => {
  const { toggle, form } = newTicketForm({ isClosed: () => false, onCreated: () => {} });
  const title = prepare(form);
  const description = find(form, (n) => n.tag === 'textarea');
  const create = find(form, (n) => n.tag === 'button' && n.getAttribute('type') === 'submit');
  const problem = find(form, (n) => n.getAttribute('id') === 'new-ticket-description-problem');
  title.value = 'A valid title';
  description.value = 'é'.repeat(4097);

  await fire(toggle, 'click');
  await fire(description, 'input');
  assert.equal(textOf(problem), 'Eine Beschreibung hat höchstens 8 KiB.');
  assert.equal(description.getAttribute('aria-invalid'), 'true');
  assert.ok(create.disabled);

  description.value = 'A valid description';
  await fire(description, 'input');
  assert.equal(textOf(problem), '');
  assert.equal(description.getAttribute('aria-invalid'), null);
  assert.equal(create.disabled, false);
});

// TASK-NCW-004: a card names the owner's stage, marks a routine ticket and says where its next step is.
test('A card shows the owner stage, the routine mark and its next step', () => {
  const planned = { ...ticket, id: 'SPEC-p1', type: 'feature', stage: 'plan-review' };
  const routine = { ...ticket, id: 'SPEC-r1', type: 'bug', stage: 'none' };
  const done = { ...ticket, id: 'SPEC-d1', type: 'feature', status: 'closed', stage: 'done' };
  const chips = (node) => findAll(node, (n) => hasClass(n, 'ds-chip')).map(textOf);
  const next = (node) => textOf(find(node, (n) => hasClass(n, 'ticket-next')) ?? { children: [], tag: '#text', textContent: '' });
  assert.ok(chips(card(planned)).includes('Plan zur Freigabe bereit'));
  assert.equal(next(card(planned)), 'Als Nächstes: Plan freigeben (im Ticket)');
  assert.ok(!chips(card(planned)).includes('Routine'));
  assert.ok(chips(card(routine)).includes('Direkt erledigt') && chips(card(routine)).includes('Einfache Aufgabe'));
  assert.equal(next(card(routine)), 'Kein Plan nötig');
  assert.equal(find(card(done), (n) => hasClass(n, 'ticket-next')), null, 'a closed ticket has no next step');
});

test('The notes say that moving starts nothing and that rank is not priority', () => {
  const text = textOf(boardNotes());
  assert.match(text, /Es startet weder eine Planung noch einen Lead/);
  assert.match(text, /Die Reihenfolge in einer Spalte ist deine Sortierung/);
  assert.match(text, /Die Priorität \(P0 bis P4\) ist die Ausführungspriorität/);
  assert.match(text, /einfache Aufgabe .* ohne Plan, Freigabe oder Prüfung/);
});

test('Technical tasks are a separate filter, hidden until the owner asks for them', () => {
  const task = { id: 'SPEC-x1', kind: 'execution', title: 'A technical task', status: 'open', priority: 2, labels: [], change: 'c' };
  const tickets = [ticket, task];
  const cardsOf = () => findAll(columnsNodes(tickets, () => {}), (n) => hasClass(n, 'ticket-card')).map((n) => textOf(find(n, (m) => hasClass(m, 'ticket-id'))));
  assert.deepEqual(cardsOf(), ['SPEC-b1'], 'requests only by default');
  const bar = filterBar(tickets, () => {});
  const kind = find(bar, (n) => n.tag === 'select' && n.getAttribute('name') === 'kind');
  assert.deepEqual(findAll(kind, (n) => n.tag === 'option').map(textOf),
    ['Technische Aufgaben ausblenden', 'Mit Anfragen anzeigen', 'Nur technische Aufgaben']);
  assert.ok(textOf(bar).includes('Technische Aufgaben'), 'the filter is named for what it hides');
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
  assert.match(current(first), /^Offen 1/);
  const closedTab = findAll(first, (n) => n.tag === 'a').find((n) => /^Geschlossen/.test(textOf(n)));
  let repainted = 0;
  const [again] = columnsNodes(tickets, () => { repainted += 1; });
  const tab = findAll(again, (n) => n.tag === 'a').find((n) => /^Geschlossen/.test(textOf(n)));
  fire(tab, 'click');
  assert.equal(repainted, 1);
  assert.ok(closedTab);
  const [after, , grid] = columnsNodes(tickets, () => {});
  assert.match(current(after), /^Geschlossen 1/, 'the picked column is shown again');
  const reopen = findAll(grid, (n) => n.tag === 'button').map(textOf);
  assert.deepEqual(reopen, [], 'a card without an act handler carries no control');
  const [, , withActs] = columnsNodes(tickets, () => {}, () => {});
  assert.ok(findAll(withActs, (n) => n.tag === 'button').some((n) => textOf(n) === 'Wieder öffnen'), 'Reopen is a button, so the keyboard reaches it');
  const [reset] = columnsNodes([ticket], () => {});
  const open = findAll(reset, (n) => n.tag === 'a').find((n) => /^Offen/.test(textOf(n)));
  fire(open, 'click');
});

test('Closing the new-ticket form returns keyboard focus to its toggle', async () => {
  const { toggle, form } = newTicketForm({ isClosed: () => false, onCreated: () => {} });
  const title = prepare(form);
  const focused = [];
  title.focus = () => focused.push('title');
  toggle.focus = () => focused.push('toggle');
  const cancel = findAll(form, (n) => n.tag === 'button').find((n) => n.getAttribute('type') !== 'submit');
  await fire(toggle, 'click');
  assert.deepEqual(focused, ['title'], 'opening focuses the title');
  await fire(cancel, 'click');
  assert.ok(form.hasAttribute('hidden'));
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(focused, ['title', 'toggle'], 'Cancel returns focus to the toggle');
  await fire(toggle, 'click');
  await fire(toggle, 'click');
  assert.deepEqual(focused, ['title', 'toggle', 'title', 'toggle'], 'closing by the toggle keeps focus there');
});

test('A dropped connection ends a create visibly, the button is usable again and a retry reuses the key', async () => {
  const { form } = newTicketForm({ isClosed: () => false, onCreated: () => {} });
  const create = find(form, (n) => n.tag === 'button' && n.getAttribute('type') === 'submit');
  const title = prepare(form);
  title.value = 'A new ticket';
  await fire(title, 'input');
  const keys = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
    keys.push(JSON.parse(init.body).idempotency_key);
    throw new TypeError('Failed to fetch');
  };
  try {
    await fire(form, 'submit');
    assert.equal(create.getAttribute('aria-busy'), null);
    assert.equal(create.disabled, false);
    assert.match(textOf(form), /Console war nicht erreichbar/);
    await fire(form, 'submit');
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1], 'the retry of the same form sends the same idempotency key');
});

test('A dropped connection on a card act leaves the card usable and says so', async () => {
  const realFetch = globalThis.fetch;
  globalThis.document.hidden = false;
  const data = { tickets: [ticket] };
  globalThis.fetch = async (url) => {
    if (url === '/api/v1/tickets') return { ok: true, status: 200, json: async () => ({ data, fetched_at: new Date().toISOString() }) };
    if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
    throw new TypeError('Failed to fetch');
  };
  const container = new FakeNode('main');
  try {
    getView('board').render(container);
    await new Promise((resolve) => setImmediate(resolve));
    const controls = () => findAll(container, (n) => n.tag === 'button' && (n.listeners.click ?? []).length && find(n, () => true)
      && findAll(container, (c) => hasClass(c, 'ticket-card')).some((c) => findAll(c, (x) => x === n).length));
    const first = controls().find((n) => !n.disabled);
    assert.ok(first, 'the card offers a control');
    await fire(first, 'click');
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.ok(controls().length > 0);
    for (const control of controls()) assert.ok(!control.disabled && control.getAttribute('aria-busy') !== 'true', 'no control stays busy');
    assert.match(textOf(container), /SPEC-b1: Die Console war nicht erreichbar/);
  } finally {
    getView('board').leave();
    globalThis.fetch = realFetch;
  }
});

// TASK-CAX-003: progress at a glance. The badges come from the roadmap, sessions and delivery
// reads, and a missing read drops only its own badge.
const { boardProgress } = await import('../web/board-progress.js');

test('badges come from the roadmap, sessions and delivery reads and a missing read drops only its badge', () => {
  const human = { ...ticket, id: 'SPEC-h1', change: 'alpha' };
  const beads = [{ id: 'SPEC-e1', kind: 'execution', change: 'alpha' }, { id: 'SPEC-e2', kind: 'execution', change: 'alpha' },
    { id: 'SPEC-x9', kind: 'execution', change: 'other' }];
  const tickets = [human, ...beads];
  const roadmap = { changes: [{ name: 'alpha', tasks_done: 2, tasks_total: 5, linked_tickets: ['SPEC-h1'] }] };
  const sessions = { groups: { execution: [{ name: 'lead-1', role: 'lead', active: true, bead_id: 'SPEC-e2' },
    { name: 'lead-x', role: 'lead', active: true, bead_id: 'SPEC-x9' }] } };
  const delivery = { sections: { pulls: { state: 'ok', items: [{ number: 1, bead: 'SPEC-e1', ci: 'passing' }, { number: 2, bead: 'SPEC-e2', ci: 'failing' }] } } };
  const all = boardProgress({ tickets, roadmap, sessions, delivery }).get('SPEC-h1');
  assert.deepEqual(all, { tasks: { done: 2, total: 5 }, leadRunning: true, ci: 'failing' });
  const text = textOf(card(human, { progress: all }));
  for (const word of ['2 von 5 Aufgaben', 'Lead läuft', 'CI fehlgeschlagen']) assert.ok(text.includes(word), word);
  // Each read missing in turn leaves only its own badge out.
  const noRoad = boardProgress({ tickets, sessions, delivery }).get('SPEC-h1');
  assert.deepEqual(noRoad, { ...all, tasks: null });
  assert.ok(!textOf(card(human, { progress: noRoad })).includes('Aufgaben'));
  const noSessions = boardProgress({ tickets, roadmap, delivery }).get('SPEC-h1');
  assert.deepEqual(noSessions, { ...all, leadRunning: null });
  assert.ok(!textOf(card(human, { progress: noSessions })).includes('Lead läuft'));
  const noPulls = boardProgress({ tickets, roadmap, sessions, delivery: { sections: { pulls: { state: 'unavailable' } } } }).get('SPEC-h1');
  assert.deepEqual(noPulls, { ...all, ci: null });
  assert.ok(!textOf(card(human, { progress: noPulls })).includes('CI'));
  // No progress at all: no badge row; an execution Bead gets no entry.
  assert.equal(find(card(human), (n) => n.getAttribute?.('data-progress') !== null && n.getAttribute?.('data-progress') !== undefined), null);
  assert.equal(boardProgress({ tickets, roadmap, sessions, delivery }).has('SPEC-e1'), false);
  // An idle change with no open pull request shows its tasks, no Lead mark and no CI badge.
  const idle = boardProgress({ tickets: [human], roadmap, sessions: { groups: {} }, delivery: { sections: { pulls: { state: 'ok', items: [] } } } })
    .get('SPEC-h1');
  assert.deepEqual(idle, { tasks: { done: 2, total: 5 }, leadRunning: false, ci: null });
});

// TASK-AIC-003: the Board applies an answer of its extra reads only when it is newer than the
// last one applied, so a slow older answer never brings back older facts.
test('extra reads that answer in reverse order show the newer facts, and a failed newer read keeps an older one out', async () => {
  const realFetch = globalThis.fetch;
  const realSetInterval = globalThis.setInterval;
  globalThis.document.hidden = false;
  const human = { ...ticket, id: 'SPEC-h1', change: 'alpha' };
  const roadmapOf = (done) => ({ changes: [{ name: 'alpha', tasks_done: done, tasks_total: 5, linked_tickets: ['SPEC-h1'] }] });
  const pending = [];
  let poll = 0;
  globalThis.fetch = async (url) => {
    if (url === '/api/v1/tickets') return { ok: true, status: 200, json: async () => ({ data: { tickets: [human] }, fetched_at: new Date().toISOString() }) };
    const round = poll;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    pending.push({ round, url, release });
    await gate;
    if (url === '/api/v1/roadmap') {
      if (round === 4) return { ok: false, status: 503, json: async () => ({ error: { message: 'down' } }) };
      return { ok: true, status: 200, json: async () => ({ data: roadmapOf(round) }) };
    }
    return { ok: true, status: 200, json: async () => ({ data: null }) };
  };
  let tick = null;
  globalThis.setInterval = (fn) => { tick = fn; return 0; };
  const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const releaseRound = async (round) => { pending.filter((p) => p.round === round).forEach((p) => p.release()); await settle(); };
  const container = new FakeNode('main');
  try {
    poll = 1;
    getView('board').render(container);
    await settle();
    poll = 2;
    tick();
    await settle();
    await releaseRound(2);
    assert.ok(textOf(container).includes('2 von 5 Aufgaben'), 'the newer answer is shown');
    await releaseRound(1);
    assert.ok(textOf(container).includes('2 von 5 Aufgaben'), 'the older answer arriving later is dropped');
    assert.ok(!textOf(container).includes('1 von 5 Aufgaben'));
    // A newer read whose roadmap fails is applied first; the older answer arriving later stays out.
    poll = 3;
    tick();
    await settle();
    poll = 4;
    tick();
    await settle();
    await releaseRound(4);
    assert.ok(!/\d von 5 Aufgaben/.test(textOf(container)), 'the failed newer read drops the badge');
    await releaseRound(3);
    assert.ok(!textOf(container).includes('3 von 5 Aufgaben'), 'a failed newer read does not bring back an older answer');
  } finally {
    getView('board').leave();
    globalThis.fetch = realFetch;
    globalThis.setInterval = realSetInterval;
  }
});

// ---- TASK-CFT-001: Arbeit › Aufgaben by stage (console-chat-first-stage-3 Decision 2) ----------

const { stageNodes, rowMenu, activeFilterCount, currentFilters } = await import('../web/views/board.js');
const { runControl } = await import('../web/ticket-board.js');
const NOW_MS = Date.parse('2026-12-19T12:00:00Z');
const stageFixture = [
  { id: 'SPEC-i1', kind: 'ticket', title: 'Idea ticket', status: 'open', stage: 'none', priority: 2, labels: [] },
  { id: 'SPEC-p1', kind: 'ticket', title: 'Planned', status: 'open', stage: 'plan-review', priority: 2, labels: [] },
  { id: 'SPEC-w1', kind: 'ticket', title: 'Waits for review', status: 'open', stage: 'review', priority: 1, labels: [] },
  { id: 'SPEC-r1', kind: 'ticket', title: 'Rejected', status: 'open', stage: 'rejected', priority: 2, labels: [] },
  { id: 'SPEC-l1', kind: 'ticket', title: 'Running', status: 'in_progress', stage: 'in-work', priority: 2, labels: [] },
  { id: 'SPEC-d1', kind: 'ticket', title: 'Done', status: 'closed', stage: 'done', priority: 2, labels: [], closed_at: '2026-12-18T12:00:00Z' },
  { id: 'SPEC-o1', kind: 'ticket', title: 'Old', status: 'closed', stage: 'done', priority: 2, labels: [], closed_at: '2026-11-01T12:00:00Z' },
];
const rowIds = (node) => findAll(node, (n) => hasClass(n, 'stage-row')).map((n) => n.getAttribute('data-id'));
const groupOf = (node, id) => find(node, (n) => hasClass(n, `stage-${id}`));

test('the stage list rows equal the pinned group plus the five stages, and a waiting ticket appears only pinned', () => {
  const drafts = [{ id: 'a'.repeat(32), title: 'Private idea' }, { id: 'b'.repeat(32), title: 'Old', archived: true }];
  const list = stageNodes(stageFixture, { drafts, enrolled: true, waitingBeads: ['SPEC-w1'], nowMs: NOW_MS });
  const groups = ['pinned', 'idea', 'planned', 'running', 'review', 'done'].map((id) => rowIds(groupOf(list, id)));
  assert.deepEqual(groups, [['SPEC-w1'], ['SPEC-i1', 'a'.repeat(32)], ['SPEC-p1'], ['SPEC-l1'], ['SPEC-r1'], ['SPEC-d1']]);
  assert.equal(rowIds(list).length, groups.reduce((n, g) => n + g.length, 0), 'the rows add up');
  assert.equal(rowIds(list).filter((id) => id === 'SPEC-w1').length, 1, 'the waiting ticket is not under Prüfen too');
  assert.match(textOf(groupOf(list, 'pinned')), /^Braucht dich/);
  assert.match(textOf(groupOf(list, 'done')), /^Fertig \(7 Tage\)/);
  assert.ok(findAll(groupOf(list, 'idea'), (n) => n.tag === 'a').some((a) => a.getAttribute('href') === '#/planner'), 'Idee links Alle Ideen');
  const other = stageNodes(stageFixture, { drafts, enrolled: false, waitingBeads: [], nowMs: NOW_MS });
  assert.deepEqual(rowIds(groupOf(other, 'idea')), ['SPEC-i1'], 'no drafts on a device that is not enrolled');
  assert.ok(findAll(groupOf(other, 'idea'), (n) => n.tag === 'a').some((a) => a.getAttribute('href') === '#/devices'), 'it links to enrol');
});

test('a stage lists all its rows with no mehr fold', () => {
  const many = Array.from({ length: 7 }, (_, i) => ({ ...stageFixture[1], id: `SPEC-m${i}`, title: `Plan ${i}` }));
  const list = stageNodes(many, { nowMs: NOW_MS });
  const planned = groupOf(list, 'planned');
  assert.equal(rowIds(planned).length, 7);
  assert.equal(find(list, (n) => hasClass(n, 'stage-more')), null, 'no fold');
  assert.doesNotMatch(textOf(list), /mehr \(/);
});

test('a card shows Nach oben and Zurückstellen or Wieder öffnen; one tap makes one ticket.move; the rest sit behind ⋯', async () => {
  const labels = (node) => findAll(node, (n) => n.tag === 'button').map(textOf);
  const later = pinOpen[1];
  for (const build of ['stages', 'columns']) {
    const rowOf = (t, column) => (build === 'stages'
      ? find(stageNodes(column, { nowMs: NOW_MS, onAct: () => {} }), (n) => hasClass(n, 'stage-row') && n.getAttribute('data-id') === t.id)
      : card(t, { column, onAct: () => {} }));
    const column = pinOpen;
    const row = rowOf(later, column);
    const moves = find(row, (n) => hasClass(n, 'card-moves'));
    assert.deepEqual(labels(moves), ['Nach oben', 'Zurückstellen'], `${build}: the usual moves on the card`);
    const menu = find(row, (n) => hasClass(n, 'row-menu'));
    assert.deepEqual(labels(menu).filter((l) => ['Höher', 'Tiefer', 'Schließen'].includes(l)), ['Höher', 'Tiefer', 'Schließen']);
    assert.ok(find(menu, (n) => n.tag === 'select'), `${build}: Priorität behind ⋯`);
    assert.ok(!labels(menu).some((l) => ['Nach oben', 'Zurückstellen'].includes(l)));
    assert.deepEqual(labels(find(rowOf(pinDeferred, [pinDeferred]), (n) => hasClass(n, 'card-moves'))), ['Wieder öffnen']);
  }
  const pressed = [];
  const row = card(later, { column: [pinOpen[0], later], onAct: (x, control) => pressed.push([x, control]) });
  const button = findAll(find(row, (n) => hasClass(n, 'card-moves')), (n) => n.tag === 'button').find((b) => textOf(b) === 'Zurückstellen');
  await fire(button, 'click');
  const sent = [];
  for (const [x, control] of pressed) await runControl(x, control, pinDeps(sent));
  assert.deepEqual(sent, [`POST /api/v1/actions/ticket.move {"to":"deferred","ticket":"SPEC-a2","idempotency_key":"${KEY0}"}`]);
});

test('`#/board?status=deferred` sets the status filter and the chip counts one', async () => {
  const realFetch = globalThis.fetch;
  globalThis.document.hidden = false;
  globalThis.fetch = async (url) => {
    if (url === '/api/v1/tickets') return { ok: true, status: 200, json: async () => ({ data: { tickets: stageFixture }, fetched_at: new Date().toISOString() }) };
    return { ok: false, status: 503, json: async () => ({}) };
  };
  const container = new FakeNode('main');
  try {
    const { parseRoute } = await import('../web/router.js');
    const route = parseRoute('#/board?status=deferred');
    getView('board').render(container, route.params);
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(currentFilters().status, 'deferred');
    assert.equal(activeFilterCount(), 1);
    const chipNode = find(container, (n) => hasClass(n, 'board-filter-chip'));
    assert.equal(textOf(chipNode), 'Filter (1)');
    assert.equal(chipNode.getAttribute('data-count'), '1');
    const status = find(container, (n) => n.tag === 'select' && n.getAttribute('name') === 'status');
    assert.ok(status, 'the filter form has the status choice');
    assert.equal(findAll(container, (n) => hasClass(n, 'board-filter')).length, 1, 'one Filter chip');
  } finally {
    getView('board').leave();
    globalThis.fetch = realFetch;
    // Back to the default filters for the tests that follow: the form's own reset.
    await fire(find(filterBar([], () => {}), (n) => hasClass(n, 'filter-reset')), 'click');
    assert.equal(activeFilterCount(), 0);
  }
});

// The requests the card controls sent before they moved under ⋯, written out literally (pinned
// on the pre-branch code of develop): method, path and body bytes, and each confirmation text.
const KEY0 = '00000000-0000-4000-8000-000000000000';
const PINNED_REQUESTS = Object.freeze([
  `POST /api/v1/actions/ticket.order {"position":"top","ticket":"SPEC-a2","idempotency_key":"${KEY0}"}`,
  `POST /api/v1/actions/ticket.order {"position":"before","other":"SPEC-a1","ticket":"SPEC-a2","idempotency_key":"${KEY0}"}`,
  `POST /api/v1/actions/ticket.order {"position":"after","other":"SPEC-a3","ticket":"SPEC-a2","idempotency_key":"${KEY0}"}`,
  `POST /api/v1/actions/ticket.move {"to":"deferred","ticket":"SPEC-a2","idempotency_key":"${KEY0}"}`,
  `POST /api/v1/actions/ticket.move {"to":"closed","reason":"not needed","ticket":"SPEC-a2","idempotency_key":"${KEY0}"}`,
  `POST /api/v1/actions/ticket.order {"priority":0,"ticket":"SPEC-a2","idempotency_key":"${KEY0}"}`,
  `POST /api/v1/actions/ticket.move {"to":"open","ticket":"SPEC-f1","idempotency_key":"${KEY0}"}`,
  `POST /api/v1/actions/ticket.move {"to":"closed","reason":"not needed","ticket":"SPEC-f1","idempotency_key":"${KEY0}"}`,
  `POST /api/v1/actions/ticket.order {"priority":0,"ticket":"SPEC-f1","idempotency_key":"${KEY0}"}`,
  `POST /api/v1/actions/ticket.move {"to":"open","ticket":"SPEC-c9","idempotency_key":"${KEY0}"}`,
]);
const pinOpen = ['First', 'Second', 'Third'].map((title, i) => ({ id: `SPEC-a${i + 1}`, kind: 'ticket', title, status: 'open', stage: 'none', priority: 2, labels: [] }));
const pinDeferred = { id: 'SPEC-f1', kind: 'ticket', title: 'Later', status: 'deferred', stage: 'none', priority: 3, labels: [] };
const pinClosed = { id: 'SPEC-c9', kind: 'ticket', title: 'Closed', status: 'closed', stage: 'done', priority: 2, labels: [], closed_at: '2026-12-18T00:00:00Z' };
const PIN_ROWS = [[pinOpen[1], pinOpen], [pinDeferred, [pinDeferred]], [pinClosed, [pinClosed]]];
const pinDeps = (sent) => ({
  fetch: async (url, init = {}) => {
    if (url === '/api/v1/csrf') return { status: 200, json: async () => ({ token: 't' }) };
    sent.push(`${init.method} ${url} ${init.body}`);
    return { status: 202, json: async () => ({ action: { id: 'x', state: 'done' } }) };
  },
  confirm: () => { throw new Error('no confirm'); },
  prompt: () => { throw new Error('no prompt'); },
  randomUUID: () => KEY0,
  wait: async () => {},
});
/** Type the drop reason, press every control of `node` (its buttons, then the priority choice set to P0) and send what each press asks for. */
async function pressAll(node, pressed) {
  for (const reason of findAll(node, (n) => n.tag === 'input' && hasClass(n, 'drop-reason'))) {
    reason.value = 'not needed';
    await fire(reason, 'input');
  }
  for (const button of findAll(node, (n) => n.tag === 'button')) await fire(button, 'click');
  const choice = find(node, (n) => n.tag === 'select');
  if (choice) {
    choice.value = '0';
    await fire(choice, 'change');
  }
  return pressed;
}

test('a card\'s controls send the literal pinned method, path, body bytes, a drop without a prompt or confirmation', async () => {
  const { runControl: run } = await import('../web/ticket-board.js');
  const sent = [];
  for (const [t, column] of PIN_ROWS) {
    const pressed = [];
    await pressAll(card(t, { column, onAct: (x, control) => pressed.push([x, control]) }), pressed);
    for (const [x, control] of pressed) await run(x, control, pinDeps(sent));
  }
  // The usual moves now come first on the card, so the order differs; the requests do not.
  assert.deepEqual([...sent].sort(), [...PINNED_REQUESTS].sort());
});

test('every ⋯ control sends the former method, path, body bytes, a drop without a prompt or confirmation', async () => {
  for (const build of ['stages', 'columns']) {
    const sent = [];
    for (const [t, column] of PIN_ROWS) {
      const pressed = [];
      const onAct = (x, control) => pressed.push([x, control]);
      const row = build === 'stages'
        ? find(stageNodes(column, { nowMs: NOW_MS, onAct }), (n) => hasClass(n, 'stage-row') && n.getAttribute('data-id') === t.id)
        : card(t, { column, onAct });
      const details = find(row, (n) => hasClass(n, 'row-menu'));
      const moves = find(row, (n) => hasClass(n, 'card-moves'));
      if (moves) await pressAll(moves, pressed);
      if (!details) {
        assert.equal(t.status, 'closed', `${build}: only a closed ticket (Wieder öffnen alone) has no ⋯`);
        for (const [x, control] of pressed) await runControl(x, control, pinDeps(sent));
        continue;
      }
      assert.equal(details.tag, 'details', `${build}: the rarer controls sit in a ⋯ menu`);
      assert.equal(textOf(find(details, (n) => n.tag === 'summary')), '⋯');
      await pressAll(details, pressed);
      for (const [x, control] of pressed) await runControl(x, control, pinDeps(sent));
    }
    assert.deepEqual([...sent].sort(), [...PINNED_REQUESTS].sort(), `${build}: the same requests and confirmations`);
  }
  assert.equal(rowMenu({ ...pinOpen[1], kind: 'execution' }, pinOpen, () => {}), null, 'no ⋯ without a control');
});

test('leaving Aufgaben stops only its own delivery read: Wartet and Lieferung opened next read and refresh it', async () => {
  const feeds = await import('../web/attention-feed.js');
  const { deliveryFeed } = feeds;
  await import('../web/views/cockpit.js');
  await import('../web/views/delivery.js');
  const realFetch = globalThis.fetch;
  globalThis.document.hidden = false;
  const reads = [];
  globalThis.fetch = async (url) => {
    reads.push(String(url));
    return { ok: false, status: 503, json: async () => ({ error: { message: 'down' } }) };
  };
  const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const deliveryReads = () => reads.filter((url) => url === '/api/v1/delivery').length;
  try {
    for (const [view, params] of [['cockpit', { page: 'today' }], ['delivery', { page: 'delivery', range: '30d', group: 'day' }]]) {
      getView('board').render(new FakeNode('main'), {});
      await settle();
      getView('board').leave();
      const before = deliveryReads();
      // The router leaves the old view before it renders the new one (router.js), so the next view starts the feed again.
      getView(view).render(new FakeNode('main'), params);
      await settle();
      assert.ok(deliveryReads() > before, `${view} reads the delivery feed after Aufgaben left`);
      let updates = 0;
      const stop = deliveryFeed.subscribe(() => { updates += 1; });
      await deliveryFeed.refresh();
      stop();
      assert.ok(updates >= 2, `${view} still gets delivery updates`);
      getView(view).leave();
    }
  } finally {
    for (const feed of Object.values(feeds)) if (typeof feed?.stop === 'function') feed.stop();
    const { searchFeed } = await import('../web/pi-search-approvals.js').catch(() => ({}));
    searchFeed?.stop?.();
    globalThis.fetch = realFetch;
  }
});

test('a card drop is one inline step: an empty reason keeps its one button disabled and sends nothing', async () => {
  const pressed = [];
  const node = card(pinOpen[1], { column: pinOpen, onAct: (x, control) => pressed.push([x, control]) });
  const reason = find(node, (n) => n.tag === 'input' && hasClass(n, 'drop-reason'));
  const send = find(node, (n) => n.tag === 'button' && n.getAttribute('aria-label') === 'Schließen: SPEC-a2');
  assert.notEqual(send.getAttribute('disabled'), null, 'disabled before a reason');
  reason.value = '   ';
  await fire(reason, 'input');
  await fire(send, 'click');
  assert.notEqual(send.getAttribute('disabled'), null, 'a blank reason keeps it disabled');
  assert.deepEqual(pressed, [], 'nothing is sent');
  reason.value = 'not needed';
  await fire(reason, 'input');
  assert.equal(send.getAttribute('disabled'), null);
  await fire(send, 'click');
  assert.deepEqual(pressed.map(([x, c]) => [x.id, c.name, c.fields]), [['SPEC-a2', 'ticket.move', { to: 'closed', reason: 'not needed' }]]);
});
