// The Console's shared components (design Decision 9). Every builder sits on `el` from dom.js, so
// a value still enters the page as a text node or an attribute value, never as markup, and none
// of them sets `style` or an `on*` attribute. console/web/css/components.css styles them; a view
// stylesheet keeps layout only. docs/console-design-system.md lists each component and its states.
// Classes carry the `ds-` prefix so a page that has not moved yet keeps its own look.
import { el } from './dom.js';
import { describeTime } from './format.js';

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
 * counter that exist, and `aria-invalid` while there is a problem.
 * @param {{id: string, label: string, control: HTMLElement, hint?: string, problem?: string, counter?: string}} options
 */
export function field({ id, label, control, hint, problem, counter }) {
  const ids = { hint: hint ? `${id}-hint` : null, problem: problem ? `${id}-problem` : null, counter: counter ? `${id}-counter` : null };
  control.setAttribute('id', id);
  const described = [ids.hint, ids.problem, ids.counter].filter(Boolean).join(' ');
  if (described) control.setAttribute('aria-describedby', described);
  if (problem) control.setAttribute('aria-invalid', 'true');
  return el('div', { class: join('ds-field', problem && 'ds-field-invalid') },
    el('label', { class: 'ds-label', for: id }, label),
    hint ? el('p', { class: 'ds-hint', id: ids.hint }, hint) : null,
    control,
    problem ? el('p', { class: 'ds-problem', id: ids.problem, role: 'alert' }, problem) : null,
    counter ? el('p', { class: 'ds-counter', id: ids.counter }, counter) : null);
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

/** A card: a bordered surface. `nested` sits on the page colour inside another card. */
export function card(options, ...children) {
  const { nested = false, ...attrs } = options ?? {};
  return el('div', { ...attrs, class: join('ds-card', nested && 'ds-card-nested', attrs.class) }, ...children);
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
  return el('time', { class: 'ds-time', datetime: described.full, title: described.full },
    text ?? (described.age ? `${described.text} (${described.age})` : described.text));
}

function stateBlock(kind, { title, text, hint }, attrs) {
  return el('section', { ...attrs, class: `ds-state ds-state-${kind}` },
    el('h2', { class: 'ds-state-title' }, title),
    el('p', null, text),
    hint ? el('p', { class: 'ds-state-hint' }, el('code', null, hint)) : null);
}

/** Nothing to show: a heading, a line of text and an optional command as a hint. */
export const emptyState = (state) => stateBlock('empty', state, {});
/** Waiting for the first answer. */
export const loadingState = ({ title = 'Loading…', text = 'Waiting for the first answer.', hint } = {}) =>
  stateBlock('loading', { title, text, hint }, { role: 'status', 'aria-busy': 'true' });
/** A read that failed; announced at once. */
export const errorState = (state) => stateBlock('error', state, { role: 'alert' });
