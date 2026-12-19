// A planner draft opens on its chat (console-chat-first-stage-3 TASK-CFT-005, design Decision 7).
// Plan and Quellen open as sheets over the chat from a row under it. All three panes stay mounted
// the whole time: a sheet only shows or hides its pane, so the chat's unsent text, a streaming
// answer and the plan's state survive opening and closing a sheet.
import { el } from '../dom.js';
import { message } from '../messages.js';
import { button } from '../components.js';

/** The panes that open as a sheet; the chat is never one. */
export const SHEETS = Object.freeze(['plan', 'sources']);

export function plannerPanes(initial = 'chat', onChange = () => {}) {
  const root = el('div', { class: 'planner-workspace' });
  const labels = { chat: message('nav.chat'), plan: message('plannerArtifacts.plan'), sources: message('plannerSources.panel') };
  const panes = Object.fromEntries(['chat', 'plan', 'sources'].map((name) => [name,
    el('section', { class: `planner-pane${name === 'chat' ? ' planner-chat' : ''}`, id: `planner-pane-${name}`, 'aria-label': labels[name] })]));
  const openers = {};
  const sheets = {};
  const closers = {};
  let current = 'chat';
  // While a sheet is open, Escape closes it from anywhere on the page.
  const onKey = (event) => { if (event.key === 'Escape' && current !== 'chat') close(); };
  const activate = (name) => {
    if (!Object.hasOwn(panes, name)) return;
    const was = current;
    current = name;
    for (const sheet of SHEETS) {
      const open = sheet === name;
      if (open) sheets[sheet].removeAttribute('hidden');
      else sheets[sheet].setAttribute('hidden', '');
      openers[sheet].setAttribute('aria-expanded', String(open));
    }
    const doc = globalThis.document;
    if (SHEETS.includes(name) && !SHEETS.includes(was)) doc?.addEventListener?.('keydown', onKey);
    if (!SHEETS.includes(name) && SHEETS.includes(was)) doc?.removeEventListener?.('keydown', onKey);
    // aria-modal: focus moves into the open sheet, and back to its opener on close.
    if (SHEETS.includes(name)) closers[name].focus?.();
    onChange(name);
  };
  const close = () => {
    const was = current;
    activate('chat');
    openers[was]?.focus?.();
  };
  // Tab stays inside the open sheet: from its last control it wraps to the first, and back.
  const trap = (event, name) => {
    if (event.key !== 'Tab') return;
    const items = [...(sheets[name].querySelectorAll?.('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary') ?? [])];
    if (!items.length) return;
    const first = items[0]; const last = items.at(-1);
    const active = globalThis.document?.activeElement;
    if (event.shiftKey && active === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
  };
  const tabs = el('div', { class: 'planner-sheet-row', role: 'group', 'aria-label': message('plannerPanes.label') });
  for (const name of SHEETS) {
    openers[name] = button({ label: labels[name], class: 'planner-sheet-open', id: `planner-open-${name}`,
      'aria-controls': `planner-sheet-${name}`, 'aria-expanded': 'false', on: { click: () => activate(name) } });
    tabs.append(openers[name]);
    const closer = closers[name] = button({ label: message('plannerPanes.close'), variant: 'quiet', class: 'planner-sheet-close', on: { click: close } });
    sheets[name] = el('div', { class: 'planner-sheet', id: `planner-sheet-${name}`, role: 'dialog', 'aria-modal': 'true',
      'aria-labelledby': `planner-sheet-title-${name}`, hidden: true,
      on: { keydown: (event) => trap(event, name) } },
    el('div', { class: 'planner-sheet-panel' },
      el('div', { class: 'planner-sheet-head' }, el('h2', { id: `planner-sheet-title-${name}` }, labels[name]), closer),
      panes[name]));
  }
  root.append(panes.chat, tabs, ...SHEETS.map((name) => sheets[name]));
  activate(SHEETS.includes(initial) ? initial : 'chat');
  return { root, panes, tabs, sheets, activate, close, current: () => current };
}
