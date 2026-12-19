// The agent rows, the agent strip and the agent sheet (console-chat-first-stage-3 Decisions 3 and 4).
// One row per session: its role label, its title (Bead, planning id or name), a chip with the state
// word of work-stage.js, the last event as text and its age, then the links "Gespräch öffnen" (where
// the conversation can be read) and "Details". The strip sits directly above every composer and
// reads the counts of working and waiting Planners and Leads, or says that none works; it is one
// button that opens the sheet. The sheet lists the running Planners and Leads with the same rows and
// links Arbeit › Agenten. Nothing here starts, wakes, stops or nudges an agent: links only, and the
// strip's and the sheet's close buttons only show or hide the sheet. Every string goes in as text.
import { el, clear } from './dom.js';
import { chip } from './components.js';
import { message, relativeAgeText } from './messages.js';
import { formatAge, isActive, sessionHref, sessionState } from './format.js';
import { stateLabel, stateWord } from './work-stage.js';
import { roleLabel } from './chat-switcher.js';
import { chatEligible, chatHref } from './chat.js';

const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === 'string' ? value : '');
const STATE_CHIP = Object.freeze({ working: 'in_progress', needs: 'blocked', error: 'failed', done: 'closed' });
const SHEET_ROLES = new Set(['lead', 'planning']);

/** The words of one row: `{role, title, state, word, event, age}`. */
export function agentRowModel(session, nowMs = Date.now()) {
  const ended = sessionState(session) === 'ended';
  const state = stateWord(session);
  const event = text(session?.exit_reason) || text(session?.last_output);
  return {
    role: roleLabel(session?.role), title: text(session?.bead_id) || text(session?.planning_id) || text(session?.name) || '(unnamed)',
    state, word: stateLabel(state), event: event.split('\n')[0].slice(0, 200),
    age: ((age) => (age ? relativeAgeText(age) : ''))(formatAge(ended ? session?.ended_at : session?.started_at, nowMs)),
  };
}

/** One agent row; links only. */
export function agentRow(session, nowMs = Date.now()) {
  const row = agentRowModel(session, nowMs);
  const name = text(session?.name);
  return el('article', { class: 'agent-row', 'data-state': row.state },
    el('p', { class: 'agent-row-head' },
      el('span', { class: 'agent-row-role' }, row.role), ' · ',
      el('span', { class: 'agent-row-title' }, row.title), ' ',
      chip({ kind: 'status', value: STATE_CHIP[row.state], text: row.word })),
    row.event || row.age
      ? el('p', { class: 'agent-row-event' }, row.event, row.event && row.age ? ' · ' : '', row.age ? el('span', { class: 'agent-row-age' }, row.age) : null)
      : null,
    name ? el('p', { class: 'agent-row-links' },
      chatEligible(session) ? el('a', { class: 'agent-row-chat', href: chatHref(name) }, message('agents.openChat')) : null,
      chatEligible(session) ? ' · ' : null,
      el('a', { class: 'agent-row-details', href: sessionHref(name) }, message('agents.details'))) : null);
}

/** The running Planners and Leads of a sessions read, newest first. */
export function runningAgents(sessions) {
  const seen = new Set();
  const items = [];
  for (const list of Object.values(sessions?.groups ?? {})) {
    for (const session of asArray(list)) {
      const name = text(session?.name);
      if (!SHEET_ROLES.has(session?.role) || !name || seen.has(name) || !isActive(session)) continue;
      seen.add(name);
      items.push(session);
    }
  }
  return items.sort((a, b) => (Date.parse(b.started_at ?? '') || 0) - (Date.parse(a.started_at ?? '') || 0));
}

/** The strip's counts and words: "● 2 arbeiten · 1 braucht dich", or "Gerade arbeitet kein Agent". */
export function stripModel(sessions) {
  const running = runningAgents(sessions);
  const working = running.filter((s) => stateWord(s) === 'working').length;
  const waiting = running.filter((s) => stateWord(s) === 'needs').length;
  const parts = [];
  if (working) parts.push(message(working === 1 ? 'agents.strip.workingOne' : 'agents.strip.working', { count: working }));
  if (waiting) parts.push(message('agents.strip.waiting', { count: waiting }));
  return { working, waiting, count: running.length, text: parts.length ? `● ${parts.join(' · ')}` : message('agents.strip.none') };
}

/**
 * The sheet: a dialog with the running Planners and Leads and a link to Arbeit › Agenten.
 * `show(sessions, from)` fills and opens it; a link or the close button closes it again.
 */
export function createAgentSheet({ focus = (node) => node?.focus?.(), nowMs = () => Date.now() } = {}) {
  const list = el('div', { class: 'agent-sheet-list' });
  const close = el('button', { type: 'button', class: 'ds-btn ds-btn-quiet agent-sheet-close' }, message('agents.sheet.close'));
  const node = el('div', { class: 'agent-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'agent-sheet-title', hidden: '' },
    el('div', { class: 'agent-sheet-panel' },
      el('div', { class: 'agent-sheet-head' }, el('h2', { id: 'agent-sheet-title' }, message('agents.sheet.title')), close),
      list,
      el('p', { class: 'agent-sheet-all' }, el('a', { href: '#/agents' }, message('agents.sheet.all')))));
  let opener = null;
  const isOpen = () => !node.hasAttribute('hidden');
  const hide = () => {
    if (!isOpen()) return;
    node.setAttribute('hidden', '');
    focus(opener);
  };
  close.addEventListener('click', hide);
  node.addEventListener('click', (event) => {
    if (event?.target === node || event?.target?.closest?.('a')) hide();
  });
  node.addEventListener('keydown', (event) => { if (event?.key === 'Escape') hide(); });
  return {
    node, close,
    get open() { return isOpen(); },
    show(sessions, from = null) {
      opener = from;
      clear(list);
      const running = runningAgents(sessions);
      if (running.length) list.append(...running.map((session) => agentRow(session, nowMs())));
      else list.append(el('p', { class: 'group-empty' }, message('agents.strip.none')));
      node.removeAttribute('hidden');
      focus(close);
    },
    hide,
  };
}

/**
 * The strip above a composer: one button with the counts that opens `sheet`. `update(sessions)`
 * repaints it from a sessions read; until then it says that none works.
 */
export function agentStrip({ sheet }) {
  let sessions = null;
  const label = el('span', { class: 'agent-strip-text' }, message('agents.strip.none'));
  const node = el('button', { type: 'button', class: 'agent-strip', 'aria-haspopup': 'dialog', 'data-working': '0' }, label);
  node.addEventListener('click', () => sheet.show(sessions, node));
  return {
    node,
    update(next) {
      sessions = next;
      const model = stripModel(next);
      label.textContent = model.text;
      node.setAttribute('data-working', String(model.count));
      node.setAttribute('aria-label', `${message('agents.strip.aria')}: ${model.text}`);
    },
  };
}
