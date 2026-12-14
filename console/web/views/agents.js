// The Agents page (`#/agents`, also `#/overview`): every session grouped by Orchestrator, Planning,
// Execution and Loops, plus the agents Nogging does not manage. The only page that lists or counts sessions. It follows the live stream (live.js) and applies each change
// without a reload; while the stream is not flowing it reads /api/v1/sessions every 15 seconds
// instead. The server answers from its own single refresher or its single watcher, so a
// browser never causes a process. Every agent string goes in as text (dom.js), never as markup.
// Below the groups, "What each agent may do" shows /api/v1/capabilities (TASK-PPR-001): per agent
// the isolation answer in words and the answers that are not `yes` with their enforcing control.
import { registerView } from '../router.js';
import { DEFAULT_LOCALE, message, relativeAgeText, statusMessage } from '../messages.js';
import { createLiveClient } from '../live.js';
import { el, clear } from '../dom.js';
import { chatEligible, chatHref } from '../chat.js';
import {
  badge, button, card as cardBox, chip, emptyState, errorState, loadingState, notice, pageHeading, setBusy, statusRow, table, toolbar,
} from '../components.js';
import { REFRESH_LABEL, refreshNote } from '../activity-model.js';
import {
  countText, formatAge, groupSessions, harnessBadge, isEmpty, knownStatus, loopRows, modelText, sessionHref, sessionState,
  stateColour, stateText, workId,
} from '../format.js';
import { capabilityLines, gapText } from '../capabilities-model.js';

export const POLL_MS = 15_000;
export const LOOPS_POLL_MS = 60_000;
export const CAPABILITIES_POLL_MS = 60_000;

/** The state of a card: a chip with the state word, then the note ("idle · needs input"). */
function statusLine(session, nowMs) {
  const word = statusMessage(sessionState(session));
  const tail = stateText(session, { nowMs, locale: DEFAULT_LOCALE }).split(' · ').slice(1).join(' · ');
  return el('p', { class: 'card-status' },
    chip({ kind: 'status', value: stateColour(session), text: word }), tail ? ` · ${tail}` : '');
}

function card(session, nowMs, { nested = false } = {}) {
  const harness = harnessBadge(session.harness);
  const ended = sessionState(session) === 'ended';
  const age = formatAge(ended ? session.ended_at : session.started_at, nowMs);
  const facts = [
    session.backend ? `on ${session.backend}` : null,
    workId(session) || null,
    age ? (ended ? `ended ${age} ago` : `up ${age}`) : null,
  ].filter(Boolean);
  return cardBox({ nested, class: 'session-card' },
    el('div', { class: 'card-head' },
      el('a', { class: 'card-name', href: sessionHref(session.name) }, session.name ?? '(unnamed)'),
      chip({ kind: 'agent', value: harness.key, text: harness.label })),
    statusLine(session, nowMs),
    modelText(session) ? el('p', { class: 'card-model' }, modelText(session)) : null,
    // The one-line last output of a running session; the server reads it once for every client.
    sessionState(session) === 'running' && session.last_output
      ? el('p', { class: 'card-output', title: message('agents.lastOutput') }, session.last_output) : null,
    el('p', { class: 'card-facts' }, facts.join(' · ')),
    chatEligible(session) ? el('p', { class: 'card-chat' }, el('a', { href: chatHref(session.name) }, message('session.readConversation'))) : null);
}

function activeCard({ session, children }, nowMs) {
  const node = card(session, nowMs);
  if (children.length) {
    node.appendChild(el('div', { class: 'card-children' },
      el('p', { class: 'card-children-title' }, message(children.length === 1 ? 'agents.specialist' : 'agents.specialists')),
      children.map((child) => card(child, nowMs, { nested: true }))));
  }
  return node;
}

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
      : el('div', { class: 'cards' }, entry.active.map((item) => activeCard(item, nowMs))),
    entry.ended.length > 0
      ? el('details', { class: 'ended' },
        el('summary', null, message('agents.history', { count: entry.ended.length })),
        el('div', { class: 'cards' }, entry.ended.map((session) => card(session, nowMs))))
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

function capabilityCard(line) {
  const harness = harnessBadge(line.agent);
  return cardBox({ class: 'session-card capability-card' },
    el('div', { class: 'card-head' },
      chip({ kind: 'agent', value: harness.key, text: line.label }),
      line.profile ? el('span', { class: 'card-facts' }, `${line.profile} profile`) : null),
    line.error ? el('p', { class: 'card-facts' }, message('agents.answerFailed', { error: line.error })) : null,
    line.isolation ? el('p', { class: 'capability-isolation' }, line.isolation) : null,
    line.gaps.length
      ? el('ul', { class: 'capability-gaps', 'aria-label': message('agents.capabilityGaps', { agent: line.label }) },
        line.gaps.map((gap) => el('li', { title: gap.reason }, gapText(gap))))
      : (line.error ? null : el('p', { class: 'card-facts' }, message('agents.everyOtherYes'))));
}

/**
 * "What each agent may do": one card per agent of /api/v1/capabilities. `capabilities` is the
 * answer's data, null while it could not be read, and undefined before the first read.
 */
export function capabilitiesSection(capabilities) {
  if (capabilities === undefined) return null;
  const lines = capabilities === null ? [] : capabilityLines(capabilities);
  return el('section', { class: 'group', 'aria-labelledby': 'group-capabilities' },
    el('h2', { id: 'group-capabilities', class: 'group-title' }, message('agents.capabilities')),
    el('p', { class: 'group-empty' }, message('agents.capabilityLead')),
    lines.length
      ? el('div', { class: 'cards' }, lines.map(capabilityCard))
      : el('p', { class: 'group-empty' }, message('agents.capabilityUnavailable')));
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
    }), capabilitiesSection(answer.capabilities)].filter(Boolean);
  }
  const nodes = [statusRow([
    el('span', { 'data-freshness': '' }, freshness(answer, nowMs)),
    answer.live ? message('agents.following') : message('work.readsAgain', { seconds: POLL_MS / 1000 }),
    message('work.runningIdleEnded'),
  ], { stale: Boolean(answer.stale) })];
  if (isEmpty(answer.data) && !(answer.loops?.loops?.length > 0)) {
    nodes.push(emptyState({
      title: message('work.noAgent'),
      text: message('work.noAgentsText'),
      hint: 'nogg session launch',
    }));
    return [...nodes, capabilitiesSection(answer.capabilities)].filter(Boolean);
  }
  nodes.push(...groupSessions(answer.data).map((entry) => group(entry, nowMs, answer.loops ?? null)), unmanaged(answer.data?.unmanaged),
    capabilitiesSection(answer.capabilities));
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
    let timer = null;
    let closed = false;
    let flowing = false;
    let shown = { groups: null, unmanaged: null }; // what the page last drew from the stream
    let loops = null; // the data of /api/v1/loops, kept apart from the session answer
    let capabilities; // the data of /api/v1/capabilities; undefined before the first read

    const paint = () => {
      if (closed) return;
      clear(body);
      if (answer === null) {
        body.appendChild(loadingState({ title: message('work.loading'), text: message('work.loadingSessions') }));
        return;
      }
      body.append(...agentsNodes({ ...answer, loops, capabilities }, Date.now()));
    };
    const load = async ({ force = false } = {}) => {
      if (closed || (!force && (document.hidden || flowing))) return;
      try {
        const response = await fetch('/api/v1/sessions', { headers: { Accept: 'application/json' } });
        if (response.status === 401) {
          answer = { fetched_at: null, stale: false, data: null, error: { code: 'login', message: message('agents.loginEnded') } };
        } else if (response.ok) {
          answer = await response.json();
        } else {
          throw new Error(String(response.status));
        }
      } catch {
        answer = answer
          ? { ...answer, stale: true }
          : { fetched_at: null, stale: false, data: null, error: { code: 'network', message: message('agents.noAnswer') } };
      }
      paint();
    };
    const loadLoops = async () => {
      if (closed || document.hidden) return;
      try {
        const response = await fetch('/api/v1/loops', { headers: { Accept: 'application/json' } });
        const reply = response.ok ? await response.json() : null;
        loops = reply?.data ?? loops; // a failed read keeps the last good list
      } catch {
        // the definitions keep what they showed; the sessions list is unaffected
      }
      paint();
    };
    const loadCapabilities = async () => {
      if (closed || document.hidden) return;
      try {
        const response = await fetch('/api/v1/capabilities', { headers: { Accept: 'application/json' } });
        const reply = response.ok ? await response.json() : null;
        capabilities = reply?.data ?? capabilities ?? null; // a failed read keeps the last good answer
      } catch {
        capabilities = capabilities ?? null;
      }
      paint();
    };
    const live = createLiveClient({
      onUpdate(update) {
        if (closed) return;
        banner.hidden = !update.banner;
        const wasFlowing = flowing;
        flowing = update.flowing;
        if (!update.flowing) {
          if (wasFlowing) load(); // the stream went quiet: read the list once now, then every 15 s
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
      await Promise.all([load({ force: true }), loadLoops(), loadCapabilities()]);
      setBusy(refresh, false);
    });
    paint();
    load();
    loadLoops();
    loadCapabilities();
    live.start();
    timer = setInterval(() => (document.hidden ? null : load()), POLL_MS);
    const loopsTimer = setInterval(loadLoops, LOOPS_POLL_MS);
    const capabilitiesTimer = setInterval(loadCapabilities, CAPABILITIES_POLL_MS);
    stopPolling = () => {
      closed = true;
      clearInterval(timer);
      clearInterval(loopsTimer);
      clearInterval(capabilitiesTimer);
      live.stop();
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
