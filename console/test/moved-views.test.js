// TASK-CSP-008 (small, pure): the session page and the three Settings sub-pages are built from the
// shared components, and no manual Refresh (TASK-SNC-014), an empty Settings sub-page and a failed session read use
// the same controls and states as every other page. What the pages say is asserted in
// session.test.js, live-state.test.js and routing.test.js and is unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FakeNode, find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { getView } from '../web/router.js';
import { CONSOLE_DIR, REPO_DIR } from './helpers/root.js';

// The session view reads a few things the fake document does not model.
FakeNode.prototype.querySelector = function querySelector(selector) {
  const name = selector.replace(/^\./, '');
  return find(this, (n) => hasClass(n, name));
};
const listeners = [];
globalThis.document.addEventListener = (type, listener) => listeners.push([type, listener]);
globalThis.document.removeEventListener = () => {};
globalThis.document.visibilityState = 'visible';
globalThis.document.hidden = false;

const { settingsNodes, submenu } = await import('../web/views/settings.js');
await import('../web/views/session.js');

const HOSTILE = '<img src=x onerror=alert(1)>';
const classesOf = (nodes) => new Set(findAll([nodes].flat(Infinity), () => true).flatMap((n) => n.className.split(/\s+/).filter(Boolean)));
const EXAMPLE = JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'routing.json'), 'utf8'));
const NOW = Date.parse('2026-12-11T12:00:00Z');
const answer = (data) => ({ fetched_at: '2026-12-11T12:00:00Z', stale: false, data, error: null });
const buttonsOf = (node) => findAll(node, (n) => n.tag === 'button');

function response(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

/** Render the session view with a fetch the test settles by hand. */
function renderSession(name, answerFor) {
  const container = new FakeNode('div');
  getView('session').render(container, { name });
  const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
  globalThis.fetch = answerFor;
  return { container, settle };
}

test('TASK-SNC-014: the session page keeps Pause and shows no manual Refresh', async () => {
  globalThis.fetch = async (path) => (String(path).endsWith('/output')
    ? response(200, { data: { lines: ['one'], truncated: false }, fetched_at: '2026-12-11T12:00:00Z' })
    : response(200, { data: { session: { name: 'lead-a', harness: 'claude', status: 'working', lifecycle_state: 'running', started_at: '2026-12-11T11:00:00Z' }, history: [], latest_signal: null }, fetched_at: '2026-12-11T12:00:00Z' }));
  const container = new FakeNode('div');
  getView('session').render(container, { name: 'lead-a' });
  for (let i = 0; i < 40; i += 1) await new Promise((resolve) => setImmediate(resolve));
  const labels = buttonsOf(container).map(textOf);
  assert.ok(labels.includes('Live-Aktualisierung pausieren'), 'Pause stays');
  assert.ok(!labels.some((label) => /aktualisieren$/i.test(label) && label !== 'Live-Aktualisierung pausieren'), 'no Refresh button');
  assert.ok(!labels.includes('Erneut versuchen'), 'no retry while the read succeeds');
  const classes = classesOf(container);
  for (const name of ['ds-page-heading', 'ds-chip-agent-claude', 'ds-chip-status-working', 'ds-notice-info', 'ds-time', 'ds-card']) assert.ok(classes.has(name), name);
  for (const legacy of ['detail-refresh', 'detail-more', 'badge', 'detail-head']) assert.ok(!classes.has(legacy), `${legacy} is not used any more`);
  getView('session').leave();
});

test('TASK-SNC-014: a failed session read offers "Erneut versuchen", which reads again', async () => {
  let reads = 0;
  globalThis.fetch = async () => { reads += 1; return response(500, { error: { message: 'down' } }); };
  const container = new FakeNode('div');
  getView('session').render(container, { name: 'lead-a' });
  for (let i = 0; i < 40; i += 1) await new Promise((resolve) => setImmediate(resolve));
  const retry = buttonsOf(container).find((n) => textOf(n) === 'Erneut versuchen');
  assert.ok(retry, 'the failed read offers a retry');
  const before = reads;
  retry.listeners.click[0]();
  for (let i = 0; i < 40; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(reads > before, 'the retry reads again');
  getView('session').leave();
});

test('Empty, loading and failed read the same everywhere: a failed session read', async () => {
  globalThis.fetch = async () => response(404, { error: { message: `No such session ${HOSTILE}` } });
  const container = new FakeNode('div');
  getView('session').render(container, { name: 'gone' });
  for (let i = 0; i < 40; i += 1) await new Promise((resolve) => setImmediate(resolve));
  const state = find(container, (n) => hasClass(n, 'ds-state-error'));
  assert.ok(state, 'the shared failed state');
  assert.equal(state.getAttribute('role'), 'alert');
  assert.equal(textOf(find(state, (n) => n.tag === 'h2')), 'Sitzung nicht gefunden');
  assert.match(textOf(state), /nogg api session gone/);
  assert.equal(findAll(container, (n) => n.tag === 'img').length, 0, 'the answer stays text');
  getView('session').leave();
});

test('Empty, loading and failed read the same everywhere: an empty Settings sub-page', () => {
  const empty = settingsNodes('models', answer({ ...EXAMPLE.data, models: null }), NOW);
  assert.ok(findAll(empty.flat(Infinity), (n) => hasClass(n, 'ds-state-empty')).length === 1, 'the models page is empty in the shared way');
  assert.match(textOf(empty.flat(Infinity)), /Die Modelltabelle ist hier nicht verfügbar\. Die Console zeigt nichts an/);
  const routing = settingsNodes('routing', answer({ ...EXAMPLE.data, roles: [], sessions: [] }), NOW);
  assert.equal(findAll(routing.flat(Infinity), (n) => hasClass(n, 'ds-state-empty')).length, 1, 'no routing order, and no session section at all');
  assert.doesNotMatch(textOf(routing.flat(Infinity)), /session/i, 'Settings lists no session');
  const failed = settingsNodes('models', { fetched_at: null, stale: false, data: null, error: { code: 'network', message: 'The Console did not answer' } }, NOW);
  assert.ok(hasClass(failed[0], 'ds-state-error'));
  assert.equal(failed[0].getAttribute('role'), 'alert');
  assert.equal(buttonsOf(failed[0]).length, 0, 'no retry without a handler');
});

test('The Settings sub-pages use the shared submenu, table and chips', () => {
  const menu = submenu('routing');
  assert.equal(menu.tag, 'nav');
  assert.ok(hasClass(menu, 'ds-tabs'));
  const tabs = findAll(menu, (n) => n.tag === 'a');
  assert.deepEqual(tabs.map(textOf), ['Modelle pro Stufe', 'Weiterleitung', 'Vorgaben', 'Fähigkeiten']);
  assert.deepEqual(tabs.map((t) => t.getAttribute('aria-current')), [null, 'page', null, null]);

  const models = settingsNodes('models', answer(EXAMPLE.data), NOW);
  const modelClasses = classesOf(models);
  for (const name of ['ds-table-scroll', 'ds-table', 'ds-chip-agent-claude', 'ds-chip-neutral', 'ds-chip-status-in_progress']) assert.ok(modelClasses.has(name), name);
  assert.ok(findAll(models.flat(Infinity), (n) => hasClass(n, 'ds-chip') && /^Projekt, Tabelle: /.test(textOf(n))).length > 0, 'the source is shown as a chip');
  assert.ok(findAll(models.flat(Infinity), (n) => n.tag === 'th' && n.getAttribute('scope') === 'row').length > 0, 'a row heading per harness');

  const routing = settingsNodes('routing', answer(EXAMPLE.data), NOW);
  assert.ok(classesOf(routing).has('ds-table'));
  const defaults = settingsNodes('defaults', answer(EXAMPLE.data), NOW);
  assert.ok(classesOf(defaults).has('ds-table'));
  for (const nodes of [models, routing, defaults]) {
    for (const legacy of ['table', 'table-scroll', 'badge', 'source', 'settings-menu', 'settings-tab', 'group-empty']) assert.ok(!classesOf(nodes).has(legacy), `${legacy} is not used any more`);
  }
});

test('A broken routing file is a warning notice, not a bare line', () => {
  const nodes = settingsNodes('routing', answer({ ...EXAMPLE.data, roles: [], routing_file: { status: 'invalid', path: 'x.json', error: `bad ${HOSTILE}` } }), NOW).flat(Infinity);
  const warning = find(nodes, (n) => hasClass(n, 'ds-notice-warning'));
  assert.ok(warning, 'the shared warning notice');
  assert.equal(warning.getAttribute('role'), 'alert');
  assert.equal(textOf(warning), `bad ${HOSTILE}`);
  assert.equal(findAll(nodes, (n) => n.tag === 'img').length, 0, 'the answer stays text');
});

test('The two stylesheets keep layout only and are off the not-yet-moved list', () => {
  const contract = readFileSync(join(CONSOLE_DIR, 'test', 'contract.test.js'), 'utf8');
  const list = contract.match(/NOT_YET_MOVED = Object\.freeze\(\[([^\]]*)\]/)[1];
  for (const name of ['views/session.css', 'views/settings.css']) assert.ok(!list.includes(name), `${name} has moved`);
});

test('[SPEC-2ptg] The Routing page returns flat nodes, so append never stringifies a nested array', () => {
  const nodes = settingsNodes('routing', answer(EXAMPLE.data), NOW);
  assert.ok(nodes.every((node) => !Array.isArray(node)), 'every node is a node, not an array of nodes');
  assert.equal(nodes.length, 2, 'freshness line plus the routing section');
  const text = textOf(nodes);
  assert.ok(!text.includes('[object'), 'no node is stringified');
  assert.match(text, /Weiterleitungsreihenfolge/);
  assert.doesNotMatch(text, /running session/);
});

// TASK-CUX-008 (small, in-process): the phone Settings tabs.
const SETTINGS_CSS = readFileSync(join(CONSOLE_DIR, 'web', 'views', 'settings.css'), 'utf8');
const phoneRules = () => SETTINGS_CSS.match(/@media \(max-width: 767px\) \{([\s\S]*?)\n\}/)?.[1] ?? '';

test('Phone Settings tabs navigate to every sub-page', async () => {
  const { parseRoute } = await import('../web/router.js');
  const { SETTINGS_PAGES } = await import('../web/settings-model.js');
  for (const page of SETTINGS_PAGES.map((entry) => entry.page)) {
    const menu = submenu(page);
    assert.ok(hasClass(menu, 'settings-tabs') && hasClass(menu, 'ds-tabs'), 'the shared tabs with the phone row');
    assert.equal(menu.getAttribute('aria-label'), 'Einstellungen');
    const links = findAll(menu, (n) => n.tag === 'a');
    assert.deepEqual(links.map((a) => parseRoute(a.getAttribute('href'))), SETTINGS_PAGES.map((entry) => ({ view: 'settings', params: { page: entry.page } })),
      'one tab per sub-page, each opening that sub-page');
  }
  const rules = phoneRules();
  assert.match(rules, /\.settings-tabs \{[^}]*flex-direction: row/, 'a row of tabs on a phone, not a stacked list');
  assert.match(rules, /\.settings-tabs \{[^}]*overflow-x: auto/, 'a row too wide for the phone scrolls, no tab is cut off');
  assert.doesNotMatch(rules, /display: none|min-height: 0/, 'no tab is hidden or shrunk below the target');
});

test('The active phone tab is distinguishable', () => {
  for (const page of ['models', 'routing', 'defaults']) {
    const current = findAll(submenu(page), (n) => n.tag === 'a' && n.getAttribute('aria-current') === 'page');
    assert.equal(current.length, 1, `exactly one current tab on ${page}`);
    assert.equal(current[0].getAttribute('href'), `#/settings/${page}`);
  }
  assert.match(phoneRules(), /\.settings-tabs \.ds-tab\[aria-current="page"\] \{[^}]*border-bottom-color: currentColor/, 'the current tab is underlined on a phone');
  assert.match(readFileSync(join(CONSOLE_DIR, 'web', 'css', 'components.css'), 'utf8'), /\.ds-tab\[aria-current="page"\] \{[^}]*font-weight: var\(--weight-bold\)/, 'and bold');
});

// TASK-CAX-009: a starter idea of Ideen only fills the idea field.
test('a starter idea fills the field and creates nothing', async () => {
  const { newIdeaNodes } = await import('../web/views/planner.js');
  const { STARTER_IDEAS, starterText } = await import('../web/onboarding.js');
  const calls = [];
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (...args) => { calls.push(['fetch', ...args]); return response(500, {}); };
  try {
    const typed = [];
    const node = newIdeaNodes({ idea: '', enrolled: true, starters: true }, {
      input: (text) => typed.push(text), plan: () => calls.push(['plan']), ticket: () => calls.push(['ticket']),
    });
    const starters = findAll(node, (n) => hasClass(n, 'starter-pick'));
    assert.equal(starters.length, 3);
    assert.equal(STARTER_IDEAS.length, 3);
    const list = findAll(node, (n) => n.getAttribute('data-starter') !== null);
    assert.ok(list.every((li) => /Fertig, wenn: /.test(textOf(li))), 'each starter names its acceptance check');
    const field = findAll(node, (n) => n.tag === 'textarea')[0];
    for (const listener of starters[1].listeners.click) listener({});
    assert.equal(field.value, starterText(STARTER_IDEAS[1]));
    assert.match(field.value, /Fertig, wenn: /);
    assert.deepEqual(typed, [field.value], 'the caller keeps the filled text');
    assert.deepEqual(calls, [], 'no draft, no ticket and no request');
    const plan = findAll(node, (n) => hasClass(n, 'new-idea-plan'))[0];
    assert.equal(plan.disabled, false, 'the owner may now choose what happens with it');
  } finally {
    globalThis.fetch = oldFetch;
  }
});

// console-chat-first-stage-1 TASK-CFS-001: the Mehr page.
test('every former navigation target except Design is reachable from Mehr', async () => {
  const { MORE_HREFS, moreNodes } = await import('../web/views/more.js');
  const { SECTIONS, parseRoute } = await import('../web/router.js');
  const FORMER = ['#/cockpit', '#/planner', '#/board', '#/queue', '#/agents', '#/more/delivery', '#/more/usage', '#/settings', '#/chat', '#/devices'];
  const fourAndArbeit = [...SECTIONS.map((s) => s.href), '#/planner', '#/agents'];
  const nodes = moreNodes();
  const links = findAll(nodes, (n) => n.tag === 'a').map((n) => n.getAttribute('href'));
  for (const href of FORMER) {
    const view = parseRoute(href).view;
    const reachable = fourAndArbeit.some((h) => parseRoute(h).view === view && (view !== 'cockpit' || h === href)) || links.includes(href);
    assert.ok(reachable, `${href} is a destination, an Arbeit segment or one tap from Mehr`);
  }
  for (const href of ['#/queue', '#/roadmap', '#/automation', '#/graph', '#/settings', '#/devices', '#/more/discoveries', '#/more/delivery', '#/more/usage', '#/more/release', '#/more/health']) {
    assert.ok(MORE_HREFS.includes(href), href);
  }
  assert.ok(!links.includes('#/design'), 'Design is not listed');
  for (const href of links) {
    assert.notEqual(parseRoute(href).view, 'not-found', href);
    assert.notEqual(parseRoute(href).view, 'redirect', `${href} is no former Cockpit or Dashboard address`);
  }
  assert.equal(getView('more').title, 'Mehr');
});

// console-simple-new-chat TASK-SNC-013: Mehr is one flat list.
test('Mehr is one flat list: titles only over groups of several links, Hilfe closed, theme row visible, sends nothing', async () => {
  const { moreNodes, provideDeviceControls } = await import('../web/views/more.js');
  const calls = [];
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (...args) => { calls.push(args); return { ok: false, status: 500, json: async () => ({}) }; };
  try {
    const optIn = new FakeNode('div');
    optIn.setAttribute('class', 'nav-notifications');
    provideDeviceControls([optIn]);
    const container = new FakeNode('main');
    getView('more').render(container, {});
    const lists = findAll(container, (n) => hasClass(n, 'more-links'));
    assert.equal(lists.length, 1, 'one flat list');
    const titles = findAll(container, (n) => hasClass(n, 'more-group-title')).map(textOf);
    assert.deepEqual(titles, ['Lieferung & Verbrauch', 'Reihenfolge'], 'no title over a group of one link');
    const hrefs = findAll(lists[0], (n) => n.tag === 'a').map((n) => n.getAttribute('href'));
    for (const href of ['#/more/delivery', '#/more/usage', '#/more/release', '#/more/health', '#/queue', '#/roadmap', '#/automation', '#/graph', '#/more/discoveries', '#/settings', '#/devices']) {
      assert.ok(hrefs.includes(href), `${href} stays linked`);
    }
    const help = find(container, (n) => hasClass(n, 'more-help'));
    assert.equal(help.tag, 'details');
    assert.equal(help.getAttribute('open'), null, 'the guide is not open');
    assert.equal(textOf(find(help, (n) => n.tag === 'summary')), 'Hilfe');
    const guide = find(help, (n) => hasClass(n, 'owner-guide'));
    assert.ok(guide, 'the five-step guide sits behind Hilfe');
    assert.equal(findAll(guide, (n) => n.tag === 'li').length, 5);
    assert.equal(find(guide, (n) => hasClass(n, 'owner-guide-hide')), null, 'Hilfe cannot be hidden on Mehr');
    const theme = find(lists[0], (n) => hasClass(n, 'more-theme'));
    assert.ok(theme, 'the theme switch is a visible row of the list');
    assert.equal(textOf(theme), 'Design: System');
    const stored = new Map();
    const oldWindow = globalThis.window;
    const oldRoot = globalThis.document.documentElement;
    globalThis.window = { localStorage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) } };
    globalThis.document.documentElement = new FakeNode('html');
    try {
      for (const listener of theme.listeners.click) listener({});
      assert.equal(textOf(theme), 'Design: Hell', 'one press switches the theme');
      assert.equal(globalThis.document.documentElement.getAttribute('data-theme'), 'light');
    } finally {
      globalThis.window = oldWindow;
      globalThis.document.documentElement = oldRoot;
    }
    const device = find(container, (n) => hasClass(n, 'more-device'));
    assert.equal(device.tag, 'section', 'Dieses Gerät is shown, not collapsed (TASK-CS2-016)');
    assert.equal(find(device, (n) => n.tag === 'details' || n.tag === 'summary'), null, 'no disclosure');
    assert.equal(textOf(find(device, (n) => n.tag === 'h2')), 'Dieses Gerät');
    assert.ok(find(device, (n) => hasClass(n, 'nav-notifications')), 'the notification opt-in');
    assert.match(textOf(find(device, (n) => hasClass(n, 'more-install'))), /Startbildschirm/);
    assert.deepEqual(calls, [], 'Mehr reads and sends nothing');
    assert.equal(moreNodes().length > 0, true);
  } finally {
    globalThis.fetch = oldFetch;
    provideDeviceControls([]);
  }
});

test('`#/settings/capabilities` shows the unchanged capabilities and marks Mehr', async () => {
  const { parseRoute, navCurrent, sectionById } = await import('../web/router.js');
  const { SETTINGS_PAGES } = await import('../web/settings-model.js');
  const { capabilitiesSection } = await import('../web/views/settings.js');
  const route = parseRoute('#/settings/capabilities');
  assert.deepEqual(route, { view: 'settings', params: { page: 'capabilities' } });
  assert.equal(navCurrent(sectionById('more'), route, '#/settings/capabilities'), 'true', 'Mehr is marked');
  assert.deepEqual(SETTINGS_PAGES.map((p) => p.page), ['models', 'routing', 'defaults', 'capabilities']);
  assert.equal(textOf(submenu('capabilities')).includes('Fähigkeiten'), true);
  const data = JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'capabilities.json'), 'utf8')).data;
  const oldFetch = globalThis.fetch;
  const reads = [];
  globalThis.fetch = async (path, init) => { reads.push([path, init?.method ?? 'GET']); return response(200, { data }); };
  const container = new FakeNode('div');
  const view = getView('settings');
  try {
    view.render(container, { page: 'capabilities' });
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(textOf(find(container, (n) => n.getAttribute?.('aria-labelledby') === 'group-capabilities')), textOf(capabilitiesSection(data)), 'the same section as before the move');
    assert.match(textOf(container), /Was die einzelnen Agenten dürfen/);
    assert.deepEqual(reads, [['/api/v1/capabilities', 'GET']], 'one GET read, nothing else');
  } finally { view.leave(); globalThis.fetch = oldFetch; }
});

// TASK-CS2-011 (replaces TASK-SNC-003): the Planer page has no "Neuer Entwurf" button; the idea form creates.
test('the Planer page names no second creator', async () => {
  const { message } = await import('../web/messages.js');
  assert.equal(message('planner.newChat'), 'planner.newChat', 'the key is gone');
  assert.doesNotMatch(message('planner.startNew'), /Neuer (Chat|Entwurf)/);
});

test('A 401 on Einstellungen and Agenten gives the login link; another failure retries (TASK-CS2-014)', async () => {
  const { agentsNodes } = await import('../web/views/agents.js');
  const login = { fetched_at: null, stale: false, data: null, error: { code: 'login', message: 'x' } };
  const network = { ...login, error: { code: 'network', message: 'Die Console hat nicht geantwortet' } };
  const pages = {
    einstellungen: (answer, retry) => settingsNodes('routing', answer, NOW, null, retry),
    agenten: (answer, retry) => agentsNodes(answer, NOW, retry),
  };
  for (const [name, nodes] of Object.entries(pages)) {
    const [refused] = nodes(login, () => {});
    assert.equal(textOf(find(refused, (n) => n.tag === 'a')), 'Zur Anmeldung', name);
    assert.equal(find(refused, (n) => n.tag === 'button'), null, name);
    assert.doesNotMatch(textOf(refused), /versucht es|erneut/i, name);
    const [other] = nodes(network, () => {});
    assert.equal(textOf(find(other, (n) => n.tag === 'button')), 'Erneut versuchen', name);
    assert.doesNotMatch(other.children.filter((n) => n?.tag !== 'details').map(textOf).join(' '), /nogg/, name);
  }
});

test('Agenten and Wartet take their fallbacks from the message table (TASK-CS2-014)', () => {
  for (const file of ['web/views/agents.js', 'web/views/cockpit.js']) {
    const source = readFileSync(join(CONSOLE_DIR, file), 'utf8');
    assert.doesNotMatch(source, /'\(unknown directory\)'|: 'none'\)/, file);
  }
});
