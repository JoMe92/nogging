// A session's detail view at #/session/<name>: the live status first, the latest signal, the
// recent output in a pane that scrolls on its own, then the fields and the compact lifecycle,
// from /api/v1/sessions/<name> and /output. While the session runs and the page is visible the
// view reads again every 10 s (one read at a time); Pause stops that, Refresh reads now, and it
// stops by itself once the session has ended. It has no input control: the Console has no route
// that sends anything to a session. Every string goes in as text (dom.js), never as markup.
import { registerView } from '../router.js';
import { el, clear, emptyState } from '../dom.js';
import {
  REFRESH_MS, atBottom, collapseLifecycle, createRefresher, describeTime, harnessBadge, isActive, knownStatus,
  modelText, nextScrollTop, signalSummary, statusText, workId,
} from '../format.js';

/** The label and value of every field the detail lists, in order; absent values are skipped.
 * A time field also carries its full value as `iso`, for the `datetime` and `title` of its element. */
export function detailFields(session, nowMs, timeZone) {
  const when = (iso) => {
    const time = iso ? describeTime(iso, nowMs, timeZone) : null;
    if (!iso) return {};
    if (!time) return { value: iso };
    return { value: time.age ? `${time.text} (${time.age})` : time.text, iso: time.full };
  };
  return [
    ['Status', { value: statusText(session) }],
    ['Role', { value: session.role }],
    ['Group', { value: session.group }],
    ['Specialist of', { value: session.parent }],
    ['Work', { value: workId(session) }],
    ['Backend', { value: session.backend }],
    ['Model', { value: modelText(session) }],
    ['Profile', { value: session.profile_label }],
    ['Lifecycle', { value: session.lifecycle_state }],
    ['Started', when(session.started_at)],
    ['Ended', when(session.ended_at)],
    ['Exit reason', { value: session.exit_reason }],
    ['Directory', { value: session.working_directory }],
  ].filter(([, field]) => field.value !== null && field.value !== undefined && field.value !== '')
    .map(([label, field]) => ({ label, value: String(field.value), ...(field.iso ? { iso: field.iso } : {}) }));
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

/** A time as a `<time>` element: local clock and age as text, the full value in `datetime` and `title`. */
function timeElement(iso, nowMs, text) {
  const time = describeTime(iso, nowMs);
  if (!time) return el('span', null, text ?? String(iso));
  return el('time', { datetime: time.full, title: time.full }, text ?? (time.age ? `${time.text} (${time.age})` : time.text));
}

function fieldsList(session, nowMs) {
  const list = el('dl', { class: 'detail-fields' });
  for (const { label, value, iso } of detailFields(session, nowMs)) {
    list.append(el('dt', null, label), el('dd', null, iso ? el('time', { datetime: iso, title: iso }, value) : value));
  }
  return list;
}

function historyList(history, nowMs, showAll, onShowAll) {
  const { lines, hidden } = collapseLifecycle(history, { showAll });
  if (lines.length === 0) return el('p', { class: 'detail-none' }, 'No state changes recorded.');
  const items = lines.map((line) => el('li', null,
    el('span', { class: 'history-state' }, line.state),
    line.count > 1 ? el('span', { class: 'history-count' }, ` ×${line.count}`) : null, ' ',
    timeElement(line.first, nowMs, describeTime(line.first, nowMs)?.text),
    line.count > 1 ? [' – ', timeElement(line.last, nowMs, describeTime(line.last, nowMs)?.text)] : null));
  return el('div', null,
    hidden > 0 ? el('p', { class: 'detail-none' }, `${hidden} earlier ${hidden === 1 ? 'line is' : 'lines are'} not shown. `,
      el('button', { type: 'button', class: 'detail-more', on: { click: onShowAll } }, 'Show all')) : null,
    el('ol', { class: 'detail-history' }, items));
}

function signalBlock(summary, nowMs) {
  if (!summary) return el('p', { class: 'detail-none' }, 'No signal yet.');
  return el('div', { class: 'detail-signal' },
    el('p', null, el('strong', null, summary.event), ' ',
      summary.time ? timeElement(summary.raw, nowMs) : summary.raw,
      summary.before ? el('span', { class: 'signal-before' }, ' · before the current state') : null),
    summary.excerpt ? el('p', { class: 'signal-excerpt' }, summary.excerpt) : null);
}

let leaveView = null;

registerView('session', {
  title: 'Session',
  render(container, params) {
    const name = params.name;
    const refresh = el('button', { type: 'button', class: 'detail-refresh' }, 'Refresh');
    const pause = el('button', { type: 'button', class: 'detail-refresh' }, 'Pause');
    const status = el('p', { class: 'freshness', role: 'status' }, 'Loading…');
    const headline = el('div', { class: 'detail-headline' });
    const signalBox = el('section', { class: 'detail-section', 'aria-labelledby': 'detail-signal-title' },
      el('h2', { id: 'detail-signal-title' }, 'Latest signal'), el('div', { class: 'detail-signal-body' }));
    const output = el('pre', { class: 'detail-output', tabindex: '0', 'aria-label': 'Recent output' });
    const outputNote = el('p', { class: 'detail-none' });
    const outputBox = el('section', { class: 'detail-section', 'aria-labelledby': 'detail-output-title' },
      el('h2', { id: 'detail-output-title' }, 'Recent output'), output, outputNote);
    const detailBox = el('div', { class: 'detail-rest' });
    const body = el('div', { class: 'detail-body' }, headline, signalBox, outputBox, detailBox);
    container.append(
      el('p', { class: 'detail-back' }, el('a', { href: '#/overview' }, '← Overview')),
      el('div', { class: 'detail-head' }, el('h1', { class: 'view-title' }, name), el('div', { class: 'detail-actions' }, pause, refresh)),
      status, body);

    let closed = false;
    let firstRead = true;
    let active = true;
    let showAll = false;
    let last = null;

    const failed = (detail) => {
      clear(headline);
      clear(detailBox);
      signalBox.hidden = true;
      outputBox.hidden = true;
      headline.appendChild(emptyState({
        title: detail.status === 404 ? 'No such session' : 'The session is not available',
        text: detail.failure,
        hint: `nogg api session ${name}`,
      }));
    };

    const paintOutput = (result) => {
      outputBox.hidden = false;
      if (result.failure) {
        outputNote.textContent = `The output could not be read: ${result.failure}`;
        return;
      }
      const wasAtBottom = atBottom(output);
      const scrollTop = output.scrollTop;
      output.textContent = outputBlock(result.data);
      output.scrollTop = nextScrollTop({ first: firstRead, wasAtBottom, scrollTop, scrollHeight: output.scrollHeight, clientHeight: output.clientHeight });
      outputNote.textContent = result.data?.truncated ? 'Earlier output is not shown.' : '';
      firstRead = false;
    };

    const paintDetail = (detail) => {
      const nowMs = Date.now();
      const session = detail.data.session;
      const badge = harnessBadge(session.harness);
      active = isActive(session);
      clear(headline);
      headline.append(el('p', { class: 'detail-lead' },
        el('span', { class: `badge badge-${badge.key}` }, badge.label), ' ',
        el('span', { class: `status-${knownStatus(session.status)}` }, statusText(session))));
      signalBox.hidden = false;
      const signalBody = signalBox.querySelector('.detail-signal-body');
      clear(signalBody);
      signalBody.appendChild(signalBlock(signalSummary(detail.data, nowMs), nowMs));
      clear(detailBox);
      detailBox.append(
        el('section', { class: 'detail-section', 'aria-labelledby': 'detail-history-title' },
          el('h2', { id: 'detail-history-title' }, 'Lifecycle'),
          historyList(detail.data.history, nowMs, showAll, () => {
            showAll = true;
            if (last) paintDetail(last);
          })),
        el('section', { class: 'detail-section', 'aria-labelledby': 'detail-fields-title' },
          el('h2', { id: 'detail-fields-title' }, 'Fields'), fieldsList(session, nowMs)));
    };

    const note = () => {
      const at = new Date().toLocaleTimeString();
      if (refresher.isPaused()) return `Read at ${at}. Paused: press Refresh to read again.`;
      if (!active) return `Read at ${at}. The session has ended: press Refresh to read again.`;
      return `Read at ${at}. Reads again every ${REFRESH_MS / 1000} s while the session runs.`;
    };

    const read = async () => {
      if (closed) return;
      refresh.disabled = true;
      status.textContent = 'Reading…';
      try {
        const [detail, text] = await Promise.all([
          fetchJson(`/api/v1/sessions/${encodeURIComponent(name)}`),
          fetchJson(`/api/v1/sessions/${encodeURIComponent(name)}/output`),
        ]);
        if (closed) return;
        if (detail.failure) {
          active = false;
          failed(detail);
        } else {
          last = detail;
          paintDetail(detail);
          paintOutput(text);
        }
        status.textContent = note();
      } catch {
        if (!closed) status.textContent = 'The Console did not answer. Press Refresh to try again.';
      } finally {
        refresh.disabled = false;
      }
    };

    const refresher = createRefresher({
      read, isActive: () => active, isVisible: () => document.visibilityState !== 'hidden',
    });
    refresh.addEventListener('click', () => refresher.refresh());
    pause.addEventListener('click', () => {
      if (refresher.isPaused()) refresher.resume();
      else refresher.pause();
      pause.textContent = refresher.isPaused() ? 'Resume' : 'Pause';
      if (!closed && last) status.textContent = note();
      if (!refresher.isPaused()) refresher.tick();
    });
    const onVisible = () => {
      if (document.visibilityState !== 'hidden') refresher.tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    leaveView = () => {
      closed = true;
      refresher.stop();
      document.removeEventListener('visibilitychange', onVisible);
    };
    refresher.refresh();
  },
  leave() {
    leaveView?.();
    leaveView = null;
  },
});
