// The Console's shared components (design Decision 9). Every builder sits on `el` from dom.js, so
// a value still enters the page as a text node or an attribute value, never as markup, and none
// of them sets `style` or an `on*` attribute. console/web/css/components.css styles them; a view
// stylesheet keeps layout only. docs/console-design-system.md lists each component and its states.
// Classes carry the `ds-` prefix so a page that has not moved yet keeps its own look.
import { el } from './dom.js';
import { describeTime, formatAge } from './format.js';
import { DEFAULT_LOCALE, message, relativeAgeText } from './messages.js';

const WORD = /^[a-z][a-z0-9_]*$/;
const join = (...names) => names.filter(Boolean).join(' ');
/** A value that becomes part of a class name: lowercase words only, else `fallback`. */
const word = (value, fallback = 'unknown') => (typeof value === 'string' && WORD.test(value) ? value : fallback);

export const BUTTON_VARIANTS = Object.freeze(['primary', 'secondary', 'quiet', 'danger']);
export const CHIP_KINDS = Object.freeze(['status', 'agent', 'ci', 'live', 'neutral']);
export const NOTICE_KINDS = Object.freeze(['info', 'success', 'warning', 'danger']);

/**
 * A button. `busy` disables it, sets `aria-busy="true"` and shows `busyLabel`, which says what
 * runs ("Refreshing…"); `setBusy` flips the same state later. Extra attributes pass through.
 * @param {{label: string, variant?: string, type?: string, disabled?: boolean, busy?: boolean,
 *   busyLabel?: string, on?: Record<string, Function>, [attr: string]: unknown}} options
 */
export function button({ label, variant = 'secondary', type = 'button', disabled = false, busy = false, busyLabel, on, ...attrs }) {
  const kind = BUTTON_VARIANTS.includes(variant) ? variant : 'secondary';
  const node = el('button', { ...attrs, type, class: join('ds-btn', `ds-btn-${kind}`, attrs.class), disabled, on }, label);
  if (busy) setBusy(node, true, busyLabel);
  return node;
}

/** Put a button into or out of its busy state; the label it had is kept and comes back. */
export function setBusy(node, busy, busyLabel) {
  if (busy) {
    if (node.getAttribute('data-label') === null) node.setAttribute('data-label', node.textContent);
    node.setAttribute('aria-busy', 'true');
    node.setAttribute('disabled', '');
    node.textContent = busyLabel ?? `${node.getAttribute('data-label')}…`;
    return;
  }
  node.removeAttribute('aria-busy');
  node.removeAttribute('disabled');
  const label = node.getAttribute('data-label');
  if (label !== null) {
    node.textContent = label;
    node.removeAttribute('data-label');
  }
}

/** An `<input>`; `type` defaults to text. */
export function input({ type = 'text', ...attrs } = {}) {
  return el('input', { ...attrs, type, class: join('ds-control', attrs.class) });
}

/** A `<select>`; `options` are `{value, label}` and `value` picks the selected one. */
export function select({ options = [], value, ...attrs } = {}) {
  return el('select', { ...attrs, class: join('ds-control', 'ds-select', attrs.class) },
    options.map((option) => el('option', { value: option.value, selected: option.value === value }, option.label)));
}

/** A `<textarea>`; `value` is its text. */
export function textarea({ rows = 4, value = '', ...attrs } = {}) {
  return el('textarea', { ...attrs, rows, class: join('ds-control', attrs.class) }, value);
}

/** The text of a length counter: "12 / 200". */
export const counterText = (value, max) => `${String(value ?? '').length} / ${max}`;

/**
 * A form field: a label, an optional hint, the control, an optional problem (the danger role) and
 * an optional counter. The control gets the id, `aria-describedby` for the hint, problem and
 * counter that exist, and `aria-invalid` while there is a problem. With `live` the problem and
 * counter slots always exist (empty ones are hidden), so a form that checks as the user types
 * changes them with `setField` instead of building the field again.
 * @param {{id: string, label: string, control: HTMLElement, hint?: string, problem?: string, counter?: string,
 *   live?: boolean, class?: string}} options
 */
export function field({ id, label, control, hint, problem, counter, live = false, class: extra }) {
  const slots = { problem: live || problem, counter: live || counter };
  const ids = { hint: hint ? `${id}-hint` : null, problem: slots.problem ? `${id}-problem` : null, counter: slots.counter ? `${id}-counter` : null };
  control.setAttribute('id', id);
  const described = [ids.hint, ids.problem, ids.counter].filter(Boolean).join(' ');
  if (described) control.setAttribute('aria-describedby', described);
  if (problem) control.setAttribute('aria-invalid', 'true');
  return el('div', { class: join('ds-field', problem && 'ds-field-invalid', extra) },
    el('label', { class: 'ds-label', for: id }, label),
    hint ? el('p', { class: 'ds-hint', id: ids.hint }, hint) : null,
    control,
    slots.problem ? el('p', { class: 'ds-problem', id: ids.problem, role: 'alert' }, problem ?? '') : null,
    slots.counter ? el('p', { class: 'ds-counter', id: ids.counter }, counter ?? '') : null);
}

const hasClass = (node, name) => String(node.className ?? '').split(/\s+/).includes(name);

/**
 * Change the problem and the counter of a `live` field: the text goes into its slots, the field
 * and its control show the invalid state while there is a problem. An argument left out stays.
 * @param {HTMLElement} node what `field` returned
 * @param {{problem?: string, counter?: string}} state
 */
export function setField(node, { problem, counter } = {}) {
  const children = Array.from(node.children);
  const slot = (name) => children.find((child) => hasClass(child, name));
  const control = children.find((child) => hasClass(child, 'ds-control'));
  if (problem !== undefined) {
    const target = slot('ds-problem');
    if (target) target.textContent = problem;
    const tokens = String(node.className).split(/\s+/).filter((token) => token && token !== 'ds-field-invalid');
    if (problem) tokens.push('ds-field-invalid');
    node.setAttribute('class', tokens.join(' '));
    if (control) {
      if (problem) control.setAttribute('aria-invalid', 'true');
      else control.removeAttribute('aria-invalid');
    }
  }
  if (counter !== undefined) {
    const target = slot('ds-counter');
    if (target) target.textContent = counter;
  }
}

/**
 * A chip: a short coloured label that always carries its text, never colour alone.
 * `kind` is status, agent, ci, live or neutral; `value` picks the colour (a status, an agent key,
 * a CI state) and an unknown or hostile value falls back to the neutral look.
 */
export function chip({ kind = 'neutral', value, text }) {
  const known = CHIP_KINDS.includes(kind) ? kind : 'neutral';
  const colour = value === undefined || known === 'neutral' ? null : `ds-chip-${known}-${word(value)}`;
  return el('span', { class: join('ds-chip', `ds-chip-${known}`, colour) }, text);
}

/** A count badge: a round figure beside a heading. */
export const badge = (count) => el('span', { class: 'ds-badge' }, String(count));

/** A card: a bordered surface. `nested` sits on the page colour inside another card; `tag` picks the element. */
export function card(options, ...children) {
  const { nested = false, tag = 'div', ...attrs } = options ?? {};
  return el(WORD.test(tag) ? tag : 'div', { ...attrs, class: join('ds-card', nested && 'ds-card-nested', attrs.class) }, ...children);
}

/** A panel: a card with its own heading (level 2 to 4), labelled by it. */
export function panel({ title, level = 2, id, ...attrs }, ...children) {
  const heading = `h${Math.min(4, Math.max(2, Number(level) || 2))}`;
  const headingId = id ?? `panel-${String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
  return el('section', { ...attrs, class: join('ds-card', 'ds-panel', attrs.class), 'aria-labelledby': headingId },
    el(heading, { class: 'ds-panel-title', id: headingId }, title), ...children);
}

/**
 * A table inside a scroll wrapper that is a labelled, focusable region, so a phone scrolls the
 * table sideways instead of the page. `head` is the column headings, `rows` the cells; with
 * `rowHeader` the first cell of a row is its heading.
 */
export function table({ caption, head = [], rows = [], rowHeader = false }) {
  return el('div', { class: 'ds-table-scroll', role: 'region', 'aria-label': caption, tabindex: '0' },
    el('table', { class: 'ds-table' },
      el('caption', { class: 'ds-table-caption' }, caption),
      head.length ? el('thead', null, el('tr', null, head.map((cell) => el('th', { scope: 'col' }, cell)))) : null,
      el('tbody', null, rows.map((row) => el('tr', null,
        row.map((cell, index) => (rowHeader && index === 0 ? el('th', { scope: 'row' }, cell) : el('td', null, cell))))))));
}

/** One tab or submenu entry: a link, `aria-current="page"` when it is the current one. */
export function tab({ label, href, current = false, ...attrs }) {
  return el('a', { ...attrs, href, class: join('ds-tab', attrs.class), 'aria-current': current ? 'page' : null }, label);
}

/**
 * Tabs, which are also the submenu: a row of links from 768 CSS pixels and a stacked list below.
 * With `bar` they stay a wrapping row at every width (the shell navigation).
 */
export function tabs(label, nodes, { bar = false } = {}) {
  return el('nav', { class: join('ds-tabs', bar && 'ds-tabs-bar'), 'aria-label': label }, nodes);
}
export const submenu = tabs;

/**
 * A notice in one of four roles. Warning and danger are announced at once (`role="alert"`),
 * info and success politely (`role="status"`).
 */
export function notice(options, ...children) {
  const { kind = 'info', title, ...attrs } = options ?? {};
  const known = NOTICE_KINDS.includes(kind) ? kind : 'info';
  return el('div', { role: known === 'danger' || known === 'warning' ? 'alert' : 'status', ...attrs, class: join('ds-notice', `ds-notice-${known}`, attrs.class) },
    title ? el('p', { class: 'ds-notice-title' }, title) : null, ...children);
}

/** The page heading (level 1 by default). With `actions` it sits beside them in one row. */
export function pageHeading(text, { level = 1, actions } = {}) {
  const heading = el(`h${Math.min(3, Math.max(1, Number(level) || 1))}`, { class: 'ds-page-heading' }, text);
  return actions ? el('div', { class: 'ds-page-head' }, heading, el('div', { class: 'ds-actions' }, actions)) : heading;
}

/**
 * A time as a `<time>` element: local clock and age as text, the full value in `datetime` and
 * `title`. The helper of the session page decides the text; a value it cannot read shows as is.
 * @param {string | null | undefined} iso
 * @param {{nowMs?: number, timeZone?: string, text?: string}} [options]
 */
export function time(iso, { nowMs = Date.now(), timeZone, text } = {}) {
  const described = describeTime(iso, nowMs, timeZone);
  if (!described) return el('span', { class: 'ds-time' }, text ?? String(iso ?? ''));
  const age = formatAge(iso, nowMs);
  const ageText = age ? relativeAgeText(age) : '';
  return el('time', { class: 'ds-time', datetime: described.full, title: described.full },
    text ?? (ageText ? `${described.text} (${ageText})` : described.text));
}

/**
 * A state block. `action` ({label, href}) is the Console way to fill an empty state, a link and
 * never a start; a terminal command (`hint`) stays inside a collapsed "Im Terminal" detail.
 */
function stateBlock(kind, { title, text, hint, action }, attrs) {
  return el('section', { ...attrs, class: `ds-state ds-state-${kind}` },
    el('h2', { class: 'ds-state-title' }, title),
    el('p', null, text),
    action?.href ? el('p', { class: 'ds-state-action' }, el('a', { class: 'ds-btn ds-btn-primary', href: action.href }, action.label)) : null,
    // A failed read offers its retry as a button: the page has no other Refresh (TASK-SNC-014).
    action?.onClick ? el('p', { class: 'ds-state-action' }, el('button', { type: 'button', class: 'ds-btn ds-btn-secondary', on: { click: action.onClick } }, action.label ?? message('common.retry'))) : null,
    hint ? el('details', { class: 'ds-state-hint' }, el('summary', null, message('state.terminal')), el('code', null, hint)) : null);
}

/** Nothing to show: a heading, a line of text, the action that fills it and a collapsed command. */
export const emptyState = (state) => stateBlock('empty', state, {});
/** Waiting for the first answer. */
export const loadingState = ({ title = message('common.loading'), text = message('common.waiting'), hint } = {}) =>
  stateBlock('loading', { title, text, hint }, { role: 'status', 'aria-busy': 'true' });
/** A read that failed; announced at once. */
export const errorState = (state) => stateBlock('error', state, { role: 'alert' });

/** The host command that gives a fresh login link; shown only inside the collapsed detail. */
export const LOGIN_COMMAND = 'nogg console login';

/**
 * A read that failed, with its way out (TASK-CS2-014): a refused login shows "Zur Anmeldung" and
 * the host command in the collapsed detail, and promises no retry (the reads have stopped); any
 * other failure offers "Erneut versuchen" when the page can read again.
 * @param {{title: string, text: string, hint?: string, loggedOut?: boolean, onRetry?: (() => unknown) | null}} state
 */
export function readFailedState({ title, text, hint, loggedOut = false, onRetry = null }) {
  if (loggedOut) {
    return errorState({
      title: message('state.loginTitle'), text: message('state.loginText'), hint: LOGIN_COMMAND,
      action: { href: '#/login', label: message('chat.loginAction') },
    });
  }
  return errorState({ title, text, hint, action: onRetry ? { onClick: onRetry } : undefined });
}

export const FRESHNESS_STATES = Object.freeze(['fresh', 'stale', 'old', 'unknown']);
export const PRIORITIES = Object.freeze(['high', 'medium', 'low']);

/** How fresh a reading is: `fresh` within `staleMs`, `stale` within `oldMs`, else `old`; `unknown` if unreadable. */
export function freshnessState(iso, nowMs, { staleMs = 5 * 60 * 1000, oldMs = 60 * 60 * 1000 } = {}) {
  const at = Date.parse(iso ?? '');
  if (Number.isNaN(at)) return 'unknown';
  const age = nowMs - at;
  return age <= staleMs ? 'fresh' : age <= oldMs ? 'stale' : 'old';
}

/**
 * A freshness line: a shape (a filled, half or empty mark) and words, never colour alone. The
 * words say how old the reading is ("Updated 2m ago"), and a stale or old one says so.
 * @param {string | null | undefined} iso when the facts were read
 * @param {{nowMs?: number, staleMs?: number, oldMs?: number}} [options]
 */
export function freshness(iso, { nowMs = Date.now(), locale = DEFAULT_LOCALE, ...limits } = {}) {
  const state = freshnessState(iso, nowMs, limits);
  const described = describeTime(iso, nowMs);
  const rawAge = described?.age || 'now';
  const age = relativeAgeText(rawAge, locale);
  const words = state === 'fresh' ? message('session.fresh', { age }, locale)
    : state === 'stale' ? message('session.staleFresh', { age }, locale)
      : state === 'old' ? message('session.oldFresh', { age }, locale) : message('session.unknownFresh', {}, locale);
  const mark = { fresh: '●', stale: '◐', old: '○', unknown: '–' }[state];
  return el('span', { class: join('ds-fresh', `ds-fresh-${state}`) },
    el('span', { class: 'ds-fresh-mark', 'aria-hidden': 'true' }, mark), words);
}

/** A priority marker: a shape and the word, `high`, `medium` or `low`. */
export function priority(level, locale = DEFAULT_LOCALE) {
  const known = PRIORITIES.includes(level) ? level : 'low';
  const mark = { high: '▲', medium: '■', low: '▼' }[known];
  return el('span', { class: join('ds-priority', `ds-priority-${known}`) },
    el('span', { class: 'ds-priority-mark', 'aria-hidden': 'true' }, mark), message(`priority.${known}`, {}, locale));
}

/**
 * A message the owner can act on: what happened, why it matters or what caused it, and what to do
 * next, with the next step as a button or a command. `actions` are nodes (buttons or links).
 * @param {{kind?: string, title: string, why?: string, next?: string, command?: string, actions?: Node[], class?: string}} options
 */
export function actionable({ kind = 'danger', title, why, next, command, actions = [], ...attrs }) {
  return notice({ kind, ...attrs, class: join('ds-actionable', attrs.class) },
    el('p', { class: 'ds-notice-title' }, title),
    why ? el('p', { class: 'ds-actionable-why' }, why) : null,
    next ? el('p', { class: 'ds-actionable-next' }, next, command ? [' ', el('code', null, command)] : null) : null,
    actions.length ? el('div', { class: 'ds-actions' }, actions) : null);
}

/** A row that is a list item with the shared density: `selected` marks the chosen one in words and shape. */
export function row({ selected = false, ...attrs } = {}, ...children) {
  return el('li', { ...attrs, class: join('ds-row', selected && 'ds-row-selected', attrs.class), 'aria-current': selected ? 'true' : null }, ...children);
}

/** The one prominent next action of a page: a framed region that holds a primary button and its effect line. */
export function nextAction({ title, effect, action }) {
  return el('section', { class: 'ds-next', 'aria-label': title },
    el('h2', { class: 'ds-next-title' }, title), effect ? el('p', { class: 'ds-next-effect' }, effect) : null, action);
}

/**
 * A toolbar: the controls of one page or panel in one labelled row, so a reader and a screen
 * reader find them together. `label` names what the controls act on ("Live updates").
 */
export function toolbar(label, ...nodes) {
  return el('div', { class: 'ds-toolbar', role: 'toolbar', 'aria-label': label }, ...nodes);
}

/**
 * A status row: short facts side by side (how fresh the reading is, what it covers, whether it is
 * live or paused), announced politely. Each item is text or a node; `stale` marks the row as
 * out of date in words the items already carry, and in the warning role.
 * @param {(string | Node | null | undefined)[]} items
 * @param {{stale?: boolean, class?: string}} [options]
 */
export function statusRow(items, { stale = false, ...attrs } = {}) {
  return el('p', { role: 'status', ...attrs, class: join('ds-status-row', stale && 'ds-status-row-stale', attrs.class) },
    items.filter((item) => item !== null && item !== undefined && item !== '').map((item) => el('span', { class: 'ds-status-item' }, item)));
}
