// TASK-CSP-006 (small, pure): the design tokens. Contrast is computed from tokens.css itself, so
// a changed colour that stops reading well fails here, in both themes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOKENS_CSS, contrast, themeBlocks } from './helpers/tokens.js';

const { light, systemDark, dark } = themeBlocks();
const THEMES = { light, dark };
const FEEDBACK = ['info', 'success', 'warning', 'danger'];

/** Text pairs [foreground token, background token] that need 4.5:1. */
const TEXT_PAIRS = [
  ['text', 'bg'], ['text', 'surface'], ['text', 'surface-2'], ['text', 'hover'],
  ['text-2', 'bg'], ['text-2', 'surface'], ['text-2', 'surface-2'],
  ['link', 'bg'], ['link', 'surface'], ['on-btn', 'btn'], ['on-btn', 'btn-hover'], ['on-btn', 'btn-active'],
  ['on-btn', 'danger-btn'], ['on-btn', 'danger-btn-hover'],
  ...FEEDBACK.map((role) => [`${role}-text`, `${role}-bg`]),
  ...['open', 'ready', 'in_progress', 'blocked', 'deferred', 'closed'].flatMap((s) => [[`status-${s}`, 'bg'], [`status-${s}`, 'surface']]),
  ...['claude', 'codex', 'pi', 'agy', 'unknown'].flatMap((a) => [[`agent-${a}`, 'bg'], [`agent-${a}`, 'surface']]),
];
/** Control borders and the focus ring need 3:1 against what they sit on. */
const CONTROL_PAIRS = [['control-border', 'bg'], ['control-border', 'surface'], ['focus', 'bg'], ['focus', 'surface'], ['focus', 'surface-2']];

test('Both themes are readable', () => {
  for (const [name, theme] of Object.entries(THEMES)) {
    for (const [fg, bg] of TEXT_PAIRS) {
      assert.ok(theme.has(`--${fg}`) && theme.has(`--${bg}`), `${name}: --${fg} and --${bg} exist`);
      const ratio = contrast(theme.get(`--${fg}`), theme.get(`--${bg}`));
      assert.ok(ratio >= 4.5, `${name}: --${fg} on --${bg} is ${ratio.toFixed(2)}:1, needs 4.5:1`);
    }
    for (const [fg, bg] of CONTROL_PAIRS) {
      const ratio = contrast(theme.get(`--${fg}`), theme.get(`--${bg}`));
      assert.ok(ratio >= 3, `${name}: --${fg} on --${bg} is ${ratio.toFixed(2)}:1, needs 3:1`);
    }
  }
});

test('Light and dark keep identical token names, and the two dark blocks are one', () => {
  assert.deepEqual([...dark].sort(), [...systemDark].sort(), 'the system dark block equals the explicit dark block');
  const colourNames = (theme) => [...theme.keys()].filter((name) => /^#|^rgba?\(/.test(theme.get(name))).sort();
  assert.deepEqual(colourNames(dark), colourNames(light), 'every colour token exists in both themes');
  for (const role of FEEDBACK) {
    for (const part of ['bg', 'border', 'text']) assert.ok(light.has(`--${role}-${part}`) && dark.has(`--${role}-${part}`), `${role}-${part}`);
  }
});

test('The token groups of the design system exist', () => {
  for (const name of ['space-1', 'space-7', 'type-1', 'type-6', 'leading-tight', 'leading-body', 'weight-regular', 'weight-medium', 'weight-bold',
    'radius', 'radius-1', 'radius-pill', 'elevation-1', 'elevation-2', 'focus-ring', 'focus-offset', 'motion-fast', 'motion-base', 'target', 'disabled-opacity']) {
    assert.ok(light.has(`--${name}`), `--${name} is a token`);
  }
  assert.equal(light.get('--target'), '44px');
});

test('Reduced motion is respected', () => {
  const reduced = TOKENS_CSS.slice(TOKENS_CSS.indexOf('@media (prefers-reduced-motion: reduce)'));
  const block = new Map([...reduced.slice(0, reduced.indexOf('}\n}') + 1).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const durations = [...light].filter(([name]) => name.startsWith('--motion-'));
  assert.ok(durations.length >= 2, 'there are motion tokens');
  for (const [name, value] of durations) {
    assert.match(value, /^\d+ms$/, `${name} is a duration`);
    assert.equal(block.get(name), '0ms', `${name} is zero under prefers-reduced-motion`);
  }
});
