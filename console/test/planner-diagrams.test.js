// TASK-NCW-018: bounded diagram validation and safe text rendering inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDiagramPlan, validateDiagramSection } from '../server/planner/diagrams.js';

const graph = (changes = {}) => ({
  alternatives: [{ id: 'mobile-a', label: 'Bottom tabs', description: 'One pane at a time', layout: {
    type: 'screen', width: 360, height: 640,
    nodes: [{ id: 'chat', label: 'Chat', description: 'Conversation', x: 8, y: 8 },
      { id: 'plan', label: 'Plan', description: 'Draft details', x: 8, y: 80 }],
    edges: [{ from: 'chat', to: 'plan', label: 'switch tab' }],
  } }], selected: 'mobile-a', rationale: 'Keeps the phone to one focused pane.', ...changes,
});

test('diagram plans accept bounded local screen primitives and preserve labels as text', () => {
  const hostile = graph();
  hostile.alternatives[0].label = '<img src=x onerror=alert(1)>';
  hostile.alternatives[0].layout.nodes[0].label = '<script>alert(1)</script>';
  const saved = parseDiagramPlan(JSON.stringify(hostile));
  assert.equal(saved.alternatives[0].label, '<img src=x onerror=alert(1)>');
  assert.equal(saved.alternatives[0].layout.nodes[0].label, '<script>alert(1)</script>');
  assert.equal(saved.alternatives[0].layout.type, 'screen');
  assert.equal(JSON.parse(validateDiagramSection(JSON.stringify(hostile))).selected, 'mobile-a');
});

test('diagram plans reject missing labels, unknown nodes, cycles and non-local load fields', () => {
  const missingLabel = graph();
  delete missingLabel.alternatives[0].layout.nodes[0].label;
  assert.throws(() => parseDiagramPlan(JSON.stringify(missingLabel)), /node label/);

  const unknownNode = graph();
  unknownNode.alternatives[0].layout.edges[0].to = 'remote-node';
  assert.throws(() => parseDiagramPlan(JSON.stringify(unknownNode)), /local nodes/);

  const cycle = graph();
  cycle.alternatives[0].layout.nodes.push({ id: 'sources', label: 'Sources', x: 200, y: 80 });
  cycle.alternatives[0].layout.edges.push({ from: 'plan', to: 'sources' }, { from: 'sources', to: 'chat' });
  assert.throws(() => parseDiagramPlan(JSON.stringify(cycle)), /cycle/);

  const external = graph();
  external.alternatives[0].image = 'https://example.test/diagram.svg';
  assert.throws(() => parseDiagramPlan(JSON.stringify(external)), /unsupported fields/);

  const zeroSize = graph();
  zeroSize.alternatives[0].layout.width = 0;
  assert.throws(() => parseDiagramPlan(JSON.stringify(zeroSize)), /at least 1/);
});

test('the selected alternative and rationale must name an existing local option', () => {
  assert.throws(() => parseDiagramPlan(JSON.stringify(graph({ selected: 'missing' }))), /selected/);
  assert.throws(() => parseDiagramPlan(JSON.stringify(graph({ rationale: ' ' }))), /needs its rationale/);
  assert.deepEqual(parseDiagramPlan('{}'), { alternatives: [], selected: null, rationale: '' });
});

test('the browser renderer uses fixed SVG primitives and offers the same labels as text', async () => {
  const { findAll, textOf } = await import('./helpers/fake-dom.js');
  const { diagramNodes, readDiagramPlan } = await import('../web/planner-diagrams.js');
  const plan = readDiagramPlan(JSON.stringify(graph()));
  assert.equal(plan.ok, true);
  const nodes = diagramNodes(plan.value.alternatives[0]);
  const elements = findAll(nodes, () => true);
  assert.deepEqual(new Set(elements.filter((node) => node.namespaceURI).map((node) => node.tag)), new Set(['svg', 'title', 'g', 'line', 'text', 'rect']));
  assert.ok(elements.some((node) => node.tag === 'summary' && textOf(node) === 'Text equivalent'));
  assert.match(textOf(nodes), /Chat: Conversation/);
  assert.match(textOf(nodes), /Chat → Plan \(switch tab\)/);
  assert.equal(elements.some((node) => ['script', 'img', 'image', 'foreignObject'].includes(node.tag)), false);
});

test('the browser preview fails closed on malformed or cyclic local data', async () => {
  const { readDiagramPlan } = await import('../web/planner-diagrams.js');
  const cycle = graph();
  cycle.alternatives[0].layout.nodes.push({ id: 'sources', label: 'Sources', x: 200, y: 80 });
  cycle.alternatives[0].layout.edges.push({ from: 'plan', to: 'sources' }, { from: 'sources', to: 'chat' });
  assert.equal(readDiagramPlan('{').ok, false);
  assert.equal(readDiagramPlan(JSON.stringify(cycle)).ok, false);
});

test('the Plan pane exposes a keyboard choice and stores the annotation in the revision section', async () => {
  const { findAll, textOf } = await import('./helpers/fake-dom.js');
  const { planPaneNodes } = await import('../web/views/planner-artifacts-panel.js');
  const sections = { diagrams: JSON.stringify(graph()) };
  const state = { plan: { version: 3, current: { id: 'a'.repeat(32), sections }, revisions: [], proposals: [], comments: [] }, sections: {} };
  const nodes = planPaneNodes(state, { saveDiagrams() {} });
  const elements = findAll(nodes, () => true);
  const radio = elements.find((node) => node.tag === 'input' && node.getAttribute('type') === 'radio');
  assert.ok(radio);
  assert.equal(radio.getAttribute('checked'), '');
  assert.ok(elements.some((node) => node.tag === 'label' && textOf(node).includes('Bottom tabs')));
  assert.ok(elements.some((node) => node.tag === 'label' && textOf(node).includes('Selection rationale')));
  assert.ok(textOf(nodes).includes('Keeps the phone to one focused pane.'));
  assert.ok(elements.some((node) => node.tag === 'details'));
});
