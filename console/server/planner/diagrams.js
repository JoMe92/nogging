import { hasHidden } from '../../web/hidden-chars.js';

// Bounded local graph and screen alternatives stored in an immutable plan revision.
// Rendering is deliberately a separate, fixed SVG vocabulary in the browser.
export const DIAGRAM_LIMITS = Object.freeze({
  bytes: 12000, alternatives: 6, nodes: 24, edges: 40, label: 120, description: 600, rationale: 1000,
  dimension: 1200, coordinate: 1200,
});

const ID = /^[a-z][a-z0-9-]{0,31}$/;
const TYPES = new Set(['graph', 'screen']);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

function bad(message) {
  const error = new Error(message);
  error.code = 'bad_diagram';
  throw error;
}

function text(value, max, field, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) bad(`${field} must be ${required ? 'non-empty ' : ''}text of at most ${max} characters`);
  if (hasHidden(value, { keepNewline: true, keepTab: true })) bad(`${field} contains unsupported control characters`);
  return value.trim();
}

function boundedInt(value, max, field) {
  if (!Number.isInteger(value) || value < 0 || value > max) bad(`${field} must be a whole number from 0 to ${max}`);
  return value;
}

function acyclic(nodes, edges) {
  const next = new Map(nodes.map((node) => [node.id, []]));
  for (const edge of edges) next.get(edge.from).push(edge.to);
  const state = new Map();
  const visit = (id) => {
    if (state.get(id) === 1) return false;
    if (state.get(id) === 2) return true;
    state.set(id, 1);
    for (const to of next.get(id)) if (!visit(to)) return false;
    state.set(id, 2);
    return true;
  };
  return nodes.every((node) => visit(node.id));
}

/** Parse and canonicalize one diagrams section; no HTML, URLs, scripts or unknown fields survive. */
export function parseDiagramPlan(value) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > DIAGRAM_LIMITS.bytes) bad(`diagrams must be JSON text of at most ${DIAGRAM_LIMITS.bytes} bytes`);
  let doc;
  try { doc = JSON.parse(value || '{}'); } catch { bad('diagrams must be valid JSON'); }
  if (!doc || Array.isArray(doc) || typeof doc !== 'object'
    || Object.keys(doc).some((key) => !['alternatives', 'selected', 'rationale'].includes(key))) bad('diagrams has unsupported fields');
  const choices = doc.alternatives ?? [];
  if (!Array.isArray(choices) || choices.length > DIAGRAM_LIMITS.alternatives) bad(`diagrams supports at most ${DIAGRAM_LIMITS.alternatives} alternatives`);
  const ids = new Set();
  const alternatives = choices.map((item, index) => {
    if (!item || Array.isArray(item) || typeof item !== 'object'
      || Object.keys(item).some((key) => !['id', 'label', 'description', 'layout'].includes(key))) bad(`alternative ${index + 1} has unsupported fields`);
    if (typeof item.id !== 'string' || !ID.test(item.id) || ids.has(item.id)) bad(`alternative ${index + 1} needs a unique local ID`);
    ids.add(item.id);
    const layout = item.layout;
    if (!layout || Array.isArray(layout) || typeof layout !== 'object'
      || Object.keys(layout).some((key) => !['type', 'width', 'height', 'nodes', 'edges'].includes(key))
      || !TYPES.has(layout.type)) bad(`alternative ${item.id} needs a graph or screen layout`);
    if (!Array.isArray(layout.nodes) || layout.nodes.length < 1 || layout.nodes.length > DIAGRAM_LIMITS.nodes) bad(`alternative ${item.id} must have 1–${DIAGRAM_LIMITS.nodes} nodes`);
    if (!Array.isArray(layout.edges) || layout.edges.length > DIAGRAM_LIMITS.edges) bad(`alternative ${item.id} has too many edges`);
    const nodeIds = new Set();
    const nodes = layout.nodes.map((node, at) => {
      if (!node || Array.isArray(node) || typeof node !== 'object'
        || Object.keys(node).some((key) => !['id', 'label', 'description', 'x', 'y'].includes(key))) bad(`node ${at + 1} has unsupported fields`);
      if (typeof node.id !== 'string' || !ID.test(node.id) || nodeIds.has(node.id)) bad(`node ${at + 1} needs a unique local ID`);
      nodeIds.add(node.id);
      return { id: node.id, label: text(node.label, DIAGRAM_LIMITS.label, 'node label', true),
        description: text(node.description ?? '', DIAGRAM_LIMITS.description, 'node description'),
        x: boundedInt(node.x, DIAGRAM_LIMITS.coordinate, 'node x'), y: boundedInt(node.y, DIAGRAM_LIMITS.coordinate, 'node y') };
    });
    const edges = layout.edges.map((edge, at) => {
      if (!edge || Array.isArray(edge) || typeof edge !== 'object'
        || Object.keys(edge).some((key) => !['from', 'to', 'label'].includes(key))) bad(`edge ${at + 1} has unsupported fields`);
      if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to) || edge.from === edge.to) bad(`edge ${at + 1} must connect two different local nodes`);
      return { from: edge.from, to: edge.to, label: text(edge.label ?? '', DIAGRAM_LIMITS.label, 'edge label') };
    });
    if (!acyclic(nodes, edges)) bad(`alternative ${item.id} contains a cycle`);
    const width = boundedInt(layout.width, DIAGRAM_LIMITS.dimension, 'layout width');
    const height = boundedInt(layout.height, DIAGRAM_LIMITS.dimension, 'layout height');
    if (width < 1 || height < 1) bad('layout width and height must be at least 1');
    return { id: item.id, label: text(item.label, DIAGRAM_LIMITS.label, 'alternative label', true),
      description: text(item.description ?? '', DIAGRAM_LIMITS.description, 'alternative description'),
      layout: { type: layout.type, width, height, nodes, edges } };
  });
  const selected = doc.selected ?? null;
  if (selected !== null && (typeof selected !== 'string' || !ids.has(selected))) bad('selected must name one of the local alternatives');
  const rationale = text(doc.rationale ?? '', DIAGRAM_LIMITS.rationale, 'selection rationale');
  if (selected && !rationale) bad('a selected alternative needs its rationale');
  return { alternatives, selected, rationale };
}

/** Validate a section while keeping the existing revision format portable as text. */
export function validateDiagramSection(value) {
  try { return JSON.stringify(parseDiagramPlan(value)); }
  catch (error) { throw Object.assign(new Error(error.message), { code: 'bad_plan' }); }
}
