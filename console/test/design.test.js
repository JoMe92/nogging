// TASK-CSP-006 (small, pure): the reference page at #/design shows every component in every
// state, reads nothing, and is not in the navigation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { NAV, getView, parseRoute } from '../web/router.js';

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
    assert.ok(ofVariant.some((b) => b.getAttribute('aria-busy') === 'true' && textOf(b) === 'Saving…'), `${variant} busy`);
  }
});

test('The reference page is a route that is not in the navigation and makes no read', () => {
  assert.deepEqual(parseRoute('#/design'), { view: 'design', params: {} });
  assert.ok(!NAV.some((entry) => entry.view === 'design' || entry.href.includes('design')));
  assert.equal(parseRoute('#/design/x').view, 'not-found');
  const view = getView('design');
  assert.equal(view.title, 'Design system');
  const container = { children: [], append(...nodes) { this.children.push(...nodes); } };
  view.render(container, {}); // fetch and EventSource throw when touched
  assert.ok(container.children.length > 5);
});

test('The reference page uses invented text only', () => {
  const text = textOf(designNodes());
  assert.doesNotMatch(text, /SPEC-|@|https?:/);
});
