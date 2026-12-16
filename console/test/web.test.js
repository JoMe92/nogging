// Small tests of the browser app's pure modules: the routing table, the theme cycle and the login view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOTTOM_BAR, SECTIONS, isCurrentNav, navCurrent, parseRoute, sectionById } from '../web/router.js';
import { bottomCurrent } from '../web/shell.js';
import { THEMES, knownTheme, nextTheme } from '../web/theme.js';
import { createMemory, invokerKey, newEntryId, restoreAttempt } from '../web/navigation.js';

test('the routing table', () => {
  assert.deepEqual(parseRoute(''), { view: 'chat', params: { default: '1' } });
  assert.deepEqual(parseRoute('#'), { view: 'chat', params: { default: '1' } });
  assert.deepEqual(parseRoute('#/'), { view: 'chat', params: { default: '1' } });
  assert.deepEqual(parseRoute('#/chat'), { view: 'chat', params: { default: '1' } });
  assert.deepEqual(parseRoute('#/cockpit'), { view: 'cockpit', params: { page: 'today' } });
  assert.deepEqual(parseRoute('#/overview'), { view: 'agents', params: {} });
  assert.deepEqual(parseRoute('#/agents'), { view: 'agents', params: {} });
  assert.deepEqual(parseRoute('#/settings'), { view: 'settings', params: { page: 'models' } });
  assert.deepEqual(parseRoute('#/settings/models'), { view: 'settings', params: { page: 'models' } });
  assert.deepEqual(parseRoute('#/settings/routing'), { view: 'settings', params: { page: 'routing' } });
  assert.deepEqual(parseRoute('#/settings/defaults'), { view: 'settings', params: { page: 'defaults' } });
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
    '#/graph/', '#/graph/..', '#/graph/a%2Fb', '#/graph/%zz', '#/graph/<img>', `#/graph/${'a'.repeat(65)}`,
    '#/dashboard/unknown']) {
    assert.equal(parseRoute(hash).view, 'not-found', hash);
  }
});

test('the navigation names every parent section, each of which opens a view that exists', () => {
  assert.deepEqual(SECTIONS.map((entry) => entry.label), ['Overview', 'Ideen', 'Features', 'Queue and Roadmap', 'Agents', 'Delivery and usage', 'Dashboard', 'Settings', 'Chat', 'Design', 'Devices']);
  for (const entry of SECTIONS) assert.equal(parseRoute(entry.href).view, entry.view, entry.id);
  assert.deepEqual(BOTTOM_BAR.map((item) => item.label), ['Chat', 'Wartet auf dich', 'Arbeit', 'Ideen', 'More']);
  for (const item of BOTTOM_BAR.filter((entry) => entry.section)) {
    assert.equal(item.href, sectionById(item.section).href, item.id);
  }
  for (const item of BOTTOM_BAR.filter((entry) => entry.href)) assert.notEqual(parseRoute(item.href).view, 'not-found', item.id);
  // Every section group is covered by exactly one bottom-bar entry, so no section is out of reach on a phone.
  for (const section of SECTIONS) assert.equal(BOTTOM_BAR.filter((item) => item.groups.includes(section.group)).length, 1, section.id);
});

test('the original desktop sections keep their order and the three extra destinations are phone-only', () => {
  // Inbox and Reviews left the rail (TASK-CAX-001); their addresses open Wartet auf dich.
  assert.deepEqual(SECTIONS.slice(0, 8).map(({ id, label, href }) => [id, label, href]), [
    ['overview', 'Overview', '#/cockpit'], ['planner', 'Ideen', '#/planner'],
    ['features', 'Features', '#/board'], ['queue', 'Queue and Roadmap', '#/queue'],
    ['agents', 'Agents', '#/agents'], ['delivery', 'Delivery and usage', '#/cockpit/delivery'],
    ['dashboard', 'Dashboard', '#/dashboard'], ['settings', 'Settings', '#/settings'],
  ]);
  assert.deepEqual(SECTIONS.slice(8).map(({ id, href, group }) => [id, href, group]), [
    ['chat', '#/chat', 'chat'], ['design', '#/design', 'more'], ['devices', '#/devices', 'more'],
  ]);
});

test('the new deep links keep their owner parent and phone group selected', () => {
  const cases = [
    ['#/chat/nogg-orchestrator-codex', 'chat', 'chat'],
    ['#/session/sf-lead-1', 'agents', 'work'],
    ['#/planner/0123456789abcdef0123456789abcdef', 'planner', 'ideas'], ['#/planner/new?q=x', 'planner', 'ideas'],
    ['#/devices', 'devices', 'more'], ['#/design', 'design', 'more'],
  ];
  for (const [hash, parent, group] of cases) {
    assert.deepEqual(SECTIONS.filter((entry) => isCurrentNav(entry, parseRoute(hash))).map((entry) => entry.id), [parent], hash);
    assert.equal(bottomCurrent(parseRoute(hash)), group === 'work' ? 'work' : group, hash);
  }
  assert.equal(navCurrent(sectionById('chat'), parseRoute('#/chat'), '#/chat'), 'page');
  assert.equal(navCurrent(sectionById('overview'), parseRoute('#/cockpit'), '#/cockpit'), 'page');
  assert.equal(navCurrent(sectionById('planner'), parseRoute('#/planner'), '#/planner'), 'page');
  assert.equal(navCurrent(sectionById('devices'), parseRoute('#/devices'), '#/devices'), 'page');
  assert.equal(bottomCurrent(parseRoute('#/cockpit')), 'attention');
  assert.equal(bottomCurrent(parseRoute('#/planner')), 'ideas');
});

test('every legacy address selects its parent section, and a detail keeps its parent selected', () => {
  const parent = (hash) => SECTIONS.filter((entry) => isCurrentNav(entry, parseRoute(hash))).map((entry) => entry.id);
  const expected = {
    '#/': ['chat'], '#/chat': ['chat'], '#/chat/nogg-orchestrator-codex': ['chat'], '#/cockpit': ['overview'], '#/cockpit/delivery': ['delivery'], '#/cockpit/discoveries': ['delivery'],
    '#/cockpit/usage': ['delivery'], '#/cockpit/release': ['delivery'],
    '#/inbox': ['overview'], '#/inbox/ci-failing/pr-12': ['overview'], '#/reviews': ['overview'],
    '#/board': ['features'], '#/ticket/SPEC-ab12': ['features'], '#/roadmap': ['queue'], '#/graph': ['queue'], '#/graph/SPEC-ab12': ['queue'],
    '#/agents': ['agents'], '#/overview': ['agents'], '#/session/sf-lead-spec-8s54-20261208t1': ['agents'],
    '#/settings': ['settings'], '#/settings/models': ['settings'], '#/settings/routing': ['settings'], '#/settings/defaults': ['settings'],
    '#/devices': ['devices'], '#/planner': ['planner'], '#/design': ['design'], '#/dashboard': ['dashboard'], '#/dashboard/usage': ['dashboard'],
  };
  for (const [hash, ids] of Object.entries(expected)) assert.deepEqual(parent(hash), ids, hash);
  // The login page, the hidden reference page and an unknown address select no section at all.
  for (const hash of ['#/login', '#login=abc', '#/nope', '#/cockpit/nope']) assert.deepEqual(parent(hash), [], hash);
});

test('a section is the page itself on its landing address and the parent anywhere deeper', () => {
  const current = (id, hash) => navCurrent(sectionById(id), parseRoute(hash), hash);
  assert.equal(current('features', '#/board'), 'page');
  assert.equal(current('features', '#/ticket/SPEC-ab12'), 'true');
  assert.equal(current('agents', '#/agents'), 'page');
  assert.equal(current('agents', '#/overview'), 'true');
  assert.equal(current('agents', '#/session/sf-lead-1'), 'true');
  assert.equal(current('chat', '#/'), 'page');
  assert.equal(current('chat', '#/chat/nogg-orchestrator-codex'), 'true');
  assert.equal(current('devices', '#/devices'), 'page');
  assert.equal(current('planner', '#/planner/0123456789abcdef0123456789abcdef'), 'true');
  assert.equal(current('overview', '#/cockpit?x=1'), 'page');
  assert.equal(current('settings', '#/settings/routing'), 'true');
  assert.equal(current('features', '#/agents'), null);
});

test('the bottom bar files every route under Chat, attention, Work or More', () => {
  const bottom = (hash) => bottomCurrent(parseRoute(hash));
  assert.equal(bottom('#/'), 'chat');
  assert.equal(bottom('#/chat/nogg-orchestrator-codex'), 'chat');
  assert.equal(bottom('#/board'), 'work');
  assert.equal(bottom('#/ticket/SPEC-ab12'), 'work');
  assert.equal(bottom('#/graph/SPEC-ab12'), 'work');
  assert.equal(bottom('#/session/sf-lead-1'), 'work');
  assert.equal(bottom('#/settings/models'), 'more');
  assert.equal(bottom('#/dashboard'), 'more');
  assert.equal(bottom('#/cockpit/usage'), 'more');
  assert.equal(bottom('#/design'), 'more');
  assert.equal(bottom('#/devices'), 'more');
  assert.equal(bottom('#/nope'), null);
});

test('a history entry remembers its scroll position and invoking link, and the memory is bounded', () => {
  const memory = createMemory(3);
  memory.save('a', { scroll: 640.5, invoker: '#/ticket/SPEC-a' });
  assert.deepEqual(memory.recall('a'), { scroll: 640.5, invoker: '#/ticket/SPEC-a' });
  assert.equal(memory.recall('nope'), null);
  memory.save('b', { scroll: -4, invoker: 42 });
  assert.deepEqual(memory.recall('b'), { scroll: 0, invoker: null }, 'a bad record is made safe');
  for (const bad of ['', null, undefined, 7]) memory.save(bad, { scroll: 1 });
  assert.equal(memory.size, 2, 'an entry without an id is not kept');
  memory.save('c', { scroll: 1 });
  memory.save('d', { scroll: 2 });
  assert.equal(memory.recall('a'), null, 'the oldest entry goes first');
  assert.equal(memory.size, 3);
  assert.notEqual(newEntryId(), newEntryId());
});

test('only a link into the Console is an invoker', () => {
  const link = (href) => ({ closest: (selector) => (selector === 'a[href]' ? { getAttribute: () => href } : null) });
  assert.equal(invokerKey(link('#/ticket/SPEC-a')), '#/ticket/SPEC-a');
  for (const href of ['https://example.org/', '/api/v1/x', 'javascript:0', null]) assert.equal(invokerKey(link(href)), null, String(href));
  assert.equal(invokerKey({ closest: () => null }), null);
  assert.equal(invokerKey({}), null);
  assert.equal(invokerKey(null), null);
});

test('Back restores the focus and the scroll position as soon as the page can hold them', () => {
  const calls = [];
  let height = 0;
  let at = 0;
  let linkThere = false;
  const env = {
    findInvoker: (href) => (linkThere && href === '#/ticket/SPEC-a' ? 'link' : null),
    focus: (node) => calls.push(['focus', node]),
    scrollTo: (y) => { at = y; calls.push(['scroll', y]); },
    scrollY: () => at,
    maxScroll: () => height,
  };
  const record = { scroll: 900, invoker: '#/ticket/SPEC-a' };
  assert.deepEqual(restoreAttempt(record, env), { done: false, focused: false, scrolled: false }, 'an empty page cannot hold either');
  height = 400;
  linkThere = true;
  assert.deepEqual(restoreAttempt(record, env), { done: false, focused: true, scrolled: false }, 'a short page scrolls as far as it goes and tries again');
  assert.equal(at, 400);
  height = 1500;
  assert.deepEqual(restoreAttempt(record, env), { done: true, focused: true, scrolled: true });
  assert.equal(at, 900);
  // A page left at the top with no invoker is done at once and does not scroll.
  calls.length = 0;
  at = 0;
  assert.equal(restoreAttempt({ scroll: 0, invoker: null }, env).done, true);
  assert.deepEqual(calls, []);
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
  assert.match(loginOutcome(401).title, /funktioniert nicht/);
  assert.match(loginOutcome(403).title, /funktioniert nicht/);
  assert.match(loginOutcome(429).title, /Zu viele/);
  assert.match(loginOutcome(0).title, /hat nicht geantwortet/);
  for (const status of [0, 401, 429]) assert.equal(loginOutcome(status).hint, 'nogg console login');
});

// ---- The installable Console's offline cache (console-agentic-ux TASK-CAX-007) ----

import { join } from 'node:path';
import { CONSOLE_DIR } from './helpers/root.js';
import { loadAssets } from '../server/assets.js';
import { stampBuild } from '../server/build-info.js';
import { cacheName, isShellFile, shellList, staleCaches, WORKER_PATH } from '../server/offline-shell.js';

const fresh = () => loadAssets(join(CONSOLE_DIR, 'web'));

test('the cache list holds shell files only and no /api/ or login path', () => {
  const assets = fresh();
  assets.set('/api/v1/sessions', { body: Buffer.from('{}'), type: 'application/json' });
  assets.set('/api/v1/login', { body: Buffer.from('{}'), type: 'application/json' });
  assets.set('/login.html', { body: Buffer.from(''), type: 'text/html' });
  const list = shellList(assets);
  assert.equal(list[0], '/');
  assert.ok(list.includes('/index.html') && list.includes('/app.js') && list.includes('/css/shell.css'));
  for (const url of list) {
    assert.ok(!url.startsWith('/api'), url);
    assert.ok(!/login/i.test(url), url);
    assert.notEqual(url, WORKER_PATH);
    assert.ok(url === '/' || assets.has(url), `${url} is a file of the static map`);
  }
  for (const bad of ['/api', '/api/', '/api/v1/build', '/login.js', '/sw.js', 'relative.js', undefined]) {
    assert.equal(isShellFile(bad), false, String(bad));
  }
});

test('a stamped build lists its scripts and styles only under the build prefix', () => {
  const assets = fresh();
  const plain = shellList(assets);
  assert.ok(plain.includes('/app.js') && !plain.some((url) => url.startsWith('/b/')));
  const { id } = stampBuild(assets);
  const list = shellList(assets);
  const page = assets.get('/index.html').body.toString('utf8');
  const refs = [...page.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  assert.ok(refs.length > 0);
  for (const url of refs.filter(isShellFile)) assert.ok(list.includes(url), `${url} is listed`);
  for (const url of list) {
    if (/\.(?:js|css)$/.test(url)) assert.ok(url.startsWith(`/b/${id}/`), `${url} is prefixed`);
    assert.ok(!url.startsWith('/api') && !/login/i.test(url) && url !== WORKER_PATH, url);
  }
  for (const url of ['/', '/index.html', '/manifest.webmanifest']) assert.ok(list.includes(url), url);
  assert.ok(list.some((url) => /\.(?:woff2?|ttf)$/.test(url)) && list.includes('/images/favicon.svg'));
  assert.equal(list.length, plain.length);
});

test('a new build id drops the old cache and keeps the current one and foreign caches', () => {
  const names = [cacheName('aaaaaaaaaaaa'), cacheName('bbbbbbbbbbbb'), 'someone-else'];
  assert.deepEqual(staleCaches(names, 'bbbbbbbbbbbb'), [cacheName('aaaaaaaaaaaa')]);
  assert.deepEqual(staleCaches([cacheName('bbbbbbbbbbbb')], 'bbbbbbbbbbbb'), []);
});

test('the stamped worker names its build and exactly the shell list', () => {
  const assets = fresh();
  const { id } = stampBuild(assets);
  const source = assets.get(WORKER_PATH).body.toString('utf8');
  assert.ok(source.includes(`const BUILD = '${id}';`));
  assert.ok(!source.includes('__NOGGING_'));
  const line = source.split('\n').find((text) => text.startsWith('const SHELL = '));
  assert.deepEqual(JSON.parse(line.slice('const SHELL = '.length, -1)), shellList(assets));
});

test('the manifest is German, starts at /#/, runs standalone and uses the brand icons', () => {
  const assets = fresh();
  const manifest = JSON.parse(assets.get('/manifest.webmanifest').body.toString('utf8'));
  assert.equal(manifest.lang, 'de');
  assert.equal(manifest.name, 'Nogging Konsole');
  assert.equal(manifest.start_url, '/#/');
  assert.equal(manifest.display, 'standalone');
  assert.match(manifest.theme_color, /^#[0-9A-Fa-f]{6}$/);
  assert.match(manifest.background_color, /^#[0-9A-Fa-f]{6}$/);
  assert.ok(manifest.icons.length > 0);
  for (const icon of manifest.icons) assert.ok(assets.has(icon.src), icon.src);
});
