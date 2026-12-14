// A session's detail view at #/session/<name>: the state and its note first, the latest signal, the
// recent output in a pane that scrolls on its own, then the fields and the compact lifecycle,
// from /api/v1/sessions/<name> and /output. While the session runs and the page is visible the
// view reads again every 10 s (one read at a time). "Pause live updates" stops only that display
// refresh and says the worker continues; resuming reads the current evidence and sends nothing to the
// worker. Refresh is secondary and reads once, now; reading stops by itself once the session has
// ended. The signal is labelled historical when it predates the current state. The only write is
// the bounded, separately confirmed intervention panel; every string still enters as text (dom.js).
import { registerView } from '../router.js';
import { el, clear } from '../dom.js';
import { browserDeps, runAction } from '../actions.js';
import { plannerClient } from '../planner-client.js';
import { createInterventionPanel } from '../session-intervention.js';
import {
  button, card, chip, errorState, freshness as freshnessNode, notice, pageHeading, setBusy, statusRow, time, toolbar,
} from '../components.js';
import { activityLine, displayControl, signalHeading } from '../activity-model.js';
import {
  REFRESH_MS, atBottom, collapseLifecycle, createRefresher, describeTime, harnessBadge, isActive, modelText,
  nextScrollTop, signalSummary, stateColour, stateText, statusText, workId,
} from '../format.js';
import { DEFAULT_LOCALE, message, relativeAgeText, statusMessage } from '../messages.js';

/** The label and value of every field the detail lists, in order; absent values are skipped.
 * A time field also carries its full value as `iso`, for the `datetime` and `title` of its element. */
export function detailFields(session, nowMs, timeZone) {
  const when = (iso) => {
    const time = iso ? describeTime(iso, nowMs, timeZone) : null;
    if (!iso) return {};
    if (!time) return { value: iso };
    const age = time.age ? relativeAgeText(time.age, DEFAULT_LOCALE) : '';
    return { value: age ? `${time.text} (${age})` : time.text, iso: time.full };
  };
  return [
    [message('field.state'), { value: statusText(session, { nowMs, locale: DEFAULT_LOCALE }) }],
    [message('field.role'), { value: session.role }], [message('field.group'), { value: session.group }],
    [message('field.parent'), { value: session.parent }], [message('field.work'), { value: workId(session) }],
    [message('field.backend'), { value: session.backend }], [message('field.model'), { value: modelText(session) }],
    [message('field.profile'), { value: session.profile_label }], [message('field.lifecycle'), { value: session.lifecycle_state ? statusMessage(session.lifecycle_state) : null }],
    [message('field.started'), when(session.started_at)], [message('field.ended'), when(session.ended_at)],
    [message('field.exitReason'), { value: session.exit_reason }], [message('field.directory'), { value: session.working_directory }],
  ].filter(([, field]) => field.value !== null && field.value !== undefined && field.value !== '')
    .map(([label, field]) => ({ label, value: String(field.value), ...(field.iso ? { iso: field.iso } : {}) }));
}

/** The output as one block of text; an empty output says so in words, not as a blank. */
export function outputBlock(output) {
  const lines = Array.isArray(output?.lines) ? output.lines : [];
  return lines.length ? lines.join('\n') : message('session.noOutput');
}

/** A readable purpose for the compact heading; the full session name remains available as its title. */
export function sessionPurpose(session) {
  return session?.task || session?.bead_id || session?.bead || session?.role || message('session.title');
}

async function fetchJson(path) {
  const response = await fetch(path, { headers: { Accept: 'application/json' } });
  if (response.status === 401) return { failure: message('session.loginEnded') };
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
  for (const { label, value, iso } of detailFields(session, nowMs)) {
    list.append(el('dt', null, label), el('dd', null, iso ? time(iso, { nowMs, text: value }) : value));
  }
  return card(null, list);
}

function historyList(history, nowMs, showAll, onShowAll) {
  const { lines, hidden } = collapseLifecycle(history, { showAll });
  if (lines.length === 0) return el('p', { class: 'detail-none' }, message('session.noChanges'));
  const items = lines.map((line) => el('li', null,
    chip({ kind: 'neutral', text: line.state }),
    line.count > 1 ? el('span', { class: 'history-count' }, ` ×${line.count}`) : null, ' ',
    time(line.first, { nowMs, text: describeTime(line.first, nowMs)?.text }),
    line.count > 1 ? [' – ', time(line.last, { nowMs, text: describeTime(line.last, nowMs)?.text })] : null));
  return el('div', null,
    hidden > 0 ? el('p', { class: 'detail-none' }, message('session.earlierLine', { count: hidden, lines: message(hidden === 1 ? 'session.line' : 'session.lines') }), ' ',
      button({ label: message('session.showAll'), variant: 'quiet', on: { click: onShowAll } })) : null,
    // A fixed-height pane that scrolls on its own, so a long lifecycle never grows the page; it
    // opens on the newest line (the caller scrolls it to its end after it is in the page).
    el('div', { class: 'detail-history-pane', tabindex: '0', role: 'region', 'aria-label': message('session.historyLabel') },
      el('ol', { class: 'detail-history' }, items)));
}

function signalBlock(summary, nowMs) {
  if (!summary) return el('p', { class: 'detail-none' }, message('session.noSignal'));
  return el('div', { class: 'detail-signal' },
    el('p', null, el('strong', null, statusMessage(summary.event)), ' ',
      summary.time ? time(summary.raw, { nowMs }) : summary.raw,
      summary.before ? el('span', { class: 'signal-before' }, message('session.signalBefore')) : null),
    summary.excerpt ? el('p', { class: 'signal-excerpt' }, summary.excerpt) : null);
}

let leaveView = null;

registerView('session', {
  title: message('session.title'),
  render(container, params) {
    const name = params.name;
    const refresh = button({ label: message('session.refresh'), variant: 'secondary', 'aria-describedby': 'session-display-note' });
    const pause = button({ label: message('session.pause'), variant: 'quiet', 'aria-describedby': 'session-display-note' });
    const displayNote = el('p', { id: 'session-display-note', class: 'ds-hint display-note' });
    const displayHelp = el('details', { class: 'session-display-help' }, el('summary', null, message('session.about')), displayNote);
    const status = el('div', { class: 'detail-status' }, statusRow([message('session.loading')]));
    const headline = el('div', { class: 'detail-headline' });
    const signalTitle = el('h2', { id: 'detail-signal-title', class: 'ds-notice-title' }, message('session.latestSignal'));
    const signalBody = el('div', { class: 'detail-signal-body' });
    const signalBox = notice({ kind: 'info', role: null, class: 'detail-section', 'aria-labelledby': 'detail-signal-title' }, signalTitle, signalBody);
    const output = el('pre', { class: 'detail-output', tabindex: '0', 'aria-label': message('session.outputLabel') });
    const outputNote = el('p', { class: 'detail-none' });
    const outputBox = el('section', { class: 'detail-section', 'aria-labelledby': 'detail-output-title' },
      el('h2', { id: 'detail-output-title' }, message('session.outputHeading')), output, outputNote);
    const detailBox = el('div', { class: 'detail-rest' });
    const planner = plannerClient((url, init) => window.fetch(url, init));
    const intervention = createInterventionPanel({ name,
      run: (request) => runAction(request, browserDeps()),
      randomUUID: () => globalThis.crypto.randomUUID(),
      reload: () => read(),
      createDraft: (title, requestId) => planner.create(title, requestId),
      confirmScope: ({ bead, task, title }) => window.confirm(
        `Create a new private Planner draft?\n\nBead: ${bead}\nTask: ${task}\n\nOnly these IDs will be added to the draft title: ${title}. No worker text will be copied.`),
      navigate: (id) => { window.location.hash = `#/planner/${encodeURIComponent(id)}`; },
    });
    const pageTitle = pageHeading(message('session.title'));
    pageTitle.setAttribute('class', 'ds-page-heading session-page-heading');
    const body = el('div', { class: 'detail-body' }, headline, signalBox, outputBox, intervention.node, detailBox);
    container.append(
      el('p', { class: 'detail-back' }, el('a', { href: '#/agents' }, message('session.agents'))),
      pageTitle,
      toolbar(message('session.display'), pause, refresh),
      displayHelp, status, body);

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
      headline.appendChild(errorState({
        title: detail.status === 404 ? message('session.noSuch') : message('session.unavailable'),
        text: detail.failure,
        hint: `nogg api session ${name}`,
      }));
    };

    const paintOutput = (result) => {
      outputBox.hidden = false;
      if (result.failure) {
        outputNote.textContent = message('session.outputError', { error: result.failure });
        return;
      }
      const wasAtBottom = atBottom(output);
      const scrollTop = output.scrollTop;
      output.textContent = outputBlock(result.data);
      output.scrollTop = nextScrollTop({ first: firstRead, wasAtBottom, scrollTop, scrollHeight: output.scrollHeight, clientHeight: output.clientHeight });
      outputNote.textContent = result.data?.truncated ? message('session.earlierOutput') : '';
      firstRead = false;
    };

    const paintDetail = (detail) => {
      const nowMs = Date.now();
      const session = detail.data.session;
      pageTitle.textContent = sessionPurpose(session);
      pageTitle.setAttribute('title', name);
      const badge = harnessBadge(session.harness);
      active = isActive(session);
      // The age of the signal belongs to the note only while that signal decides the status.
      const latestSignal = detail.data.signal_is_current ? detail.data.latest_signal : null;
      const signalAt = latestSignal?.timestamp ?? null;
      clear(headline);
      const activity = activityLine(session, DEFAULT_LOCALE);
      headline.append(el('p', { class: 'detail-lead' },
        chip({ kind: 'agent', value: badge.key, text: badge.label }), ' ',
        chip({ kind: 'live', value: activity.current ? 'live' : 'ended', text: activity.current ? message('status.running') : message('status.ended') }), ' ',
        chip({ kind: 'status', value: stateColour(session), text: stateText(session, { nowMs, signalAt, locale: DEFAULT_LOCALE }) })));
      signalBox.hidden = false;
      const summary = signalSummary(detail.data, nowMs);
      const signal = signalHeading(summary, DEFAULT_LOCALE);
      signalTitle.textContent = signal.title;
      clear(signalBody);
      signalBody.append(signalBlock(summary, nowMs), el('p', { class: 'ds-hint' }, signal.note));
      clear(detailBox);
      const conversation = session.role === 'orchestrator' && ['claude', 'codex'].includes(session.harness)
        ? el('p', { class: 'detail-chat-link' }, el('a', { href: '#/chat/' + encodeURIComponent(name) }, message('session.readConversation')))
        : null;
      if (conversation) detailBox.appendChild(conversation);
      detailBox.append(
        el('section', { class: 'detail-section', 'aria-labelledby': 'detail-history-title' },
          el('h2', { id: 'detail-history-title' }, message('session.lifecycle')),
          historyList(detail.data.history, nowMs, showAll, () => {
            showAll = true;
            if (last) paintDetail(last);
          })),
        el('section', { class: 'detail-section', 'aria-labelledby': 'detail-fields-title' },
          el('h2', { id: 'detail-fields-title' }, message('session.fields')), fieldsList(session, nowMs)));
      const pane = detailBox.querySelector('.detail-history-pane');
      if (pane) pane.scrollTop = pane.scrollHeight;
    };

    const paintDisplay = () => {
      const control = displayControl({ paused: refresher.isPaused(), active });
      pause.textContent = refresher.isPaused() ? message('session.resume') : message('session.pause');
      if (control.disabled) pause.setAttribute('disabled', '');
      else pause.removeAttribute('disabled');
      displayNote.textContent = `${refresher.isPaused() ? message('session.resumeNote') : active ? message('session.pauseNote') : message('session.endedNote')} ${message('session.refreshNote')}`;
    };

    const setStatus = (items, stale = false) => {
      clear(status);
      status.appendChild(statusRow(items, { stale }));
    };

    const note = () => {
      paintDisplay();
      const mode = refresher.isPaused() ? message('session.paused')
        : !active ? message('session.ended')
          : message('session.readsAgain', { seconds: REFRESH_MS / 1000 });
      return [freshnessNode(last?.at ?? new Date().toISOString(), { locale: DEFAULT_LOCALE }), mode];
    };

    const read = async () => {
      if (closed) return;
      setBusy(refresh, true, message('session.refreshing'));
      setStatus(['Reading…']);
      try {
        const [detail, text, controls] = await Promise.all([
          fetchJson(`/api/v1/sessions/${encodeURIComponent(name)}`),
          fetchJson(`/api/v1/sessions/${encodeURIComponent(name)}/output`),
          fetchJson(`/api/v1/sessions/${encodeURIComponent(name)}/intervention`),
        ]);
        if (closed) return;
        if (detail.failure) {
          active = false;
          failed(detail);
        } else {
          last = detail;
          paintDetail(detail);
          paintOutput(text);
          intervention.update(controls.data ?? { reason: controls.failure === 'the session detail is not available' ? 'unknown_session' : 'unknown_ownership' });
        }
        setStatus(note());
      } catch {
      if (!closed) setStatus([message('session.offline')], true);
      } finally {
        setBusy(refresh, false);
      }
    };

    const refresher = createRefresher({
      read, isActive: () => active, isVisible: () => document.visibilityState !== 'hidden',
    });
    refresh.addEventListener('click', () => refresher.refresh());
    pause.addEventListener('click', () => {
      if (refresher.isPaused()) refresher.resume();
      else refresher.pause();
      if (!closed) setStatus(last ? note() : [message('session.waiting')]);
      paintDisplay();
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
    paintDisplay();
    refresher.refresh();
  },
  leave() {
    leaveView?.();
    leaveView = null;
  },
});
