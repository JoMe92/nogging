// The conversation's right panel on wide screens (console-chat-first-stage-3 Decision 8).
// From 1024 px the conversation shows, beside the transcript, the rows that wait for the owner
// (title, kind and age, each a link into Wartet with that row open through `#/inbox/<kind>/<ref>`)
// and the agent rows of agent-sheet.js. The panel holds links only: no button, no form, and it
// posts nothing. It reads nothing itself either: the shared attention feed and the conversation's
// one sessions read feed it. Below 1024 px CSS does not draw it.
import { el, clear } from './dom.js';
import { message } from './messages.js';
import { buildInbox, emptyStore, INBOX_GROUPS } from './workspace-inbox.js';
import { agentRow, runningAgents } from './agent-sheet.js';

const GROUP_TITLES = Object.freeze(Object.fromEntries(INBOX_GROUPS.map((group) => [group.id, group.title])));
const MAX_WAITING = 8;

/** The Wartet rows of one attention reply: `{key, title, kind, age, href}`, at most eight. */
export function waitingRows(reply, nowMs = Date.now()) {
  if (!reply) return [];
  return buildInbox(reply, emptyStore(), nowMs).rows
    .filter((row) => row.deferredUntil === null && typeof row.href === 'string' && row.href.startsWith('#/inbox/'))
    .slice(0, MAX_WAITING)
    .map((row) => ({ key: row.key, title: String(row.title ?? ''), kind: GROUP_TITLES[row.group] ?? '', age: row.ageText ?? '', href: row.href }));
}

/** One Wartet row: a link with the title, then the kind and the age as text. */
function waitingLink(row) {
  return el('li', { class: 'chat-desk-waiting-row' },
    el('a', { class: 'chat-desk-link', href: row.href },
      el('span', { class: 'chat-desk-title' }, row.title),
      el('span', { class: 'chat-desk-meta' }, [row.kind, row.age].filter(Boolean).join(' · '))));
}

/**
 * The panel. `attention` is the shared feed (subscribe/start); `update(sessions)` repaints the agent
 * rows from the conversation's sessions read. Returns `{node, update, stop}`.
 */
export function chatDeskPanel({ attention, nowMs = () => Date.now() } = {}) {
  const waiting = el('ul', { class: 'chat-desk-list' });
  const agents = el('div', { class: 'chat-desk-agents' });
  const node = el('aside', { class: 'chat-desk', 'aria-label': message('chat.desk.label') },
    el('section', { class: 'chat-desk-section' },
      el('h2', { class: 'chat-desk-heading' }, el('a', { href: '#/cockpit' }, message('chat.desk.waiting'))),
      waiting),
    el('section', { class: 'chat-desk-section' },
      el('h2', { class: 'chat-desk-heading' }, el('a', { href: '#/agents' }, message('chat.desk.agents'))),
      agents));
  const paintWaiting = (reply) => {
    clear(waiting);
    const rows = waitingRows(reply, nowMs());
    if (rows.length) waiting.append(...rows.map(waitingLink));
    else waiting.append(el('li', { class: 'group-empty' }, message('chat.desk.noneWaiting')));
  };
  const update = (sessions) => {
    clear(agents);
    const running = runningAgents(sessions);
    if (running.length) agents.append(...running.map((session) => agentRow(session, nowMs())));
    else agents.append(el('p', { class: 'group-empty' }, message('agents.strip.none')));
  };
  paintWaiting(null);
  update(null);
  const stop = attention?.subscribe?.((state) => paintWaiting(state?.reply ?? null)) ?? (() => {});
  return { node, update, stop };
}
