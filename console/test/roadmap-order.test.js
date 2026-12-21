// TASK-CFG-002 (small, pure): the chart of the order of work built from `order` of the roadmap answer.
// TASK-CFG-003 (small, pure): moving a change: the target check, the drag marks, the "Move" menu, the
// busy state and the words of an outcome, on the fake DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';

const { roadmapNodes, orderSection, moveMenu, beginDrag } = await import('../web/views/roadmap.js');
const {
  orderModel, stepOf, evidenceText, ORDER_NOTE, moveContext, moveChoices, moveOutcome, moveTargets, proposedSteps, targetCheck,
  createMover, sameShownOrder,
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
  assert.deepEqual(steps.map((s) => textOf(find(s, (n) => hasClass(n, 'order-step-title')))), ['Schritt 1', 'Schritt 2']);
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
  assert.match(textOf(item('beta')), /Vorgeschlagen/);
  assert.doesNotMatch(textOf(item('alpha')), /Vorgeschlagen/, 'a recorded placement carries no mark');
  assert.match(textOf(item('gamma')), /Wartet auf alpha: SPEC-c1 \(TASK-C-001\) waits on SPEC-a1 \(TASK-A-001\)/);
  assert.match(textOf(item('gamma')), /Konflikte mit beta: both rewrite the router/);
  assert.match(textOf(item('beta')), /Konflikte mit gamma: both rewrite the router/);
  assert.match(textOf(item('delta')), /Warnung: now waits on alpha; move it/);
  assert.match(textOf(item('delta')), /through SPEC-b1/);
  const note = textOf(find(chart, (n) => hasClass(n, 'order-note')));
  assert.match(note, /Die Reihenfolge hält .* fest/);
  assert.match(note, /Sie steuert noch nicht, welche Arbeit startet/);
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
  assert.match(textOf(orderSection({ version: 0, steps: [] })), /Keine Änderung ist offen\./);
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
const stepNode = (chart, number) => find(chart, (n) => hasClass(n, 'order-step') && n.getAttribute('data-step') === String(number));
const gapNode = (chart, placement, number) => find(chart, (n) => hasClass(n, 'order-gap') && n.getAttribute('data-drop') === placement
  && n.getAttribute('data-step') === String(number));
const reasonIn = (node) => textOf(find(node, (n) => hasClass(n, 'order-target-reason')));
const statusOf = (chart) => textOf(find(chart, (n) => hasClass(n, 'order-drag-status')));
const itemNode = (chart, change) => find(chart, (n) => hasClass(n, 'order-item') && n.getAttribute('data-change') === change);
const buttonLabelled = (root, label) => find(root, (n) => n.tag === 'button' && textOf(n) === label);

test('The browser check follows the rules of nogg', () => {
  const context = moveContext(order());
  assert.deepEqual([...context.steps], [['alpha', 1], ['beta', 1], ['gamma', 2], ['delta', 2]]);
  assert.equal(context.version, 2);
  const parallel = targetCheck(context, 'gamma', 'join', 1, 'en');
  assert.equal(parallel.code, 'must_not_run_in_parallel');
  assert.equal(parallel.reason, 'gamma must not run in parallel with alpha: gamma depends on alpha (SPEC-c1 (TASK-C-001) waits on SPEC-a1 (TASK-A-001))');
  const before = targetCheck(context, 'gamma', 'before', 1, 'en');
  assert.equal(before.code, 'would_run_before_prerequisite');
  assert.match(before.reason, /^gamma would run before alpha, which it depends on \(SPEC-c1/);
  assert.match(targetCheck(context, 'alpha', 'after', 2, 'en').reason, /^alpha would run after (delta|gamma), which depends on it/);
  assert.equal(targetCheck(context, 'gamma', 'join', 2).code, 'unchanged');
  assert.equal(targetCheck(context, 'zeta', 'join', 1).code, 'unknown_change');
  assert.equal(targetCheck(context, 'gamma', 'join', 3).code, 'plan_changed', 'a step the order shown does not have');
  assert.deepEqual(targetCheck(context, 'gamma', 'after', 2), { allowed: true });
  // A recorded conflict: beta may not join gamma, and the reason is the conflict's own.
  const conflict = targetCheck(context, 'beta', 'join', 2, 'en');
  assert.deepEqual(conflict, { allowed: false, code: 'must_not_run_in_parallel', reason: 'beta must not run in parallel with gamma: both rewrite the router' });
  // The order after a move is nogg's: a new step before step 1, the rest following, no gap left.
  assert.deepEqual([...proposedSteps(context.steps, 'delta', 'before', 1)], [['alpha', 2], ['beta', 2], ['gamma', 3], ['delta', 1]]);
  assert.deepEqual(moveTargets(context).map((t) => t.label),
    ['Neuer Schritt vor Schritt 1', 'In Schritt 1', 'Neuer Schritt vor Schritt 2', 'In Schritt 2', 'Neuer Schritt nach Schritt 2']);
  assert.equal(moveContext(undefined), null);
});

// TASK-AIC-005: every refused move's reason is German on a German page and English on an English
// one, and names the changes and the evidence.
test('Each refused move reason is localized and names the changes', () => {
  const context = moveContext(order());
  const de = (placement, change, step) => targetCheck(context, change, placement, step).reason;
  assert.equal(de('join', 'zeta', 1), 'zeta ist auf der Roadmap nicht offen');
  assert.equal(targetCheck(context, 'zeta', 'join', 1, 'en').reason, 'zeta is not open on the Roadmap');
  assert.equal(de('join', 'gamma', 2), 'gamma steht schon dort.');
  assert.equal(targetCheck(context, 'gamma', 'join', 2, 'en').reason, 'gamma already is there.');
  assert.equal(de('join', 'gamma', 3), 'Dieser Schritt ist nicht in der angezeigten Reihenfolge; lies sie neu.');
  assert.equal(de('join', 'gamma', 1), 'gamma darf nicht parallel zu alpha laufen: gamma hängt von alpha ab (SPEC-c1 (TASK-C-001) waits on SPEC-a1 (TASK-A-001))');
  assert.equal(de('before', 'gamma', 1), 'gamma würde vor alpha laufen, von dem es abhängt (SPEC-c1 (TASK-C-001) waits on SPEC-a1 (TASK-A-001))');
  assert.match(de('after', 'alpha', 2), /^alpha würde nach (delta|gamma) laufen, das von ihm abhängt \(SPEC-/);
  assert.equal(de('join', 'beta', 2), 'beta darf nicht parallel zu gamma laufen: both rewrite the router');
});

test('The refusal is shown as the reason, and every ended move reads the order again', () => {
  const reason = 'c must not run in parallel with a: c depends on a (SPEC-c1 (TASK-C-001) waits on SPEC-a1 (TASK-A-001))';
  assert.deepEqual(moveOutcome({ state: 'refused', code: 'must_not_run_in_parallel', message: reason }),
    { kind: 'warning', text: `Nicht verschoben: ${reason}`, reread: true });
  const stale = moveOutcome({ state: 'refused', code: 'plan_changed', message: 'the plan is at version 5, not 4; read the order again' });
  assert.equal(stale.reread, true);
  assert.match(stale.text, /^Die Reihenfolge hat sich seit dem Lesen geändert/);
  assert.equal(moveOutcome({ state: 'done', code: 'ok', message: 'moved d to a new step 1 (plan version 1)' }).text,
    'Moved d to a new step 1 (plan version 1).');
  assert.equal(moveOutcome({ state: 'refused', code: 'unchanged', message: 'x' }).kind, 'info');
  assert.deepEqual(moveOutcome({ state: 'failed', code: 'timeout', message: 'nogg ticket roadmap did not answer' }),
    { kind: 'danger', text: 'Die Verschiebung wurde nicht abgeschlossen: nogg ticket roadmap did not answer.', reread: true });
  assert.equal(moveOutcome({ state: 'error', code: 'csrf_required', message: '' }).kind, 'danger');
  assert.equal(moveOutcome({ state: 'cancelled' }), null);
});

test('The target is marked before the drop', () => {
  const controls = controlsFor(order());
  const chart = orderSection(order(), controls);
  const drag = beginDrag(chart, controls.context, 'gamma', controls.onMove);
  const steps = find(chart, (n) => hasClass(n, 'order-steps'));
  assert.ok(hasClass(steps, 'order-dragging'), 'the gaps show while a drag runs');
  assert.ok(hasClass(itemNode(chart, 'gamma'), 'order-dragged'));
  // Over step 1, where alpha is: marked as not allowed, with the reason, before any drop.
  const verdict = drag.over(stepNode(chart, 1));
  assert.equal(verdict.code, 'must_not_run_in_parallel');
  assert.ok(hasClass(stepNode(chart, 1), 'order-target-forbidden'));
  const reason = 'Nicht erlaubt: gamma darf nicht parallel zu alpha laufen: gamma hängt von alpha ab (SPEC-c1 (TASK-C-001) waits on SPEC-a1 (TASK-A-001))';
  assert.equal(reasonIn(stepNode(chart, 1)), reason);
  assert.equal(statusOf(chart), reason, 'the reason is announced too');
  // On to the gap after step 2: the step is cleared, the gap is marked as allowed.
  drag.over(gapNode(chart, 'after', 2));
  assert.ok(!hasClass(stepNode(chart, 1), 'order-target-forbidden'));
  assert.equal(reasonIn(stepNode(chart, 1)), '');
  assert.ok(hasClass(gapNode(chart, 'after', 2), 'order-target-ok'));
  assert.equal(reasonIn(gapNode(chart, 'after', 2)), 'Zum Verschieben ablegen: gamma, Neuer Schritt nach Schritt 2');
  // Dropping on the forbidden step moves nothing and says why.
  drag.over(stepNode(chart, 1));
  drag.drop();
  assert.deepEqual(controls.calls, [], 'a forbidden target is never sent');
  assert.match(statusOf(chart), /^Nicht verschoben: gamma darf nicht parallel zu alpha laufen/);
  assert.ok(!hasClass(steps, 'order-dragging') && !hasClass(stepNode(chart, 1), 'order-target-forbidden'), 'the marks end with the drag');
  // A drop on an allowed gap moves.
  const again = beginDrag(chart, controls.context, 'gamma', controls.onMove);
  again.over(gapNode(chart, 'after', 2));
  again.drop();
  assert.deepEqual(controls.calls, [['gamma', 'after', 2]]);
  // Over nothing, or cancelled, nothing moves.
  const third = beginDrag(chart, controls.context, 'beta', controls.onMove);
  third.over(stepNode(chart, 2));
  assert.equal(reasonIn(stepNode(chart, 2)), 'Nicht erlaubt: beta darf nicht parallel zu gamma laufen: both rewrite the router');
  third.cancel();
  assert.equal(reasonIn(stepNode(chart, 2)), '');
  assert.equal(beginDrag(chart, controls.context, 'beta', controls.onMove).drop(), null);
  assert.equal(controls.calls.length, 1);
});

test('The menu moves without a drag', () => {
  const four = { version: 0, steps: [{ step: 1, changes: [{ name: 'a', placement: 'suggested' }, { name: 'b', placement: 'suggested' }] },
    { step: 2, changes: [{ name: 'c', placement: 'suggested' }, { name: 'd', placement: 'suggested' }] }], dependencies: [], conflicts: [] };
  const controls = controlsFor(four);
  const chart = orderSection(four, controls);
  const menu = find(itemNode(chart, 'd'), (n) => n.tag === 'details' && hasClass(n, 'order-move'));
  assert.equal(textOf(find(menu, (n) => n.tag === 'summary')), 'Verschieben', 'a disclosure the keyboard opens');
  assert.deepEqual(findAll(menu, (n) => n.tag === 'button').map(textOf),
    ['Neuer Schritt vor Schritt 1', 'In Schritt 1', 'Neuer Schritt vor Schritt 2', 'Neuer Schritt nach Schritt 2'], 'a choice that changes nothing is left out');
  buttonLabelled(menu, 'Neuer Schritt vor Schritt 1').listeners.click[0]();
  assert.deepEqual(controls.calls, [['d', 'before', 1]]);
  assert.deepEqual([...proposedSteps(controls.context.steps, 'd', 'before', 1)].sort(), [['a', 2], ['b', 2], ['c', 3], ['d', 1]],
    'd is alone in the new step 1 and the others follow it');
  // Every item has its menu and its drag handle; the handle is for the pointer only.
  for (const name of ['a', 'b', 'c', 'd']) {
    assert.ok(find(itemNode(chart, name), (n) => hasClass(n, 'order-move')), name);
    assert.equal(find(itemNode(chart, name), (n) => hasClass(n, 'order-handle')).getAttribute('aria-hidden'), 'true');
  }
});

test('A forbidden choice of the menu is disabled and says why', () => {
  const controls = controlsFor(order());
  const menu = moveMenu({ name: 'gamma' }, controls);
  const join = buttonLabelled(menu, 'In Schritt 1');
  assert.equal(join.getAttribute('aria-disabled'), 'true');
  assert.ok(!join.hasAttribute('disabled'), 'still focusable, so a keyboard user can try it and hear the reason');
  const reason = find(menu, (n) => n.getAttribute('id') === join.getAttribute('aria-describedby'));
  assert.equal(textOf(reason), 'Nicht erlaubt: gamma darf nicht parallel zu alpha laufen: gamma hängt von alpha ab (SPEC-c1 (TASK-C-001) waits on SPEC-a1 (TASK-A-001))');
  assert.ok(!buttonLabelled(menu, 'Neuer Schritt nach Schritt 2').hasAttribute('aria-disabled'));
  assert.deepEqual(moveChoices(controls.context, 'gamma').filter((c) => c.allowed).map((c) => c.label), ['Neuer Schritt vor Schritt 2', 'Neuer Schritt nach Schritt 2']);
});

test('A busy control says so', () => {
  const controls = controlsFor(order(), { busy: { change: 'gamma', text: 'Moving…' } });
  const chart = orderSection(order(), controls);
  const moving = find(itemNode(chart, 'gamma'), (n) => n.tag === 'button');
  assert.equal(moving.getAttribute('aria-busy'), 'true');
  assert.ok(moving.hasAttribute('disabled'));
  assert.equal(textOf(moving), 'Moving…');
  for (const name of ['alpha', 'beta', 'delta']) {
    const other = find(itemNode(chart, name), (n) => n.tag === 'button');
    assert.ok(other.hasAttribute('disabled'), `${name} waits for the running move`);
    assert.equal(other.getAttribute('aria-busy'), null);
  }
  assert.equal(find(chart, (n) => hasClass(n, 'order-handle')), null, 'no drag starts while a move runs');
  assert.equal(find(chart, (n) => n.tag === 'details' && hasClass(n, 'order-move')), null);
});

test('The outcome of a move is a notice above the steps, as text', () => {
  const chart = orderSection(order(), controlsFor(order(), { note: { kind: 'warning', text: 'Not moved: <b>x</b>' } }));
  const shown = find(chart, (n) => hasClass(n, 'order-outcome'));
  assert.equal(shown.getAttribute('role'), 'alert');
  assert.equal(textOf(shown), 'Not moved: <b>x</b>');
  assert.equal(find(chart, (n) => n.tag === 'b'), null);
});

test('A hostile name gets no control', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const bad = order();
  bad.steps[0].changes[0].name = hostile;
  const controls = controlsFor(bad);
  assert.ok(!controls.context.steps.has(hostile));
  const chart = orderSection(bad, controls);
  assert.equal(findAll(chart, (n) => n.tag === 'img').length, 0);
  const item = find(chart, (n) => hasClass(n, 'order-item') && n.getAttribute('data-change') === hostile);
  assert.equal(find(item, (n) => n.tag === 'button' || n.tag === 'details' || hasClass(n, 'order-handle')), null);
});

// The page's move logic (review of SPEC-tsz5): the version sent is the version of the order on the
// screen, read before anything repaints, and the busy state ends however the run ends.
const moverOf = (overrides = {}) => {
  const calls = { run: [], show: 0, reread: 0 };
  const mover = createMover({
    shown: () => moveContext(order()),
    run: async (fields) => {
      calls.run.push(fields);
      return { state: 'done', message: 'moved gamma to a new step 3 (plan version 3)' };
    },
    show: () => { calls.show += 1; },
    reread: async () => { calls.reread += 1; },
    ...overrides,
  });
  return { mover, calls };
};

test('The move sends the plan version of the order shown', async () => {
  const older = moveContext(order());
  const newer = moveContext({ ...order(), version: 3, steps: [{ step: 1, changes: [{ name: 'gamma' }] }, ...order().steps] });
  let shown = older;
  // A newer read waiting behind a drag is painted by the first repaint inside the move; the fields
  // were taken before it.
  const { mover, calls } = moverOf({ shown: () => shown, latest: () => older, show: () => { shown = newer; } });
  const sent = await mover.move('gamma', 'after', 2);
  assert.deepEqual(calls.run, [{ change: 'gamma', placement: 'after', step: 2, version: 2 }]);
  assert.deepEqual(sent, calls.run[0]);
  assert.equal(mover.state.note.kind, 'success');
});

test('A newer, different order read during a drag is not moved on', async () => {
  const shown = moveContext(order());
  const renumbered = { ...order(), steps: [order().steps[1], order().steps[0]].map((step, i) => ({ ...step, step: i + 1 })) };
  for (const latest of [moveContext({ ...order(), version: 3 }), moveContext(renumbered)]) {
    const { mover, calls } = moverOf({ shown: () => shown, latest: () => latest });
    assert.equal(await mover.move('gamma', 'after', 2), null);
    assert.deepEqual(calls.run, [], 'nothing is sent');
    assert.equal(mover.state.note.kind, 'warning');
    assert.match(mover.state.note.text, /Reihenfolge hat sich während des Verschiebens geändert/);
    assert.equal(calls.show, 1, 'the newer order is painted');
  }
  // The same order read again (an ordinary refresh) does not stop the move.
  const same = moverOf({ shown: () => shown, latest: () => moveContext(order()) });
  await same.mover.move('gamma', 'after', 2);
  assert.equal(same.calls.run.length, 1);
  assert.equal(sameShownOrder(shown, moveContext(order())), true);
  assert.equal(sameShownOrder(shown, null), false);
});

test('The busy state ends however the move ends, and one move runs at a time', async () => {
  let release;
  const { mover, calls } = moverOf({ run: (fields) => { calls.run.push(fields); return new Promise((resolve) => { release = resolve; }); } });
  const first = mover.move('gamma', 'after', 2);
  assert.deepEqual(mover.state.moving, { change: 'gamma', text: 'Wird verschoben …' });
  assert.equal(await mover.move('delta', 'after', 2), null, 'a second move waits for nothing and sends nothing');
  release({ state: 'refused', code: 'plan_changed', message: 'the plan changed: version 3' });
  await first;
  assert.equal(calls.run.length, 1);
  assert.equal(mover.state.moving, null);
  assert.match(mover.state.note.text, /^Die Reihenfolge hat sich seit dem Lesen geändert/);
  assert.equal(calls.reread, 1, 'a refused move reads the order again');

  const lost = moverOf({ run: async () => { throw new TypeError('Failed to fetch'); } });
  await lost.mover.move('gamma', 'after', 2);
  assert.equal(lost.mover.state.moving, null, 'a failed request does not leave the page busy');
  assert.equal(lost.mover.state.note.kind, 'danger');
  assert.equal(lost.mover.state.note.text, 'Die Verschiebung wurde nicht abgeschlossen: Die Console war nicht erreichbar.');
  assert.doesNotMatch(lost.mover.state.note.text, /Failed to fetch/);
  assert.equal(lost.calls.reread, 1);
});

test('A move that ends after the page was left changes nothing on it', async () => {
  let active = true;
  const { mover, calls } = moverOf({
    active: () => active,
    run: async () => { active = false; return { state: 'done', message: 'moved' }; },
  });
  await mover.move('gamma', 'after', 2);
  assert.equal(calls.show, 1, 'only the busy paint before the run');
  assert.equal(calls.reread, 0);
  assert.equal(mover.state.moving, null);
  active = false;
  assert.equal(await mover.move('gamma', 'after', 2), null);
});

// TASK-NCW-006: the roadmap and the graph are two views of the same work.
const { AUTHORITY_NOTE, ORDER_LEGEND, orderText, rowFacts } = await import('../web/roadmap-order.js');
const { rowFactsText, changeSection } = await import('../web/views/roadmap.js');
const { resetSelection, selectChange, selectedChange, onSelectionChange } = await import('../web/workspace-selection.js');

test('A keyboard move into a conflicting step names the conflicting change and sends nothing', async () => {
  const theOrder = order();
  const controls = controlsFor(theOrder);
  const menu = moveMenu({ name: 'beta' }, controls);
  const forbidden = buttonLabelled(menu, 'In Schritt 2');
  assert.equal(forbidden.getAttribute('aria-disabled'), 'true');
  const reason = find(menu, (n) => n.getAttribute('id') === forbidden.getAttribute('aria-describedby'));
  assert.match(textOf(reason), /beta darf nicht parallel zu gamma laufen: both rewrite the router/);
  // Activating it (Enter or Space on a button is a click) runs the mover, which checks again and only explains.
  const calls = [];
  const mover = createMover({ shown: () => moveContext(theOrder), run: async (fields) => { calls.push(fields); return { state: 'done' }; },
    show: () => {}, reread: async () => {} });
  forbidden.listeners.click[0] = () => mover.move('beta', 'join', 2);
  await forbidden.listeners.click[0]();
  assert.deepEqual(calls, [], 'no move and no launch');
  assert.match(mover.state.note.text, /^Nicht verschoben: beta darf nicht parallel zu gamma laufen: both rewrite the router/);
});

test('The chart says that its order authorises nothing and carries a legend and a text alternative', () => {
  const chart = chartOf(data());
  const authority = textOf(find(chart, (n) => hasClass(n, 'order-authority')));
  assert.match(authority, /Eine Änderung hier zu sortieren, genehmigt, startet und gibt sie nicht frei/);
  assert.match(authority, /Ein Start braucht eine eigene Freigabe und durchläuft die Warteschlangenprüfungen/);
  const legend = find(chart, (n) => hasClass(n, 'order-legend'));
  assert.deepEqual(findAll(legend, (n) => n.tag === 'dt').map(textOf), ['Schritt N', 'Vorgeschlagen', 'Wartet auf', 'Warnung', 'Konflikte mit']);
  const alternative = find(chart, (n) => hasClass(n, 'order-text'));
  assert.deepEqual(findAll(alternative, (n) => hasClass(n, 'order-text-steps')).flatMap((n) => findAll(n, (m) => m.tag === 'li')).map(textOf),
    ['Schritt 1: alpha and beta, nebeneinander.', 'Schritt 2: gamma and delta, nebeneinander.']);
  const reasons = findAll(alternative, (n) => hasClass(n, 'order-text-reasons')).flatMap((n) => findAll(n, (m) => m.tag === 'li')).map(textOf);
  assert.equal(reasons.length, 3, 'beta, gamma and delta have reasons');
  assert.match(reasons.join('\n'), /gamma \(Schritt 2\): Wartet auf alpha[^\n]*Konflikte mit beta: both rewrite the router/);
  assert.equal(orderText(null), null);
});

test('A change row is compact and carries its order facts as words', () => {
  const model = orderModel(order());
  assert.deepEqual(rowFacts(model, 'gamma'), { step: 2, suggested: true, waits: 1, conflicts: 1, warnings: 0 });
  assert.equal(rowFactsText(rowFacts(model, 'gamma')), 'Schritt 2 · Vorgeschlagen · wartet auf 1 · Konflikte mit 1');
  assert.equal(rowFactsText(rowFacts(model, 'delta')), 'Schritt 2 · wartet auf 1 · 1 Warnung');
  assert.equal(rowFacts(model, 'nobody'), null);
  const change = example.data.changes[0];
  const row = changeSection(change, 0, { selected: null, onSelect: () => {}, facts: () => rowFacts(model, 'alpha') });
  assert.ok(find(row, (n) => hasClass(n, 'roadmap-row-facts')));
  const more = find(row, (n) => n.tag === 'details' && hasClass(n, 'roadmap-more'));
  assert.ok(more && !more.hasAttribute('open'), 'the summary, tickets and task list fold into Details');
  assert.ok(find(more, (n) => hasClass(n, 'roadmap-tasks')) || find(more, (n) => hasClass(n, 'group-empty')));
});

// TASK-CS2-003: "Plan lesen" sits in the facts line, and a row has one graph control, not a toggle beside it.
test('A change row shows "Plan lesen" with Details closed and one graph control', () => {
  const change = example.data.changes[0];
  const row = changeSection(change, 0, { selected: null, onSelect: () => {}, facts: () => null });
  const facts = find(row, (n) => hasClass(n, 'roadmap-row-facts'));
  const read = find(facts, (n) => hasClass(n, 'plan-read-link'));
  assert.ok(read, 'the plan link is in the facts line');
  assert.equal(textOf(read), 'Plan lesen');
  assert.match(read.getAttribute('href'), /^#\/plan\//);
  const more = find(row, (n) => n.tag === 'details' && hasClass(n, 'roadmap-more'));
  assert.equal(find(more, (n) => hasClass(n, 'plan-read-link')), null, 'not hidden in Details');
  const graph = findAll(row, (n) => hasClass(n, 'roadmap-graph-link') || hasClass(n, 'select-change'));
  assert.equal(graph.length, 1, 'one graph control per row');
  assert.ok(hasClass(graph[0], 'roadmap-graph-link'));
  assert.equal(textOf(graph[0]), 'Im Graph zeigen');
  const bare = changeSection(change, 0);
  assert.ok(find(find(bare, (n) => hasClass(n, 'roadmap-row-facts')), (n) => hasClass(n, 'plan-read-link')), 'without a selection too');
});

test('Selecting a change marks it in the row and in the chart, with words, and a second press clears it', () => {
  resetSelection();
  const seen = [];
  const stop = onSelectionChange((name) => seen.push(name));
  const names = findAll(roadmapNodes(data()), (n) => hasClass(n, 'roadmap-change')).map((n) => n.getAttribute('data-change'));
  assert.ok(names.length > 0);
  const selection = { selected: null, onSelect: selectChange };
  const target = 'gamma';
  const pick = (nodes) => find(nodes, (n) => hasClass(n, 'select-change') && n.getAttribute('data-change') === target);
  const before = roadmapNodes(data(), null, selection);
  assert.equal(pick(before).getAttribute('aria-pressed'), 'false');
  pick(before).listeners.click[0]();
  assert.equal(selectedChange(), 'gamma');
  const after = roadmapNodes(data(), null, { ...selection, selected: selectedChange() });
  assert.equal(pick(after).getAttribute('aria-pressed'), 'true');
  assert.equal(textOf(pick(after)), 'Ausgewählt');
  const item = find(after, (n) => hasClass(n, 'order-item') && n.getAttribute('data-change') === 'gamma');
  assert.equal(item.getAttribute('aria-current'), 'true');
  assert.ok(hasClass(item, 'order-selected'));
  pick(after).listeners.click[0]();
  assert.equal(selectedChange(), null);
  assert.deepEqual(seen, ['gamma', null]);
  stop();
  resetSelection();
});

test('A selection of an odd shape selects nothing', () => {
  resetSelection();
  assert.equal(selectChange('<img src=x>'), false);
  assert.equal(selectedChange(), null);
  assert.equal(selectChange('alpha'), true);
  assert.equal(selectChange('alpha'), false, 'the same change is no change');
  resetSelection();
});
