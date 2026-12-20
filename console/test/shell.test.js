// The responsive shell (TASK-NCW-002): the drawer and rail state, the markup the shell builds, what
// css/shell.css shows at 360, 768 and 1024 CSS pixels, and Back from a detail page through the
// router with a fake window. No browser is started: a fake document records what dom.js builds,
// and the stylesheet is read as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_DIR } from './helpers/root.js';
import { findAll, find, hasClass, textOf } from './helpers/fake-dom.js';
import { el } from '../web/dom.js';
import { SECTIONS, parseRoute, registerView, startRouter } from '../web/router.js';
import { buildShell, createNavState, takesText } from '../web/shell.js';

const css = (name) => readFileSync(join(CONSOLE_DIR, 'web', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// ---- the state of the navigation -------------------------------------------------------------

function navState(isDesktop) {
  const seen = [];
  const nav = createNavState({ desktop: () => isDesktop.value, onChange: (state) => seen.push({ ...state }) });
  return { nav, seen };
}

test('on a desktop the header button collapses and restores the rail and never opens a drawer', () => {
  const { nav, seen } = navState({ value: true });
  assert.equal(nav.expanded(), true);
  nav.toggle();
  assert.deepEqual(nav.state, { railCollapsed: true, drawerOpen: false });
  assert.equal(nav.expanded(), false);
  nav.toggle();
  assert.deepEqual(nav.state, { railCollapsed: false, drawerOpen: false });
  assert.equal(seen.length, 2);
});

test('on a tablet or phone the button opens the drawer, Escape and a route change close it', () => {
  const width = { value: false };
  const { nav, seen } = navState(width);
  assert.equal(nav.expanded(), false);
  nav.toggle();
  assert.equal(nav.state.drawerOpen, true);
  assert.equal(nav.expanded(), true);
  assert.equal(nav.escape(), true);
  assert.equal(nav.state.drawerOpen, false);
  assert.equal(nav.escape(), false, 'Escape with a closed drawer is not consumed, so the page keeps it');
  nav.toggle();
  nav.routeChanged();
  assert.equal(nav.state.drawerOpen, false);
  nav.toggle();
  width.value = true;
  nav.resized();
  assert.equal(nav.state.drawerOpen, false, 'growing to a desktop closes the drawer');
  nav.routeChanged();
  assert.equal(seen.length, 6, 'a change that changes nothing is not reported');
});

test('a field that takes text is the sign of the phone keyboard', () => {
  for (const target of [{ tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'INPUT', type: 'text' }, { tagName: 'INPUT' }, { tagName: 'INPUT', type: 'search' }, { tagName: 'DIV', isContentEditable: true }]) {
    assert.equal(takesText(target), true, JSON.stringify(target));
  }
  for (const target of [{ tagName: 'BUTTON' }, { tagName: 'A' }, { tagName: 'INPUT', type: 'checkbox' }, { tagName: 'INPUT', type: 'submit' }, null]) {
    assert.equal(takesText(target), false, JSON.stringify(target));
  }
});

// ---- the markup of the shell ------------------------------------------------------------------

function shellOf(width = { value: false }) {
  const focused = [];
  const built = buildShell({
    brand: el('a', { href: '#/', class: 'brand' }, 'Nogging Console'),
    main: el('main', { id: 'view', tabindex: '-1' }),
    env: { desktop: () => width.value, focus: (node) => focused.push(node) },
  });
  return { ...built, focused, width };
}
const fire = (node, type, event = {}) => { for (const listener of node.listeners[type] ?? []) listener({ target: node, ...event }); };
const attr = (node, name) => node.getAttribute(name);

test('the shell has one main navigation with the four destinations, a bottom bar and the page', () => {
  const { shell, rail, bottom, main } = shellOf();
  assert.equal(attr(rail, 'aria-label'), 'Hauptmenü');
  assert.deepEqual(findAll(rail, (n) => n.tag === 'a').map((n) => [textOf(n), attr(n, 'href')]),
    [['Chat', '#/'], ['Wartet auf dich', '#/cockpit'], ['Arbeit', '#/board'], ['Mehr', '#/more']]);
  assert.equal(attr(bottom, 'aria-label'), 'Schnellzugriff');
  assert.deepEqual(findAll(bottom, (n) => n.tag === 'a' || n.tag === 'button').map((n) => [textOf(n), attr(n, 'href')]),
    [['Chat', '#/'], ['Wartet', '#/cockpit'], ['Arbeit', '#/board'], ['Mehr', '#/more']]);
  assert.equal(findAll(shell, (n) => n.tag === 'main').length, 1);
  assert.equal(find(shell, (n) => n.tag === 'main'), main);
  assert.equal(attr(shell, 'data-rail'), 'open');
  assert.equal(attr(shell, 'data-drawer'), 'closed');
  for (const link of findAll(shell, (n) => n.tag === 'a' && attr(n, 'href')?.startsWith('#/'))) {
    assert.notEqual(parseRoute(attr(link, 'href')).view, 'not-found', attr(link, 'href'));
  }
});

test('no drawer or rail list repeats a bar entry and none lists Design', () => {
  const built = shellOf({ value: false });
  for (const hash of ['#/', '#/board', '#/planner', '#/agents', '#/more', '#/settings', '#/design']) {
    built.setCurrent(parseRoute(hash), hash);
    for (const list of [built.rail, built.bottom, built.segments]) {
      const labels = findAll(list, (n) => n.tag === 'a').map(textOf);
      assert.equal(new Set(labels).size, labels.length, `${hash}: a list names an entry twice`);
      assert.ok(!labels.includes('Design'), `${hash}: Design is listed`);
    }
    const hrefs = findAll(built.rail, (n) => n.tag === 'a').map((n) => attr(n, 'href'));
    assert.deepEqual(hrefs, ['#/', '#/cockpit', '#/board', '#/more'], 'the drawer holds the four destinations once each');
  }
  assert.equal(built.bottomItems.filter((n) => n.tag === 'button').length, 0, 'Mehr is a link to #/more, not a drawer opener');
});

test('a ticket, a session and a settings page keep their parent selected in the drawer and the bottom bar', () => {
  const built = shellOf();
  const current = () => ({
    sections: built.sectionLinks.filter((n) => attr(n, 'aria-current')).map((n) => `${attr(n, 'data-section')}:${attr(n, 'aria-current')}`),
    bottom: built.bottomItems.filter((n) => attr(n, 'aria-current')).map((n) => `${attr(n, 'data-bottom')}:${attr(n, 'aria-current')}`),
  });
  const go = (hash) => built.setCurrent(parseRoute(hash), hash);
  const cases = [
    ['#/board', 'work:page'], ['#/ticket/SPEC-ab12', 'work:true'], ['#/chat/nogg-orchestrator-codex', 'chat:true'], ['#/', 'chat:page'],
    ['#/chat', 'chat:page'], ['#/session/sf-lead-1', 'work:true'], ['#/settings/routing', 'more:true'], ['#/planner/0123456789abcdef0123456789abcdef', 'work:true'],
    ['#/devices', 'more:true'], ['#/more', 'more:page'], ['#/cockpit', 'attention:page'], ['#/reviews', 'attention:true'],
  ];
  for (const [hash, mark] of cases) {
    go(hash);
    assert.deepEqual(current(), { sections: [mark], bottom: [mark] }, hash);
  }
  go('#/design');
  assert.deepEqual(current(), { sections: [], bottom: [] }, 'the reference page marks no entry');
});

test('the segment row has Aufgaben and Agenten, and `#/planner` marks Aufgaben', () => {
  const built = shellOf({ value: false });
  const segmentRow = (hash) => {
    built.setCurrent(parseRoute(hash), hash);
    if (attr(built.segments, 'hidden') !== null) return null;
    return findAll(built.segments, (n) => n.tag === 'a').map((n) => `${textOf(n)}${attr(n, 'aria-current') ? '*' : ''}`);
  };
  assert.deepEqual(segmentRow('#/board'), ['Aufgaben*', 'Agenten']);
  assert.deepEqual(segmentRow('#/planner'), ['Aufgaben*', 'Agenten']);
  assert.equal(attr(built.bottomItems.find((n) => attr(n, 'data-bottom') === 'work'), 'aria-current'), 'true', 'Arbeit stays current on Ideen');
  assert.deepEqual(segmentRow('#/agents'), ['Aufgaben', 'Agenten*']);
  assert.deepEqual(segmentRow('#/planner/new?q=x'), ['Aufgaben*', 'Agenten']);
  assert.deepEqual(segmentRow(`#/planner/${'a'.repeat(32)}`), ['Aufgaben*', 'Agenten'], 'a private draft marks Aufgaben');
  assert.deepEqual(findAll(built.segments, (n) => n.tag === 'a').map((n) => attr(n, 'href')), ['#/board', '#/agents']);
  for (const hash of ['#/', '#/cockpit', '#/more', '#/settings', '#/design']) assert.equal(segmentRow(hash), null, hash);
});

test('the four-entry bar has no horizontal scroll at 320 px and 44 px targets', () => {
  const at = rulesAt(320);
  assert.equal(at('.app-bottom', 'display'), 'flex');
  assert.equal(at('.app-bottom', 'left'), '0');
  assert.equal(at('.app-bottom', 'right'), '0');
  // Four equal shares of 320 px are 80 px; each shrinks to its share and wraps its label instead of widening the bar.
  assert.equal(at('.bottom-link', 'flex'), '1 1 0');
  assert.equal(at('.bottom-link', 'min-width'), '0');
  assert.equal(at('.bottom-link', 'overflow-wrap'), 'anywhere');
  assert.equal(at('.bottom-link', 'flex-wrap'), 'wrap');
  assert.equal(at('.bottom-link', 'padding'), 'var(--space-1)', '4 px each side leaves 72 px for a label');
  assert.equal(at('.bottom-link', 'min-height'), 'calc(var(--target) + var(--space-2))', 'every entry stays at least 44 px high');
  assert.equal(at('.bottom-link', 'white-space'), undefined, 'no rule keeps a label on one line');
  const { bottomItems } = shellOf();
  assert.equal(bottomItems.length, 4);
  const longest = Math.max(...bottomItems.map((node) => textOf(node).length));
  assert.ok(longest * 8 <= 72, 'the longest label fits its 72 px at about 8 px a character');
  assert.equal(at('.app-segments .ds-tab', 'min-height'), 'var(--target)', 'a segment is a 44 px target');
});

test('at 768 px the header button opens the drawer, moves the focus in and Escape returns it', () => {
  const built = shellOf({ value: false });
  built.setCurrent(parseRoute('#/ticket/SPEC-ab12'), '#/ticket/SPEC-ab12');
  assert.equal(attr(built.toggle, 'aria-expanded'), 'false');
  fire(built.toggle, 'click');
  assert.equal(attr(built.shell, 'data-drawer'), 'open');
  assert.equal(attr(built.toggle, 'aria-expanded'), 'true');
  assert.equal(built.focused.at(-1), built.sectionLinks.find((n) => attr(n, 'data-section') === 'work'), 'the focus starts at the current section');
  fire(built.shell, 'keydown', { key: 'Escape' });
  assert.equal(attr(built.shell, 'data-drawer'), 'closed');
  assert.equal(built.focused.at(-1), built.toggle, 'the focus returns to the button that opened it');
  fire(built.toggle, 'click');
  fire(find(built.shell, (n) => attr(n, 'data-section') === 'more'), 'click');
  assert.equal(attr(built.shell, 'data-drawer'), 'closed', 'choosing a section closes the drawer');
});

test('in the drawer the focus stays inside it and Close returns it to the Menu button', () => {
  const built = shellOf({ value: false });
  fire(built.toggle, 'click');
  assert.equal(attr(built.shell, 'data-drawer'), 'open');
  const last = built.sectionLinks.at(-1);
  const close = find(built.rail, (n) => hasClass(n, 'nav-close'));
  let prevented = 0;
  // Listeners sit on the shell, so the keydown is dispatched there with the link as its target.
  for (const listener of built.shell.listeners.keydown) listener({ target: last, key: 'Tab', shiftKey: false, preventDefault: () => { prevented += 1; } });
  assert.equal(built.focused.at(-1), close, 'Tab from Mehr wraps to the first control');
  for (const listener of built.shell.listeners.keydown) listener({ target: close, key: 'Tab', shiftKey: true, preventDefault: () => { prevented += 1; } });
  assert.equal(built.focused.at(-1), last, 'Shift+Tab from the first control wraps to the last link');
  assert.ok(prevented >= 2);
  fire(close, 'click');
  assert.equal(attr(built.shell, 'data-drawer'), 'closed');
  assert.equal(built.focused.at(-1), built.toggle, 'Close returns the focus to the Menu button');
});

test('the rail collapses on a desktop and leaves the drawer closed', () => {
  const built = shellOf({ value: true });
  assert.equal(attr(built.toggle, 'aria-expanded'), 'true');
  fire(built.toggle, 'click');
  assert.equal(attr(built.shell, 'data-rail'), 'collapsed');
  assert.equal(attr(built.shell, 'data-drawer'), 'closed');
  assert.equal(attr(built.toggle, 'aria-expanded'), 'false');
  assert.equal(built.focused.at(-1), built.toggle);
  fire(built.toggle, 'click');
  assert.equal(attr(built.shell, 'data-rail'), 'open');
});

test('the bottom bar steps aside while a text field has the focus, so the keyboard cannot cover a control', () => {
  const { shell } = shellOf();
  for (const listener of shell.listeners.focusin) listener({ target: { tagName: 'TEXTAREA' } });
  assert.equal(attr(shell, 'data-keyboard'), 'open');
  for (const listener of shell.listeners.focusout) listener({});
  assert.equal(attr(shell, 'data-keyboard'), null);
  for (const listener of shell.listeners.focusin) listener({ target: { tagName: 'BUTTON' } });
  assert.equal(attr(shell, 'data-keyboard'), null);
});

test('the open-work count shows on the Wartet entries and nowhere else, and goes at zero', () => {
  const built = shellOf();
  const badged = () => findAll(built.shell, (n) => hasClass(n, 'ds-badge')).length;
  built.setCount(3, { text: '3', label: '3 to act on' });
  assert.equal(badged(), 2);
  assert.equal(attr(built.sectionLinks.find((n) => attr(n, 'data-section') === 'attention'), 'aria-label'), 'Wartet auf dich, 3 to act on');
  assert.equal(attr(built.bottomItems[1], 'aria-label'), 'Wartet, 3 to act on');
  built.setCount(5, { text: '5', label: '5 to act on' });
  assert.equal(badged(), 2, 'a new count replaces the old badge');
  built.setCount(0, { text: '', label: '' });
  assert.equal(badged(), 0);
  assert.equal(attr(built.sectionLinks.find((n) => attr(n, 'data-section') === 'attention'), 'aria-label'), null);
});

// ---- what the stylesheet shows at each width -------------------------------------------------

/** The declarations of `shell.css` that apply at `width` CSS pixels, by selector. */
function rulesAt(width) {
  const applied = new Map();
  const text = css('css/shell.css');
  const blocks = [];
  let rest = text;
  while (rest.trim()) {
    const media = /^\s*@media\s*\(([a-z-]+):\s*(\d+)px\)\s*\{/.exec(rest);
    if (media) {
      let depth = 1;
      let i = media[0].length;
      while (depth > 0) depth += rest[i] === '{' ? 1 : rest[i] === '}' ? -1 : 0, i += 1;
      blocks.push({ query: [media[1], Number(media[2])], body: rest.slice(media[0].length, i - 1) });
      rest = rest.slice(i);
    } else {
      const end = rest.indexOf('}') + 1;
      blocks.push({ query: null, body: rest.slice(0, end) });
      rest = rest.slice(end);
    }
  }
  for (const block of blocks) {
    if (block.query) {
      const [kind, size] = block.query;
      if (kind === 'min-width' && width < size) continue;
      if (kind === 'max-width' && width > size) continue;
    }
    for (const rule of block.body.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      for (const selector of rule[1].split(',').map((x) => x.trim())) {
        for (const [, property, value] of rule[2].matchAll(/([a-z-]+)\s*:\s*([^;]+);?/g)) {
          applied.set(`${selector}|${property}`, value.trim());
        }
      }
    }
  }
  return (selector, property) => applied.get(`${selector}|${property}`);
}

test('at 360 px the bottom bar shows, the rail and the Menu button do not', () => {
  const at = rulesAt(360);
  assert.equal(at('.app-bottom', 'display'), 'flex');
  assert.equal(at('.nav-toggle', 'display'), 'none', 'the bar shows every destination on a phone');
  assert.equal(at('.app-rail', 'position'), 'fixed');
  assert.equal(at('.app-rail', 'visibility'), 'hidden');
  assert.equal(at('.app-shell[data-drawer="open"] .app-rail', 'visibility'), 'visible');
  assert.equal(at('.app-shell[data-keyboard="open"] .app-bottom', 'display'), 'none');
  assert.match(at('.app-main', 'padding-bottom'), /--bottom-bar/, 'the page leaves room for the bar');
  assert.equal(at('.app-main', 'min-width'), '0', 'a wide table cannot widen the page');
  assert.equal(at('.nav-link', 'overflow-wrap'), 'anywhere', 'a long name wraps');
  assert.equal(at('.nav-link', 'min-height'), 'var(--target)');
  assert.equal(at('.app-column', 'min-width'), '0', 'the segment row and the page cannot widen the frame');
});

test('at 768 px the bottom bar is gone and the Menu button opens the drawer', () => {
  const at = rulesAt(768);
  assert.equal(at('.app-bottom', 'display'), 'none');
  assert.equal(at('.nav-toggle', 'display'), 'inline-flex');
  assert.equal(at('.app-rail', 'position'), 'fixed');
  assert.equal(at('.app-rail', 'visibility'), 'hidden');
  assert.equal(at('.app-main', 'padding-bottom'), 'var(--gutter)');
  assert.equal(at('.nav-link[data-section="chat"]', 'display'), undefined);
});

test('at 1024 px the rail is a column beside the page, 216 px wide, and it can collapse', () => {
  const at = rulesAt(1024);
  assert.equal(at('.app-rail', 'position'), 'sticky');
  assert.equal(at('.app-rail', 'width'), 'var(--rail-width)');
  assert.equal(at('.app-rail', 'visibility'), undefined, 'the rail is always visible');
  assert.equal(at('.nav-link[data-section="chat"]', 'display'), undefined, 'Chat is visible in the desktop rail');
  assert.equal(at('.app-shell[data-rail="collapsed"] .app-rail', 'display'), 'none');
  assert.equal(at('.app-bottom', 'display'), 'none');
  assert.equal(at('.nav-toggle', 'display'), 'inline-flex', 'the button collapses the rail');
  assert.match(readFileSync(join(CONSOLE_DIR, 'web', 'css', 'tokens.css'), 'utf8'), /--rail-width:\s*216px;/);
  assert.equal(at('.app-scrim', 'display'), 'none', 'no scrim behind a rail');
});

test('the shell asks for the whole screen and the keyboard resizes the page, not the layout viewport', () => {
  const html = readFileSync(join(CONSOLE_DIR, 'web', 'index.html'), 'utf8');
  assert.match(html, /name="viewport" content="[^"]*viewport-fit=cover/);
  assert.match(html, /name="viewport" content="[^"]*interactive-widget=resizes-content/);
  assert.match(readFileSync(join(CONSOLE_DIR, 'web', 'css', 'tokens.css'), 'utf8'), /--safe-bottom:\s*env\(safe-area-inset-bottom/);
  assert.match(css('css/base.css'), /scroll-padding-bottom:\s*var\(--bottom-bar\)/, 'a focused control is scrolled above the bar');
});

// ---- Back from a detail page ------------------------------------------------------------------

/** A fake window, history and observer, installed for one router test and removed after. */
function installBrowser() {
  const handlers = {};
  const state = { hash: '', historyState: null, scrollY: 0, scrollHeight: 800, scrolls: [], observers: [], timers: [] };
  const win = {
    get location() { return { hash: state.hash }; },
    history: { get state() { return state.historyState; }, replaceState: (value) => { state.historyState = value; } },
    get scrollY() { return state.scrollY; },
    innerHeight: 800,
    scrollTo: (x, y) => { state.scrollY = y; state.scrolls.push(y); },
    addEventListener: (type, listener) => { (handlers[type] ??= new Set()).add(listener); },
    removeEventListener: (type, listener) => { handlers[type]?.delete(listener); },
    setTimeout: (fn, ms) => { state.timers.push([fn, ms]); return state.timers.length; },
    clearTimeout: () => {},
  };
  const saved = { window: globalThis.window, observer: globalThis.MutationObserver, title: Object.getOwnPropertyDescriptor(globalThis.document, 'title'), root: globalThis.document.documentElement };
  globalThis.window = win;
  globalThis.document.documentElement = { get scrollHeight() { return state.scrollHeight; } };
  globalThis.MutationObserver = class { constructor(callback) { this.callback = callback; this.live = true; state.observers.push(this); } observe() {} disconnect() { this.live = false; } };
  return {
    state,
    go(hash, historyState = null) { state.hash = hash; state.historyState = historyState; for (const listener of [...(handlers.hashchange ?? [])]) listener(); },
    user(type) { for (const listener of [...(handlers[type] ?? [])]) listener({}); },
    restore() {
      globalThis.window = saved.window;
      globalThis.MutationObserver = saved.observer;
      globalThis.document.documentElement = saved.root;
    },
  };
}

test('Back from a ticket returns the list, its scroll position and the focus on the card that was opened', () => {
  const browser = installBrowser();
  try {
    const link = { getAttribute: () => '#/ticket/SPEC-ab12', closest: (selector) => (selector === 'a[href]' ? link : null), focus: () => { focusedLink.push('card'); } };
    const focusedLink = [];
    const rendered = [];
    registerView('board', { title: 'Board', render(container) { rendered.push('board'); container.links = [link]; } });
    registerView('ticket', { title: 'Ticket', render() { rendered.push('ticket'); } });
    const container = el('main', { id: 'view', tabindex: '-1' });
    container.querySelectorAll = () => container.links ?? [];
    container.removeChild = (child) => { container.children.splice(container.children.indexOf(child), 1); container.links = []; return child; };
    container.focus = () => focusedLink.push('main');
    const seen = [];
    browser.state.hash = '#/board';
    startRouter(container, (route) => seen.push(route.view));
    const boardEntry = browser.state.historyState.nogg;
    assert.equal(typeof boardEntry, 'string', 'the first page is stamped');
    assert.deepEqual(focusedLink, [], 'the first page does not steal the focus');

    // The owner scrolls the list, opens a ticket by its link and lands on the detail page at the top.
    browser.state.scrollY = 1240;
    for (const listener of container.listeners.click) listener({ target: link });
    browser.go('#/ticket/SPEC-ab12');
    assert.deepEqual(seen, ['board', 'ticket']);
    assert.equal(browser.state.scrollY, 0, 'a new page starts at the top');
    assert.deepEqual(focusedLink, ['main'], 'a new page puts the focus on the view');
    assert.notEqual(browser.state.historyState.nogg, boardEntry);
    assert.equal(browser.state.observers.filter((o) => o.live).length, 0);

    // Back: the history entry is the stamped one. The list renders empty first, then fills in.
    browser.go('#/board', { nogg: boardEntry });
    assert.deepEqual(seen, ['board', 'ticket', 'board']);
    assert.equal(browser.state.scrollY, 0, 'an empty list cannot hold the position yet');
    const observer = browser.state.observers.find((o) => o.live);
    assert.ok(observer, 'the router waits for the view to fill in');
    container.links = [link];
    browser.state.scrollHeight = 3000;
    observer.callback();
    assert.equal(browser.state.scrollY, 1240, 'the original list position returns');
    assert.deepEqual(focusedLink.slice(-1), ['card'], 'the focus returns to the card that was opened');
    assert.equal(observer.live, false, 'restoring is over once both are back');

    // A fresh visit to the same address is a new entry and starts at the top again.
    browser.go('#/board');
    assert.equal(browser.state.scrollY, 0);
  } finally {
    browser.restore();
  }
});

test('the owner scrolling by hand ends the wait to restore, so the page never fights the reader', () => {
  const browser = installBrowser();
  try {
    registerView('agents', { title: 'Agents', render() {} });
    registerView('session', { title: 'Session', render() {} });
    const container = el('main', { id: 'view', tabindex: '-1' });
    container.querySelectorAll = () => [];
    container.focus = () => {};
    browser.state.hash = '#/agents';
    startRouter(container);
    const agentsEntry = browser.state.historyState.nogg;
    browser.state.scrollY = 900;
    browser.go('#/session/sf-lead-1');
    browser.go('#/agents', { nogg: agentsEntry });
    const observer = browser.state.observers.find((o) => o.live);
    assert.ok(observer);
    browser.user('wheel');
    assert.equal(observer.live, false);
    // Leaving again before the page filled in keeps the position that was being restored to ...
    browser.state.scrollY = 900;
    browser.go('#/session/sf-lead-1');
    browser.go('#/agents', { nogg: agentsEntry });
    browser.go('#/session/sf-lead-1');
    browser.go('#/agents', { nogg: agentsEntry });
    const again = browser.state.observers.filter((o) => o.live).at(-1);
    assert.ok(again, 'the half-restored page did not overwrite the saved position with the clamped one');
    // ... and a page that never fills in stops being waited for.
    const [timeout] = browser.state.timers.at(-1);
    timeout();
    assert.equal(again.live, false);
  } finally {
    browser.restore();
  }
});

test('Phone bar and drawer destinations share routes', () => {
  const built = shellOf();
  for (const node of built.bottomItems.filter((n) => n.tag === 'a')) {
    const twin = built.sectionLinks.find((link) => attr(link, 'href') === attr(node, 'href'));
    assert.ok(twin, `${attr(node, 'href')} is also in the drawer`);
    assert.ok(textOf(node).length > 0);
  }
});

test('Selecting from either control opens the same destination', () => {
  const built = shellOf();
  for (const node of built.bottomItems.filter((n) => n.tag === 'a')) {
    const href = attr(node, 'href');
    const twin = built.sectionLinks.find((link) => attr(link, 'href') === href);
    assert.deepEqual(parseRoute(href), parseRoute(attr(twin, 'href')));
    built.setCurrent(parseRoute(href), href);
    assert.equal(attr(node, 'aria-current'), 'page', `${href} is current in the bar`);
    assert.equal(attr(twin, 'aria-current'), 'page', `${href} is current in the drawer`);
  }
});

// ---- The installable Console offline (console-agentic-ux TASK-CAX-007) ------------------------

import { runInNewContext } from 'node:vm';
import { loadAssets } from '../server/assets.js';
import { stampBuild } from '../server/build-info.js';
import { bindConnection, registerWorker } from '../web/offline.js';

/** The stamped sw.js in a sandbox: fake caches, a network that is down, recorded answers. */
function offlineWorker(assets, { earlier = [] } = {}) {
  const store = new Map(earlier.map((name) => [name, new Map([['/api/v1/sessions', 'old answer']])]));
  const caches = {
    open: async (name) => {
      if (!store.has(name)) store.set(name, new Map());
      const cache = store.get(name);
      return { addAll: async (urls) => { for (const url of urls) cache.set(url, `shell ${url}`); } };
    },
    keys: async () => [...store.keys()],
    delete: async (name) => store.delete(name),
    match: async (url, { cacheName }) => store.get(cacheName)?.get(url),
  };
  const listeners = {};
  const self = {
    location: { origin: 'http://127.0.0.1:8080' },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: async () => {}, clients: { claim: async () => {} },
  };
  runInNewContext(assets.get('/sw.js').body.toString('utf8'), {
    self, caches, URL, Promise, fetch: async () => { throw new TypeError('offline'); },
  });
  const fire = async (type, extra = {}) => {
    let waited = null;
    let answered = null;
    listeners[type]({ ...extra, waitUntil: (p) => { waited = p; }, respondWith: (p) => { answered = p; } });
    await waited;
    return answered === null ? null : answered;
  };
  return { store, fire };
}

test('an offline start shows the unreachable message and no earlier answer', async () => {
  const assets = loadAssets(join(CONSOLE_DIR, 'web'));
  const { id } = stampBuild(assets);
  const { store, fire } = offlineWorker(assets, { earlier: ['nogging-shell-000000000000'] });
  await fire('install');
  await fire('activate');
  assert.deepEqual([...store.keys()], [`nogging-shell-${id}`], 'the earlier build and its stored answer are gone');
  const cached = store.get(`nogging-shell-${id}`);
  assert.ok([...cached.keys()].every((url) => !url.startsWith('/api')));
  const request = (path, mode = 'cors') => ({ request: { method: 'GET', mode, url: `http://127.0.0.1:8080${path}` } });
  assert.equal(await fire('fetch', request('/', 'navigate')), 'shell /index.html', 'offline, the page opens from the shell');
  assert.equal(await fire('fetch', request(`/b/${id}/app.js`)), `shell /b/${id}/app.js`);
  assert.equal(await fire('fetch', request('/api/v1/sessions')), null, 'an API read is never answered by the worker');
  assert.equal(await fire('fetch', request('/api/v1/login')), null);
  assert.equal(await fire('fetch', { request: { method: 'POST', mode: 'cors', url: 'http://127.0.0.1:8080/app.js' } }), null);

  // The shell itself: the frame shows earlier content, the start finds no network.
  const root = el('div', { id: 'app' }, el('p', null, 'Session alpha is running'));
  const on = {};
  let reloaded = 0;
  const state = bindConnection({ root, env: { online: () => false, on: (type, fn) => { on[type] = fn; }, reload: () => { reloaded += 1; } } });
  assert.equal(state.offline(), true);
  assert.match(textOf(root), /Keine Verbindung zur Console/);
  assert.doesNotMatch(textOf(root), /Session alpha/);
  assert.equal(find(root, (node) => node.attrs?.role === 'alert') !== null, true);
  on.online();
  assert.equal(reloaded, 1, 'back online the page reads fresh');
});

test('going offline later replaces the view; online without an outage does not reload', () => {
  const root = el('div', null, el('p', null, 'old'));
  const on = {};
  let reloaded = 0;
  bindConnection({ root, env: { online: () => true, on: (type, fn) => { on[type] = fn; }, reload: () => { reloaded += 1; } } });
  assert.match(textOf(root), /old/);
  on.online();
  assert.equal(reloaded, 0);
  on.offline();
  assert.match(textOf(root), /Keine Verbindung zur Console/);
});

// console-chat-hub-stage-3 TASK-HS3-009: a connection change never destroys a draft or a send.
test('a draft survives offline and online: a compact line, no replaced page, no reload', () => {
  const composer = el('textarea', null);
  const root = el('div', null, el('p', null, 'Session alpha'), composer);
  const on = {};
  let reloaded = 0;
  let draft = true;
  const state = bindConnection({ root, env: { online: () => true, on: (type, fn) => { on[type] = fn; }, reload: () => { reloaded += 1; }, blocked: () => draft } });
  on.offline();
  assert.equal(state.offline(), true);
  assert.match(textOf(root), /Session alpha/, 'the page stays');
  assert.equal(root.children.includes(composer), true, 'the composer stays');
  assert.equal(root.firstChild.attrs.class, 'offline-line');
  assert.match(textOf(root.firstChild), /Keine Verbindung/);
  on.offline();
  assert.equal(findAll(root, (node) => node.attrs.class === 'offline-line').length, 1, 'one line only');
  on.online();
  assert.equal(reloaded, 0, 'the draft is not reloaded away');
  assert.equal(find(root, (node) => node.attrs.class === 'offline-line'), null, 'the line goes');
  assert.match(textOf(root), /Session alpha/);
  // A sent draft leaves nothing to lose: the next outage takes the normal path.
  draft = false;
  on.offline();
  assert.match(textOf(root), /Keine Verbindung zur Console/);
  assert.doesNotMatch(textOf(root), /Session alpha/);
  on.online();
  assert.equal(reloaded, 1);
});

test('offline with a draft, the draft sent before online: the page then reloads', () => {
  const root = el('div', null, el('p', null, 'x'));
  const on = {};
  let reloaded = 0;
  let draft = true;
  bindConnection({ root, env: { online: () => true, on: (type, fn) => { on[type] = fn; }, reload: () => { reloaded += 1; }, blocked: () => draft } });
  on.offline();
  draft = false;
  on.online();
  assert.equal(reloaded, 1, 'nothing to lose still reloads');
});

test('the worker is registered through a policy that accepts only /sw.js', async () => {
  const seen = [];
  let rules = null;
  const tt = { createPolicy: (name, given) => { rules = given; return { createScriptURL: (url) => ({ trusted: given.createScriptURL(url) }) }; } };
  await registerWorker({ serviceWorker: { register: async (url, options) => seen.push([url, options]) } }, tt);
  assert.deepEqual(seen, [[{ trusted: '/sw.js' }, { scope: '/' }]]);
  assert.throws(() => rules.createScriptURL('/evil.js'), TypeError);
  assert.equal(registerWorker({}), null);
});

test('TASK-CX3-004: the Chat entries show how many conversations hold unread messages, and nothing at zero', () => {
  const built = shellOf();
  const chatLink = built.sectionLinks.find((n) => attr(n, 'data-section') === 'chat');
  const chatBar = built.bottomItems.find((n) => attr(n, 'data-bottom') === 'chat');
  const badgesOf = (node) => findAll(node, (n) => hasClass(n, 'ds-badge'));
  built.setChatCount(2, { text: '2', label: '2 unread' });
  assert.equal(badgesOf(chatLink).length, 1);
  assert.equal(badgesOf(chatBar).length, 1);
  assert.equal(textOf(badgesOf(chatBar)[0]), '2');
  assert.equal(attr(chatLink, 'aria-label'), 'Chat, 2 unread');
  built.setCount(4, { text: '4', label: '4 to act on' });
  built.setChatCount(1, { text: '1', label: '1 unread' });
  assert.equal(findAll(built.shell, (n) => hasClass(n, 'ds-badge')).length, 4, 'the waiting count stays');
  built.setChatCount(0, { text: '', label: '' });
  assert.equal(badgesOf(chatLink).length + badgesOf(chatBar).length, 0);
  assert.equal(attr(chatBar, 'aria-label'), null);
});

// ---- TASK-CST-003: the "+" of the shell header and the chat header ------------------------------

test('TASK-CST-003: the chat header and the shell header both open the sheet, 44 px targets, no horizontal scroll at 320 px', async () => {
  const opened = [];
  const built = buildShell({
    brand: el('a', { href: '#/', class: 'brand' }, 'Nogging Console'),
    main: el('main', { id: 'view', tabindex: '-1' }),
    env: { desktop: () => false, focus: () => {} },
    onCapture: (from) => opened.push(['shell', from]),
  });
  const header = find(built.shell, (n) => n.tag === 'header');
  const plus = find(header, (n) => hasClass(n, 'app-capture'));
  assert.equal(plus, built.capture);
  assert.equal(attr(plus, 'aria-label'), 'Etwas festhalten');
  assert.equal(attr(plus, 'aria-haspopup'), 'dialog');
  fire(plus, 'click');
  assert.deepEqual(opened, [['shell', plus]], 'the shell header "+" opens the sheet');

  const { registerQuickCapture, openQuickCapture, captureButton } = await import('../web/quick-capture.js');
  registerQuickCapture((from) => opened.push(['chat', from]));
  const chatPlus = captureButton('chat-capture');
  assert.equal(openQuickCapture(chatPlus), true);
  assert.deepEqual(opened.at(-1), ['chat', chatPlus], 'the chat header "+" opens the same sheet');
  assert.match(readFileSync(join(CONSOLE_DIR, 'web', 'views', 'chat.js'), 'utf8'), /captureButton\('chat-capture'\)[\s\S]*openQuickCapture\(capture\)/,
    'the chat header carries the "+"');

  const at = rulesAt(320);
  assert.equal(at('.capture-open', 'min-width'), 'var(--target)');
  assert.equal(at('.capture-open', 'min-height'), 'var(--target)');
  for (const selector of ['.capture-outcome', '.capture-type', '.capture-priority', '.capture-close', '.capture-next', '.capture-devices', '.capture-link']) {
    assert.equal(at(selector, 'min-height'), 'var(--target)', `${selector} is 44 px high`);
  }
  assert.equal(at('.capture-panel', 'overflow-x'), 'hidden', 'the sheet never scrolls sideways');
  assert.equal(at('.capture-panel', 'width'), '100%');
  assert.equal(at('.capture-panel', 'box-sizing'), 'border-box');
  assert.equal(at('.capture-outcomes', 'flex-wrap'), 'wrap', 'the outcomes wrap at 320 px');
  assert.equal(at('.capture-chips', 'flex-wrap'), 'wrap');
  assert.equal(at('.capture-outcome', 'min-width'), '0');
  assert.equal(at('.capture-panel textarea', 'max-width'), '100%');
});
