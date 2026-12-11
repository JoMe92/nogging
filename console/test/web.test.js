// Small tests of the browser app's pure modules: the routing table, the theme cycle and the login view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NAV, isCurrentNav, parseRoute } from '../web/router.js';
import { THEMES, knownTheme, nextTheme } from '../web/theme.js';

test('the routing table', () => {
  assert.deepEqual(parseRoute(''), { view: 'cockpit', params: { page: 'today' } });
  assert.deepEqual(parseRoute('#'), { view: 'cockpit', params: { page: 'today' } });
  assert.deepEqual(parseRoute('#/'), { view: 'cockpit', params: { page: 'today' } });
  assert.deepEqual(parseRoute('#/cockpit'), { view: 'cockpit', params: { page: 'today' } });
  assert.deepEqual(parseRoute('#/overview'), { view: 'overview', params: {} });
  assert.deepEqual(parseRoute('#/settings'), { view: 'settings', params: { page: 'models' } });
  assert.deepEqual(parseRoute('#/settings/models'), { view: 'settings', params: { page: 'models' } });
  assert.deepEqual(parseRoute('#/settings/routing'), { view: 'settings', params: { page: 'routing' } });
  assert.deepEqual(parseRoute('#/settings/defaults'), { view: 'settings', params: { page: 'defaults' } });
  assert.deepEqual(parseRoute('#/agents'), { view: 'settings', params: { page: 'routing' } }, 'the old address shows Routing');
  assert.deepEqual(parseRoute('#/session/sf-lead-spec-8s54-20261208t1'), { view: 'session', params: { name: 'sf-lead-spec-8s54-20261208t1' } });
  assert.deepEqual(parseRoute('#/board'), { view: 'board', params: {} });
  assert.deepEqual(parseRoute('#/roadmap'), { view: 'roadmap', params: {} });
  assert.deepEqual(parseRoute('#/graph'), { view: 'graph', params: {} });
  assert.deepEqual(parseRoute('#/graph/SPEC-ab12'), { view: 'graph', params: { node: 'SPEC-ab12' } });
  assert.deepEqual(parseRoute('#/ticket/SPEC-ab12'), { view: 'ticket', params: { id: 'SPEC-ab12' } });
  assert.deepEqual(parseRoute('#/login'), { view: 'login', params: {} });
  assert.deepEqual(parseRoute('#login=abc123'), { view: 'login', params: {} });
});

test('an unknown or unsafe address is not found', () => {
  for (const hash of ['#/nope', '#/session/', '#/session/..', '#/session/a%2Fb', '#/session/%zz', '#/session/<img>', '#/agents/x', '#/settings/nope', '#/settings/', '#/settings/models/x', '#/settings/..', '#/settings/<img>',
    '#/ticket/', '#/ticket/..', '#/ticket/..%2Fx', '#/ticket/-x', '#/ticket/a%2Fb', '#/ticket/%zz', '#/ticket/<img>', `#/ticket/${'a'.repeat(65)}`, '#/board/x', '#/overview/x', '#/cockpit/x',
    '#/graph/', '#/graph/..', '#/graph/a%2Fb', '#/graph/%zz', '#/graph/<img>', `#/graph/${'a'.repeat(65)}`]) {
    assert.equal(parseRoute(hash).view, 'not-found', hash);
  }
});

test('the navigation names Cockpit, Overview, Board, Roadmap, Graph and Settings', () => {
  assert.deepEqual(NAV.map((entry) => entry.view), ['cockpit', 'overview', 'board', 'roadmap', 'graph', 'settings']);
  for (const entry of NAV) assert.equal(parseRoute(entry.href).view, entry.view);
});

test('the navigation marks Settings current on every Settings route', () => {
  const settings = NAV.find((entry) => entry.view === 'settings');
  for (const hash of ['#/settings', '#/settings/models', '#/settings/routing', '#/settings/defaults', '#/agents']) {
    assert.deepEqual(NAV.filter((entry) => isCurrentNav(entry, parseRoute(hash))), [settings], hash);
  }
  assert.deepEqual(NAV.filter((entry) => isCurrentNav(entry, parseRoute('#/board'))).map((entry) => entry.view), ['board']);
  assert.deepEqual(NAV.filter((entry) => isCurrentNav(entry, parseRoute('#/graph/SPEC-ab12'))).map((entry) => entry.view), ['graph']);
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

test('the login view reads only a well-formed code from the fragment', async () => {
  const { loginCodeFrom } = await import('../web/login.js');
  const code = 'A'.repeat(21) + '-_' + 'b'.repeat(20);
  assert.equal(loginCodeFrom(`#login=${code}`), code);
  assert.equal(loginCodeFrom(`login=${code}`), code);
  for (const hash of ['', '#/', '#/login', '#login=', '#login=short', `#login=${code}x`, `#login=${code.slice(1)}<`, `#/login=${code}`]) {
    assert.equal(loginCodeFrom(hash), null, hash);
  }
});

test('the login view says what went wrong, and nothing on success', async () => {
  const { loginOutcome } = await import('../web/login.js');
  assert.equal(loginOutcome(200), null);
  assert.match(loginOutcome(401).title, /does not work/);
  assert.match(loginOutcome(403).title, /does not work/);
  assert.match(loginOutcome(429).title, /Too many/);
  assert.match(loginOutcome(0).title, /did not answer/);
  for (const status of [0, 401, 429]) assert.equal(loginOutcome(status).hint, 'nogg console login');
});
