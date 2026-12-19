// TASK-CFS-003 (small): Queue, Roadmap and Automation move under Mehr › Reihenfolge under a feature
// freeze. This test was written before the move and passes unchanged after it: every control of the
// three pages sends the same method, path and body bytes and asks the same confirmation, and no page
// offers a start, wake, loop or dispatch control it did not have. The literals below are the record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FakeNode, find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { getView } from '../web/router.js';
import { REPO_DIR } from './helpers/root.js';

// What the views read from a node beyond the fake document: class selectors (optionally `[attr]`) and closest().
const matches = (node, selector) => {
  const [, name, attr] = /^\.([\w-]+)(?:\[([\w-]+)\])?$/.exec(selector) ?? [];
  return Boolean(name) && node.tag !== '#text' && hasClass(node, name) && (!attr || node.hasAttribute(attr));
};
FakeNode.prototype.querySelectorAll = function querySelectorAll(selector) {
  return findAll(this.children, (n) => matches(n, selector));
};
FakeNode.prototype.querySelector = function querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; };
globalThis.document.addEventListener = () => {};
globalThis.document.removeEventListener = () => {};
globalThis.document.hidden = false;
globalThis.document.activeElement = null;

await import('../web/views/queue.js');
await import('../web/views/roadmap.js');
await import('../web/views/automation.js');

const KEY = '11111111-2222-4333-8444-555555555555';
const PLAN = 'a'.repeat(40);
const example = JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'roadmap.json'), 'utf8'));
const evidence = { bead: 'SPEC-c1', task: 'TASK-C-001', waits_on: 'SPEC-a1', waits_on_task: 'TASK-A-001', via: [] };
const order = {
  version: 2,
  steps: [{ step: 1, changes: [{ name: 'alpha', placement: 'recorded' }, { name: 'beta', placement: 'suggested' }] },
    { step: 2, changes: [{ name: 'gamma', placement: 'suggested' }] }],
  dependencies: [{ change: 'gamma', depends_on: 'alpha', evidence }], conflicts: [], warnings: [],
};
const qItem = (change, extra = {}) => ({ change, step: 1, position: null, priority: 2, ticket: `SPEC-t${change[0]}`, released_at: null, ready: 1, why: null, ...extra });
const queue = {
  version: 4,
  revision: { adopted: { roadmap_version: 2, at: '2026-12-11T00:00:00Z' }, roadmap_version: 3, current: false,
    diff: [{ change: 'epsilon', adopted: 1, proposed: 2 }] },
  groups: [{ group: 'running', items: [] }, { group: 'eligible', items: [qItem('beta'), qItem('delta'), qItem('epsilon')] },
    { group: 'waiting', items: [] }, { group: 'unreleased', items: [] }],
  next: 'beta', capacity: { live_leads: 1, max_leads: 5 }, explanation: 'Next: beta (step 1).',
};
const check = (name) => ({ check: name, ok: true, reason: `${name} passes`, action: null });
const entry = (ticket, change, plan, tasks) => ({ ticket, change, plan_commit: plan, tasks, digest: 'd'.repeat(64), policy_version: 2,
  enrolled_at: '2026-12-13T00:00:00Z', revoked_at: null, revoked_reason: null, eligible: true, why: null });
const automation = (paused = null) => ({
  version: 4, state: 'ready', errors: [], paused, withdrawn: [], audit: [], next: 'SPEC-t1',
  policy: { enabled: true, timezone: 'Europe/Berlin', window: { start: '08:00', end: '18:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
    budget_tokens: 50000, agents: ['claude'], quota_percent: 80, capacity: 2 },
  checks: ['enabled', 'configured', 'not_paused', 'setup', 'window', 'budget', 'quota', 'capacity'].map(check),
  enrolments: [entry('SPEC-t1', 'alpha', PLAN, ['TASK-A-1'])],
  candidates: [{ ticket: 'SPEC-t2', change: 'beta', plan_commit: 'b'.repeat(40), tasks: ['TASK-B-1'], digest: 'e'.repeat(64) }],
  explanation: 'The next automatic admission would start SPEC-t1 (alpha); this preview starts nothing.',
  merges: 'Automatic work never merges a pull request or signs an acceptance report.',
});

let sent = [];
let asked = [];
let paused = null;
const reply = (status, body) => ({ status, ok: status < 300, json: async () => body });
globalThis.crypto.randomUUID = () => KEY;
globalThis.confirm = (text) => { asked.push(text); return true; };
globalThis.fetch = async (url, init = {}) => {
  if (url === '/api/v1/roadmap') {
    return reply(200, { fetched_at: new Date().toISOString(), stale: false, error: null,
      data: { ...example.data, changes: [], archived: [{ name: 'old', date: '2026-11-11' }], order, queue, automation: automation(paused) } });
  }
  if (url === '/api/v1/csrf') return reply(200, { token: 'csrf-token' });
  sent.push({ method: init.method ?? 'GET', url, body: init.body ?? null });
  return reply(202, { action: { id: 'act-1', state: 'done', name: url.split('/').pop(), result: {} } });
};
const settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** Render one page, run `act` on its body, and return what was sent and asked. */
async function record(view, act, pausedAnswer = null) {
  paused = pausedAnswer;
  sent = [];
  asked = [];
  const container = new FakeNode('div');
  getView(view).render(container, {});
  try {
    await settle();
    await act(container.children.find((n) => hasClass(n, view)));
    await settle();
  } finally {
    getView(view).leave(); // a page left open keeps its poll timer and the run alive
    paused = null;
  }
  return { sent, asked };
}
const post = (name, body) => ({ method: 'POST', url: `/api/v1/actions/${name}`, body });
const buttonOf = (root, cls) => find(root, (n) => n.tag === 'button' && hasClass(n, cls));
const click = (node) => node.listeners.click.forEach((listener) => listener({ preventDefault() {}, target: node }));

test('every Queue, Roadmap and Automation control sends the same method, path and body bytes and asks the same confirmation as before the move', async () => {
  // Queue: the Move menu (a select's change), the keyboard move (Alt+ArrowUp on a focused eligible item) and Adopt revision.
  assert.deepEqual(await record('queue', (body) => {
    const select = find(body, (n) => hasClass(n, 'queue-move') && n.getAttribute('aria-label')?.includes('delta'));
    select.value = '0';
    select.listeners.change.forEach((listener) => listener({}));
  }), { asked: [], sent: [post('ticket.queue', `{"op":"move","change":"delta","position":"top","version":4,"idempotency_key":"${KEY}"}`)] });
  assert.deepEqual(await record('queue', (body) => {
    const item = find(body, (n) => hasClass(n, 'queue-eligible') && n.getAttribute('data-change') === 'epsilon');
    body.listeners.keydown.forEach((listener) => listener({ altKey: true, key: 'ArrowUp', preventDefault() {}, target: { closest: () => item } }));
  }), { asked: [], sent: [post('ticket.queue', `{"op":"move","change":"epsilon","position":"before","other":"delta","version":4,"idempotency_key":"${KEY}"}`)] });
  assert.deepEqual(await record('queue', (body) => click(buttonOf(body, 'queue-adopt'))), {
    asked: ['Diese Roadmap-Version für die Warteschlange übernehmen?\n\nepsilon: step 1 becomes step 2'],
    sent: [post('ticket.queue', `{"op":"adopt","version":4,"roadmap_version":3,"idempotency_key":"${KEY}"}`)],
  });

  // Roadmap: the "Move" menu of an item (beta's first allowed choice; gamma's are all forbidden, it waits on alpha). The drag ends in the same mover.move.
  assert.deepEqual(await record('roadmap', (body) => {
    const item = find(body, (n) => hasClass(n, 'order-item') && n.getAttribute('data-change') === 'beta');
    click(find(item, (n) => hasClass(n, 'order-move-button') && !hasClass(n, 'order-move-forbidden')));
  }), { asked: [], sent: [post('ticket.roadmap', `{"change":"beta","placement":"before","step":1,"version":2,"idempotency_key":"${KEY}"}`)] });

  // Automation: pause, resume (on a paused answer), enrol, withdraw and save policy.
  assert.deepEqual(await record('automation', (body) => click(buttonOf(body, 'automation-pause'))), {
    asked: ['Neue automatische Starts pausieren?\n\nLaufende Leads arbeiten weiter; nur der nächste automatische Start wird zurückgehalten.\nKein Grund angegeben.'],
    sent: [post('ticket.automation', `{"op":"pause","version":4,"idempotency_key":"${KEY}"}`)] });
  assert.deepEqual(await record('automation', (body) => {
    find(body, (n) => n.tag === 'input' && n.getAttribute('name') === 'pause-reason').value = 'holiday';
    click(buttonOf(body, 'automation-pause'));
  }), { asked: ['Neue automatische Starts pausieren?\n\nLaufende Leads arbeiten weiter; nur der nächste automatische Start wird zurückgehalten.\nGrund: holiday'],
    sent: [post('ticket.automation', `{"op":"pause","reason":"holiday","version":4,"idempotency_key":"${KEY}"}`)] });
  assert.deepEqual(await record('automation', (body) => click(buttonOf(body, 'automation-resume')),
    { at: '2026-12-13T00:00:00Z', reason: 'holiday', via: 'grant' }), {
    asked: ['Automatische Starts fortsetzen?\n\nAngemeldete Freigaben dürfen wieder starten, sobald jede Prüfung besteht.'],
    sent: [post('ticket.automation', `{"op":"resume","version":4,"idempotency_key":"${KEY}"}`)] });
  assert.deepEqual(await record('automation', (body) => click(buttonOf(body, 'automation-enrol'))), {
    asked: ['SPEC-t2 für automatische Starts anmelden?\n\nSPEC-t2 (beta) beim Plan-Commit bbbbbbbbbbbb\nAufgaben: TASK-B-1\n'
      + 'Nur genau diese Revision wird angemeldet: Ändern sich Plan oder Freigabeumfang, stoppt sie, bis du sie erneut anmeldest.\n'
      + 'Es wird nichts Neues freigegeben, und automatische Arbeit führt nie einen Pull Request zusammen oder unterschreibt eine Abnahme.'],
    sent: [post('ticket.automation', `{"op":"enrol","target":"SPEC-t2","digest":"${'e'.repeat(64)}","version":4,"idempotency_key":"${KEY}"}`)] });
  assert.deepEqual(await record('automation', (body) => click(buttonOf(body, 'automation-withdraw'))), {
    asked: ['SPEC-t1 zurückziehen?\n\nEs bleibt freigegeben; nur seine automatischen Starts enden.'],
    sent: [post('ticket.automation', `{"op":"withdraw","target":"SPEC-t1","version":4,"idempotency_key":"${KEY}"}`)] });
  assert.deepEqual(await record('automation', (body) => {
    find(body, (n) => n.tag === 'input' && n.getAttribute('name') === 'capacity').value = '3';
    click(buttonOf(body, 'automation-save'));
  }), { asked: ['Diese Automatisierungsrichtlinie speichern?\n\nKapazität: 2 Leads → 3 Leads'],
    sent: [post('ticket.automation', '{"op":"policy","policy":{"enabled":true,"timezone":"Europe/Berlin","window":{"start":"08:00","end":"18:00",'
      + `"days":["mon","tue","wed","thu","fri"]},"budget_tokens":50000,"agents":["claude"],"quota_percent":80,"capacity":3},"version":4,"idempotency_key":"${KEY}"}`)] });
});

/** The controls of one page's body (the heading area and the Reihenfolge tab row excluded): tag, label and href. */
async function controlsOf(view) {
  const container = new FakeNode('div');
  getView(view).render(container, {});
  await settle();
  const found = findAll(container.children.slice(1).filter((n) => !hasClass(n, 'order-tabs')), (n) => ['button', 'select', 'a', 'summary'].includes(n.tag))
    .map((n) => [n.tag, n.getAttribute('aria-label') ?? textOf(n).trim(), n.getAttribute('href')].filter((x) => x !== null).join(' | '));
  getView(view).leave();
  return found;
}

test('the page offers no start, wake, loop or dispatch control beyond those it had', async () => {
  const pages = { queue: await controlsOf('queue'), roadmap: await controlsOf('roadmap'), automation: await controlsOf('automation') };
  const moves = (name, targets) => [`button | Auswählen ${name}`, `summary | ${name} verschieben nach`, ...targets.map((label) => `button | ${label}`)];
  const both = ['Neuer Schritt vor Schritt 1', 'Neuer Schritt vor Schritt 2', 'In Schritt 2', 'Neuer Schritt nach Schritt 2'];
  assert.deepEqual(pages, {
    queue: ['button | Roadmap-Version 3 übernehmen', 'a | beta | #/ticket/SPEC-tb', 'select | beta verschieben', 'a | delta | #/ticket/SPEC-td',
      'select | delta verschieben', 'a | epsilon | #/ticket/SPEC-te', 'select | epsilon verschieben'],
    roadmap: ['a | SPEC-e002 | #/ticket/SPEC-e002', 'summary | Legende', ...moves('alpha', both), ...moves('beta', both),
      ...moves('gamma', ['Neuer Schritt vor Schritt 1', 'In Schritt 1']), 'summary | Textalternative des Diagramms', 'a | Plan lesen | #/plan/2026-11-11-old'],
    automation: ['button | Neue automatische Starts pausieren', 'a | SPEC-t1 | #/ticket/SPEC-t1', 'button | SPEC-t1 zurückziehen',
      'a | SPEC-t2 | #/ticket/SPEC-t2', 'button | SPEC-t2 anmelden', 'button | Richtlinie speichern'],
  });
  // The one control today whose words match is the pause of new automatic starts; nothing else may appear.
  const risky = Object.values(pages).flat().filter((label) => /start|wake|loop|dispatch/i.test(label));
  assert.deepEqual(risky, ['button | Neue automatische Starts pausieren']);
});

test('the three tabs and the Graph button open their addresses with Mehr current', async () => {
  const { parseRoute, sectionOf } = await import('../web/router.js');
  for (const view of ['queue', 'roadmap', 'automation']) {
    const container = new FakeNode('div');
    getView(view).render(container, {});
    await settle();
    getView(view).leave();
    const row = find(container, (n) => hasClass(n, 'order-tabs'));
    assert.ok(row, `${view} shows the Reihenfolge tabs`);
    assert.equal(textOf(container.children[0]).trim(), 'Reihenfolge');
    const links = findAll(row, (n) => n.tag === 'a');
    assert.deepEqual(links.map((n) => [textOf(n), n.getAttribute('href')]),
      [['Warteschlange', '#/queue'], ['Roadmap', '#/roadmap'], ['Automatik', '#/automation'], ['Graph', '#/graph']]);
    assert.deepEqual(links.filter((n) => n.getAttribute('aria-current') === 'page').map((n) => n.getAttribute('href')), [`#/${view}`]);
    for (const link of links) assert.equal(sectionOf(parseRoute(link.getAttribute('href'))), 'more');
  }
});
