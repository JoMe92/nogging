// TASK-CSP-006 (small, pure): the reference page at #/design shows every component in every
// state, reads nothing, and is not in the navigation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { SECTIONS, getView, parseRoute, sectionOf } from '../web/router.js';

globalThis.fetch = () => { throw new Error('the reference page must not read anything'); };
globalThis.EventSource = class { constructor() { throw new Error('the reference page must not open a stream'); } };
const { designNodes } = await import('../web/views/design.js');

const classesOf = (nodes) => new Set(findAll(nodes, () => true).flatMap((n) => n.className.split(/\s+/).filter(Boolean)));

test('The reference page shows every component', () => {
  const nodes = designNodes();
  const classes = classesOf(nodes);
  const wanted = [
    'ds-page-heading', 'ds-notice-info', 'ds-notice-success', 'ds-notice-warning', 'ds-notice-danger',
    'ds-btn-primary', 'ds-btn-secondary', 'ds-btn-quiet', 'ds-btn-danger', 'is-hover', 'is-focus', 'is-active',
    'ds-field', 'ds-label', 'ds-hint', 'ds-problem', 'ds-counter', 'ds-control', 'ds-select',
    'ds-chip-status-open', 'ds-chip-status-blocked', 'ds-chip-agent-claude', 'ds-chip-agent-codex', 'ds-chip-agent-pi', 'ds-chip-agent-agy',
    'ds-chip-ci-passing', 'ds-chip-ci-failing', 'ds-chip-ci-pending', 'ds-chip-live-live', 'ds-badge',
    'ds-card', 'ds-card-nested', 'ds-panel', 'ds-table-scroll', 'ds-table', 'ds-tabs', 'ds-tab', 'ds-time',
    'ds-state-empty', 'ds-state-loading', 'ds-state-error',
    // TASK-NCW-001: density, the next action, freshness, priority and an actionable message.
    'ds-rows', 'ds-row', 'ds-row-selected', 'ds-next', 'ds-fresh-fresh', 'ds-fresh-stale', 'ds-fresh-old', 'ds-fresh-unknown',
    'ds-priority-high', 'ds-priority-medium', 'ds-priority-low', 'ds-actionable', 'ds-actionable-why', 'ds-actionable-next',
  ];
  for (const name of wanted) assert.ok(classes.has(name), `the page shows ${name}`);
  assert.ok(findAll(nodes, (n) => n.tag === 'textarea').length > 0, 'a text area');
  assert.ok(findAll(nodes, (n) => n.tag === 'time').length >= 2, 'times');
});

test('Every button variant appears disabled and busy', () => {
  const buttons = findAll(designNodes(), (n) => n.tag === 'button');
  for (const variant of ['primary', 'secondary', 'quiet', 'danger']) {
    const ofVariant = buttons.filter((b) => hasClass(b, `ds-btn-${variant}`));
    assert.ok(ofVariant.some((b) => b.hasAttribute('disabled') && b.getAttribute('aria-busy') === null), `${variant} disabled`);
    assert.ok(ofVariant.some((b) => b.getAttribute('aria-busy') === 'true' && textOf(b) === 'Wird gespeichert …'), `${variant} busy`);
  }
});

test('The Design page keeps its address, is in no navigation and makes no read', () => {
  assert.deepEqual(parseRoute('#/design'), { view: 'design', params: {} });
  assert.ok(!SECTIONS.some((entry) => entry.view === 'design'));
  assert.equal(sectionOf(parseRoute('#/design')), null);
  assert.equal(parseRoute('#/design/x').view, 'not-found');
  const view = getView('design');
  assert.equal(view.title, 'Designsystem');
  const container = { children: [], append(...nodes) { this.children.push(...nodes); } };
  view.render(container, {}); // fetch and EventSource throw when touched
  assert.ok(container.children.length > 5);
});

test('The reference page uses invented text only', () => {
  const text = textOf(designNodes());
  assert.doesNotMatch(text, /SPEC-|@|https?:/);
});

test('The page shows density, actions, freshness, keyboard focus and actionable messages', () => {
  const nodes = designNodes();
  const densities = findAll(nodes, (n) => n.tag === 'ul' && n.getAttribute('data-density') !== null).map((n) => n.getAttribute('data-density'));
  assert.deepEqual(densities.sort(), ['comfortable', 'compact']);
  assert.equal(findAll(nodes, (n) => hasClass(n, 'ds-next')).length, 1, 'one prominent next action');
  const text = textOf(nodes);
  assert.match(text, /Aktualisiert: vor 2 min/);
  assert.match(text, /Veraltet, aktualisiert/);
  assert.match(text, /Nicht aktuell, aktualisiert/);
  assert.match(text, /Noch nicht aktualisiert/);
  assert.ok(findAll(nodes, (n) => n.tag === 'input' && hasClass(n, 'is-focus')).length > 0, 'a focused field');
  for (const message of findAll(nodes, (n) => hasClass(n, 'ds-actionable'))) {
    assert.ok(findAll(message, (n) => hasClass(n, 'ds-notice-title')).length === 1, 'says what happened');
    assert.ok(findAll(message, (n) => hasClass(n, 'ds-actionable-why')).length === 1, 'says why');
    assert.ok(findAll(message, (n) => hasClass(n, 'ds-actionable-next')).length === 1, 'says what to do');
    assert.ok(findAll(message, (n) => n.tag === 'button').length >= 1, 'offers an action');
  }
});

test('Freshness and priority carry words and a shape, never colour alone', async () => {
  const { freshness, freshnessState, priority } = await import('../web/components.js');
  const now = Date.parse('2026-12-11T12:00:00Z');
  assert.equal(freshnessState('2026-12-11T11:58:00Z', now), 'fresh');
  assert.equal(freshnessState('2026-12-11T11:30:00Z', now), 'stale');
  assert.equal(freshnessState('2026-12-11T09:00:00Z', now), 'old');
  assert.equal(freshnessState('not a time', now), 'unknown');
  for (const iso of ['2026-12-11T11:58:00Z', '2026-12-11T11:30:00Z', '2026-12-11T09:00:00Z', null]) {
    const node = freshness(iso, { nowMs: now });
    assert.ok(findAll(node, (n) => hasClass(n, 'ds-fresh-mark') && n.getAttribute('aria-hidden') === 'true').length === 1);
    assert.ok(textOf(node).length > 3);
  }
  assert.match(textOf(priority('high')), /Hohe Priorität/);
  assert.match(textOf(priority('nonsense')), /Niedrige Priorität/);
});

test('Both themes and reduced motion reach every reference stylesheet rule', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { CONSOLE_DIR } = await import('./helpers/root.js');
  const css = readFileSync(join(CONSOLE_DIR, 'web', 'css', 'components.css'), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, 'a component holds no raw colour, so both themes apply');
  assert.match(css, /animation: ds-spin var\(--motion-spin\)/, 'the spinner reads the motion token, which is 0ms under reduced motion');
  assert.doesNotMatch(css, /animation:[^;]*\d+m?s/, 'no animation has a fixed duration');
});

// SPEC-muq5t: the conversation switcher, the model sheet and the phone map/list toggle show the chosen
// option filled and bordered, not only tinted like a hover.
test('A chosen switcher entry, model choice and phone view are filled and bordered', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = (file) => readFile(new URL(`../web/views/${file}`, import.meta.url), 'utf8');
  const [chat, graph] = await Promise.all([read('chat.css'), read('graph.css')]);
  const rule = (css, selector) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, `a rule for ${selector}`);
    return css.slice(at, css.indexOf('}', at));
  };
  for (const [css, selector] of [[chat, '.chat-switcher-entry[aria-current="true"]'],
    [chat, '.chat-model-choice[aria-current="true"]'], [graph, '.graph-phone-view .ds-btn[aria-pressed="true"]']]) {
    const body = rule(css, selector);
    assert.match(body, /background: var\(--emphasis-bg\)/, `${selector} is filled`);
    assert.match(body, /border-color: var\(--selected-border\)/, `${selector} is bordered`);
  }
  assert.match(chat, /\.chat-switcher-entry \{[^}]*border: 2px solid transparent/, 'the switcher keeps its size when chosen');
  assert.match(chat, /\.chat-model-choice \{ border: 2px solid transparent/, 'a model choice keeps its size when chosen');
});
