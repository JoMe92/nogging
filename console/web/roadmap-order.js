// The order of work of the Roadmap (design Decisions 3 and 4), pure: the `order` of /api/v1/roadmap
// becomes the steps of the chart, each change with its marks (suggested, waits on, warning, conflict),
// and a move is checked against the same evidence: the target check that marks a forbidden drop target
// before the drop, the "Move" menu's choices and the words of a move's outcome. nogg's own check
// (`nogg ticket roadmap`, against the Beads of that moment) stays the authority. No dates, no durations,
// no DOM: views/roadmap.js draws it. Every string is plain text; nothing here builds markup.
import { plainText } from './ticket-format.js';
import { message as uiMessage } from './messages.js';

export const ORDER_NOTE = "The order is the Product Owner's recorded intent. It does not yet steer which work starts.";
/** What a chart edit never does: the roadmap and the graph show work, they do not authorise it. */
export const AUTHORITY_NOTE = 'Ordering a change here does not approve, release or start it. A start needs its own release and passes '
  + "the queue's checks; moving a change, in the chart or with the Move menu, only records intent.";

/** The legend of the chart: what a step and each mark mean, in words (never colour alone). */
export const ORDER_LEGEND = Object.freeze([
  { term: 'Step N', text: 'Changes in one step may run side by side; a later step follows the earlier ones.' },
  { term: 'Suggested', text: 'Placed by nogg from the dependencies, not yet recorded by the Product Owner.' },
  { term: 'Waits on', text: 'The change depends on another one, with the Beads that show it.' },
  { term: 'Warning', text: 'The recorded order disagrees with a dependency; move the change.' },
  { term: 'Conflicts with', text: 'Two changes touch the same files and must not share a step.' },
]);

const asArray = (value) => (Array.isArray(value) ? value : []);
const name = (value) => plainText(String(value ?? ''), 120);
const bead = (id, task) => (task ? `${plainText(String(id ?? ''), 80)} (${plainText(String(task), 80)})` : plainText(String(id ?? ''), 80));

/** One evidence chain as a sentence: "SPEC-c1 (TASK-C-001) waits on SPEC-a1 (TASK-A-001) through SPEC-b1". */
export function evidenceText(evidence) {
  if (!evidence || typeof evidence !== 'object') return '';
  const via = asArray(evidence.via).map((id) => plainText(String(id), 80));
  return `${bead(evidence.bead, evidence.task)} waits on ${bead(evidence.waits_on, evidence.waits_on_task)}${via.length ? ` through ${via.join(', ')}` : ''}`;
}

/**
 * The chart model of one `order`, or null when the answer has none (an older server). Steps come in
 * reading order; the changes of a step run in parallel. A mark is `{kind, text}` with kind
 * `suggested`, `waits`, `warning` or `conflict`.
 * @param {any} order
 */
export function orderModel(order) {
  if (!order || typeof order !== 'object' || !Array.isArray(order.steps)) return null;
  const dependencies = asArray(order.dependencies).filter((d) => d && typeof d === 'object');
  const warnings = asArray(order.warnings).filter((w) => w && typeof w === 'object');
  const conflicts = asArray(order.conflicts).filter((c) => c && Array.isArray(c.changes) && c.changes.length === 2);
  const steps = order.steps.filter((s) => s && typeof s === 'object').map((step, index) => ({
    number: Number.isInteger(step.step) && step.step > 0 ? step.step : index + 1,
    items: asArray(step.changes).filter((c) => c && typeof c === 'object').map((change) => {
      const own = name(change.name);
      const marks = [];
      if (change.placement === 'suggested') marks.push({ kind: 'suggested', text: 'Suggested' });
      for (const dep of dependencies.filter((d) => name(d.change) === own)) {
        marks.push({ kind: 'waits', text: `Waits on ${name(dep.depends_on)}: ${evidenceText(dep.evidence)}` });
      }
      for (const warning of warnings.filter((w) => name(w.change) === own)) {
        marks.push({ kind: 'warning', text: `Warning: ${plainText(String(warning.message ?? ''), 200)} (${evidenceText(warning.evidence)})` });
      }
      for (const conflict of conflicts) {
        const [a, b] = conflict.changes.map(name);
        if (a !== own && b !== own) continue;
        const reason = plainText(String(conflict.reason ?? ''), 200);
        marks.push({ kind: 'conflict', text: `Conflicts with ${a === own ? b : a}${reason ? `: ${reason}` : ''}` });
      }
      return { name: own, suggested: change.placement === 'suggested', marks };
    }),
  }));
  return { version: Number.isInteger(order.version) ? order.version : 0, steps, empty: steps.every((s) => s.items.length === 0) };
}

/**
 * The chart as plain sentences, for a reader who cannot see or use the chart: one line per step and
 * one line per change that has a mark. `{steps: string[], reasons: string[]}`; null without a model.
 * @param {ReturnType<typeof orderModel>} model
 */
export function orderText(model) {
  if (!model) return null;
  const filled = model.steps.filter((step) => step.items.length);
  return {
    steps: filled.map((step) => {
      const names = step.items.map((item) => item.name);
      return `Step ${step.number}: ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}, side by side` : names[0]}.`;
    }),
    reasons: filled.flatMap((step) => step.items.filter((item) => item.marks.some((mark) => mark.kind !== 'suggested'))
      .map((item) => `${item.name} (step ${step.number}): ${item.marks.filter((mark) => mark.kind !== 'suggested').map((mark) => mark.text).join('; ')}.`)),
  };
}

/** The compact facts of one change row: its step, whether it is suggested and what it waits on or conflicts with. */
export function rowFacts(model, change) {
  const found = stepOf(model, change);
  if (!found) return null;
  const item = model.steps.flatMap((step) => step.items).find((entry) => entry.name === change);
  const only = (kind) => item.marks.filter((mark) => mark.kind === kind);
  return {
    step: found.number,
    suggested: found.suggested,
    waits: only('waits').length,
    conflicts: only('conflict').length,
    warnings: only('warning').length,
  };
}

/** The step and the placement of one change in a model, or null: how a list row finds its step. */
export function stepOf(model, change) {
  for (const step of model?.steps ?? []) {
    const item = step.items.find((entry) => entry.name === change);
    if (item) return { number: step.number, suggested: item.suggested };
  }
  return null;
}

// --- moving a change (design Decision 4) -------------------------------------------------------

export const PLACEMENTS = Object.freeze(['join', 'before', 'after']);
const CHANGE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * What the browser knows about moving: the plan version, each open change's displayed step, the
 * dependencies between changes with their evidence and the recorded conflicts. Null without an order.
 * @param {any} order the `order` of /api/v1/roadmap
 */
export function moveContext(order) {
  const model = orderModel(order);
  if (!model) return null;
  const steps = new Map();
  for (const step of model.steps) for (const item of step.items) if (CHANGE.test(item.name)) steps.set(item.name, step.number);
  const deps = asArray(order.dependencies).filter((d) => d && typeof d === 'object')
    .map((d) => ({ change: name(d.change), dependsOn: name(d.depends_on), evidence: d.evidence }))
    .filter((d) => steps.has(d.change) && steps.has(d.dependsOn));
  const conflicts = asArray(order.conflicts).filter((c) => c && Array.isArray(c.changes) && c.changes.length === 2)
    .map((c) => ({ pair: c.changes.map(name), reason: plainText(String(c.reason ?? ''), 200) }));
  return { version: model.version, steps, last: Math.max(0, ...steps.values()), deps, conflicts };
}

/** The displayed order after one move, numbered from 1 with no gaps (nogg's `proposed_steps`). */
export function proposedSteps(steps, change, placement, step) {
  const doubled = new Map([...steps].filter(([other]) => other !== change).map(([other, number]) => [other, 2 * number]));
  doubled.set(change, { join: 2 * step, before: 2 * step - 1, after: 2 * step + 1 }[placement]);
  const ranks = new Map([...new Set(doubled.values())].sort((a, b) => a - b).map((value, index) => [value, index + 1]));
  return new Map([...doubled].map(([other, value]) => [other, ranks.get(value)]));
}

const sameOrder = (a, b) => a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

/**
 * The check of one target for one change, before anything is sent: `{allowed: true}`, or
 * `{allowed: false, code, reason}` with the code and the words nogg would answer
 * (`must_not_run_in_parallel`, `would_run_before_prerequisite`, `unchanged`, `unknown_change`).
 * @param {ReturnType<typeof moveContext>} context
 * @param {string} change
 * @param {'join' | 'before' | 'after'} placement
 * @param {number} step
 */
export function targetCheck(context, change, placement, step) {
  if (!context || !context.steps.has(change)) return { allowed: false, code: 'unknown_change', reason: `${name(change)} is not open on the Roadmap` };
  if (!PLACEMENTS.includes(placement) || !Number.isInteger(step) || step < 1 || step > context.last) {
    return { allowed: false, code: 'plan_changed', reason: 'That step is not in the order shown; read it again.' };
  }
  const steps = proposedSteps(context.steps, change, placement, step);
  if (sameOrder(steps, context.steps)) return { allowed: false, code: 'unchanged', reason: `${change} already is there.` };
  const mine = steps.get(change);
  for (const other of [...steps.keys()].sort()) {
    if (other === change || steps.get(other) !== mine) continue;
    const dep = context.deps.find((d) => (d.change === change && d.dependsOn === other) || (d.change === other && d.dependsOn === change));
    if (dep) {
      return { allowed: false, code: 'must_not_run_in_parallel',
        reason: `${change} must not run in parallel with ${other}: ${dep.change} depends on ${dep.dependsOn} (${evidenceText(dep.evidence)})` };
    }
    const conflict = context.conflicts.find((c) => c.pair.includes(change) && c.pair.includes(other));
    if (conflict) {
      return { allowed: false, code: 'must_not_run_in_parallel',
        reason: `${change} must not run in parallel with ${other}: ${conflict.reason || 'a recorded conflict'}` };
    }
  }
  for (const dep of context.deps) {
    if (dep.change === change && mine < steps.get(dep.dependsOn)) {
      return { allowed: false, code: 'would_run_before_prerequisite',
        reason: `${change} would run before ${dep.dependsOn}, which it depends on (${evidenceText(dep.evidence)})` };
    }
    if (dep.dependsOn === change && mine > steps.get(dep.change)) {
      return { allowed: false, code: 'would_run_before_prerequisite',
        reason: `${change} would run after ${dep.change}, which depends on it (${evidenceText(dep.evidence)})` };
    }
  }
  return { allowed: true };
}

/** The words of one target: "Join step 2", "New step before step 1", "New step after step 3". */
export function targetLabel(placement, step) {
  return placement === 'join' ? `Join step ${step}` : `New step ${placement === 'before' ? 'before' : 'after'} step ${step}`;
}

/**
 * The drop targets of the chart in reading order: a new step before each step, the step itself, and
 * a new step after the last one. A gap between two steps is offered once, as "before" the later step.
 * @param {ReturnType<typeof moveContext>} context
 */
export function moveTargets(context) {
  const targets = [];
  for (let step = 1; step <= (context?.last ?? 0); step += 1) {
    targets.push({ placement: 'before', step }, { placement: 'join', step });
  }
  if (context?.last) targets.push({ placement: 'after', step: context.last });
  return targets.map((target) => ({ ...target, label: targetLabel(target.placement, target.step) }));
}

/**
 * The "Move" menu of one change: every target that would change the order, each with its check, so a
 * forbidden one is shown with its reason and cannot be chosen. A target that changes nothing is left out.
 * @param {ReturnType<typeof moveContext>} context
 * @param {string} change
 */
export function moveChoices(context, change) {
  return moveTargets(context).map((target) => ({ ...target, ...targetCheck(context, change, target.placement, target.step) }))
    .filter((choice) => choice.code !== 'unchanged');
}

/**
 * The outcome of one ended move as a notice: `{kind, text, reread}`, or null when nothing ended.
 * Every ended move reads the roadmap again; after `plan_changed` the text says the newer plan is shown.
 * @param {any} action the ended action of runAction(), or its error
 */
export function moveOutcome(action) {
  if (!action || action.state === 'cancelled') return null;
  const reason = plainText(String(action.message ?? ''), 500);
  if (action.state === 'done') return { kind: 'success', text: reason ? `${reason[0].toUpperCase()}${reason.slice(1)}.` : uiMessage('roadmap.moved'), reread: true };
  if (action.code === 'plan_changed') {
    return { kind: 'warning', text: uiMessage('roadmap.orderChanged', { detail: reason ? ` (${reason})` : '' }), reread: true };
  }
  if (action.code === 'unchanged') return { kind: 'info', text: uiMessage('roadmap.unchanged'), reread: true };
  if (action.state === 'refused') return { kind: 'warning', text: reason ? uiMessage('roadmap.notMoved', { reason }) : uiMessage('roadmap.notMoved', { reason: '' }).replace(/: $/, '.') , reread: true };
  return { kind: 'danger', text: uiMessage('roadmap.moveDidNotFinish', { detail: reason ? `: ${reason}` : '' }), reread: true };
}

/** Whether two move contexts show the same order: the same plan version and every change at the same step. */
export function sameShownOrder(a, b) {
  return Boolean(a && b) && a.version === b.version && sameOrder(a.steps, b.steps);
}

const CHANGED_WHILE_DRAGGING = uiMessage('roadmap.changedDragging');

/**
 * One move at a time, kept apart from the page so it can be tested. `shown()` is the order on the
 * screen and `latest()` the newest one read (they differ only while a drag holds back a repaint);
 * `run(fields)` runs `ticket.roadmap`, `show()` repaints and `reread()` reads the roadmap again.
 * The move is checked and sent with the order shown, read once before anything repaints, so a version
 * is never paired with a step of another order; when a newer, different order arrived meanwhile the
 * move is not sent at all. `state.moving` is cleared however the run ends.
 * @param {{shown: () => object | null, latest?: () => object | null, run: (fields: object) => Promise<object>,
 *   show: () => void, reread: () => Promise<void> | void, active?: () => boolean}} deps
 */
export function createMover({ shown, latest = shown, run, show, reread, active = () => true }) {
  const state = { moving: null, note: null };
  async function move(change, placement, step) {
    const context = shown();
    if (!active() || state.moving || !context) return null;
    if (!sameShownOrder(context, latest())) {
      state.note = { kind: 'warning', text: CHANGED_WHILE_DRAGGING };
      show();
      return null;
    }
    const verdict = targetCheck(context, change, placement, step);
    if (!verdict.allowed) {
      state.note = verdict.code === 'unchanged' ? null : { kind: 'warning', text: uiMessage('roadmap.notMoved', { reason: verdict.reason }) };
      show();
      return null;
    }
    const fields = { change, placement, step, version: context.version };
    state.moving = { change, text: uiMessage('roadmap.moving') };
    state.note = null;
    show();
    let ended;
    try {
      ended = await run(fields);
    } catch {
      ended = { state: 'error', code: 'unreachable', message: uiMessage('roadmap.couldNotReach') };
    } finally {
      state.moving = null;
    }
    if (!active()) return fields;
    state.note = moveOutcome(ended);
    show();
    if (state.note?.reread) await reread();
    return fields;
  }
  return { state, move };
}
