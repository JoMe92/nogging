// TASK-CCU-006: the Reply flow sits in a sticky chat dock at the bottom edge of the view, above the
// safe area and the phone bar; with the keyboard open (the shell's `interactive-widget=resizes-content`
// viewport and its data-keyboard state) the dock sits on the keyboard. It changes placement only;
// every send check stays as it was.
// A read-only view over the selected recorded Claude, Codex or exactly matched Pi session transcript
// (Orchestrator, Planning, Lead or specialist). Below it, the
// separate Reply flow (chat-reply.js) sends one confirmed message from an enrolled, logged-in device; no other
// session page has a composer.
import { parseRoute, registerView } from '../router.js';
import { clear, el } from '../dom.js';
import { errorState } from '../components.js';
import { agentName, createWorkingLine, findSession, createChatPanel, openQuestion, questionLine, replyAllowed } from '../chat.js';
import { openingReadCursor, writeChatCursor } from '../chat-read-state.js';
import { message } from '../messages.js';
import { plannerClient } from '../planner-client.js';
import { createChatImageView } from '../chat-image-view.js';
import { leavePrefill, prefillFor } from '../chat-prefill.js';
import { captureButton, openQuickCapture } from '../quick-capture.js';
import { createReplyFlow, inactiveComposer, noReplyLine } from '../chat-reply.js';

/** TASK-HS3-007: the reason an inactive composer names for a failed first read, by state. */
const FAILED_REASON = Object.freeze({ none: 'chat.noneTitle', offline: 'chat.offlineTitle', unavailable: 'chat.unavailable' });
import { blobBase64, browserImageTools } from '../chat-image-prepare.js';
import { browserMedia } from '../chat-voice.js';
import { holdReload } from '../build-refresh.js';
import { createChatSwitcher, roleLabel, switcherSessions } from '../chat-switcher.js';
import { renderLanding } from '../chat-landing.js';
import { renderStartingConversation } from '../chat-start-view.js';
import { chatUnread } from '../chat-unread.js';
import { followVisualViewport } from '../chat-viewport.js';
import { agentStrip, createAgentSheet } from '../agent-sheet.js';
import { chatDeskPanel } from '../chat-desk-panel.js';
import { createLiveClient } from '../live.js';
import { attentionFeed } from '../attention-feed.js';
import { createQuestionSlots } from '../question-card.js';
import { readQuestion } from '../worker-answer.js';
import { browserDeps, runAction } from '../actions.js';
import { createModelMenu } from '../orchestrator-model.js';
import { stopSessionButton } from '../chat-session-stop.js';
import { STARTING_CODES, chatAccessState, chatRetryable, chatStartingLine, chatStateNotice, needsHttps, rememberChatReturn, sessionStarting } from '../chat-access.js';

// TASK-AJV-001: the retry and read-pace rules live in chat-pace.js; re-exported for the tests.
import { POLL_MS, QUIET_AFTER_MS, QUIET_POLL_MS, chatRetryTimer, createReadPace, createRetryLoop, retryDelay } from '../chat-pace.js';
export { retryDelay, chatRetryTimer };
import { withReadTimeout } from '../ticket-read.js';
// TASK-AJY-001: the pinned cards and the not-running fallback rules live in chat-pinned.js; re-exported.
import { pinnedCards, notRunning, askReference } from '../chat-pinned.js';
import { chatEventsPath, chatHistoryPath, chatMessagePath, chatReadPath } from '../chat-routes.js';
export { pinnedCards, notRunning, askReference } from '../chat-pinned.js';
const PHONE = '(max-width: 767px)';
let leaveChat = null;
let releaseReload = null;
// TASK-CPY-003: the last Console page this tab showed before Chat; Back returns there, else to
// "Wartet auf dich", never to the chat landing (which would open the orchestrator again).
let previousPage = null;

/** Note the page a route change leaves: a Console page other than Chat or login is kept; null forgets it. */
export function rememberConsolePage(hash) {
  if (hash === null) { previousPage = null; return null; }
  const view = parseRoute(typeof hash === 'string' ? hash : '').view;
  if (!['chat', 'login', 'not-found'].includes(view)) previousPage = hash;
  return previousPage;
}

/** Where the header's back control leads. */
export function chatBackHref() {
  return previousPage ?? '#/cockpit';
}

globalThis.addEventListener?.('hashchange', (event) => {
  try { rememberConsolePage(new URL(event.oldURL).hash || '#/'); } catch { /* no old address: nothing to keep */ }
});

/**
 * Below 768 px a shown conversation is full screen: the shell carries a mark (CSS hides its header,
 * bottom bar and padding) and the view follows the visual viewport. Returns the function that clears it.
 */
function fullScreen(container, view) {
  const shell = container.closest?.('.app-shell') ?? globalThis.document?.querySelector?.('.app-shell') ?? null;
  const query = globalThis.window?.matchMedia?.(PHONE) ?? null;
  let stopViewport = null;
  const apply = () => {
    const phone = Boolean(query?.matches);
    if (phone && !stopViewport) {
      shell?.setAttribute('data-chat-full', '');
      stopViewport = followVisualViewport(view, globalThis.window);
    } else if (!phone && stopViewport) {
      shell?.removeAttribute('data-chat-full');
      stopViewport();
      stopViewport = null;
    }
  };
  apply();
  query?.addEventListener?.('change', apply);
  return () => {
    query?.removeEventListener?.('change', apply);
    shell?.removeAttribute('data-chat-full');
    stopViewport?.();
    stopViewport = null;
  };
}

/**
 * One chat read. TASK-HS6-005: it ends after 25 s (Decision 5) and then throws, which every
 * caller treats as an offline read, so its `reading` lock clears and retry/backoff carry on.
 */
export async function getJson(path, { timeoutMs, timers } = {}) {
  const { response, body } = await withReadTimeout(async (signal) => {
    const answer = await fetch(path, { headers: { Accept: 'application/json' }, signal });
    let parsed = null;
    try { parsed = await answer.json(); } catch { /* a bad source answer becomes a readable error */ }
    return { response: answer, body: parsed };
  }, { timeoutMs, timers });
  if (!response.ok || !body?.data) {
    const retryAfter = Number(response.headers?.get?.('Retry-After'));
    return { status: response.status, code: body?.error?.code, retryAfter: Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter : 1,
      error: body?.error?.message ?? 'the Console answered ' + response.status };
  }
  return { data: body.data };
}

/** An ended login: keep the selected Chat route for after login, then open the login page. */
function toLogin() {
  try {
    rememberChatReturn(globalThis.window?.sessionStorage, globalThis.window?.location?.hash);
    globalThis.window.location.hash = '#/login';
  } catch { /* the notice below still links to login */ }
}

/** A notice that a non-loopback plain-HTTP page cannot carry phone access; loopback stays as is. */
function transportNotice() {
  return needsHttps(globalThis.window?.location) ? chatStateNotice('https-required') : null;
}

/**
 * TASK-HS4-004 (console-chat-hub-stage-4 Decision 3): a dot and the number of other conversations
 * with unread agent messages on the title button, from the shared unread feed; the open conversation
 * never counts itself and at zero nothing shows. The count is part of the button's accessible name.
 */
export function attachOthersUnread(button, unread, name) {
  const count = el('span', { class: 'chat-title-others-count' });
  const mark = el('span', { class: 'chat-title-others', 'aria-hidden': 'true', hidden: '' },
    el('span', { class: 'chat-title-others-dot' }), count);
  button.appendChild(mark);
  let base = button.getAttribute('aria-label') ?? '';
  let others = 0;
  const paint = () => {
    if (others > 0) mark.removeAttribute('hidden'); else mark.setAttribute('hidden', '');
    count.textContent = others > 0 ? String(others) : '';
    button.setAttribute('aria-label', others > 0 ? base + message('chat.othersUnread', { count: others }) : base);
  };
  const stop = unread?.subscribe?.(() => { others = Math.max(0, unread.countOthers?.(name) ?? 0); paint(); }) ?? (() => {});
  return { setLabel(label) { base = label; paint(); }, count: () => others, stop: () => stop() };
}

/** The owner's drafts for the switcher, or null on a device that is not enrolled. */
async function ownerDrafts() {
  const api = plannerClient((url, init) => globalThis.fetch(url, init));
  const me = await api.owner();
  if (!(me?.ok && me.body?.enrolled === true)) return null;
  const list = await api.list();
  return list?.ok && Array.isArray(list.body?.drafts) ? list.body.drafts : [];
}

/** One conversation: its header, transcript panel, reply dock and polling. */
function renderConversation(container, name) {
    const status = el('p', { class: 'chat-status', role: 'status' }, message('chat.loading'));
    const body = el('div', { class: 'chat-body' });
    const notices = el('div', { class: 'chat-notices' });
    const questions = el('div', { class: 'chat-questions' });
    // The selector reads only the session list; choosing changes the route, and the route's own
    // render does the existing bounded transcript read with that conversation's own unread cursor.
    // One session-list read serves the selector and the agent strip (TASK-CFT-002).
    let sessionsRead = null;
    const fetchSessions = () => fetch('/api/v1/sessions', { headers: { Accept: 'application/json' } })
      .then(async (response) => (response.ok ? (await response.json())?.data ?? null : null));
    const readSessions = () => {
      sessionsRead ??= fetchSessions();
      return sessionsRead;
    };
    // TASK-CFT-003: the title opens the switcher sheet; the owner's drafts are read when it first opens.
    const switcher = createChatSwitcher({ current: name,
      unread: chatUnread,
      sessions: switcherSessions(readSessions, fetchSessions),
      drafts: () => ownerDrafts(),
      onNew: (from) => openQuickCapture(from),
      navigate: (hash) => { if (!closed) window.location.hash = hash; } });
    // TASK-CPY-003: one header row on every width: back, the agent's name and one status dot whose
    // state is its accessible name. The selector, Zum Anfang (panel.jumps, once a transcript loads),
    // the session details and what is running now are in the one overflow menu. The full status
    // sentence stays in the live region (`status`), announced but not shown.
    const detailsLink = el('a', { class: 'chat-details-link', href: '#/session/' + encodeURIComponent(name) }, message('chat.back'));
    const jumpSlot = el('div', { class: 'chat-jump-slot' });
    // TASK-CIM-005: "Sitzung beenden", only for a Console-started Planner session (chat-session-stop.js).
    const stopSlot = el('div', { class: 'chat-stop-slot' });
    const back = el('a', { class: 'chat-back', href: chatBackHref(), 'aria-label': message('chat.backLabel'), title: message('chat.backLabel') }, '←');
    const agentLabel = el('span', { class: 'chat-agent-name' }, name);
    const titleButton = el('button', { type: 'button', class: 'chat-title', 'aria-haspopup': 'dialog',
      'aria-label': message('chat.switcher.open', { label: name }) }, agentLabel);
    const othersMark = attachOthersUnread(titleButton, chatUnread, name);
    titleButton.addEventListener('click', () => { more.open = false; void switcher.show(titleButton); });
    const dot = el('span', { class: 'chat-state-dot', role: 'img', 'aria-label': message('chat.stateLabel', { state: message('chat.state.loading') }) });
    const state = el('span', { class: 'chat-state', 'data-state': 'loading' }, dot);
    // TASK-CIM-004: the orchestrator conversation's model entry and its choice sheet; hidden elsewhere.
    const modelMenu = createModelMenu({ fetch: (url, init) => globalThis.fetch(url, init),
      randomUUID: () => globalThis.crypto.randomUUID() });
    const more = el('details', { class: 'chat-more' },
      el('summary', { class: 'chat-more-toggle', 'aria-label': message('chat.more'), title: message('chat.more') }, '⋯'),
      el('div', { class: 'chat-more-menu' }, jumpSlot, detailsLink, modelMenu.node, stopSlot));
    more.addEventListener?.('toggle', () => { if (more.open) void modelMenu.refresh(); });
    // Choosing an entry closes the menu again.
    more.addEventListener?.('click', (event) => { if (event?.target?.closest?.('.chat-more-menu a, .chat-more-menu button')) more.open = false; });
    // TASK-CST-003: the phone hides the shell header here, so the chat header has the "+" as well.
    const capture = captureButton('chat-capture');
    capture.addEventListener('click', () => { more.open = false; openQuickCapture(capture); });
    const header = el('header', { class: 'chat-header' }, back, el('h1', { class: 'chat-heading' }, titleButton), state, capture, more, status);
    /** The agent's name: its role and runtime once the session list or the read names them. */
    const nameAgent = (identity) => {
      const choice = switcher.choices.find((item) => item.name === name);
      // A recorded identity without a role is an orchestrator conversation, as in replyAllowed().
      const role = choice?.role ?? identity?.role ?? (identity ? 'orchestrator' : undefined);
      const agent = choice?.agent ?? identity?.agent;
      if (role || agent) {
        agentLabel.textContent = message('chat.agentLabel', { role: roleLabel(role), agent: agentName(agent) });
        othersMark.setLabel(message('chat.switcher.open', { label: agentLabel.textContent }));
      }
      if (role) modelMenu.update(role === 'orchestrator');
    };
    /** TASK-CFT-003: the composer's target, "an <Rolle> · <Titel>", from the heading's identity and the session record. */
    const targetRole = () => switcher.choices.find((item) => item.name === name)?.role ?? identity?.role ?? (identity ? 'orchestrator' : undefined);
    const targetText = () => {
      const record = sessionSeen ?? {};
      const title = [record.bead_id, record.planning_id].find((value) => typeof value === 'string' && value) ?? name;
      return message('reply.targetLabel', { role: roleLabel(targetRole()), title });
    };
    switcher.ready?.then(() => { if (!closed) nameAgent(null); });
    // TASK-CFT-002 (Decision 4): the agent strip sits directly above the composer and opens the agent
    // sheet; links only. CSS hides it while the shell reports the keyboard open.
    const sheet = createAgentSheet();
    const strip = agentStrip({ sheet });
    // TASK-CFT-006 (Decision 8): from 1024 px a right panel of Wartet and agent rows, links only;
    // the shared attention feed and this view's one sessions read feed it. CSS draws it only there.
    const desk = chatDeskPanel({ attention: attentionFeed });
    const view = el('div', { class: 'chat-view' }, header, ...[transportNotice()].filter(Boolean), notices, questions, body, desk.node, sheet.node, switcher.node, modelMenu.sheet);
    container.append(view);
    const stopFullScreen = fullScreen(container, view);
    let closed = false;
    let timer = null;
    let onVisibilityChange = null;
    let panel = null;
    // TASK-CAI-002: the PO's own sent images, shown again as thumbnails on the device that sent them.
    const images = createChatImageView({ fetch: (url, init) => globalThis.fetch(url, init),
      enrolled: async () => (await plannerClient((url, init) => globalThis.fetch(url, init)).owner())?.body?.enrolled === true,
      createObjectURL: (blob) => URL.createObjectURL(blob), revokeObjectURL: (url) => URL.revokeObjectURL(url) });
    let imageWatch = null;
    let identity = null;
    let reading = false;
    // TASK-CX4-004: the newest known session record (from the view's session reads or the live
    // stream); the working line only takes it when the conversation itself refreshes.
    const working = createWorkingLine();
    let sessionSeen = null;
    let stopShown = null;
    let renameTarget = () => {};
    const noteSession = (data) => {
      if (!data) return;
      sessionSeen = findSession(data, name);
      const stopKey = JSON.stringify([sessionSeen?.role, sessionSeen?.planning_id, sessionSeen?.state, sessionSeen?.started_at]);
      if (stopKey === stopShown) return;
      stopShown = stopKey;
      clear(stopSlot);
      const stop = closed ? null : stopSessionButton({ name, row: sessionSeen,
        run: (request) => runAction(request, browserDeps()),
        onOutcome: (text) => { if (!closed) show(el('p', { class: 'chat-stop-outcome', role: 'status' }, text)); } });
      if (stop) stopSlot.appendChild(stop);
    };
    const showWorking = () => {
      if (closed) return;
      const choice = switcher.choices.find((item) => item.name === name);
      working.update(sessionSeen, agentName(choice?.agent ?? identity?.agent ?? sessionSeen?.agent),
        { questionOpen: openQuestion(panel?.messages) });
    };
    const live = typeof globalThis.EventSource === 'function'
      ? createLiveClient({ onUpdate: (update) => { if (!closed && update.answer) noteSession(update.answer.data); } })
      : null;
    /** The dot shows the state and names it; the full sentence goes to the live region. */
    const mark = (word) => {
      state.setAttribute('data-state', word);
      dot.setAttribute('aria-label', message('chat.stateLabel', { state: message('chat.state.' + word) }));
    };
    const say = (text, word) => {
      status.textContent = text;
      if (word) mark(word);
    };
    /** TASK-CX3-003: the open-question line follows each read. Only while the newest question is
     * unanswered is the session list read again, to see whether the session waits for input. */
    let asking = false;
    // While the Lead's question card is pinned it stands in place of the question line.
    let carded = false;
    const pinned = pinnedCards(name, {
      slots: createQuestionSlots({ idPrefix: 'pinned',
        read: (session) => readQuestion(session, (url, init) => globalThis.fetch(url, init)),
        run: (request) => runAction(request, browserDeps()),
        randomUUID: () => globalThis.crypto.randomUUID() }),
      onQuestion: (on) => { carded = on; if (on) clear(questions); else void refreshQuestion(); },
    });
    const refreshQuestion = async () => {
      if (closed || !panel || carded || !openQuestion(panel.messages)) { clear(questions); return; }
      if (asking) return;
      asking = true;
      try {
        const response = await fetch('/api/v1/sessions', { headers: { Accept: 'application/json' } });
        const data = response.ok ? (await response.json())?.data : null;
        if (closed || !panel || carded) return;
        noteSession(data);
        const session = findSession(data, name);
        clear(questions);
        const line = questionLine(panel.messages, session);
        if (line) questions.appendChild(line);
      } catch { /* without the read the line is left as it was */ } finally { asking = false; }
    };
    /** One current notice; a later read replaces or clears it. */
    const show = (node) => { clear(notices); if (node) notices.appendChild(node); };
    const stopPolling = () => { if (timer !== null) clearInterval(timer); timer = null; };
    // TASK-CERCHAT-001: one pending automatic retry at a time, with capped backoff; a success
    // resets it, leaving or a login refusal cancels it. Only transient states are retried.
    const retry = createRetryLoop({ isClosed: () => closed });
    const { settled, manual } = retry;
    const cancelRetry = retry.cancel;
    const scheduleRetry = retry.schedule;
    const failed = (result, onRetry) => {
      const access = chatAccessState(result);
      if (access === 'login') { settled(); stopPolling(); say(message('chat.loginNeeded'), 'login'); show(chatStateNotice('login')); toLogin(); return access; }
      mark('offline');
      const retryable = chatRetryable(access) && onRetry;
      show(chatStateNotice(access, { onRetry: retryable ? manual(onRetry) : undefined, compact: Boolean(panel),
        detail: access === 'unavailable' ? result.error : undefined }));
      if (retryable) scheduleRetry(onRetry); else settled();
      return access;
    };
    /** An unresolved history gap keeps its own line and is read back until it closes. */
    const recoverGap = async () => {
      if (closed || !panel) return;
      const done = await panel.recover().catch(() => false);
      if (closed) return;
      if (done) { settled(); show(null); return; }
      show(chatStateNotice('unavailable', { onRetry: manual(recoverGap), compact: true, detail: message('chat.recoveryIncomplete') }));
      scheduleRetry(recoverGap);
    };
    /** Cursor recovery: re-read the bounded snapshot; read state only moves once it arrives. */
    const recover = async () => {
      try {
        const snapshot = await getJson(chatReadPath(name));
        if (closed) return;
        if (snapshot.error) { failed(snapshot, recover); return; }
        panel.apply({ ...snapshot.data, reset: true });
        void refreshQuestion();
        settled();
        show(null);
        say(message('chat.connected'), 'connected');
      } catch { if (!closed) failed({ offline: true }, recover); }
    };

    const pace = createReadPace();
    /** An event that may bring a new message: read at once and return to the fast pace. */
    const wake = () => { pace.moved(); void poll(); };
    const tick = () => { if (pace.due()) void poll(); };
    const poll = async () => {
      if (closed || document.hidden || reading || !identity || !panel) return;
      reading = true;
      pace.read();
      const before = panel.requestCursor;
      try {
        const path = chatEventsPath(name, panel.requestCursor);
        const result = await getJson(path);
        if (closed) return;
        // TASK-AIG-001: a `busy` answer is repaired by the next tick, so it shows no notice.
        if (result.error && result.code === 'busy') return;
        if (result.error) {
          const state = failed(result, chatAccessState(result) === 'stale' ? recover : poll);
          if (state !== 'login') say(message('chat.refreshError', { error: result.error }), 'offline');
          return;
        }
        if (result.data.reset) {
          await recover();
        } else {
          // A gap answer records the missed range; it is read back page by page before the unread
          // cursor may pass it, and an incomplete recovery stays visible with its own Retry.
          panel.apply(result.data);
          void refreshQuestion();
          if ((result.data.messages?.length ?? 0) > 0 || panel.requestCursor !== before) pace.moved();
          if (result.data.gap && !(await panel.recover())) {
            if (closed) return;
            show(chatStateNotice('unavailable', { onRetry: manual(recoverGap), compact: true, detail: message('chat.recoveryIncomplete') }));
            scheduleRetry(recoverGap);
            say(message('chat.polling'), 'connected');
            return;
          }
          if (closed) return;
          // An unrelated successful poll never clears an unresolved gap's line or its retry.
          if (!panel.gaps.length) { settled(); show(null); }
          showWorking();
          say(message('chat.polling'), 'connected');
        }
      } catch {
        if (!closed) { say(message('chat.refreshOffline'), 'offline'); failed({ offline: true }, poll); }
      } finally { reading = false; }
    };

    // TASK-CPX-004: placeholder rows until the first read answers (shown after a short delay by CSS).
    const placeholder = el('div', { class: 'chat-placeholder', 'aria-hidden': 'true' },
      ...['is-agent', 'is-owner', 'is-agent'].map((kind) => el('div', { class: 'chat-placeholder-row ' + kind })));
    body.appendChild(placeholder);
    // TASK-CPY-001: the dock is drawn with the view, its field and icon inactive until the read names
    // an answerable conversation; the transcript and any error card go above it.
    const dock = el('div', { class: 'chat-dock' }, strip.node, inactiveComposer());
    body.appendChild(dock);
    const above = (node) => body.insertBefore(node, dock);
    const dropPlaceholder = () => { if (body.contains(placeholder)) body.removeChild(placeholder); };
    let errorCard = null;
    let starting = false;
    const dropCard = () => { if (errorCard && body.contains(errorCard)) body.removeChild(errorCard); errorCard = null; };
    // TASK-HS3-007: a failed first read keeps the composer inactive with the state's reason; a
    // Planner's or Lead's offers the orchestrator fallback, which only prefills.
    const readFailed = (access) => {
      if (closed || access === 'login') return;
      const reason = message(FAILED_REASON[access] ?? 'chat.unavailable');
      const own = targetRole() === 'orchestrator' || (!targetRole() && /^nogg-orchestrator-/.test(name));
      const onFallback = own ? null : () => {
        leavePrefill(askReference(targetRole(), sessionSeen, name));
        if (!closed) window.location.hash = '#/chat';
      };
      starting = false;
      clear(dock);
      dock.append(strip.node, inactiveComposer({ reason, onFallback }));
    };
    const load = async (busyRetry = true) => {
      try {
        const result = await getJson(chatReadPath(name));
        if (closed) return;
        // TASK-AIG-001: a first read answered `busy` reads once more after its Retry-After.
        if (result.error && result.code === 'busy' && busyRetry) {
          // TASK-AIP-005: it waits on the view's retry timer, so leaving the chat cancels it.
          retry.after(Math.min(result.retryAfter, 10) * 1000, () => void load(false));
          return;
        }
        if (result.error && STARTING_CODES.includes(result.code)) {
          // TASK-HS3-003: one session-list read (shared, so made once) decides the age; a young open
          // session shows "Sitzung startet …", keeps the composer inactive and reads again by itself.
          const listed = await readSessions().catch(() => null);
          if (closed) return;
          if (sessionStarting(result.code, findSession(listed, name))) {
            dropPlaceholder();
            dropCard();
            say(message('chat.starting'), 'loading');
            show(chatStartingLine());
            if (!starting) { clear(dock); dock.append(strip.node, inactiveComposer({ reason: message('chat.starting') })); }
            starting = true;
            scheduleRetry(() => void load());
            return;
          }
        }
        if (starting) { starting = false; clear(dock); dock.append(strip.node, inactiveComposer()); }
        if (result.error) {
          dropPlaceholder();
          say('');
          const access = failed(result, retryLoad);
          readFailed(access);
          if (access === 'unavailable') {
            dropCard();
            errorCard = errorState({ title: message('chat.unavailable'), text: result.error, hint: message('chat.hint') });
            above(errorCard);
          }
          return;
        }
        settled();
        starting = false;
        show(null);
        dropCard();
        dropPlaceholder();
        identity = result.data.identity;
        switcher.setIdentity(identity);
        nameAgent(identity);
        let storage = null;
        try { storage = window.localStorage; } catch { /* this Console may have storage disabled */ }
        const stored = openingReadCursor(storage, identity);
        panel = createChatPanel({ identity, readCursor: stored, canReply: replyAllowed(identity),
          isPhone: () => window.matchMedia('(max-width: 767px)').matches,
          onRead: (cursor) => writeChatCursor(storage, identity, cursor),
          loadPage: async (before) => {
            const page = await getJson(chatHistoryPath(name, before));
            if (page.error) throw new Error(page.error);
            return page.data;
          },
          // TASK-HS5-001: "Zur neuesten Nachricht" re-reads the bounded latest snapshot after deep paging.
          loadLatest: async () => {
            const latest = await getJson(chatReadPath(name));
            if (latest.error) throw new Error(latest.error);
            return latest.data;
          },
          loadMessage: async (cursor) => {
            const one = await getJson(chatMessagePath(name, cursor));
            if (one.error) throw new Error(one.error);
            return one.data;
          } });
        above(panel.node);
        above(working.node);
        above(pinned.node);
        showWorking();
        jumpSlot.appendChild(panel.jumps);
        panel.apply(result.data);
        void images.scan(panel.node);
        if (typeof globalThis.MutationObserver === 'function') {
          const watched = panel.node;
          imageWatch?.disconnect();
          imageWatch = new globalThis.MutationObserver(() => void images.scan(watched));
          imageWatch.observe(watched, { childList: true, subtree: true });
        }
        void refreshQuestion();
        // Unread messages below the snapshot (a stored cursor older than its window) are read back now.
        if (panel.gaps.length) void recoverGap();
        say(message(result.data.truncated ? 'chat.bounded' : 'chat.loaded'), 'connected');
        onVisibilityChange = () => { if (!document.hidden) { panel?.foreground(); wake(); } };
        document.addEventListener('visibilitychange', onVisibilityChange);
        timer = setInterval(tick, POLL_MS);
        timer.unref?.();
        // TASK-CFT-003: a Planner's or Lead's conversation whose session the sessions read shows ended
        // or absent sends nothing; a failed read leaves the server's refusal as the only check.
        // TASK-HS6-005: polling above and the composer below never wait for that read; the
        // composer is drawn from the identity the transcript gave, and an ended session read
        // later turns an idle composer inactive.
        let reply = null;
        const drawDock = (listed) => {
          clear(dock);
          dock.appendChild(strip.node);
          if (!replyAllowed(identity)) { dock.appendChild(noReplyLine()); return; }
          if (targetRole() !== 'orchestrator' && notRunning(listed, name)) {
            reply = null;
            dock.appendChild(inactiveComposer({ reason: message('reply.notRunning'), onFallback: () => {
              leavePrefill(askReference(targetRole(), sessionSeen, name));
              if (!closed) window.location.hash = '#/chat';
            } }));
            return;
          }
          const own = panel;
          // TASK-CIM-002, TASK-CAI-001: the orchestrator's and a running Planner's or Lead's composer
          // offer the attach control; an ended one never reaches here, any other role gets none.
          const tools = ['orchestrator', 'planning', 'lead'].includes(targetRole()) ? browserImageTools() : null;
          reply = createReplyFlow({ target: name, identity, targetLabel: targetText(), attach: Boolean(tools), deps: {
            images: tools ? { tools, base64: blobBase64, thumb: (blob) => URL.createObjectURL(blob), release: (url) => URL.revokeObjectURL(url) } : undefined,
            fetch: (url, init) => globalThis.fetch(url, init), confirm: (text) => globalThis.confirm(text),
            randomUUID: () => globalThis.crypto.randomUUID(), onSent: wake,
            // TASK-CST-002: only the orchestrator's composer takes the one-shot prefill, as text.
            prefill: prefillFor(identity, name),
            // TASK-COS-001: bound to this session's panel, so a late answer never reaches another one.
            onPending: (sent) => own.showPending(sent),
            onPendingSettle: (id, result, resend) => own.settleAttempt(id, result, resend),
            onPendingDrop: (id) => own.dropAttempt(id),
            media: browserMedia({ mediaDevices: globalThis.navigator?.mediaDevices,
              AudioContext: globalThis.AudioContext ?? globalThis.webkitAudioContext }),
          } });
          dock.appendChild(reply.node);
          renameTarget = () => reply.setTarget(targetText());
          // TASK-CERCHAT-002: a Console update waits for this composer's draft and send or dictation.
          releaseReload?.();
          releaseReload = holdReload(() => reply?.busy);
        };
        drawDock(null);
        if (targetRole() === 'orchestrator') noteSession(null);
        else {
          void readSessions().catch(() => null).then((listed) => {
            if (closed) return;
            noteSession(listed);
            if (notRunning(listed, name) && reply && !reply.busy) drawDock(listed);
          });
        }
      } catch {
        if (!closed) {
          dropPlaceholder();
          say('');
          readFailed(failed({ offline: true }, retryLoad));
        }
      }
    };
    /** Retry of a first read that failed: nothing was shown, so it starts over. */
    const retryLoad = () => { if (closed) return; show(null); dropCard(); above(placeholder); say(message('chat.loading'), 'loading'); void load(); };
    leaveChat?.();
    leaveChat = () => {
      closed = true;
      pinned.stop();
      desk.stop();
      switcher.stop?.();
      othersMark.stop();
      live?.stop();
      cancelRetry();
      if (timer !== null) clearInterval(timer);
      if (onVisibilityChange) document.removeEventListener('visibilitychange', onVisibilityChange);
      panel?.dispose();
      imageWatch?.disconnect();
      images.dispose();
      releaseReload?.();
      releaseReload = null;
      stopFullScreen();
    };
    void load();
    live?.start();
    // After the transcript read has started, so the conversation never waits for the strip.
    readSessions()
      .then((data) => { noteSession(data); renameTarget(); if (panel) showWorking(); if (!closed && data) { strip.update(data); desk.update(data); } })
      .catch(() => { /* without the read the strip says that none works */ });
}

registerView('chat', {
  title: message('chat.title'),
  render(container, params) {
    if (params.start) {
      // TASK-SNC-006: the starting conversation of this tab's pending start.
      leaveChat?.();
      leaveChat = renderStartingConversation(container, params.start, { backHref: chatBackHref() });
    } else if (params.name) renderConversation(container, params.name);
    else { const leave = renderLanding(container, { toLogin, notice: transportNotice() }); leaveChat?.(); leaveChat = leave; }
  },
  leave() {
    leaveChat?.();
    leaveChat = null;
  },
});

export { POLL_MS, QUIET_AFTER_MS, QUIET_POLL_MS };
