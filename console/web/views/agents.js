// The Agents page (`#/agents`, also `#/overview`): every session grouped by Orchestrator, Planning,
// Execution and Loops, plus the agents Nogging does not manage. The only page that lists or counts sessions. It follows the live stream (live.js) and applies each change
// without a reload; while the stream is not flowing it reads /api/v1/sessions every 15 seconds
// instead. The server answers from its own single refresher or its single watcher, so a
// browser never causes a process. Every agent string goes in as text (dom.js), never as markup.
// TASK-CFT-002 (console-chat-first-stage-3 Decision 3): one row per session (agent-sheet.js agentRow)
// with its role, title, state word, last event and age, and links only; Refresh is the one button.
// "What each agent may do" moved unchanged to Einstellungen › Fähigkeiten (views/settings.js).
import { newIdeaAction } from '../onboarding.js';
import { registerView } from '../router.js';
import { DEFAULT_LOCALE, message, relativeAgeText, statusMessage } from '../messages.js';
import { createLiveClient } from '../live.js';
import { readJson } from '../ticket-read.js';
import { createViewPoller } from '../view-poller.js';
import { el, clear } from '../dom.js';
import {
  badge, button, card as cardBox, chip, emptyState, errorState, loadingState, notice, pageHeading, setBusy, statusRow, table, toolbar,
} from '../components.js';
import { REFRESH_LABEL, refreshNote } from '../activity-model.js';
import {
  countText, formatAge, groupSessions, harnessBadge, isEmpty, knownStatus, loopRows,
} from '../format.js';
import { agentRow } from '../agent-sheet.js';

export const POLL_MS = 15_000;
export const LOOPS_POLL_MS = 60_000;

/** The rows of one active entry: the session, then the specialists it leads. */
const activeRows = ({ session, children }, nowMs) => [session, ...children].map((item) => agentRow(item, nowMs));

/** The Loops group's definitions: loops are schedules, not sessions, so each row is a loop with its
 * last and next run (`nogg loop list`). `loops` is null while it could not be read. */
function loopDefinitions(loops, nowMs) {
  if (loops === null) return el('p', { class: 'group-empty' }, message('agents.loopUnavailable'));
  const rows = loopRows(loops, nowMs, DEFAULT_LOCALE);
  if (rows.length === 0) return el('p', { class: 'group-empty' }, message('agents.noLoop'));
  return table({
    caption: message('agents.loopCaption'), head: ['agents.loop', 'agents.state', 'agents.schedule', 'agents.lastRun', 'agents.nextRun'].map((key) => message(key)), rowHeader: true,
    rows: rows.map((row) => [row.name, row.state, row.schedule, row.last, row.next]),
  });
}

function group(entry, nowMs, loops) {
  const isLoops = entry.key === 'loop';
  const count = isLoops && entry.count === 0 ? null : countText(entry, DEFAULT_LOCALE);
  return el('section', { class: 'group', 'aria-labelledby': `group-${entry.key}` },
    el('h2', { id: `group-${entry.key}`, class: 'group-title' }, message(`agents.${entry.key === 'loop' ? 'loops' : entry.key}`),
      isLoops && loops ? chip({ kind: 'neutral', text: message('agents.definedCount', { count: loopRows(loops, nowMs, DEFAULT_LOCALE).length }) }) : null,
      count ? chip({ kind: 'neutral', text: count }) : null,
      entry.endedCount > 0 ? el('span', { class: 'group-ended-count' }, message('agents.ended', { count: entry.endedCount })) : null),
    isLoops ? loopDefinitions(loops, nowMs) : null,
    entry.active.length === 0 && entry.ended.length === 0
      ? (isLoops ? null : el('p', { class: 'group-empty' }, message('work.none')))
      : el('div', { class: 'agent-rows' }, entry.active.flatMap((item) => activeRows(item, nowMs))),
    entry.ended.length > 0
      ? el('details', { class: 'ended' },
        el('summary', null, message('agents.history', { count: entry.ended.length })),
        el('div', { class: 'agent-rows' }, entry.ended.map((session) => agentRow(session, nowMs))))
      : null);
}

function unmanaged(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  return el('section', { class: 'group', 'aria-labelledby': 'group-unmanaged' },
    el('h2', { id: 'group-unmanaged', class: 'group-title' }, message('agents.notManaged'),
      badge(list.length)),
    el('div', { class: 'cards' }, list.map((agent) => {
      const harness = harnessBadge(agent.harness);
      return cardBox({ class: 'session-card' },
        el('div', { class: 'card-head' },
          el('span', { class: 'card-name' }, agent.working_directory ?? '(unknown directory)'),
          chip({ kind: 'agent', value: harness.key, text: harness.label })),
        el('p', { class: 'card-status' }, chip({ kind: 'status', value: knownStatus(agent.status), text: statusMessage(agent.status) })),
        agent.terminal_title ? el('p', { class: 'card-facts' }, agent.terminal_title) : null);
    })));
}

/** The freshness line: when the data was read or confirmed, and whether the last refresh failed. */
export function freshness(answer, nowMs) {
  const age = formatAge(answer.fetched_at, nowMs);
  if (answer.live) return message('agents.liveFresh', { age: age === 'now' || age === '' ? message('common.now') : relativeAgeText(age) });
  const parts = [age ? message('work.updated', { age: relativeAgeText(age) }) : message('work.notRead')];
  if (answer.stale) parts.push(message('agents.stale'));
  return parts.join(' · ');
}

/** The whole Agents page for one answer of /api/v1/sessions. */
export function agentsNodes(answer, nowMs) {
  if (answer.error && !answer.data) {
    return [errorState({
      title: message('work.sessionListError'),
      text: message('agents.errorRetry', { error: answer.error.message }),
      hint: 'nogg api sessions',
    })];
  }
  const nodes = [statusRow([
    el('span', { 'data-freshness': '' }, freshness(answer, nowMs)),
    answer.live ? message('agents.following') : message('work.readsAgain', { seconds: POLL_MS / 1000 }),
    message('work.runningIdleEnded'),
  ], { stale: Boolean(answer.stale) })];
  if (isEmpty(answer.data) && !(answer.loops?.loops?.length > 0)) {
    nodes.push(emptyState({
      title: message('work.noAgent'),
      text: message('work.noAgentsAction'),
      action: newIdeaAction(),
      hint: 'nogg session launch',
    }));
    return nodes;
  }
  nodes.push(...groupSessions(answer.data).map((entry) => group(entry, nowMs, answer.loops ?? null)), unmanaged(answer.data?.unmanaged));
  return nodes.filter(Boolean);
}

let stopPolling = null;

registerView('agents', {
  title: message('work.agents'),
  render(container) {
    const body = el('div', { class: 'agents' });
    const banner = notice({ kind: 'warning', class: 'live-banner', hidden: '' },
      el('p', null, message('agents.refreshStopped')));
    const refresh = button({ label: REFRESH_LABEL, variant: 'secondary', 'aria-describedby': 'agents-refresh-note' });
    container.append(pageHeading(message('work.agents')), toolbar(message('agents.toolbar'), refresh),
      el('p', { id: 'agents-refresh-note', class: 'ds-hint display-note' }, `${refreshNote} The list follows the live stream on its own; there is nothing to pause here.`),
      banner, body);
    let answer = null;
    let closed = false;
    let flowing = false;
    let shown = { groups: null, unmanaged: null }; // what the page last drew from the stream
    let loops = null; // the data of /api/v1/loops, kept apart from the session answer

    const paint = () => {
      if (closed) return;
      clear(body);
      if (answer === null) {
        body.appendChild(loadingState({ title: message('work.loading'), text: message('work.loadingSessions') }));
        return;
      }
      body.append(...agentsNodes({ ...answer, loops }, Date.now()));
    };
    // Three pollers, one per route; each reads at most once at a time and at once on a visible tab.
    const sessions = createViewPoller({
      read: () => readJson('/api/v1/sessions'),
      apply(result) {
        if (closed || flowing) return; // the live stream feeds the page while it flows
        if (result.status === 401) {
          answer = { fetched_at: null, stale: false, data: null, error: { code: 'login', message: message('agents.loginEnded') } };
        } else if (result.failure) {
          answer = answer
            ? { ...answer, stale: true }
            : { fetched_at: null, stale: false, data: null, error: { code: 'network', message: message('agents.noAnswer') } };
        } else {
          answer = result.body;
        }
        paint();
      },
      intervalMs: POLL_MS,
      skip: () => flowing,
    });
    const loopsPoller = createViewPoller({
      read: () => readJson('/api/v1/loops'),
      apply(result) {
        loops = result.body?.data ?? loops; // a failed read keeps the last good list
        paint();
      },
      intervalMs: LOOPS_POLL_MS,
    });
    const live = createLiveClient({
      onUpdate(update) {
        if (closed) return;
        banner.hidden = !update.banner;
        const wasFlowing = flowing;
        flowing = update.flowing;
        if (!update.flowing) {
          if (wasFlowing) sessions.load(); // the stream went quiet: read the list once now, then every 15 s
          return;
        }
        // Repaint when the data changed (a snapshot or a change); every tick only moves the age text.
        const { groups, unmanaged } = update.answer.data;
        const changed = !wasFlowing || groups !== shown.groups || unmanaged !== shown.unmanaged;
        answer = update.answer;
        const line = body.querySelector('[data-freshness]');
        if (changed || !line) {
          shown = { groups, unmanaged };
          paint();
        } else {
          line.textContent = freshness(answer, Date.now());
        }
      },
    });
    refresh.addEventListener('click', async () => {
      setBusy(refresh, true, message('agents.refreshing'));
      await Promise.all([sessions.load({ fresh: true }), loopsPoller.load({ fresh: true })]);
      setBusy(refresh, false);
    });
    paint();
    sessions.start();
    loopsPoller.start();
    live.start();
    stopPolling = () => {
      closed = true;
      sessions.stop();
      loopsPoller.stop();
      live.stop();
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
