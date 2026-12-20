// TASK-AJY-001: the cards pinned above a chat conversation's composer and the not-running fallback
// rules, moved unchanged out of views/chat.js. Imports no view, so no cycle arises.
import { clear, el } from './dom.js';
import { message } from './messages.js';
import { sessionState } from './format.js';
import { findSession } from './chat-status.js';
import { roleLabel } from './chat-switcher.js';
import { createApprovalPanel, searchFeed } from './pi-search-approvals.js';
import { attentionFeed } from './attention-feed.js';
import { buildInbox, emptyStore } from './workspace-inbox.js';

/**
 * TASK-CST-001 (Decisions 1 and 2): the cards pinned above the composer of conversation `name`: the
 * Pi search requests this session asked for, and its question card while the Lead's blocked report
 * is answerable (the same card and draft as on Wartet). `onQuestion(pinned)` tells whether the card
 * stands in place of the question line. Returns `{node, stop}`.
 */
export function pinnedCards(name, { feed = searchFeed, attention = attentionFeed, slots, onQuestion = () => {} }) {
  const searches = createApprovalPanel({ feed, session: name });
  const question = el('div', { class: 'chat-pinned-question' });
  const node = el('div', { class: 'chat-pinned' }, searches.node, question);
  // The fast read runs only while this conversation has a request waiting.
  const stopSearch = feed.subscribe(() => { if (searches.count() > 0) searches.start(); else searches.stop(); });
  let shown = false;
  const show = (on, card = null) => {
    if (on === shown && (!on || question.firstChild === card)) return;
    shown = on;
    clear(question);
    if (on) question.appendChild(card);
    onQuestion(on);
  };
  const stopAttention = attention.subscribe((state) => {
    const row = buildInbox(state.reply, emptyStore(), Date.now()).rows.find((entry) => entry.key === `session-blocked/${name}`) ?? null;
    if (!row) { show(false); return; }
    const card = slots.nodeFor(row, (model) => show(Boolean(model.answerable || model.receipt), card));
    const model = slots.modelOf(name);
    if (model) show(Boolean(model.answerable || model.receipt), card);
  });
  return {
    node,
    stop() { stopSearch(); stopAttention(); searches.dispose(); slots.stop(); },
  };
}

/**
 * TASK-CFT-003: true when a successful sessions read shows conversation `name`'s session as ended or
 * does not list it; false for a failed read (`data` null), so the server's refusal stays the authority.
 */
export function notRunning(data, name) {
  if (!data || typeof data !== 'object' || !data.groups || typeof data.groups !== 'object') return false;
  const session = findSession(data, name);
  return !session || sessionState(session) === 'ended';
}

/** The fallback's prefill: "Zu <Rolle> <Name> (Ticket <bead>): ", never sent by itself. */
export function askReference(role, session, name) {
  const bead = [session?.bead_id, session?.planning_id].find((value) => typeof value === 'string' && value);
  return message('reply.askReference', { role: roleLabel(role), name, ticket: bead ? message('reply.askTicket', { bead }) : '' });
}
