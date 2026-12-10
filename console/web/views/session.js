// A session's detail view at #/session/<name>: its fields, lifecycle history, latest signal and
// recent output as plain text, from /api/v1/sessions/<name> and /output. The view reads on
// arrival and when the Refresh button is pressed, and never again on its own. It has no input
// control: the Console has no route that sends anything to a session. Every string goes in as
// text (dom.js), never as markup.
import { registerView } from '../router.js';
import { el, clear, emptyState } from '../dom.js';
import { formatAge, harnessBadge, knownStatus, modelText, statusText, workId } from '../format.js';

/** The label and value of every field the detail lists, in order; absent values are skipped. */
export function detailFields(session, nowMs) {
  const started = session.started_at;
  const ended = session.ended_at;
  const since = (iso) => {
    const age = formatAge(iso, nowMs);
    return age ? (age === 'now' ? ' (just now)' : ` (${age} ago)`) : '';
  };
  return [
    ['Status', statusText(session)],
    ['Role', session.role],
    ['Group', session.group],
    ['Specialist of', session.parent],
    ['Work', workId(session)],
    ['Backend', session.backend],
    ['Model', modelText(session)],
    ['Profile', session.profile_label],
    ['Lifecycle', session.lifecycle_state],
    ['Started', started ? `${started}${since(started)}` : null],
    ['Ended', ended ? `${ended}${since(ended)}` : null],
    ['Exit reason', session.exit_reason],
    ['Directory', session.working_directory],
  ].filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([label, value]) => ({ label, value: String(value) }));
}

/** The output as one block of text; an empty output says so in words, not as a blank. */
export function outputBlock(output) {
  const lines = Array.isArray(output?.lines) ? output.lines : [];
  return lines.length ? lines.join('\n') : '(no output recorded)';
}

async function fetchJson(path) {
  const response = await fetch(path, { headers: { Accept: 'application/json' } });
  if (response.status === 401) return { failure: 'Your login has ended. Log in again with a new link from `nogg console login`.' };
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (response.ok && body?.data) return { data: body.data, at: body.fetched_at };
  return { failure: body?.error?.message ?? `the Console answered ${response.status}`, status: response.status };
}

function fieldsList(session, nowMs) {
  const list = el('dl', { class: 'detail-fields' });
  for (const { label, value } of detailFields(session, nowMs)) list.append(el('dt', null, label), el('dd', null, value));
  return list;
}

function historyList(history) {
  if (!Array.isArray(history) || history.length === 0) return el('p', { class: 'detail-none' }, 'No state changes recorded.');
  return el('ol', { class: 'detail-history' }, history.map((step) =>
    el('li', null, el('span', { class: 'history-state' }, step.state), ' ', el('time', { datetime: step.at }, step.at))));
}

function signalBlock(signal) {
  if (!signal) return el('p', { class: 'detail-none' }, 'No signal yet.');
  return el('div', { class: 'detail-signal' },
    el('p', null, el('strong', null, signal.event), ' ', el('time', { datetime: signal.timestamp }, signal.timestamp)),
    signal.excerpt ? el('p', { class: 'signal-excerpt' }, signal.excerpt) : null);
}

let leaveView = null;

registerView('session', {
  title: 'Session',
  render(container, params) {
    const name = params.name;
    const refresh = el('button', { type: 'button', class: 'detail-refresh' }, 'Refresh');
    const status = el('p', { class: 'freshness', role: 'status' }, 'Loading…');
    const body = el('div', { class: 'detail-body' });
    container.append(
      el('p', { class: 'detail-back' }, el('a', { href: '#/' }, '← Overview')),
      el('div', { class: 'detail-head' }, el('h1', { class: 'view-title' }, name), refresh),
      status, body);
    let closed = false;
    let reading = false;

    const paint = (detail, output) => {
      clear(body);
      if (detail.failure) {
        body.appendChild(emptyState({
          title: detail.status === 404 ? 'No such session' : 'The session is not available',
          text: detail.failure,
          hint: `nogg api session ${name}`,
        }));
        return;
      }
      const session = detail.data.session;
      const badge = harnessBadge(session.harness);
      body.append(
        el('p', { class: 'detail-lead' },
          el('span', { class: `badge badge-${badge.key}` }, badge.label), ' ',
          el('span', { class: `status-${knownStatus(session.status)}` }, statusText(session))),
        el('section', { class: 'detail-section', 'aria-labelledby': 'detail-fields-title' },
          el('h2', { id: 'detail-fields-title' }, 'Fields'), fieldsList(session, Date.now())),
        el('section', { class: 'detail-section', 'aria-labelledby': 'detail-history-title' },
          el('h2', { id: 'detail-history-title' }, 'Lifecycle'), historyList(detail.data.history)),
        el('section', { class: 'detail-section', 'aria-labelledby': 'detail-signal-title' },
          el('h2', { id: 'detail-signal-title' }, 'Latest signal'), signalBlock(detail.data.latest_signal)),
        el('section', { class: 'detail-section', 'aria-labelledby': 'detail-output-title' },
          el('h2', { id: 'detail-output-title' }, 'Recent output'),
          output.failure
            ? el('p', { class: 'detail-none' }, `The output could not be read: ${output.failure}`)
            : el('pre', { class: 'detail-output', tabindex: '0', 'aria-label': 'Recent output' }, outputBlock(output.data)),
          output.data?.truncated ? el('p', { class: 'detail-none' }, 'Earlier output is not shown.') : null));
    };

    const load = async () => {
      if (closed || reading) return;
      reading = true;
      refresh.disabled = true;
      status.textContent = 'Reading…';
      try {
        const [detail, output] = await Promise.all([
          fetchJson(`/api/v1/sessions/${encodeURIComponent(name)}`),
          fetchJson(`/api/v1/sessions/${encodeURIComponent(name)}/output`),
        ]);
        if (closed) return;
        paint(detail, output);
        status.textContent = `Read at ${new Date().toLocaleTimeString()}. Press Refresh to read again.`;
      } catch {
        if (!closed) status.textContent = 'The Console did not answer. Press Refresh to try again.';
      } finally {
        reading = false;
        refresh.disabled = false;
      }
    };
    refresh.addEventListener('click', load);
    leaveView = () => {
      closed = true;
    };
    load();
  },
  leave() {
    leaveView?.();
    leaveView = null;
  },
});
