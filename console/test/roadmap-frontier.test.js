// TASK-CKP-006 (small, pure): the Roadmap's flow line, its "Ready now" line and the "waits for"
// links, built from the roadmap answer. Read-only: the page has no control.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';

const { roadmapNodes, flowSection } = await import('../web/views/roadmap.js');
const { flowParts, frontierOf } = await import('../web/ticket-format.js');

const example = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../schemas/console-api/v1/examples/roadmap.json'), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));
const links = (node) => findAll(node, (n) => n.tag === 'a').map((n) => [textOf(n), n.getAttribute('href')]);

function frontierData() {
  const task = (id, bead, extra) => ({ id, done: false, text: id, tier: 'standard', security: false, size: null, bead_id: bead, bead_status: 'open', ready: false, blockers: [], ...extra });
  return {
    changes: [{ name: 'frontier', summary: '', state: 'open', tasks_done: 0, tasks_total: 3, linked_tickets: [], planned_at: null,
      ready: 2, in_work: 0, blocked: 0, waiting: 1, closed: 0,
      tasks: [task('TASK-F-001', 'SPEC-f1', { ready: true }), task('TASK-F-002', 'SPEC-f2', { ready: true }),
        task('TASK-F-003', 'SPEC-f3', { blockers: ['SPEC-f1', 'SPEC-f2'] })] }],
    archived: [],
    flow: { stages: { 'in-work': 2 }, closed_7d: 5, oldest_in_progress: { id: 'SPEC-f9', age_hours: 30 } },
  };
}

test('The flow line shows the closed Beads, the tickets in work and the oldest work in progress', () => {
  const [flow] = roadmapNodes(frontierData());
  assert.ok(hasClass(flow, 'roadmap-flow'), 'the flow is on top');
  const text = textOf(flow);
  assert.match(text, /5 closed in 7 days/);
  assert.match(text, /2 tickets in work/);
  assert.match(text, /Oldest in progress: SPEC-f9 \(30 h\)/);
  assert.deepEqual(links(flow), [['SPEC-f9', '#/ticket/SPEC-f9']]);
  assert.match(textOf(flowSection({ stages: {}, closed_7d: 0, oldest_in_progress: null })), /0 closed in 7 days.*Nothing is in progress/);
  assert.equal(flowSection(undefined), null, 'an answer without a flow has no line');
  assert.deepEqual(flowParts({ stages: { review: 1, odd: 3 }, closed_7d: 1, oldest_in_progress: { id: 'SPEC-a', age_hours: 100 } }),
    { closed: '1 closed in 7 days', stages: ['1 ticket in review', '3 tickets at odd'], oldest: { id: 'SPEC-a', text: '4 d' } });
});

test('The "Ready now" line lists the ready Beads and a waiting Bead says what it waits for', () => {
  const section = find(roadmapNodes(frontierData()), (n) => n.tag === 'section' && n.getAttribute('data-change') === 'frontier');
  const ready = find(section, (n) => hasClass(n, 'roadmap-ready'));
  assert.equal(textOf(ready), 'Ready now: SPEC-f1, SPEC-f2');
  assert.deepEqual(links(ready), [['SPEC-f1', '#/ticket/SPEC-f1'], ['SPEC-f2', '#/ticket/SPEC-f2']]);
  const waiting = find(section, (n) => hasClass(n, 'roadmap-waiting'));
  assert.equal(textOf(waiting), 'SPEC-f3 waits for SPEC-f1, SPEC-f2');
  assert.deepEqual(links(waiting).map(([, href]) => href), ['#/ticket/SPEC-f3', '#/ticket/SPEC-f1', '#/ticket/SPEC-f2']);
  assert.match(textOf(find(section, (n) => hasClass(n, 'ticket-counts'))), /2 ready · 0 in work · 0 blocked · 1 waiting · 0 closed/);
});

test('A change with nothing ready says so, a done change has no frontier and the page has no control', () => {
  const data = frontierData();
  data.changes[0].tasks.forEach((t) => { t.ready = false; });
  assert.match(textOf(find(roadmapNodes(data), (n) => hasClass(n, 'roadmap-ready'))), /Ready now: nothing/);
  data.changes[0].state = 'done';
  assert.equal(find(roadmapNodes(data), (n) => hasClass(n, 'roadmap-frontier')), null);
  for (const tag of ['button', 'input', 'select', 'textarea', 'form']) assert.equal(find(roadmapNodes(frontierData()), (n) => n.tag === tag), null, tag);
});

test('An older answer without the new fields still renders as before', () => {
  const older = clone(example.data);
  delete older.flow;
  delete older.order;
  for (const change of older.changes) {
    for (const key of ['ready', 'in_work', 'blocked', 'waiting', 'closed']) delete change[key];
    for (const task of change.tasks) { delete task.ready; delete task.blockers; }
  }
  assert.equal(frontierOf(older.changes[0]), null);
  const nodes = roadmapNodes(older);
  assert.equal(find(nodes, (n) => hasClass(n, 'roadmap-flow') || hasClass(n, 'roadmap-frontier')), null);
  assert.equal(nodes.length, older.changes.length + 1, 'every change and the archive, as before');
});

test('The shipped example shows its flow and the Bead that waits', () => {
  const nodes = roadmapNodes(example.data);
  assert.match(textOf(nodes[0]), /5 closed in 7 days/);
  assert.match(textOf(find(nodes, (n) => hasClass(n, 'roadmap-waiting'))), /SPEC-e003 waits for SPEC-e002/);
});

test('Hostile ids and stage names stay text', () => {
  const data = frontierData();
  data.flow = { stages: { '<img src=x>': 1 }, closed_7d: 1, oldest_in_progress: { id: '<script>', age_hours: 1 } };
  data.changes[0].tasks[2].blockers = ['<b>x</b>'];
  const nodes = roadmapNodes(data);
  const all = findAll(nodes, () => true).map((n) => n.tag);
  assert.ok(!all.includes('img') && !all.includes('script') && !all.includes('b'));
});
