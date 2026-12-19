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
import { errorState, pageHeading } from '../components.js';
import { agentName, chatChoices, createWorkingLine, findSession, chatHref, createChatPanel, openQuestion, questionLine, replyAllowed } from '../chat.js';
import { readChatCursor, writeChatCursor } from '../chat-read-state.js';
import { message } from '../messages.js';
import { loadGuide, localStore } from '../onboarding.js';
import { plannerClient } from '../planner-client.js';
import { leavePrefill, prefillFor } from '../chat-prefill.js';
import { captureButton, openQuickCapture } from '../quick-capture.js';
import { createReplyFlow, inactiveComposer, noReplyLine } from '../chat-reply.js';
import { browserMedia } from '../chat-voice.js';
import { holdReload } from '../build-refresh.js';
import { sessionState } from '../format.js';
import { createChatSwitcher, choiceLabel, roleLabel } from '../chat-switcher.js';
import { chatUnread } from '../chat-unread.js';
import { followVisualViewport } from '../chat-viewport.js';
import { agentStrip, createAgentSheet } from '../agent-sheet.js';
import { chatDeskPanel } from '../chat-desk-panel.js';
import { createLiveClient } from '../live.js';
import { attentionFeed } from '../attention-feed.js';
import { buildInbox, emptyStore } from '../workspace-inbox.js';
import { createApprovalPanel, searchFeed } from '../pi-search-approvals.js';
import { createQuestionSlots } from '../question-card.js';
import { readQuestion } from '../worker-answer.js';
import { browserDeps, runAction } from '../actions.js';
import { chatAccessState, chatRetryable, chatStateNotice, needsHttps, rememberChatReturn } from '../chat-access.js';

const POLL_MS = 3000;
// TASK-AIL-002: a quiet conversation (nothing new for two minutes) is read at most every 15 s; a
// new message, a finished send or a return to the page reads at once and restores the 3 s pace.
const QUIET_AFTER_MS = 120000;
const QUIET_POLL_MS = 15000;
const now = () => Date.now();
/** TASK-CERCHAT-001: automatic read retries wait 1 s, doubling, capped at 30 s. */
const RETRY_BASE_MS = 1000;
const RETRY_CAP_MS = 30000;
export function retryDelay(attempt) { return Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** Math.max(0, Math.min(attempt, 10))); }
/** The timer automatic retries use; tests replace it. */
export const chatRetryTimer = {
  set: (fn, ms) => { const handle = setTimeout(fn, ms); handle?.unref?.(); return handle; },
  clear: (handle) => clearTimeout(handle),
};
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

async function getJson(path) {
  const response = await fetch(path, { headers: { Accept: 'application/json' } });
  let body = null;
  try { body = await response.json(); } catch { /* a bad source answer becomes a readable error */ }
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
/** Add the five-step guide to `slot` when this project and owner have nothing yet. */
function addGuide(slot, isClosed) {
  loadGuide({
    readTickets: async () => { const r = await fetch('/api/v1/tickets', { headers: { Accept: 'application/json' } }); return r.ok ? (await r.json())?.data ?? null : null; },
    readDrafts: () => plannerClient((url, init) => fetch(url, init)).list(),
    storage: localStore(),
  }).then((node) => { if (node && !isClosed()) slot.appendChild(node); }, () => {});
}

function transportNotice() {
  return needsHttps(globalThis.window?.location) ? chatStateNotice('https-required') : null;
}

/** The landing page: finds the newest readable orchestrator conversation, or lists the others. */
function renderLanding(container) {
      const status = el('p', { role: 'status' }, message('chat.finding'));
      container.append(pageHeading(message('chat.heading')), status);
      let closed = false;
      const loginRequired = () => {
        status.textContent = message('chat.loginNeeded');
        container.append(chatStateNotice('login'));
        toLogin();
      };
      const insecure = transportNotice();
      if (insecure) container.append(insecure);
      fetch('/api/v1/sessions', { headers: { Accept: 'application/json' } }).then((response) => {
        if (response.status === 401) return 'login';
        return response.ok ? response.json() : null;
      })
        .then(async (answer) => {
          if (closed) return;
          if (answer === 'login') { loginRequired(); return; }
          const candidates = [...(answer?.data?.groups?.orchestrator ?? [])]
            .filter((session) => typeof session?.name === 'string')
            .sort((a, b) => Date.parse(b.started_at ?? '') - Date.parse(a.started_at ?? ''));
          for (const session of candidates) {
            try {
              const response = await fetch('/api/v1/chat/' + encodeURIComponent(session.name), { headers: { Accept: 'application/json' } });
              if (response.ok && !closed) { window.location.hash = '#/chat/' + encodeURIComponent(session.name); return; }
              if (response.status === 401 && !closed) { loginRequired(); return; }
            } catch { /* try the next recorded orchestrator session */ }
          }
          if (!closed) {
            const others = chatChoices(answer?.data?.groups).filter((choice) => choice.role !== 'orchestrator');
            if (others.length) {
              status.textContent = message('chat.noOrchestrator');
              container.append(el('ul', { class: 'chat-landing-list' }, others.map((choice) =>
                el('li', {}, el('a', { href: chatHref(choice.name) }, choiceLabel(choice, chatUnread.isUnread(choice.name)))))));
              return;
            }
            status.textContent = message('chat.none');
            addGuide(container, () => closed);
          }
        }).catch(() => {
          if (!closed) status.textContent = message('chat.noneError');
        });
      leaveChat?.();
      leaveChat = () => { closed = true; };
}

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
    const readSessions = () => {
      sessionsRead ??= fetch('/api/v1/sessions', { headers: { Accept: 'application/json' } })
        .then(async (response) => (response.ok ? (await response.json())?.data ?? null : null));
      return sessionsRead;
    };
    // TASK-CFT-003: the title opens the switcher sheet; the owner's drafts are read when it first opens.
    const switcher = createChatSwitcher({ current: name,
      unread: chatUnread,
      sessions: () => readSessions(),
      drafts: () => ownerDrafts(),
      navigate: (hash) => { if (!closed) window.location.hash = hash; } });
    // TASK-CPY-003: one header row on every width: back, the agent's name and one status dot whose
    // state is its accessible name. The selector, Zum Anfang (panel.jumps, once a transcript loads),
    // the session details and what is running now are in the one overflow menu. The full status
    // sentence stays in the live region (`status`), announced but not shown.
    const detailsLink = el('a', { class: 'chat-details-link', href: '#/session/' + encodeURIComponent(name) }, message('chat.back'));
    const jumpSlot = el('div', { class: 'chat-jump-slot' });
    const back = el('a', { class: 'chat-back', href: chatBackHref(), 'aria-label': message('chat.backLabel'), title: message('chat.backLabel') }, '←');
    const agentLabel = el('span', { class: 'chat-agent-name' }, name);
    const titleButton = el('button', { type: 'button', class: 'chat-title', 'aria-haspopup': 'dialog',
      'aria-label': message('chat.switcher.open', { label: name }) }, agentLabel);
    titleButton.addEventListener('click', () => { more.open = false; void switcher.show(titleButton); });
    const dot = el('span', { class: 'chat-state-dot', role: 'img', 'aria-label': message('chat.stateLabel', { state: message('chat.state.loading') }) });
    const state = el('span', { class: 'chat-state', 'data-state': 'loading' }, dot);
    const more = el('details', { class: 'chat-more' },
      el('summary', { class: 'chat-more-toggle', 'aria-label': message('chat.more'), title: message('chat.more') }, '⋯'),
      el('div', { class: 'chat-more-menu' }, jumpSlot, detailsLink));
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
        titleButton.setAttribute('aria-label', message('chat.switcher.open', { label: agentLabel.textContent }));
      }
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
    const view = el('div', { class: 'chat-view' }, header, ...[transportNotice()].filter(Boolean), notices, questions, body, desk.node, sheet.node, switcher.node);
    container.append(view);
    const stopFullScreen = fullScreen(container, view);
    let closed = false;
    let timer = null;
    let onVisibilityChange = null;
    let panel = null;
    let identity = null;
    let reading = false;
    // TASK-CX4-004: the newest known session record (from the view's session reads or the live
    // stream); the working line only takes it when the conversation itself refreshes.
    const working = createWorkingLine();
    let sessionSeen = null;
    let renameTarget = () => {};
    const noteSession = (data) => { if (data) sessionSeen = findSession(data, name); };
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
    let retryHandle = null;
    let retryAttempt = 0;
    const cancelRetry = () => { if (retryHandle !== null) chatRetryTimer.clear(retryHandle); retryHandle = null; };
    const settled = () => { cancelRetry(); retryAttempt = 0; };
    const scheduleRetry = (run) => {
      if (closed || retryHandle !== null) return;
      retryHandle = chatRetryTimer.set(() => { retryHandle = null; if (!closed) run(); }, retryDelay(retryAttempt));
      retryAttempt += 1;
    };
    /** A manual Retry runs at once and replaces the pending automatic one. */
    const manual = (run) => () => { cancelRetry(); run(); };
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
        const snapshot = await getJson('/api/v1/chat/' + encodeURIComponent(name));
        if (closed) return;
        if (snapshot.error) { failed(snapshot, recover); return; }
        panel.apply({ ...snapshot.data, reset: true });
        void refreshQuestion();
        settled();
        show(null);
        say(message('chat.connected'), 'connected');
      } catch { if (!closed) failed({ offline: true }, recover); }
    };

    let movedAt = now();
    let readAt = 0;
    /** An event that may bring a new message: read at once and return to the fast pace. */
    const wake = () => { movedAt = now(); void poll(); };
    const tick = () => {
      const at = now();
      if (at - movedAt >= QUIET_AFTER_MS && at - readAt < QUIET_POLL_MS) return;
      void poll();
    };
    const poll = async () => {
      if (closed || document.hidden || reading || !identity || !panel) return;
      reading = true;
      readAt = now();
      const before = panel.requestCursor;
      try {
        const path = '/api/v1/chat/' + encodeURIComponent(name) + '/events?cursor=' + encodeURIComponent(String(panel.requestCursor));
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
          if ((result.data.messages?.length ?? 0) > 0 || panel.requestCursor !== before) movedAt = now();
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
    const dropCard = () => { if (errorCard && body.contains(errorCard)) body.removeChild(errorCard); errorCard = null; };
    const load = async (busyRetry = true) => {
      try {
        const result = await getJson('/api/v1/chat/' + encodeURIComponent(name));
        if (closed) return;
        // TASK-AIG-001: a first read answered `busy` reads once more after its Retry-After.
        if (result.error && result.code === 'busy' && busyRetry) {
          // TASK-AIP-005: it waits on the view's retry timer, so leaving the chat cancels it.
          cancelRetry();
          retryHandle = chatRetryTimer.set(() => { retryHandle = null; if (!closed) void load(false); },
            Math.min(result.retryAfter, 10) * 1000);
          return;
        }
        if (result.error) {
          dropPlaceholder();
          say('');
          if (failed(result, retryLoad) === 'unavailable') {
            dropCard();
            errorCard = errorState({ title: message('chat.unavailable'), text: result.error, hint: message('chat.hint') });
            above(errorCard);
          }
          return;
        }
        settled();
        show(null);
        dropCard();
        dropPlaceholder();
        identity = result.data.identity;
        switcher.setIdentity(identity);
        nameAgent(identity);
        let storage = null;
        try { storage = window.localStorage; } catch { /* this Console may have storage disabled */ }
        const stored = readChatCursor(storage, identity);
        panel = createChatPanel({ identity, readCursor: stored, canReply: replyAllowed(identity),
          isPhone: () => window.matchMedia('(max-width: 767px)').matches,
          onRead: (cursor) => writeChatCursor(storage, identity, cursor),
          loadPage: async (before) => {
            const page = await getJson('/api/v1/chat/' + encodeURIComponent(name) + '/history?before=' + encodeURIComponent(String(before)));
            if (page.error) throw new Error(page.error);
            return page.data;
          } });
        above(panel.node);
        above(working.node);
        above(pinned.node);
        showWorking();
        jumpSlot.appendChild(panel.jumps);
        panel.apply(result.data);
        void refreshQuestion();
        // Unread messages below the snapshot (a stored cursor older than its window) are read back now.
        if (panel.gaps.length) void recoverGap();
        // TASK-CFT-003: a Planner's or Lead's conversation whose session the sessions read shows ended
        // or absent sends nothing; a failed read leaves the server's refusal as the only check.
        // The orchestrator's composer never waits for that read: the rule never disables it.
        const listed = targetRole() === 'orchestrator' ? null : await readSessions().catch(() => null);
        if (closed) return;
        noteSession(listed);
        clear(dock);
        dock.appendChild(strip.node);
        if (!replyAllowed(identity)) dock.appendChild(noReplyLine());
        else if (targetRole() !== 'orchestrator' && notRunning(listed, name)) {
          dock.appendChild(inactiveComposer({ reason: message('reply.notRunning'), onFallback: () => {
            leavePrefill(askReference(targetRole(), sessionSeen, name));
            if (!closed) window.location.hash = '#/chat';
          } }));
        } else {
          const own = panel;
          const reply = createReplyFlow({ target: name, identity, targetLabel: targetText(), deps: {
            fetch: (url, init) => globalThis.fetch(url, init), confirm: (text) => globalThis.confirm(text),
            randomUUID: () => globalThis.crypto.randomUUID(), onSent: wake,
            // TASK-CST-002: only the orchestrator's composer takes the one-shot prefill, as text.
            prefill: prefillFor(identity, name),
            // TASK-COS-001: bound to this session's panel, so a late answer never reaches another one.
            onPending: (sent) => own.showPending(sent),
            onPendingSettle: (id, result) => own.settleAttempt(id, result),
            onPendingDrop: (id) => own.dropAttempt(id),
            media: browserMedia({ mediaDevices: globalThis.navigator?.mediaDevices,
              AudioContext: globalThis.AudioContext ?? globalThis.webkitAudioContext }),
          } });
          dock.appendChild(reply.node);
          renameTarget = () => reply.setTarget(targetText());
          // TASK-CERCHAT-002: a Console update waits for this composer's draft and send or dictation.
          releaseReload?.();
          releaseReload = holdReload(() => reply.busy);
        }
        say(message(result.data.truncated ? 'chat.bounded' : 'chat.loaded'), 'connected');
        onVisibilityChange = () => { if (!document.hidden) { panel?.foreground(); wake(); } };
        document.addEventListener('visibilitychange', onVisibilityChange);
        timer = setInterval(tick, POLL_MS);
        timer.unref?.();
      } catch {
        if (!closed) {
          dropPlaceholder();
          say('');
          failed({ offline: true }, retryLoad);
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
      live?.stop();
      cancelRetry();
      if (timer !== null) clearInterval(timer);
      if (onVisibilityChange) document.removeEventListener('visibilitychange', onVisibilityChange);
      panel?.dispose();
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
    if (params.name) renderConversation(container, params.name);
    else renderLanding(container);
  },
  leave() {
    leaveChat?.();
    leaveChat = null;
  },
});

export { POLL_MS, QUIET_AFTER_MS, QUIET_POLL_MS };
