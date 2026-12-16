// Browser-side shape gate and fixed SVG renderer for validated local planner diagrams.
// Every label becomes text; this module has no URL, HTML, style or dynamic tag path.
import { el, svg } from './dom.js';
import { message } from './messages.js';
import { hasHidden } from './hidden-chars.js';

const MAX = Object.freeze({ alternatives: 6, nodes: 24, edges: 40, dimension: 1200, coordinate: 1200, label: 120, description: 600, rationale: 1000 });
const ID = /^[a-z][a-z0-9-]{0,31}$/;
const safeText = (value, limit, required = false) => typeof value === 'string' && value.length <= limit
  && (!required || Boolean(value.trim())) && !hasHidden(value);

function acyclic(nodes, edges) {
  const links = new Map(nodes.map((node) => [node.id, []]));
  for (const edge of edges) links.get(edge.from).push(edge.to);
  const seen = new Set(); const active = new Set();
  const walk = (id) => {
    if (active.has(id)) return false;
    if (seen.has(id)) return true;
    active.add(id);
    for (const next of links.get(id)) if (!walk(next)) return false;
    active.delete(id); seen.add(id); return true;
  };
  return nodes.every((node) => walk(node.id));
}

/** Fail closed before any uncommitted input reaches an SVG node. */
export function readDiagramPlan(raw) {
  let doc;
  try { doc = JSON.parse(raw || '{}'); } catch { return { ok: false, error: message('plannerDiagram.badJson') }; }
  if (!doc || Array.isArray(doc) || typeof doc !== 'object' || !Array.isArray(doc.alternatives ?? [])) return { ok: false, error: message('plannerDiagram.needAlternatives') };
  const alternatives = doc.alternatives ?? [];
  if (alternatives.length > MAX.alternatives) return { ok: false, error: 'A plan supports at most six alternatives.' };
  const ids = new Set();
  for (const alt of alternatives) {
    if (!alt || !ID.test(alt.id ?? '') || ids.has(alt.id) || !safeText(alt.label, MAX.label, true)
      || !safeText(alt.description ?? '', MAX.description)) return { ok: false, error: message('plannerDiagram.validAlternative') };
    ids.add(alt.id);
    const layout = alt.layout;
    if (!layout || !['graph', 'screen'].includes(layout.type) || !Number.isInteger(layout.width) || layout.width < 1 || layout.width > MAX.dimension
      || !Number.isInteger(layout.height) || layout.height < 1 || layout.height > MAX.dimension
      || !Array.isArray(layout.nodes) || !layout.nodes.length || layout.nodes.length > MAX.nodes
      || !Array.isArray(layout.edges) || layout.edges.length > MAX.edges) return { ok: false, error: message('diagram.unbounded', { label: alt.label }) };
    const nodeIds = new Set();
    for (const node of layout.nodes) {
      if (!node || !ID.test(node.id ?? '') || nodeIds.has(node.id) || !safeText(node.label, MAX.label, true)
        || !safeText(node.description ?? '', MAX.description) || !Number.isInteger(node.x) || node.x < 0 || node.x > MAX.coordinate
        || !Number.isInteger(node.y) || node.y < 0 || node.y > MAX.coordinate) return { ok: false, error: message('diagram.badNode', { label: alt.label }) };
      nodeIds.add(node.id);
    }
    for (const edge of layout.edges) {
      if (!edge || !nodeIds.has(edge.from) || !nodeIds.has(edge.to) || edge.from === edge.to || !safeText(edge.label ?? '', MAX.label)) return { ok: false, error: message('diagram.badEdge', { label: alt.label }) };
    }
    if (!acyclic(layout.nodes, layout.edges)) return { ok: false, error: message('diagram.cycle', { label: alt.label }) };
  }
  if ((doc.selected ?? null) !== null && !ids.has(doc.selected)) return { ok: false, error: message('plannerDiagram.chooseListed') };
  if (!safeText(doc.rationale ?? '', MAX.rationale) || (doc.selected && !doc.rationale.trim())) return { ok: false, error: message('plannerDiagram.explainChoice') };
  return { ok: true, value: { alternatives, selected: doc.selected ?? null, rationale: doc.rationale ?? '' } };
}

function nodePosition(node, layout) {
  const left = Math.max(0, Math.min(layout.width - 92, node.x));
  const top = Math.max(0, Math.min(layout.height - 44, node.y));
  return { x: left, y: top, cx: left + 46, cy: top + 22 };
}

/** A local, responsive SVG and the same graph as a readable node/connection list. */
export function diagramNodes(alternative) {
  if (!alternative) return [el('p', { class: 'planner-note' }, message('plannerDiagram.addAlternative'))];
  const { layout } = alternative;
  const positions = new Map(layout.nodes.map((node) => [node.id, nodePosition(node, layout)]));
  const canvas = svg('svg', { class: `planner-diagram planner-diagram-${layout.type}`, viewBox: `0 0 ${layout.width} ${layout.height}`,
    role: 'img', 'aria-label': `${alternative.label}: ${alternative.description || `${layout.type} alternative`}` },
  svg('title', null, `${alternative.label} diagram`),
  ...layout.edges.map((edge) => {
    const a = positions.get(edge.from); const b = positions.get(edge.to);
    return svg('g', { class: 'planner-diagram-edge' }, svg('line', { x1: a.cx, y1: a.cy, x2: b.cx, y2: b.cy }),
      edge.label ? svg('text', { x: (a.cx + b.cx) / 2, y: (a.cy + b.cy) / 2 - 4 }, edge.label) : null);
  }),
  ...layout.nodes.map((node) => {
    const p = positions.get(node.id);
    return svg('g', { class: 'planner-diagram-node' }, svg('rect', { x: p.x, y: p.y, width: 92, height: 44, rx: layout.type === 'screen' ? 2 : 8 }),
      svg('text', { x: p.cx, y: p.cy, 'text-anchor': 'middle', 'dominant-baseline': 'middle' }, node.label));
  }));
  const equivalent = el('details', { class: 'planner-diagram-equivalent' }, el('summary', null, message('plannerDiagram.textEquivalent')),
    el('p', null, alternative.description || message('plannerDiagram.layout', { width: layout.width, height: layout.height })),
    el('ul', null, layout.nodes.map((node) => el('li', null, `${node.label}${node.description ? `: ${node.description}` : ''}`))),
    layout.edges.length ? el('ul', null, layout.edges.map((edge) => el('li', null,
      `${layout.nodes.find((node) => node.id === edge.from).label} → ${layout.nodes.find((node) => node.id === edge.to).label}${edge.label ? ` (${edge.label})` : ''}`))) : null);
  return [canvas, equivalent];
}
