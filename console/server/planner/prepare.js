// Deterministic, review-only Prepare preview (TASK-NCW-019). This module never
// creates tickets or planning sessions; callers supply the already-visible project facts.
import { createHash } from 'node:crypto';

const SECRET_PATTERNS = [
  /\b(?:api[_-]?key|token|password|secret|credential)\s*[:=]\s*["']?[^\s"',;]+/gi,
  /\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,})\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];
const norm = (value) => String(value ?? '').normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const cleanText = (value) => SECRET_PATTERNS.reduce((text, pattern) => text.replace(pattern, '[redacted]'), String(value ?? ''));
const hash = (value) => createHash('sha256').update(value, 'utf8').digest('hex');

function safeReference(item) {
  if (!item || typeof item !== 'object' || typeof item.url !== 'string') return null;
  try {
    const url = new URL(item.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return { title: cleanText(item.title ?? url.hostname).trim().slice(0, 200), url: url.href };
  } catch { return null; }
}
function dependencyFacts(tasks) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const state = new Map(); const cycles = new Set();
  function visit(id, stack = []) {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) { for (const member of stack.slice(stack.indexOf(id))) cycles.add(member); cycles.add(id); return; }
    state.set(id, 1);
    for (const dependency of byId.get(id)?.dependencies ?? []) if (byId.has(dependency)) visit(dependency, [...stack, id]);
    state.set(id, 2);
  }
  for (const task of tasks) visit(task.id);
  return { byId, cycles };
}

/**
 * Build an immutable preview from a plan revision and public project metadata.
 * `privateHistory` is intentionally ignored and never copied into the result.
 */
export function preparePreview(input = {}) {
  const revision = input.revision ?? {};
  const sections = revision.sections && typeof revision.sections === 'object' ? revision.sections : {};
  const tasks = Array.isArray(input.tasks) ? input.tasks.filter((task) => task && /^[A-Za-z0-9._-]{1,80}$/.test(task.id ?? '')) : [];
  const { byId, cycles } = dependencyFacts(tasks);
  const requested = new Set((input.selectedTaskIds ?? tasks.map((task) => task.id)).filter((id) => byId.has(id)));
  const selected = new Set(); const missing = new Set();
  function include(id) {
    if (selected.has(id)) return;
    selected.add(id);
    for (const dep of byId.get(id)?.dependencies ?? []) byId.has(dep) ? include(dep) : missing.add(`${id} → ${dep}`);
  }
  for (const id of requested) include(id);

  const sharedSections = Object.fromEntries(['goals', 'exclusions', 'users', 'options', 'decisions', 'risks', 'acceptance_scenarios']
    .filter((key) => typeof sections[key] === 'string' && sections[key].trim())
    .map((key) => [key, cleanText(sections[key]).trim()]));
  const sharedText = Object.entries(sharedSections).map(([key, value]) => `## ${key}\n${value}`).join('\n\n');
  const publicReferences = (input.references ?? []).map(safeReference).filter(Boolean);
  const collisions = [];
  const existing = [...(input.existingTickets ?? []), ...(input.existingChanges ?? [])];
  for (const task of tasks.filter((item) => selected.has(item.id))) {
    const title = norm(task.title);
    if (!title) continue;
    const match = existing.find((item) => norm(item.title) === title || (item.intent && norm(item.intent) === norm(task.intent ?? task.title)));
    if (match) collisions.push({ task_id: task.id, existing_id: cleanText(match.id ?? 'unknown'), title: cleanText(match.title ?? task.title) });
  }
  const frozen = tasks.filter((task) => selected.has(task.id) && task.bugFix !== true
    && (input.frozenAreas ?? []).some((area) => (task.areas ?? []).some((item) => norm(item) === norm(area))));
  const unanswered = (input.unresolvedQuestions ?? []).filter((item) => item?.required !== false).map((item) => cleanText(item.question ?? item));
  const scopeGaps = (input.scopeGaps ?? []).map(cleanText).filter(Boolean);
  const baseChanged = input.baseRevision !== undefined && input.currentBase !== undefined
    && input.baseRevision !== input.currentBase;
  const warnings = [
    ...[...cycles].map((id) => `Dependency cycle includes ${id}.`),
    ...[...missing].map((edge) => `Missing prerequisite ${edge}.`),
    ...collisions.map((item) => `Possible duplicate intent for ${item.task_id}: ${item.existing_id}.`),
    ...frozen.map((task) => `${task.id} targets frozen work; bug fixes only until the baseline report is committed and the Product Owner lifts the freeze.`),
    ...scopeGaps.map((gap) => `Unresolved scope: ${gap}`),
    ...(baseChanged ? ['The project base changed; refresh the preview against the current base.'] : []),
  ];
  const blocked = cycles.size > 0 || missing.size > 0 || unanswered.length > 0 || frozen.length > 0 || scopeGaps.length > 0 || baseChanged;
  const selectedTasks = tasks.filter((task) => selected.has(task.id)).map((task) => ({
    id: task.id, title: cleanText(task.title), size: task.size ?? null,
    dependencies: (task.dependencies ?? []).filter((id) => selected.has(id)),
  }));
  const digestInput = JSON.stringify({ revision: revision.id ?? null, revision_digest: revision.digest ?? null,
    sections: sharedSections, references: publicReferences, tasks: selectedTasks,
    unanswered, warnings, existing_ticket: input.existingTicketId ?? null });
  return {
    revision: revision.id ?? null, digest: hash(digestInput), shared_text: sharedText,
    references: publicReferences, tasks: selectedTasks, task_ids: selectedTasks.map((task) => task.id),
    dependencies: selectedTasks.flatMap((task) => task.dependencies.map((id) => ({ task: task.id, prerequisite: id }))),
    collisions, unresolved_questions: unanswered, unresolved_scope: scopeGaps, base_changed: baseChanged, warnings, blocked,
    existing_ticket_id: input.existingTicketId && existing.some((item) => item.id === input.existingTicketId) ? input.existingTicketId : null,
  };
}
