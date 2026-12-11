// The order of work of the Roadmap (design Decision 3), pure: the `order` of /api/v1/roadmap becomes
// the steps of the chart, each change with its marks (suggested, waits on, warning, conflict). No dates,
// no durations, no DOM: views/roadmap.js draws it, and the move rules of a later task read the same
// evidence. Every string is plain text; nothing here builds markup.
import { plainText } from './ticket-format.js';

export const ORDER_NOTE = "The order is the Product Owner's recorded intent. It does not yet steer which work starts.";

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

/** The step and the placement of one change in a model, or null: how a list row finds its step. */
export function stepOf(model, change) {
  for (const step of model?.steps ?? []) {
    const item = step.items.find((entry) => entry.name === change);
    if (item) return { number: step.number, suggested: item.suggested };
  }
  return null;
}
