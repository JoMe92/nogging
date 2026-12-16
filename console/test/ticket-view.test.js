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
  removeChild(child) { this.children.splice(this.children.indexOf(child), 1); return child; }
  get firstChild() { return this.children[0] ?? null; }
}
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => new FakeNode('#text', text),
};

const { ticketNodes, stageSection } = await import('../web/views/ticket.js');
const { card, columnsNodes } = await import('../web/views/board.js');
const { roadmapNodes } = await import('../web/views/roadmap.js');
const workRecord = await import('../web/ticket-work-record.js');
const { default: workRecordRoute, MAX_IN_FLIGHT } = await import('../server/routes/work-record.js');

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
  assert.match(texts([hint]).join(''), /Horizontal scrollen, um alle Spalten zu sehen/);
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
  const nav = all.find((node) => node.tag === 'nav' && node.attrs['aria-label'] === 'Zu diesem Ticket');
  assert.ok(nav, 'the section links have a navigation landmark');
  const links = all.filter((node) => node.tag === 'a' && node.attrs.href?.startsWith('#ticket-'));
  assert.ok(links.length >= 8, 'links cover the long Ticket sections');
  const labels = links.map((link) => texts([link]).join(''));
  assert.deepEqual(labels, ['Aktueller Stand', 'Felder', 'Beschreibung', 'Notizen', 'Abhängigkeiten', 'Abhängige Tickets', 'Übergeordnetes Ticket', 'Untergeordnete Tickets',
    'Plan', 'Freigabe und Fortschritt', 'Ergebnisse']);
  assert.equal(new Set(links.map((link) => link.attrs.href)).size, links.length, 'each section has one distinct destination');
  for (const link of links) {
    const target = all.find((node) => node.tag === 'details' && node.attrs.id === link.attrs.href.slice(1));
    assert.ok(target, `${link.attrs.href} targets a section disclosure`);
    assert.equal(target.attrs.tabindex, '-1', 'the target can receive focus');
    assert.equal(target.children[0].tag, 'summary', 'its heading uses a native disclosure control');
    assert.equal(target.children[0].children[0].tag, 'h2', 'the section heading remains semantic');
    assert.equal(target.open, link.attrs.href === '#ticket-plan', 'only the section holding the next step starts expanded');
    let prevented = false;
    let scrolled = false;
    let focused = false;
    target.scrollIntoView = ({ block }) => { scrolled = block === 'start'; };
    target.focus = ({ preventScroll }) => { focused = preventScroll === true; };
    document.getElementById = (id) => id === target.attrs.id ? target : null;
    link.handlers.click({ preventDefault() { prevented = true; } });
    assert.ok(prevented && scrolled && focused, 'the link scrolls to and focuses its section without changing the route');
    assert.equal(target.open, true, 'following the link opens a collapsed section');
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
const WAITING = ['Noch keine Änderung verknüpft', 'Eine Freigabe ist erst möglich', 'Ergebnisse erscheinen, sobald eine Änderung verknüpft ist',
  'Noch kein Planer hat an diesem Ticket gearbeitet'];

test('a routine ticket with no change says it needs none and offers the planner only as a secondary action', () => {
  for (const type of ['bug', 'chore', 'task']) {
    const nodes = ticketNodes(unplanned(type), { onHandToPlanner: () => {} });
    const all = texts(nodes).join('');
    for (const waiting of WAITING) assert.ok(!all.includes(waiting), `${type}: no "${waiting}"`);
    assert.match(sectionText(nodes, 'data-plan'), /Für ein einfaches Ticket ist keine Änderung nötig/, type);
    assert.match(sectionText(nodes, 'data-release'), /Keine Änderung nötig, daher gibt es hier nichts freizugeben/, type);
    assert.match(sectionText(nodes, 'data-results'), /Keine Änderung nötig, daher gibt es hier keine Ergebnisse eines Leads/, type);
    const hands = buttonsOf(nodes);
    assert.equal(hands.length, 1, type);
    assert.equal(hands[0].attrs['data-action'], 'ticket.plan', type);
    assert.match(hands[0].attrs.class, /\bds-btn-secondary\b/, type);
    assert.deepEqual(hands[0].listeners, ['click'], type);
  }
  // Closed, it still needs no change and offers nothing.
  const closed = ticketNodes(unplanned('bug', { status: 'closed', stage: 'done' }));
  assert.match(sectionText(closed, 'data-plan'), /Für ein einfaches Ticket ist keine Änderung nötig/);
  assert.equal(buttonsOf(closed).length, 0);
});

test('a feature ticket, or a routine one a planner worked on, still waits for a change', () => {
  for (const type of ['feature', 'epic', null]) {
    const nodes = ticketNodes(unplanned(type), { onHandToPlanner: () => {} });
    const all = texts(nodes).join('');
    for (const waiting of WAITING) assert.ok(all.includes(waiting), `${type}: "${waiting}"`);
  assert.ok(!all.includes('Keine Änderung nötig'), String(type));
    assert.match(buttonsOf(nodes)[0].attrs.class, /\bds-btn-primary\b/, String(type));
  }
  const planner = { name: 'sf-planning-ticket-spec-ab12-tmux', role: 'planning', status: 'stopped', lifecycle_state: 'stopped',
    started_at: '2026-12-11T09:00:00Z', ended_at: '2026-12-11T10:00:00Z' };
  const handed = ticketNodes(unplanned('bug', { stage: 'planner-ended' }, { planners: [planner] }), { onHandToPlanner: () => {} });
  assert.match(sectionText(handed, 'data-plan'), /Noch keine Änderung verknüpft/);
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
  assert.match(text, /1 von 2 Aufgaben geschlossen · 1 ungeklärt/);
  assert.match(text, /Only a Bead of another change carries this task id\. Prüfen: SPEC-x9/);
  assert.match(text, /Pull Request, CI, Abnahme und Archivierung sind getrennte Angaben/);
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
  assert.match(shown, /Plan zur Freigabe bereit/);
  for (const step of ['Anfrage: erledigt', 'Plan: erledigt', 'Plan freigeben: aktuell', 'Entwicklung: als Nächstes', 'Ergebnis annehmen: als Nächstes', 'Erledigt: als Nächstes']) {
    assert.ok(shown.includes(step), step);
  }
  assert.equal(attrsOf(section).filter((a) => a['aria-current'] === 'step').length, 1, 'one current step');
  assert.match(shown, /Nächster Schritt: Plan freigeben \(Freigabe und Fortschritt weiter unten\)/);
  assert.match(shown, /Erst die Freigabe startet die Leads/);
  assert.match(shown, /An die Planung übergeben: Ein Plan liegt vor/);
  assert.match(shown, /Annehmen: Das Ergebnis kann erst angenommen werden/);
  assert.equal(buttonsOf([section]).length, 0, 'the section holds no control: the buttons stay in their sections');
});

test('a routine ticket shows which steps do not apply and offers no primary step', () => {
  const nodes = ticketNodes(unplanned('chore'), { onHandToPlanner: () => {} });
  const section = nodes.find((node) => 'data-stage' in node.attrs);
  const shown = stageText(section);
  assert.match(shown, /Direkt erledigt/);
  assert.match(shown, /Einfache Aufgabe/);
  for (const step of ['Plan: nicht nötig', 'Plan freigeben: nicht nötig', 'Entwicklung: nicht nötig', 'Ergebnis annehmen: nicht nötig']) {
    assert.ok(shown.includes(step), step);
  }
  assert.match(shown, /Kein nächster Schritt/);
  assert.match(shown, /Nichts freizugeben/);
  assert.match(shown, /Plan freigeben: Für eine einfache Aufgabe gibt es keinen Plan freizugeben/);
  assert.equal(buttonsOf(nodes).length, 1, 'still exactly one control: "Hand to planner", secondary');
});

test('the stage section is left out for an execution Bead and a closed ticket has nothing next', () => {
  assert.equal(stageSection({ ...unplanned('task'), kind: 'execution' }), null);
  const closed = stageText(stageSection(unplanned('feature', { status: 'closed', stage: 'done' })));
  assert.match(closed, /Kein nächster Schritt/);
  assert.match(closed, /Das Ticket ist geschlossen/);
  assert.match(closed, /Erledigt: aktuell/);
});

// TASK-CDB-003: the Work record section of the ticket page.
const at = '2026-12-14T09:00:00Z';
const record = {
  bead_id: 'SPEC-ab12',
  commits: { state: 'fresh', as_of: at, totals: { commits: 2, production_lines: 132, test_lines: 80 }, items: [
    { sha: '1'.repeat(40), subject: `feat: ${HOSTILE} [SPEC-ab12]`, at, production_lines: 120, test_lines: 80 },
    { sha: '2'.repeat(40), subject: 'docs: two [SPEC-ab12]', at, production_lines: 12, test_lines: 0 }] },
  sessions: { state: 'fresh', as_of: at, host_local: true, items: [
    { name: 'lead-1', agent: 'pi', requested_model: 'm', role: 'lead', state: 'running', started_at: at, ended_at: null, duration_seconds: 3700, duration_word: 'Running' }] },
  tokens: { state: 'fresh', as_of: at, usage: 'no_usage_event', events: 0, tokens: null, unknown: null },
  tests: { state: 'fresh', as_of: at, stages: [{ stage: 'changed', seconds: 42.5, runs: 3 }] },
};
const allText = (nodes) => texts(nodes).join(' | ');

test('A slow token store does not hold the ticket back', async () => {
  const body = new FakeNode('div');
  body.append(...ticketNodes(ticket));
  const before = body.children.length;
  let answer;
  const { section, done } = workRecord.attachWorkRecord(body, () => new Promise((resolve) => { answer = resolve; }));
  // The fields are on the page and the Work record waits in its loading state.
  assert.equal(body.children.length, before + 1);
    assert.ok(allText(body.children.slice(0, before)).includes('Felder'));
  assert.match(allText([section]), /Wird noch geladen\./);
  await new Promise((resolve) => setImmediate(resolve));
  answer({ body: { data: { ...record, tokens: { state: 'stale', as_of: at, reason: 'busy', usage: null, events: null, tokens: null, unknown: null } } } });
  await done;
  assert.match(allText([section]), /die Daten sind vielleicht veraltet/);
  assert.doesNotMatch(allText([section]), /Wird noch geladen/);
});

test('An execution Bead shows its commits, oldest first, with totals; markup in a subject stays text', () => {
  const nodes = workRecord.workRecordNodes({ data: record });
  const text = allText(nodes);
  assert.ok(text.indexOf('feat:') < text.indexOf('docs: two'));
  assert.match(text, /Summe \(2\) \|  \| 132 \| 80/);
  assert.ok(texts(nodes).includes(`feat: ${HOSTILE} [SPEC-ab12]`));
  assert.ok(!tags(nodes).includes('img'));
  assert.match(text, /Läuft \(1 h 01 min\)/);
  assert.match(text, /Kein Nutzungsereignis/);
  assert.doesNotMatch(text, /assignee/i);
});

test('each block says why it is empty and shows no list', () => {
  const loading = allText(workRecord.workRecordNodes({ loading: true }));
  assert.equal(loading.match(/Wird noch geladen\./g).length, 4);
  const empty = workRecord.workRecordNodes({ data: {
    commits: { state: 'unavailable', as_of: at, reason: 'git_unavailable', items: [], totals: null },
    sessions: { state: 'absent', as_of: at, host_local: true, items: [] },
    tokens: { state: 'absent', as_of: at, usage: null, events: null, tokens: null, unknown: null },
    tests: { state: 'absent', as_of: at, stages: [] } } });
  const text = allText(empty);
  assert.match(text, /Konnte nicht gelesen werden\./);
  assert.match(text, /Sitzungseinträge liegen nur auf dem Host/);
  assert.match(text, /Hier nicht verfügbar/);
  assert.ok(!tags(empty).includes('table'), 'no list without data');
  assert.doesNotMatch(text, /\b0\b/, 'empty never reads as zero');
  const partial = workRecord.workRecordNodes({ data: { ...record, commits: { ...record.commits, state: 'partial', counted: 1200, total: 3400 } } });
  assert.match(allText(partial), /Bisher 1,200 von 3,400 Commits gezählt/);
  assert.match(allText(workRecord.workRecordNodes({ failure: 'The Console did not answer.' })), /um es noch einmal zu versuchen/);
});

test('the fifth parallel work-record read is told to try again', async () => {
  const pending = [];
  const nogg = { call: (verb, args) => new Promise((resolve) => pending.push(() => resolve({ verb, args }))) };
  const answers = [];
  const ctx = (id) => ({ params: { id }, deps: { nogg }, req: { method: 'GET' },
    sendJson: (status, body, headers) => answers.push({ status, body, headers }) });
  const held = Array.from({ length: MAX_IN_FLIGHT }, () => workRecordRoute.handle(ctx('SPEC-ab12')));
  await workRecordRoute.handle(ctx('SPEC-ab12'));
  assert.equal(MAX_IN_FLIGHT, 4);
  assert.deepEqual(answers.map((a) => a.status), [429]);
  assert.equal(answers[0].headers['Retry-After'], '1');
  assert.equal(pending.length, 4, 'the fifth read started no process');
  pending.forEach((go) => go());
  await Promise.all(held);
  assert.deepEqual(answers.slice(1).map((a) => a.status), [200, 200, 200, 200]);
  assert.equal(workRecordRoute.match('/api/v1/tickets/..%2Fx/work-record').id, null);
  await workRecordRoute.handle(ctx(null));
  assert.equal(answers.at(-1).status, 404);
  assert.equal(pending.length, 4, 'a malformed id starts no process');
});

// TASK-CAX-003: the "Nächster Schritt" card holds the section's own control, bound to the same
// handler, so one stubbed action runner sees equal requests and equal confirmation text.
const { releaseConfirmation } = await import('../web/ticket-release.js');
const { acceptConfirmation } = await import('../web/ticket-review.js');
const { nextStepCard } = await import('../web/views/ticket.js');
const atReview = (stage, extra = {}) => unplanned('feature', { stage, ...extra },
  { change: 'a-change', on_develop: true, plan_commit: 'abc1234', tasks: [{ id: 'TASK-A-001', done: false, text: 'one', bead_id: 'SPEC-t1' }] });
const findNode = (nodes, match) => {
  let found = null;
  for (const node of nodes) walk(node, (n) => { if (!found && match(n)) found = n; });
  return found;
};
const cardOf = (nodes) => findNode(nodes, (n) => n.attrs && 'data-next-card' in n.attrs);
const press = (node) => node.handlers.click({ preventDefault() {}, target: node });

test('the card\'s control and the section\'s control send equal requests with equal confirmation text against one stubbed runner', () => {
  const board = { settings: { max_leads: 2, lead_access: 'restricted' }, live_leads: 0 };
  for (const [stage, attr, name] of [['plan-review', 'data-release', 'ticket.release'], ['review', 'data-review', 'ticket.accept']]) {
    const shown = atReview(stage);
    const sent = [];
    // The stubbed runner records what the view would hand runAction, with its confirmation.
    const runner = (request) => sent.push(JSON.stringify(request));
    const onRelease = () => {
      const c = releaseConfirmation(shown, board, null, null, null);
      runner({ name: 'ticket.release', ticket: shown.id, planCommit: c.planCommit, fields: c.fields, title: c.title, lines: c.lines });
    };
    const onAccept = () => {
      const c = acceptConfirmation(shown);
      runner({ name: 'ticket.accept', ticket: shown.id, fields: {}, title: c.title, lines: c.lines });
    };
    const nodes = ticketNodes(shown, { onRelease, onAccept });
    const fromCard = buttonsOf([cardOf(nodes)]);
    assert.equal(fromCard.length, 1, `${stage}: the card holds exactly the primary control`);
    const section = findNode(nodes, (n) => n.attrs && attr in n.attrs);
    const fromSection = buttonsOf([section]).find((b) => b.attrs['data-action'] === name);
    assert.equal(fromCard[0].attrs['data-action'], name);
    assert.deepEqual(texts([fromCard[0]]), texts([fromSection]), 'the same label');
    assert.equal(fromCard[0].handlers.click, fromSection.handlers.click, 'the same handler, no second implementation');
    press(fromCard[0]);
    press(fromSection);
    assert.equal(sent.length, 2);
    assert.equal(sent[0], sent[1], `${stage}: equal requests and confirmation text`);
    assert.equal(section.open, true, 'the section holding the next step stays open');
  }
});

test('a stage without an owner action renders no control and names who works', () => {
  for (const [stage, who] of [['planning', /Der Planer arbeitet am Plan/], ['in-work', /Die Leads arbeiten an den Aufgaben/]]) {
    const nodes = ticketNodes(atReview(stage), { onRelease: () => {}, onAccept: () => {}, onHandToPlanner: () => {}, onSendBack: () => {} });
    const box = cardOf(nodes);
    assert.equal(buttonsOf([box]).length, 0, `${stage}: no control on the card`);
    assert.match(texts([box]).join(''), who);
    const link = findNode([box], (n) => n.tag === 'a');
    assert.match(link.attrs.href, /^#ticket-(plan|release)$/, 'it links to the progress');
  }
  const closed = nextStepCard(unplanned('feature', { status: 'closed', stage: 'done' }));
  assert.equal(buttonsOf([closed]).length, 0);
  assert.equal(nextStepCard({ ...unplanned('task'), kind: 'execution' }), null);
});

test('a phone ticket at plan review shows the card above the fold at 360 × 800 and the release confirmation is unchanged', async () => {
  const { readFileSync } = await import('node:fs');
  const shown = atReview('plan-review');
  const nodes = ticketNodes(shown, { onRelease: () => {} });
  // Only the title precedes the card, and every other section starts collapsed, so at 360 × 800
  // the card is in view before any section content.
  assert.ok('data-next-card' in nodes[1].attrs, 'the card follows the title directly');
  assert.equal(nodes[0].attrs.class, 'detail-lead');
  const open = nodes.filter((n) => n.tag === 'details' && n.open).map((n) => n.attrs.id);
  assert.deepEqual(open, ['ticket-release'], 'only the release section is expanded');
  const css = readFileSync(new URL('../web/views/ticket.css', import.meta.url), 'utf8');
  assert.ok(!/\.ticket-next-card[^{]*\{[^}]*(display:\s*none|position:\s*(fixed|absolute))/.test(css), 'the card is in the flow, never hidden');
  const board = { settings: { max_leads: 2, lead_access: 'restricted' }, live_leads: 0 };
  const dialog = releaseConfirmation(shown, board, null, null, null);
  assert.deepEqual(releaseConfirmation(atReview('plan-review'), board, null, null, null), dialog, 'the confirmation is the section\'s own');
  assert.match(dialog.lines.join('\n'), /abc1234/);
});

// TASK-CAX-004: GET /api/v1/plans/<change> checks the name before any process and maps
// `unknown_change` to 404.
test('the plan route reads a kebab-case change and refuses anything else before a process', async () => {
  const { default: planRoute } = await import('../server/routes/plan.js');
  const calls = [];
  const nogg = { call: async (verb, args) => {
    calls.push([verb, ...args]);
    if (args[0] === 'gone') throw Object.assign(new Error('x'), { code: 'unknown_change' });
    return { change: args[0], documents: [] };
  } };
  const answers = [];
  const run = async (path) => {
    const params = planRoute.match(path);
    await planRoute.handle({ params, deps: { nogg }, req: { method: 'GET' }, sendJson: (status, body) => answers.push({ status, body }) });
    return answers.at(-1);
  };
  assert.equal((await run('/api/v1/plans/board-filters')).status, 200);
  for (const bad of ['/api/v1/plans/..%2Fx', '/api/v1/plans/Board', '/api/v1/plans/archive', '/api/v1/plans/a_b', '/api/v1/plans/%E0']) {
    const answer = await run(bad);
    assert.equal(answer.status, 404, bad);
    assert.equal(answer.body.error.code, 'unknown_change');
  }
  assert.equal((await run('/api/v1/plans/gone')).status, 404);
  assert.deepEqual(calls, [['plan', 'board-filters'], ['plan', 'gone']]);
  assert.equal(planRoute.match('/api/v1/plans/a/b'), null);
});

// TASK-CAX-004: the plan reader's page and "Kommentar an Planner".
const { planNodes } = await import('../web/views/plan.js');
const { commentHref, commentText, planHref, PLAN_TABS } = await import('../web/plan-reader.js');
const { parseRoute } = await import('../web/router.js');
const PLAN = {
  change: 'board-filters', archived: false, commit: '0123456789abcdef0123456789abcdef01234567', spec_files: 2, truncated: false,
  documents: [
    { kind: 'proposal', capability: null, path: 'proposal.md', text: '## Why\n\nThe Board needs filters.', truncated: false },
    { kind: 'design', capability: null, path: 'design.md', text: '## Decisions\n\n### 1. One bar\n\nA bar <img src=x onerror=alert(1)>.', truncated: true },
    { kind: 'tasks', capability: null, path: 'tasks.md', text: '- [ ] TASK-BF-001 A bar.', truncated: false },
    { kind: 'spec', capability: 'board', path: 'specs/board/spec.md', text: '### Requirement: Filters', truncated: false },
    { kind: 'spec', capability: 'cards', path: 'specs/cards/spec.md', text: '### Requirement: Cards', truncated: false },
  ],
};
const linksOf = (nodes) => {
  const out = [];
  for (const node of nodes) walk(node, (n) => { if (n.tag === 'a') out.push(n); });
  return out;
};

test('the Console page shows four tabs and the commit for a fixture change at 360 × 800 without horizontal scroll', async () => {
  const { readFileSync } = await import('node:fs');
  for (const entry of PLAN_TABS) {
    const nodes = planNodes(PLAN, entry.id);
    const tabLinks = linksOf(nodes).filter((a) => 'data-plan-tab' in a.attrs);
    assert.deepEqual(tabLinks.map((a) => texts([a]).join('')), ['Vorschlag', 'Design', 'Aufgaben', 'Anforderungen']);
    assert.deepEqual(tabLinks.filter((a) => a.attrs['aria-current'] === 'page').map((a) => a.attrs['data-plan-tab']), [entry.id]);
    assert.match(allText(nodes), /0123456789ab/, 'the page names the commit');
  }
  const specs = planNodes(PLAN, 'specs');
  assert.deepEqual(tags(specs).filter((t) => t === 'article').length, 2, 'each spec file is its own document');
  const design = planNodes(PLAN, 'design');
  assert.match(allText(design), /<img src=x onerror=alert\(1\)>/, 'markup stays text');
  assert.ok(!tags(design).includes('img'));
  assert.match(allText(design), /gekürzt/, 'a cut document says so');
  const css = readFileSync(new URL('../web/views/plan.css', import.meta.url), 'utf8');
  assert.match(css, /\.plan-reader\s*\{[^}]*overflow-wrap:\s*anywhere/, 'long words wrap');
  assert.match(css, /\.plan-reader pre\s*\{[^}]*overflow-x:\s*auto/, 'a code block scrolls inside itself');
  assert.ok(!/(?:^|[^-])(?:min-)?width:\s*(?:[4-9]\d{2}|\d{4,})px/.test(css), 'no width wider than a 360 px phone');
});

test('a comment opens the prefill with the passage and sends nothing', async () => {
  const calls = [];
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = (...args) => { calls.push(args); return Promise.reject(new Error('no request expected')); };
  try {
    const nodes = planNodes(PLAN, 'design');
    const comments = linksOf(nodes).filter((a) => 'data-plan-comment' in a.attrs);
    assert.deepEqual(comments.map((a) => texts([a]).join('')), ['Kommentar an Planner', 'Kommentar an Planner']);
    assert.ok(comments.every((a) => a.listeners.length === 0), 'a comment is a plain link with no handler');
    const route = parseRoute(comments[1].attrs.href);
    assert.equal(route.view, 'planner');
    assert.equal(route.params.new, '1');
    assert.match(route.params.q, /board-filters/);
    assert.match(route.params.q, /Design/);
    assert.match(route.params.q, /^> 1\. One bar$/m);
    assert.match(route.params.q, /^> A bar <img src=x onerror=alert\(1\)>\.$/m);
    assert.equal(calls.length, 0, 'commenting sent no request');
  } finally {
    globalThis.fetch = fetchBefore;
  }
  const long = commentText({ change: 'x', document: 'Design', heading: 'H', body: 'y'.repeat(5000) });
  assert.ok([...long].length <= 2000);
  assert.match(long, /> …/);
  assert.ok(commentHref({ change: 'x', document: 'D', heading: 'H', body: 'b' }).startsWith('#/planner/new?q='));
  assert.equal(planHref('../x'), null);
});

test('the ticket plan section, the next-step card at plan review and the Roadmap link to the reader', () => {
  const shown = atReview('plan-review');
  const nodes = ticketNodes(shown, { onRelease: () => {} });
  const hrefs = linksOf(nodes).filter((a) => /plan-read-link/.test(a.attrs.class ?? '')).map((a) => a.attrs.href);
  assert.deepEqual(hrefs, ['#/plan/a-change', '#/plan/a-change'], 'the card and the plan section');
  assert.ok(linksOf([cardOf(nodes)]).some((a) => a.attrs.href === '#/plan/a-change'));
  const roadmap = roadmapNodes({ changes: [{ name: 'a-change', state: 'open', tasks: [] }],
    archived: [{ name: 'old-change', date: '2026-09-02' }] });
  const reader = linksOf(roadmap).filter((a) => /plan-read-link/.test(a.attrs.class ?? '')).map((a) => a.attrs.href);
  assert.deepEqual(reader, ['#/plan/a-change', '#/plan/2026-09-02-old-change']);
});
