// Small tests of the browser app's pure modules: the routing table and the theme cycle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NAV, parseRoute } from '../web/router.js';
import { THEMES, knownTheme, nextTheme } from '../web/theme.js';

test('the routing table', () => {
  assert.deepEqual(parseRoute(''), { view: 'overview', params: {} });
  assert.deepEqual(parseRoute('#'), { view: 'overview', params: {} });
  assert.deepEqual(parseRoute('#/'), { view: 'overview', params: {} });
  assert.deepEqual(parseRoute('#/agents'), { view: 'agents', params: {} });
  assert.deepEqual(parseRoute('#/session/sf-lead-spec-8s54-20261208t1'), { view: 'session', params: { name: 'sf-lead-spec-8s54-20261208t1' } });
  assert.deepEqual(parseRoute('#/login'), { view: 'login', params: {} });
  assert.deepEqual(parseRoute('#login=abc123'), { view: 'login', params: {} });
});

test('an unknown or unsafe address is not found', () => {
  for (const hash of ['#/nope', '#/session/', '#/session/..', '#/session/a%2Fb', '#/session/%zz', '#/session/<img>', '#/agents/x']) {
    assert.equal(parseRoute(hash).view, 'not-found', hash);
  }
});

test('the navigation names Overview and Agents', () => {
  assert.deepEqual(NAV.map((entry) => entry.view), ['overview', 'agents']);
  for (const entry of NAV) assert.equal(parseRoute(entry.href).view, entry.view);
});

test('the theme cycles System, Light, Dark', () => {
  assert.deepEqual([...THEMES], ['system', 'light', 'dark']);
  assert.equal(nextTheme('system'), 'light');
  assert.equal(nextTheme('light'), 'dark');
  assert.equal(nextTheme('dark'), 'system');
  assert.equal(nextTheme('bogus'), 'system');
  assert.equal(knownTheme('dark'), 'dark');
  assert.equal(knownTheme(null), 'system');
  assert.equal(knownTheme('<script>'), 'system');
});
