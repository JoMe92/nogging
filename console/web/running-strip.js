// The "Läuft gerade" strip above the Chat conversation (console-agentic-ux Decision 5): how many
// Leads and planners run now, each with a short purpose label that links to its ticket (when the
// session works a Bead) or to its session page. It reads the sessions list only, is collapsed when
// nothing runs and carries no control, so it cannot wake, nudge or steer anything.
import { el } from './dom.js';
import { message } from './messages.js';

const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === 'string' ? value : '');
const KINDS = Object.freeze({ lead: 'lead', planning: 'planner' });

/** The running Leads and planners of a sessions read: `{leads, planners, items}`. */
export function runningAgents(sessions) {
  const items = [];
  const seen = new Set();
  for (const list of Object.values(sessions?.groups ?? {})) {
    for (const session of asArray(list)) {
      const kind = KINDS[session?.role];
      const name = text(session?.name);
      if (!kind || !name || session.active !== true || seen.has(name)) continue;
      seen.add(name);
      const bead = text(session.bead_id);
      items.push({ kind, name, label: `${message(kind === 'lead' ? 'strip.lead' : 'strip.planner')} · ${(bead || name).slice(0, 60)}`,
        href: bead ? `#/ticket/${encodeURIComponent(bead)}` : `#/session/${encodeURIComponent(name)}` });
    }
  }
  return { leads: items.filter((i) => i.kind === 'lead').length, planners: items.filter((i) => i.kind === 'planner').length, items };
}

/** The strip node for a sessions read; links only, never a button. With `hideIdle` (the Chat,
 * TASK-CPX-004) nothing is drawn while nothing runs: the answer is `null`. */
export function runningStrip(sessions, { hideIdle = false } = {}) {
  const running = runningAgents(sessions);
  if (hideIdle && !running.items.length) return null;
  const strip = el('details', { class: 'chat-running', 'data-running': '', 'aria-label': message('strip.aria') },
    el('summary', { class: 'chat-running-summary' }, `${message('strip.title')}: `,
      running.items.length ? message('strip.count', { leads: running.leads, planners: running.planners }) : message('strip.none')),
    running.items.length
      ? el('ul', { class: 'chat-running-list' }, running.items.map((item) => el('li', null, el('a', { href: item.href }, item.label))))
      : null);
  strip.open = running.items.length > 0;
  return strip;
}
