// The Agents page (`#/agents`, also `#/overview`): every session grouped by Orchestrator, Planning,
// Execution and Loops, plus the agents Nogging does not manage. The only page that lists or counts sessions. It follows the live stream (live.js) and applies each change
// without a reload; while the stream is not flowing it reads /api/v1/sessions every 15 seconds
// instead. The server answers from its own single refresher or its single watcher, so a
// browser never causes a process. Every agent string goes in as text (dom.js), never as markup.
import { registerView } from '../router.js';
import { createLiveClient } from '../live.js';
import { el, clear } from '../dom.js';
import { badge, card as cardBox, chip, emptyState, errorState, loadingState, notice, pageHeading, table } from '../components.js';
import {
  countText, formatAge, groupSessions, harnessBadge, isEmpty, knownStatus, loopRows, modelText, sessionHref, sessionState,
  stateColour, stateText, workId,
} from '../format.js';

export const POLL_MS = 15_000;
export const LOOPS_POLL_MS = 60_000;

/** The state of a card: a chip with the state word, then the note ("idle · needs input"). */
function statusLine(session, nowMs) {
  const word = sessionState(session);
  return el('p', { class: 'card-status' },
    chip({ kind: 'status', value: stateColour(session), text: word }), stateText(session, { nowMs }).slice(word.length));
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
      ? el('p', { class: 'card-output', title: 'Last output' }, session.last_output) : null,
    el('p', { class: 'card-facts' }, facts.join(' · ')));
}

function activeCard({ session, children }, nowMs) {
  const node = card(session, nowMs);
  if (children.length) {
    node.appendChild(el('div', { class: 'card-children' },
      el('p', { class: 'card-children-title' }, children.length === 1 ? 'Specialist' : 'Specialists'),
      children.map((child) => card(child, nowMs, { nested: true }))));
  }
  return node;
}

/** The Loops group's definitions: loops are schedules, not sessions, so each row is a loop with its
 * last and next run (`nogg loop list`). `loops` is null while it could not be read. */
function loopDefinitions(loops, nowMs) {
  if (loops === null) return el('p', { class: 'group-empty' }, 'The loop definitions are not available.');
  const rows = loopRows(loops, nowMs);
  if (rows.length === 0) return el('p', { class: 'group-empty' }, 'No loop is defined. A loop is added with nogg loop add.');
  return table({
    caption: 'Loop definitions', head: ['Loop', 'State', 'Schedule', 'Last run', 'Next run'], rowHeader: true,
    rows: rows.map((row) => [row.name, row.state, row.schedule, row.last, row.next]),
  });
}

function group(entry, nowMs, loops) {
  const isLoops = entry.key === 'loop';
  const count = isLoops && entry.count === 0 ? null : countText(entry);
  return el('section', { class: 'group', 'aria-labelledby': `group-${entry.key}` },
    el('h2', { id: `group-${entry.key}`, class: 'group-title' }, entry.title,
      isLoops && loops ? chip({ kind: 'neutral', text: `${loopRows(loops, nowMs).length} defined` }) : null,
      count ? chip({ kind: 'neutral', text: count }) : null,
      entry.endedCount > 0 ? el('span', { class: 'group-ended-count' }, `${entry.endedCount} ended`) : null),
    isLoops ? loopDefinitions(loops, nowMs) : null,
    entry.active.length === 0 && entry.ended.length === 0
      ? (isLoops ? null : el('p', { class: 'group-empty' }, 'None.'))
      : el('div', { class: 'cards' }, entry.active.map((item) => activeCard(item, nowMs))),
    entry.ended.length > 0
      ? el('details', { class: 'ended' },
        el('summary', null, `Ended in the last 24 hours (${entry.ended.length})`),
        el('div', { class: 'cards' }, entry.ended.map((session) => card(session, nowMs))))
      : null);
}

function unmanaged(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  return el('section', { class: 'group', 'aria-labelledby': 'group-unmanaged' },
    el('h2', { id: 'group-unmanaged', class: 'group-title' }, 'Not managed by Nogging',
      badge(list.length)),
    el('div', { class: 'cards' }, list.map((agent) => {
      const harness = harnessBadge(agent.harness);
      return cardBox({ class: 'session-card' },
        el('div', { class: 'card-head' },
          el('span', { class: 'card-name' }, agent.working_directory ?? '(unknown directory)'),
          chip({ kind: 'agent', value: harness.key, text: harness.label })),
        el('p', { class: 'card-status' }, chip({ kind: 'status', value: knownStatus(agent.status), text: agent.status ?? 'unknown' })),
        agent.terminal_title ? el('p', { class: 'card-facts' }, agent.terminal_title) : null);
    })));
}

/** The freshness line: when the data was read or confirmed, and whether the last refresh failed. */
export function freshness(answer, nowMs) {
  const age = formatAge(answer.fetched_at, nowMs);
  if (answer.live) return `Live · last confirmed ${age === 'now' || age === '' ? 'just now' : `${age} ago`}`;
  const parts = [age ? `Updated ${age === 'now' ? 'just now' : `${age} ago`}` : 'Not read yet'];
  if (answer.stale) parts.push('the last refresh failed; showing the last good list');
  return parts.join(' · ');
}

/** The whole Agents page for one answer of /api/v1/sessions. */
export function agentsNodes(answer, nowMs) {
  if (answer.error && !answer.data) {
    return [errorState({
      title: 'The session list is not available',
      text: `${answer.error.message}. The Console tries again every 15 seconds.`,
      hint: 'nogg api sessions',
    })];
  }
  const nodes = [el('p', { class: answer.stale ? 'freshness freshness-stale' : 'freshness', role: 'status', 'data-freshness': '' },
    freshness(answer, nowMs))];
  if (isEmpty(answer.data) && !(answer.loops?.loops?.length > 0)) {
    nodes.push(emptyState({
      title: 'No agent is running',
      text: 'Nothing is listed yet. Start an agent with',
      hint: 'nogg session launch',
    }));
    return nodes;
  }
  nodes.push(...groupSessions(answer.data).map((entry) => group(entry, nowMs, answer.loops ?? null)), unmanaged(answer.data?.unmanaged));
  return nodes.filter(Boolean);
}

let stopPolling = null;

registerView('agents', {
  title: 'Agents',
  render(container) {
    const body = el('div', { class: 'agents' });
    const banner = notice({ kind: 'warning', class: 'live-banner', hidden: '' },
      el('p', null, 'Live updates have stopped arriving. This list may be out of date; the Console is reconnecting.'));
    container.append(pageHeading('Agents'), banner, body);
    let answer = null;
    let timer = null;
    let closed = false;
    let flowing = false;
    let shown = { groups: null, unmanaged: null }; // what the page last drew from the stream
    let loops = null; // the data of /api/v1/loops, kept apart from the session answer

    const paint = () => {
      if (closed) return;
      clear(body);
      if (answer === null) {
        body.appendChild(loadingState({ title: 'Loading…', text: 'Reading the session list.' }));
        return;
      }
      body.append(...agentsNodes({ ...answer, loops }, Date.now()));
    };
    const load = async () => {
      if (closed || document.hidden || flowing) return;
      try {
        const response = await fetch('/api/v1/sessions', { headers: { Accept: 'application/json' } });
        if (response.status === 401) {
          answer = { fetched_at: null, stale: false, data: null, error: { code: 'login', message: 'Your login has ended' } };
        } else if (response.ok) {
          answer = await response.json();
        } else {
          throw new Error(String(response.status));
        }
      } catch {
        answer = answer
          ? { ...answer, stale: true }
          : { fetched_at: null, stale: false, data: null, error: { code: 'network', message: 'The Console did not answer' } };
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
    paint();
    load();
    loadLoops();
    live.start();
    timer = setInterval(() => (document.hidden ? null : load()), POLL_MS);
    const loopsTimer = setInterval(loadLoops, LOOPS_POLL_MS);
    stopPolling = () => {
      closed = true;
      clearInterval(timer);
      clearInterval(loopsTimer);
      live.stop();
    };
  },
  leave() {
    stopPolling?.();
    stopPolling = null;
  },
});
