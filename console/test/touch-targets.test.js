// Touch targets on a phone (TASK-CUX-002): every link and control in the Cockpit, Inbox, Ticket,
// Roadmap and Graph is at least --target (44 px) high, also in compact density. Small, in-process:
// reads the stylesheets as a 360 px phone applies them (base rules plus max-width blocks).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const css = (name) => readFileSync(join(WEB, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations that apply at `width` CSS px in `files`, by `selector|property`, last wins. */
function rulesAt(width, ...files) {
  const applied = new Map();
  const apply = (body) => {
    for (const rule of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const selector of rule[1].split(',').map((x) => x.trim())) {
        for (const [, property, value] of rule[2].matchAll(/([a-z-]+)\s*:\s*([^;]+);?/g)) applied.set(`${selector}|${property}`, value.trim());
      }
    }
  };
  for (const file of files) {
    let rest = css(file);
    while (rest.trim()) {
      const media = /^\s*@media\s*\(([^)]*)\)\s*\{/.exec(rest);
      if (media) {
        let depth = 1;
        let i = media[0].length;
        while (depth > 0) depth += rest[i] === '{' ? 1 : rest[i] === '}' ? -1 : 0, i += 1;
        const query = /^(min|max)-width:\s*(\d+)px$/.exec(media[1].trim());
        const applies = query && (query[1] === 'min' ? width >= Number(query[2]) : width <= Number(query[2]));
        if (applies) apply(rest.slice(media[0].length, i - 1));
        rest = rest.slice(i);
      } else {
        const end = rest.indexOf('}') + 1;
        if (end === 0) break;
        apply(rest.slice(0, end));
        rest = rest.slice(end);
      }
    }
  }
  return (selector, property) => applied.get(`${selector}|${property}`);
}

const PHONE = 360;
const SHARED = ['css/tokens.css', 'css/components.css'];

/** A link selector is a 44 px block-level target: min-height --target and a non-inline display. */
function assertTarget(at, selector) {
  assert.equal(at(selector, 'min-height'), 'var(--target)', `${selector} is 44 px high`);
  assert.match(at(selector, 'display') ?? '', /^(inline-)?(flex|block)$/, `${selector} is a box, so its height applies`);
}

test('the target token is 44 px and compact density never changes it', () => {
  const tokens = css('css/tokens.css');
  assert.match(tokens, /--target:\s*44px;/);
  const compact = /\[data-density="compact"\]\s*\{([^}]*)\}/.exec(tokens);
  assert.ok(compact, 'a compact density block exists');
  assert.doesNotMatch(compact[1], /--target/, 'compact trims padding only');
  const at = rulesAt(PHONE, ...SHARED);
  assert.equal(at('.ds-btn', 'min-height'), 'var(--target)', 'a shared button is 44 px');
  assert.equal(at('.ds-control', 'min-height'), 'var(--target)', 'a shared control is 44 px');
});

test('Cockpit row target is 44 px', () => {
  assertTarget(rulesAt(PHONE, ...SHARED, 'views/cockpit.css'), '.cockpit a');
});

test('Inbox row and action targets are 44 px', () => {
  const at = rulesAt(PHONE, ...SHARED, 'views/inbox.css');
  assertTarget(at, '.inbox a');
  assert.equal(at('.inbox-answer-option', 'min-height'), 'var(--target)');
});

test('Ticket link and action targets are 44 px', () => {
  const at = rulesAt(PHONE, ...SHARED, 'views/session.css', 'views/ticket.css');
  assertTarget(at, '.detail-section a');
  assertTarget(at, '.detail-back a');
  assert.equal(at('.related a', 'min-height'), 'var(--target)');
});
test('Session detail action and explanation controls remain reachable on a phone', () => {
  const at = rulesAt(PHONE, ...SHARED, 'views/session.css');
  assert.equal(at('.session-intervention-explanation summary', 'min-height'), 'var(--target)');
  assert.equal(at('.session-display-help summary', 'min-height'), 'var(--target)');
  assert.equal(at('.session-intervention[hidden]', 'display'), 'none');
  assert.equal(at('.ds-btn', 'min-height'), 'var(--target)', 'shared buttons keep their 44 px target');
  assert.equal(at('.session-page-heading', 'font-size'), 'var(--type-4)', 'the phone heading is compact');
  assert.equal(at('.session-intervention-explanation:not([open]) > :not(summary)', 'display'), 'none');
  assert.equal(at('.session-display-help:not([open]) > :not(summary)', 'display'), 'none');
});
test('Roadmap row targets are 44 px', () => {
  const at = rulesAt(PHONE, ...SHARED, 'views/roadmap.css');
  assertTarget(at, '.roadmap a');
  assert.equal(at('.roadmap-tasks summary', 'min-height'), 'var(--target)');
  assert.equal(at('.order-handle', 'min-height'), 'var(--target)');
});

test('Graph controls are 44 px', () => {
  const at = rulesAt(PHONE, ...SHARED, 'views/graph.css');
  assertTarget(at, '.graph a');
  assert.equal(at('.graph-text > summary', 'min-height'), 'var(--target)');
  assert.equal(at('.graph-roadmap-link[hidden]', 'display'), 'none', 'a hidden link stays hidden');
});

test('Chat Kopieren controls stay 44 px and code scrolls without wrapping at 432 px, 360 px and desktop', () => {
  for (const width of [360, 432, 1280]) {
    const at = rulesAt(width, ...SHARED, 'views/chat.css');
    assert.equal(at('.chat-copy', 'min-height'), 'var(--target)', `${width} px: copy is 44 px high`);
    assert.equal(at('.chat-copy', 'min-width'), 'var(--target)', `${width} px: copy is 44 px wide`);
    assert.equal(at('.chat-code', 'white-space'), 'pre', `${width} px: block code does not wrap`);
    assert.equal(at('.chat-code', 'overflow-x'), 'auto', `${width} px: block code scrolls sideways`);
    assert.equal(at('.chat-code-command > .chat-code-inline', 'overflow-x'), 'auto', `${width} px: inline command scrolls`);
    assert.equal(at('.chat-code', 'min-width'), '0', `${width} px: block code may shrink beside its button`);
  }
});

test('Board filters, reset, column picker, card actions and the new-ticket form are 44 px on a phone', () => {
  const at = rulesAt(PHONE, ...SHARED, 'views/board.css');
  assert.equal(at('.ds-btn', 'min-height'), 'var(--target)', 'reset, card actions, toggle, create and cancel are shared buttons');
  assert.equal(at('.ds-control', 'min-height'), 'var(--target)', 'filter selects, search and form fields are shared controls');
  assert.equal(at('.ds-tab', 'min-height'), 'var(--target)', 'the column picker tabs are 44 px');
  assertTarget(at, '.ticket-id');
  assert.equal(at('.board-notes summary', 'min-height'), 'var(--target)');
  assert.equal(at('.board-tabs', 'display'), undefined, 'the column picker shows on a phone');
  assert.equal(at('.board-column:not(.is-active)', 'display'), 'none', 'one column at a time on a phone');
  assert.equal(at('.filter-reset', 'grid-column'), '1 / -1', 'reset spans the phone filter grid');
  assert.equal(at('.new-ticket[hidden]', 'display'), 'none');
  assert.equal(at('.card-priority', 'width'), 'auto');
});

test('no status columns and no horizontal scroll at 360 px, columns at 1024 px', () => {
  const phone = rulesAt(PHONE, ...SHARED, 'views/board.css');
  assert.equal(phone('.board-desktop', 'display'), 'none', 'the status columns are hidden on a phone');
  assert.equal(phone('.board-stages', 'display'), 'grid', 'the stage list shows');
  assert.equal(phone('.board-stages', 'min-width'), '0', 'the stage list never widens the page');
  assert.equal(phone('.board-columns', 'overflow-x'), undefined, 'nothing scrolls sideways on a phone');
  assert.equal(phone('.stage-row p', 'overflow-wrap'), 'anywhere', 'long titles and ids wrap');
  for (const selector of ['.row-menu-toggle', '.board-filter-chip', '.stage-row-title', '.stage-more summary', '.stage-link a']) assertTarget(phone, selector);
  const tablet = rulesAt(900, ...SHARED, 'views/board.css');
  assert.equal(tablet('.board-desktop', 'display'), 'none', 'the stage list stays below 1024 px');
  const desk = rulesAt(1024, ...SHARED, 'views/board.css');
  assert.equal(desk('.board-stages', 'display'), 'none');
  assert.equal(desk('.board-desktop', 'display'), 'block');
  assert.equal(desk('.board-columns', 'grid-auto-flow'), 'column', 'the status columns sit side by side');
  assert.equal(desk('.board-column:not(.is-active)', 'display'), 'block');
});

test('Compact density keeps every Board target 44 px', () => {
  const compact = /\[data-density="compact"\]\s*\{([^}]*)\}/.exec(css('css/tokens.css'))[1];
  assert.doesNotMatch(compact, /--target|min-height/, 'compact density trims spacing only');
  assert.doesNotMatch(css('views/board.css'), /data-density/, 'the Board never overrides targets by density');
});

test('the Console chat header and jump controls are 44 px targets and Zum Anfang never wraps (SPEC-nvcvi)', () => {
  for (const width of [PHONE, 432, 1280]) {
    const at = rulesAt(width, ...SHARED, 'views/chat.css');
    assertTarget(at, '.chat-details-link');
    assert.equal(at('.chat-jump-start', 'min-height'), 'var(--target)', `Zum Anfang is 44 px high at ${width}`);
    assert.equal(at('.chat-jump-start', 'white-space'), 'nowrap', `Zum Anfang stays on one line at ${width}`);
    assert.equal(at('.chat-jump-slot', 'flex'), '0 0 auto', 'the jump slot is never squeezed into a wrap');
    // TASK-CFT-003: the title that opens the switcher sheet, each sheet entry, its close and the fallback.
    assert.equal(at('.chat-title', 'min-height'), 'var(--target)', 'the conversation title');
    assert.equal(at('.chat-switcher-entry', 'min-height'), 'var(--target)', 'each switcher entry');
    assert.equal(at('.chat-switcher-close', 'min-height'), 'var(--target)', 'the sheet close');
    assert.equal(at('.chat-reply-inactive .chat-reply-fallback', 'min-height'), 'var(--target)', 'the orchestrator fallback');
    assert.equal(at('.chat-header', 'min-height'), 'var(--target)', 'TASK-CPX-004: the one header row');
    assert.equal(at('.chat-more-toggle', 'min-height'), 'var(--target)', 'the overflow control is 44 px');
    assert.equal(at('.chat-more-toggle', 'min-width'), 'var(--target)');
    assert.equal(at('.chat-pane-wrap', '--chat-jump-size'), 'var(--target)', 'the latest control is 44 px');
    // TASK-CIM-002: the attach control and each thumbnail's remove control.
    assert.equal(at('.chat-reply-row .chat-reply-attach', 'min-height'), 'var(--target)', 'the attach control');
    assert.equal(at('.chat-reply-thumb .chat-reply-thumb-remove', 'min-height'), 'var(--target)', 'a thumbnail remove control');
    assert.equal(at('.chat-reply-thumb .chat-reply-thumb-remove', 'min-width'), 'var(--target)');
    // TASK-CIM-005: Sitzung beenden in the ⋯ menu.
    assertTarget(at, '.chat-stop-session');
  }
});

test('TASK-CIM-005: the "+" sheet\'s agent and tier chips are 44 px targets at 320 px', () => {
  const at = rulesAt(320, ...SHARED, 'css/shell.css');
  for (const selector of ['.capture-outcome', '.capture-agent', '.capture-tier']) assertTarget(at, selector);
});

test('the four phone bar entries, the Arbeit segments, the Mehr links and the Neue Idee choices are 44 px targets at 320 px', () => {
  const at = rulesAt(320, ...SHARED, 'css/shell.css', 'views/planner.css');
  assert.equal(at('.bottom-link', 'min-height'), 'calc(var(--target) + var(--space-2))');
  assert.equal(at('.bottom-link', 'display'), 'flex');
  assert.equal(at('.app-segments .ds-tab', 'min-height'), 'var(--target)', 'each Arbeit segment');
  assert.equal(at('.more-link', 'min-height'), 'var(--target)', 'each Mehr link');
  assert.equal(at('.more-device > summary', 'min-height'), 'var(--target)', 'the Dieses Gerät toggle');
  assert.equal(at('.more-help > summary', 'min-height'), 'var(--target)', 'the Hilfe toggle');
  assert.equal(at('.new-idea textarea', 'max-width'), '100%', 'the idea field never widens the page');
  assert.equal(at('.ds-btn', 'min-height'), 'var(--target)', 'the two choices are shared buttons');
});

test('TASK-CFT-005: the planner sheets, chips and ⋯ have 44 px targets and no horizontal scroll at 320 px', () => {
  const at = rulesAt(320, ...SHARED, 'views/planner.css');
  for (const selector of ['.planner-sheet-open', '.planner-sheet-close', '.planner-chip']) assertTarget(at, selector);
  assert.equal(at('.planner-more-toggle', 'min-height'), 'var(--target)');
  assert.equal(at('.planner-more-toggle', 'min-width'), 'var(--target)');
  assert.equal(at('.planner-sheet-panel', 'overflow-x'), 'hidden', 'a sheet never scrolls sideways');
  assert.equal(at('.planner-sheet-panel', 'width'), '100%');
  assert.equal(at('.planner-sheet-panel', 'box-sizing'), 'border-box');
  assert.equal(at('.planner-more-menu', 'overflow-x'), 'hidden', 'the ⋯ menu never scrolls sideways');
  assert.match(at('.planner-more-menu', 'width') ?? '', /100vw/, 'the ⋯ menu fits the viewport');
  assert.equal(at('.planner-chip', 'max-width'), '100%', 'a long chip wraps');
  assert.equal(at('.planner-sheet-row', 'flex-wrap'), 'wrap');
});

// ---- TASK-CFT-006 (Decision 8): desktop widening ---------------------------------------------------

test('TASK-CFT-006: at 1024 and 1440 px the panel, the changes file list and the ticket side-by-side layout apply', () => {
  for (const width of [1024, 1440]) {
    const chat = rulesAt(width, ...SHARED, 'views/chat.css');
    assert.equal(chat('.chat-desk', 'display'), 'block', `the panel is drawn at ${width} px`);
    assert.equal(chat('.chat-desk', 'width'), 'var(--chat-desk-width)');
    assert.match(chat('.chat-view', 'padding-inline-end') ?? '', /var\(--chat-desk-width\)/, 'the conversation keeps its own column');
    const changes = rulesAt(width, ...SHARED, 'css/shell.css', 'views/changes.css');
    assert.equal(changes('.diff-layout', 'display'), 'grid', `the file list stands beside the diff at ${width} px`);
    assert.match(changes('.diff-layout', 'grid-template-columns') ?? '', /minmax/);
  }
  const at1024 = rulesAt(1024, ...SHARED, 'views/ticket.css');
  assert.equal(at1024('.ticket-segment[data-pair-open="true"]', 'display'), undefined, 'below 1440 px the ticket keeps its tabs');
  const at1440 = rulesAt(1440, ...SHARED, 'views/ticket.css');
  assert.equal(at1440('.ticket-segment[data-pair-open="true"]', 'display'), 'inline-block', 'Überblick and Plan side by side');
  assert.equal(at1440('.ticket-segment[data-pair-open="true"]', 'width'), 'calc(50% - var(--space-2))');
});

test('TASK-CFT-006: at 360 px no panel is drawn and the composer stays at the bottom edge', () => {
  const at = rulesAt(PHONE, ...SHARED, 'views/chat.css');
  assert.equal(at('.chat-desk', 'display'), 'none', 'no panel on a phone');
  assert.equal(at('.chat-view', 'padding-inline-end'), undefined, 'the conversation keeps the whole width');
  assert.equal(at('.app-shell[data-chat-full] .chat-dock', 'bottom'), '0', 'the composer sits at the bottom edge');
  assert.equal(at('.chat-view .chat-dock', 'flex'), '0 0 auto');
  const changes = rulesAt(PHONE, ...SHARED, 'css/shell.css', 'views/changes.css');
  assert.equal(changes('.diff-layout', 'display'), undefined, 'the files stay above the diff on a phone');
});

test('TASK-HS4-004: the other-unread mark on the title shows on every width, also full screen on a phone', () => {
  for (const width of [PHONE, 1280]) {
    const at = rulesAt(width, ...SHARED, 'css/shell.css', 'views/chat.css');
    assert.equal(at('.chat-title-others', 'display'), 'inline-flex', `the mark is drawn at ${width}`);
    assert.equal(at('.chat-title-others', 'flex'), '0 0 auto', `the name never squeezes the mark out at ${width}`);
    assert.equal(at('.app-shell[data-chat-full] .chat-title-others', 'display'), undefined, 'full screen hides nothing of it');
    assert.equal(at('.chat-title-others[hidden]', 'display'), 'none', 'at zero nothing shows');
  }
});

test('TASK-CFT-006: reduced motion turns the new transitions off', () => {
  const chat = css('views/chat.css');
  const block = (kind) => {
    const start = chat.indexOf(`@media (prefers-reduced-motion: ${kind})`, chat.indexOf('.chat-desk'));
    assert.ok(start >= 0, `a ${kind} block follows the panel rules`);
    let depth = 0;
    let i = chat.indexOf('{', start);
    const from = i;
    do { depth += chat[i] === '{' ? 1 : chat[i] === '}' ? -1 : 0; i += 1; } while (depth > 0);
    return chat.slice(from + 1, i - 1);
  };
  const allowed = block('no-preference');
  assert.match(allowed, /\.agent-strip\s*\{[^}]*transition:/, 'the strip moves only where motion is allowed');
  assert.match(allowed, /\.chat-switcher-panel, \.agent-sheet-panel\s*\{[^}]*animation:/, 'the sheets slide only where motion is allowed');
  const reduced = block('reduce');
  assert.match(reduced, /\.agent-strip[^{]*\{[^}]*transition:\s*none/);
  assert.match(reduced, /\.chat-switcher-panel, \.agent-sheet-panel\s*\{[^}]*animation:\s*none/);
  const outside = chat.replace(/@media \(prefers-reduced-motion: no-preference\) \{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '');
  assert.doesNotMatch(outside, /\.(?:agent-strip|chat-switcher-panel|agent-sheet-panel)\s*\{[^}]*(?:transition|animation):(?!\s*none)/, 'no motion outside the allowed block');
});

test('TASK-HS6-009: inline code and table cells wrap, and the unread mark sits on the row at 390 px', () => {
  const at = rulesAt(390, ...SHARED, 'css/shell.css', 'views/chat.css');
  assert.equal(at('.chat-message-text .chat-code-inline', 'overflow-wrap'), 'anywhere', 'a long inline path wraps');
  assert.equal(at('.chat-message-text .chat-code-inline', 'white-space'), 'pre-wrap');
  assert.equal(at('.chat-code-command > .chat-code-inline', 'white-space'), 'pre', 'a command keeps its line and its own scroll');
  assert.equal(at('.chat-code', 'overflow-x'), 'auto', 'block code keeps scrolling');
  assert.equal(at('.chat-table td', 'white-space'), 'normal', 'table cells wrap');
  assert.equal(at('.chat-table td', 'max-width'), '16rem', 'within a bound');
  assert.equal(at('.chat-table td', 'overflow-wrap'), 'break-word', 'whole words keep a too-wide table scrolling in its box');
  assert.equal(at('.chat-unread-dot', 'display'), 'none', 'a read row shows no mark');
  assert.equal(at('.chat-message.is-unread > .chat-unread-dot', 'display'), 'block', 'every unread row, grouped too');
  assert.equal(at('.chat-message.is-unread .chat-message-meta::before', 'content'), undefined, 'no byline-only mark is left');
});

test('TASK-CS2-009: at 768 px and wider the chat header hides its "+" and back control; a phone keeps them', () => {
  for (const width of [768, 1280]) {
    const at = rulesAt(width, ...SHARED, 'css/shell.css', 'views/chat.css');
    assert.equal(at('.chat-view .chat-header > .chat-back', 'display'), 'none', `no back control at ${width}`);
    assert.equal(at('.chat-view .chat-header > .chat-capture', 'display'), 'none', `no "+" at ${width}`);
  }
  const phone = rulesAt(767, ...SHARED, 'css/shell.css', 'views/chat.css');
  assert.equal(phone('.chat-view .chat-header > .chat-back', 'display'), undefined, 'the phone keeps the back control');
  assert.equal(phone('.chat-view .chat-header > .chat-capture', 'display'), undefined, 'the phone keeps the "+"');
});
