// TASK-CCU-006: the Reply flow sits in a sticky chat dock at the bottom edge of the view, above the
// safe area and the phone bar; with the keyboard open (the shell's `interactive-widget=resizes-content`
// viewport and its data-keyboard state) the dock sits on the keyboard. It changes placement only;
// every send check stays as it was.
// A read-only view over the selected recorded Claude, Codex or exactly matched Pi session transcript
// (Orchestrator, Planning, Lead or specialist). Below it, the
// separate Reply flow (chat-reply.js) sends one confirmed message after a fresh step-up; no other
// session page has a composer.
import { registerView } from '../router.js';
import { clear, el } from '../dom.js';
import { errorState, pageHeading } from '../components.js';
import { chatChoices, chatHref, createChatPanel, readChatCursor, replyAllowed, writeChatCursor } from '../chat.js';
import { message } from '../messages.js';
import { loadGuide, localStore } from '../onboarding.js';
import { plannerClient } from '../planner-client.js';
import { createReplyFlow, inactiveComposer, noReplyLine } from '../chat-reply.js';
import { browserMedia } from '../chat-voice.js';
import { createChatSwitcher, choiceLabel } from '../chat-switcher.js';
import { runningStrip } from '../running-strip.js';
import { chatAccessState, chatStateNotice, needsHttps, rememberChatReturn } from '../chat-access.js';

const POLL_MS = 3000;
// TASK-AIL-002: a quiet conversation (nothing new for two minutes) is read at most every 15 s; a
// new message, a finished send or a return to the page reads at once and restores the 3 s pace.
const QUIET_AFTER_MS = 120000;
const QUIET_POLL_MS = 15000;
const now = () => Date.now();
let leaveChat = null;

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
                el('li', {}, el('a', { href: chatHref(choice.name) }, choiceLabel(choice))))));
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

/** One conversation: its header, transcript panel, reply dock and polling. */
function renderConversation(container, name) {
    const status = el('p', { class: 'chat-status', role: 'status' }, message('chat.loading'));
    const body = el('div', { class: 'chat-body' });
    const notices = el('div', { class: 'chat-notices' });
    // The selector reads only the session list; choosing changes the route, and the route's own
    // render does the existing bounded transcript read with that conversation's own unread cursor.
    // One session-list read serves the selector and the "Läuft gerade" strip.
    let sessionsRead = null;
    const readSessions = () => {
      sessionsRead ??= fetch('/api/v1/sessions', { headers: { Accept: 'application/json' } })
        .then(async (response) => (response.ok ? (await response.json())?.data ?? null : null));
      return sessionsRead;
    };
    const switcher = createChatSwitcher({ current: name,
      compact: true,
      sessions: () => readSessions(),
      navigate: (hash) => { if (!closed) window.location.hash = hash; } });
    // TASK-CPX-004: one header row: the selector, a status dot with a short word, and one overflow
    // control holding Zum Anfang (panel.jumps, once a transcript loads) and the session details.
    // The full status sentence stays in the live region (`status`), announced but not shown.
    const detailsLink = el('a', { class: 'chat-details-link', href: '#/session/' + encodeURIComponent(name) }, message('chat.back'));
    const jumpSlot = el('div', { class: 'chat-jump-slot' });
    const stateWord = el('span', { class: 'chat-state-word' }, message('chat.state.loading'));
    const state = el('span', { class: 'chat-state', 'data-state': 'loading', 'aria-hidden': 'true' },
      el('span', { class: 'chat-state-dot' }), stateWord);
    const more = el('details', { class: 'chat-more' },
      el('summary', { class: 'chat-more-toggle', 'aria-label': message('chat.more'), title: message('chat.more') }, '⋯'),
      el('div', { class: 'chat-more-menu' }, jumpSlot, detailsLink));
    // Choosing an entry closes the menu again.
    more.addEventListener?.('click', (event) => { if (event?.target?.closest?.('.chat-more-menu a, .chat-more-menu button')) more.open = false; });
    const header = el('header', { class: 'chat-header' }, el('h1', { class: 'chat-heading' }, message('chat.title')),
      switcher.node, state, more, status);
    // The read-only "Läuft gerade" strip (console-agentic-ux Decision 5): one sessions read; no control.
    const stripSlot = el('div', { class: 'chat-running-slot' });
    container.append(el('div', { class: 'chat-view' }, header, stripSlot, ...[transportNotice()].filter(Boolean), notices, body));
    let closed = false;
    let timer = null;
    let onVisibilityChange = null;
    let panel = null;
    let identity = null;
    let reading = false;
    /** The full sentence goes to the live region; the visible word follows its state. */
    const say = (text, word) => {
      status.textContent = text;
      if (word) { state.setAttribute('data-state', word); stateWord.textContent = message('chat.state.' + word); }
    };
    /** One current notice; a later read replaces or clears it. */
    const show = (node) => { clear(notices); if (node) notices.appendChild(node); };
    const stopPolling = () => { if (timer !== null) clearInterval(timer); timer = null; };
    const failed = (result, onRetry) => {
      const access = chatAccessState(result);
      if (access === 'login') { stopPolling(); say(message('chat.loginNeeded'), 'login'); show(chatStateNotice('login')); toLogin(); return access; }
      state.setAttribute('data-state', 'offline'); stateWord.textContent = message('chat.state.offline');
      show(chatStateNotice(access, { onRetry, detail: access === 'unavailable' ? result.error : undefined }));
      return access;
    };
    /** Cursor recovery: re-read the bounded snapshot; read state only moves once it arrives. */
    const recover = async () => {
      try {
        const snapshot = await getJson('/api/v1/chat/' + encodeURIComponent(name));
        if (closed) return;
        if (snapshot.error) { failed(snapshot, recover); return; }
        panel.apply({ ...snapshot.data, reset: true });
        show(null);
        say(message('chat.connected'), 'connected');
      } catch { if (!closed) failed({ offline: true }, recover); }
    };
    const persist = (cursor) => {
      if (!identity) return;
      try { writeChatCursor(window.localStorage, identity, cursor); } catch { /* unread state is optional */ }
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
          if ((result.data.messages?.length ?? 0) > 0 || panel.requestCursor !== before) movedAt = now();
          if (result.data.gap && !(await panel.recover())) {
            if (closed) return;
            show(chatStateNotice('unavailable', { onRetry: () => { void panel.recover().then((done) => { if (done && !closed) show(null); }); },
              detail: message('chat.recoveryIncomplete') }));
            say(message('chat.polling'), 'connected');
            return;
          }
          if (closed) return;
          if (!panel.gaps.length) show(null);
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
    const dock = el('div', { class: 'chat-dock' }, inactiveComposer());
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
          await new Promise((resolve) => { setTimeout(resolve, Math.min(result.retryAfter, 10) * 1000); });
          if (!closed) await load(false);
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
        show(null);
        dropCard();
        dropPlaceholder();
        identity = result.data.identity;
        switcher.setIdentity(identity);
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
        jumpSlot.appendChild(panel.jumps);
        panel.apply(result.data);
        // Unread messages below the snapshot (a stored cursor older than its window) are read back now.
        if (panel.gaps.length) void panel.recover();
        clear(dock);
        if (!replyAllowed(identity)) dock.appendChild(noReplyLine());
        else {
          dock.appendChild(createReplyFlow({ target: name, identity, deps: {
            fetch: (url, init) => globalThis.fetch(url, init), confirm: (text) => globalThis.confirm(text),
            randomUUID: () => globalThis.crypto.randomUUID(), onSent: wake,
            onPending: (sent) => panel?.showPending(sent),
            media: browserMedia({ mediaDevices: globalThis.navigator?.mediaDevices,
              AudioContext: globalThis.AudioContext ?? globalThis.webkitAudioContext }),
          } }).node);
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
      if (timer !== null) clearInterval(timer);
      if (onVisibilityChange) document.removeEventListener('visibilitychange', onVisibilityChange);
      panel?.dispose();
    };
    void load();
    // After the transcript read has started, so the conversation never waits for the strip.
    readSessions()
      .then((data) => { const strip = !closed && data ? runningStrip(data, { hideIdle: true }) : null; if (strip) stripSlot.appendChild(strip); })
      .catch(() => { /* without the read the strip is left out */ });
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
