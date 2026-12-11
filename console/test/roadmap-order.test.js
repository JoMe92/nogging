// TASK-CFG-002 (small, pure): the chart of the order of work built from `order` of the roadmap answer.
// TASK-CFG-003 (small, pure): moving a change: the target check and the words of an outcome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';

const { roadmapNodes, orderSection } = await import('../web/views/roadmap.js');
const {
  orderModel, stepOf, evidenceText, ORDER_NOTE, moveContext, moveChoices, moveOutcome, moveTargets, proposedSteps, targetCheck,
} = await import('../web/roadmap-order.js');

const here = dirname(fileURLToPath(import.meta.url));
const example = JSON.parse(readFileSync(join(here, '../../schemas/console-api/v1/examples/roadmap.json'), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));
const evidence = { bead: 'SPEC-c1', task: 'TASK-C-001', waits_on: 'SPEC-a1', waits_on_task: 'TASK-A-001', via: [] };

const order = () => ({
  version: 2,
  steps: [
    { step: 1, changes: [{ name: 'alpha', placement: 'recorded' }, { name: 'beta', placement: 'suggested' }] },
    { step: 2, changes: [{ name: 'gamma', placement: 'suggested' }, { name: 'delta', placement: 'recorded' }] },
  ],
  dependencies: [{ change: 'gamma', depends_on: 'alpha', evidence }, { change: 'delta', depends_on: 'alpha', evidence: { ...evidence, via: ['SPEC-b1'] } }],
  conflicts: [{ changes: ['beta', 'gamma'], reason: 'both rewrite the router' }],
  warnings: [{ change: 'delta', waits_on: 'alpha', step: 2, waits_on_step: 2, message: 'now waits on alpha; move it', evidence }],
});

const data = (extra) => ({ ...clone(example.data), order: order(), ...extra });
const chartOf = (answer) => find(roadmapNodes(answer), (n) => hasClass(n, 'roadmap-order'));
const itemsOf = (step) => findAll(step, (n) => hasClass(n, 'order-item')).map((n) => n.getAttribute('data-change'));

test('Parallel work is side by side', () => {
  const chart = chartOf(data());
  const steps = findAll(chart, (n) => hasClass(n, 'order-step'));
  assert.deepEqual(steps.map((s) => s.getAttribute('data-step')), ['1', '2']);
  assert.deepEqual(itemsOf(steps[0]), ['alpha', 'beta']);
  assert.deepEqual(itemsOf(steps[1]), ['gamma', 'delta']);
  assert.deepEqual(steps.map((s) => textOf(find(s, (n) => hasClass(n, 'order-step-title')))), ['Step 1', 'Step 2']);
  assert.doesNotMatch(textOf(chart), /\d{4}-\d{2}-\d{2}|\b\d+ ?(days?|hours?|weeks?|h|d)\b/i, 'no date and no duration');
});

test('A phone shows steps as a list above the list of changes', () => {
  const nodes = roadmapNodes(data());
  const layout = find(nodes, (n) => hasClass(n, 'roadmap-layout'));
  const [first, second] = layout.children.filter((n) => n.tag);
  assert.ok(hasClass(first, 'roadmap-order'), 'the chart comes first in reading order');
  assert.ok(hasClass(second, 'roadmap-list'));
  assert.equal(find(first, (n) => n.tag === 'ol' && hasClass(n, 'order-steps')).tag, 'ol');
  assert.equal(findAll(first, (n) => n.tag === 'li' && hasClass(n, 'order-step')).length, 2);
  assert.ok(find(second, (n) => hasClass(n, 'roadmap-change')), 'the list of changes follows');
  const css = readFileSync(join(here, '../web/views/roadmap.css'), 'utf8');
  assert.match(css, /@media \(min-width: 1024px\) \{[^@]*\.roadmap-order \{ grid-column: 2/, 'beside the list only on a wide screen');
});

test('The suggested, waiting, warning and conflict marks are text', () => {
  const chart = chartOf(data());
  const item = (n) => find(chart, (x) => hasClass(x, 'order-item') && x.getAttribute('data-change') === n);
  assert.match(textOf(item('beta')), /Suggested/);
  assert.doesNotMatch(textOf(item('alpha')), /Suggested/, 'a recorded placement carries no mark');
  assert.match(textOf(item('gamma')), /Waits on alpha: SPEC-c1 \(TASK-C-001\) waits on SPEC-a1 \(TASK-A-001\)/);
  assert.match(textOf(item('gamma')), /Conflicts with beta: both rewrite the router/);
  assert.match(textOf(item('beta')), /Conflicts with gamma: both rewrite the router/);
  assert.match(textOf(item('delta')), /Warning: now waits on alpha; move it/);
  assert.match(textOf(item('delta')), /through SPEC-b1/);
  assert.equal(textOf(find(chart, (n) => hasClass(n, 'order-note'))), ORDER_NOTE);
  assert.match(ORDER_NOTE, /does not yet steer which work starts/);
});

test('Hostile text stays text and the chart has no control', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const bad = order();
  bad.steps[0].changes[0].name = hostile;
  bad.conflicts = [{ changes: [hostile, 'beta'], reason: hostile }];
  const chart = orderSection(bad);
  assert.equal(findAll(chart, (n) => n.tag === 'img').length, 0);
  assert.match(textOf(chart), /<img src=x onerror=alert\(1\)>/);
  for (const tag of ['button', 'input', 'select', 'form', 'a']) assert.equal(find(chart, (n) => n.tag === tag), null, tag);
});

test('The model reads a missing, empty or odd order without failing', () => {
  assert.equal(orderModel(undefined), null);
  assert.equal(orderModel({}), null);
  assert.equal(orderSection(undefined), null, 'an older server has no chart');
  assert.equal(orderModel({ version: 0, steps: [] }).empty, true);
  assert.match(textOf(orderSection({ version: 0, steps: [] })), /No change is open\./);
  const odd = orderModel({ steps: [null, { step: 'x', changes: [null, { name: 'a' }] }], dependencies: [null], warnings: 'no', conflicts: [{ changes: ['a'] }] });
  assert.deepEqual(odd.steps.map((s) => [s.number, s.items.map((i) => i.name)]), [[1, ['a']]], 'a step with no valid number is numbered by its place');
  assert.equal(evidenceText(null), '');
  assert.deepEqual(stepOf(orderModel(order()), 'gamma'), { number: 2, suggested: true });
  assert.equal(stepOf(orderModel(order()), 'zeta'), null);
});

test('Without an order the page is the list alone, and with one the flow stays on top', () => {
  const plain = roadmapNodes(clone({ ...example.data, order: undefined }));
  assert.equal(find(plain, (n) => hasClass(n, 'roadmap-layout')), null);
  assert.ok(hasClass(plain[0], 'roadmap-flow'));
  assert.ok(hasClass(roadmapNodes(data())[0], 'roadmap-flow'));
});

test('The example order draws', () => {
  const chart = orderSection(example.data.order);
  assert.ok(chart, 'the example carries an order');
  assert.equal(findAll(chart, (n) => hasClass(n, 'order-step')).length, example.data.order.steps.length);
});

// --- TASK-CFG-003: moving a change -------------------------------------------------------------

const moves = () => {
  const calls = [];
  return { calls, onMove: (...args) => calls.push(args) };
};
const controlsFor = (theOrder, extra = {}) => ({ context: moveContext(theOrder), ...moves(), ...extra });

test('The browser check follows the rules of nogg', () => {
  const context = moveContext(order());
  assert.deepEqual([...context.steps], [['alpha', 1], ['beta', 1], ['gamma', 2], ['delta', 2]]);
  assert.equal(context.version, 2);
  const parallel = targetCheck(context, 'gamma', 'join', 1);
  assert.equal(parallel.code, 'must_not_run_in_parallel');
  assert.equal(parallel.reason, 'gamma must not run in parallel with alpha: gamma depends on alpha (SPEC-c1 (TASK-C-001) waits on SPEC-a1 (TASK-A-001))');
  const before = targetCheck(context, 'gamma', 'before', 1);
  assert.equal(before.code, 'would_run_before_prerequisite');
  assert.match(before.reason, /^gamma would run before alpha, which it depends on \(SPEC-c1/);
  assert.match(targetCheck(context, 'alpha', 'after', 2).reason, /^alpha would run after (delta|gamma), which depends on it/);
  assert.equal(targetCheck(context, 'gamma', 'join', 2).code, 'unchanged');
  assert.equal(targetCheck(context, 'zeta', 'join', 1).code, 'unknown_change');
  assert.equal(targetCheck(context, 'gamma', 'join', 3).code, 'plan_changed', 'a step the order shown does not have');
  assert.deepEqual(targetCheck(context, 'gamma', 'after', 2), { allowed: true });
  // A recorded conflict: beta may not join gamma, and the reason is the conflict's own.
  const conflict = targetCheck(context, 'beta', 'join', 2);
  assert.deepEqual(conflict, { allowed: false, code: 'must_not_run_in_parallel', reason: 'beta must not run in parallel with gamma: both rewrite the router' });
  // The order after a move is nogg's: a new step before step 1, the rest following, no gap left.
  assert.deepEqual([...proposedSteps(context.steps, 'delta', 'before', 1)], [['alpha', 2], ['beta', 2], ['gamma', 3], ['delta', 1]]);
  assert.deepEqual(moveTargets(context).map((t) => t.label),
    ['New step before step 1', 'Join step 1', 'New step before step 2', 'Join step 2', 'New step after step 2']);
  assert.equal(moveContext(undefined), null);
});

test('The refusal is shown as the reason, and every ended move reads the order again', () => {
  const reason = 'c must not run in parallel with a: c depends on a (SPEC-c1 (TASK-C-001) waits on SPEC-a1 (TASK-A-001))';
  assert.deepEqual(moveOutcome({ state: 'refused', code: 'must_not_run_in_parallel', message: reason }),
    { kind: 'warning', text: `Not moved: ${reason}`, reread: true });
  const stale = moveOutcome({ state: 'refused', code: 'plan_changed', message: 'the plan is at version 5, not 4; read the order again' });
  assert.equal(stale.reread, true);
  assert.match(stale.text, /^The order changed since it was read \(the plan is at version 5, not 4; read the order again\)\. The newer order is shown/);
  assert.equal(moveOutcome({ state: 'done', code: 'ok', message: 'moved d to a new step 1 (plan version 1)' }).text,
    'Moved d to a new step 1 (plan version 1).');
  assert.equal(moveOutcome({ state: 'refused', code: 'unchanged', message: 'x' }).kind, 'info');
  assert.deepEqual(moveOutcome({ state: 'failed', code: 'timeout', message: 'nogg ticket roadmap did not answer' }),
    { kind: 'danger', text: 'The move did not finish: nogg ticket roadmap did not answer.', reread: true });
  assert.equal(moveOutcome({ state: 'error', code: 'csrf_required', message: '' }).kind, 'danger');
  assert.equal(moveOutcome({ state: 'cancelled' }), null);
});
