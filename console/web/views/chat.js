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
import { createChatPanel, readChatCursor, replyAllowed, writeChatCursor } from '../chat.js';
import { message } from '../messages.js';
import { loadGuide, localStore } from '../onboarding.js';
import { plannerClient } from '../planner-client.js';
import { createReplyFlow } from '../chat-reply.js';
import { browserMedia } from '../chat-voice.js';
import { createChatSwitcher } from '../chat-switcher.js';
import { runningStrip } from '../running-strip.js';
import { chatAccessState, chatStateNotice, needsHttps, rememberChatReturn } from '../chat-access.js';

const POLL_MS = 3000;
let leaveChat = null;

async function getJson(path) {
  const response = await fetch(path, { headers: { Accept: 'application/json' } });
  let body = null;
  try { body = await response.json(); } catch { /* a bad source answer becomes a readable error */ }
  if (!response.ok || !body?.data) {
    return { status: response.status, code: body?.error?.code, error: body?.error?.message ?? 'the Console answered ' + response.status };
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

registerView('chat', {
  title: message('chat.title'),
  render(container, params) {
    if (!params.name) {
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
            status.textContent = message('chat.none');
            addGuide(container, () => closed);
          }
        }).catch(() => {
          if (!closed) status.textContent = message('chat.noneError');
        });
      leaveChat?.();
      leaveChat = () => { closed = true; };
      return;
    }
    const name = params.name;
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
    // TASK-CCL-001: one compact header (switcher, inline session status, details link); unread
    // controls stay with the divider while the transcript takes the remaining height above the dock.
    // TASK-CCC-002: Zum Anfang joins this row once a transcript loads (panel.jumps).
    const detailsLink = el('a', { class: 'chat-details-link', href: '#/session/' + encodeURIComponent(name) }, message('chat.back'));
    const jumpSlot = el('div', { class: 'chat-jump-slot' });
    const headerBottom = el('div', { class: 'chat-header-bottom' }, status, jumpSlot, detailsLink);
    const header = el('header', { class: 'chat-header' },
      el('div', { class: 'chat-header-top' }, el('h1', { class: 'chat-heading' }, message('chat.title')),
        switcher.node),
      headerBottom);
    // The read-only "Läuft gerade" strip (console-agentic-ux Decision 5): one sessions read; no control.
    const stripSlot = el('div', { class: 'chat-running-slot' });
    container.append(el('div', { class: 'chat-view' }, header, stripSlot, ...[transportNotice()].filter(Boolean), notices, body));
    let closed = false;
    let timer = null;
    let onVisibilityChange = null;
    let panel = null;
    let identity = null;
    let reading = false;
    const say = (text) => { status.textContent = text; };
    /** One current notice; a later read replaces or clears it. */
    const show = (node) => { clear(notices); if (node) notices.appendChild(node); };
    const stopPolling = () => { if (timer !== null) clearInterval(timer); timer = null; };
    const failed = (result, onRetry) => {
      const state = chatAccessState(result);
      if (state === 'login') { stopPolling(); say(message('chat.loginNeeded')); show(chatStateNotice('login')); toLogin(); return state; }
      show(chatStateNotice(state, { onRetry, detail: state === 'unavailable' ? result.error : undefined }));
      return state;
    };
    /** Cursor recovery: re-read the bounded snapshot; read state only moves once it arrives. */
    const recover = async () => {
      try {
        const snapshot = await getJson('/api/v1/chat/' + encodeURIComponent(name));
        if (closed) return;
        if (snapshot.error) { failed(snapshot, recover); return; }
        panel.apply({ ...snapshot.data, reset: true });
        show(null);
        say(message('chat.connected'));
      } catch { if (!closed) failed({ offline: true }, recover); }
    };
    const persist = (cursor) => {
      if (!identity) return;
      try { writeChatCursor(window.localStorage, identity, cursor); } catch { /* unread state is optional */ }
    };

    const poll = async () => {
      if (closed || document.hidden || reading || !identity || !panel) return;
      reading = true;
      try {
        const path = '/api/v1/chat/' + encodeURIComponent(name) + '/events?cursor=' + encodeURIComponent(String(panel.requestCursor));
        const result = await getJson(path);
        if (closed) return;
        if (result.error) {
          const state = failed(result, chatAccessState(result) === 'stale' ? recover : poll);
          if (state !== 'login') say(message('chat.refreshError', { error: result.error }));
          return;
        }
        if (result.data.reset) {
          await recover();
        } else {
          // A gap answer records the missed range; it is read back page by page before the unread
          // cursor may pass it, and an incomplete recovery stays visible with its own Retry.
          panel.apply(result.data);
          if (result.data.gap && !(await panel.recover())) {
            if (closed) return;
            show(chatStateNotice('unavailable', { onRetry: () => { void panel.recover().then((done) => { if (done && !closed) show(null); }); },
              detail: message('chat.recoveryIncomplete') }));
            say(message('chat.polling'));
            return;
          }
          if (closed) return;
          if (!panel.gaps.length) show(null);
          say(message('chat.polling'));
        }
      } catch {
        if (!closed) { say(message('chat.refreshOffline')); failed({ offline: true }, poll); }
      } finally { reading = false; }
    };

    const load = async () => {
      try {
        const result = await getJson('/api/v1/chat/' + encodeURIComponent(name));
        if (closed) return;
        if (result.error) {
          say('');
          if (failed(result, retryLoad) === 'unavailable') {
            body.appendChild(errorState({ title: message('chat.unavailable'), text: result.error, hint: message('chat.hint') }));
          }
          return;
        }
        show(null);
        identity = result.data.identity;
        switcher.setIdentity(identity);
        let storage = null;
        try { storage = window.localStorage; } catch { /* this Console may have storage disabled */ }
        const stored = readChatCursor(storage, identity);
        panel = createChatPanel({ identity, readCursor: stored,
          isPhone: () => window.matchMedia('(max-width: 767px)').matches,
          onRead: (cursor) => writeChatCursor(storage, identity, cursor),
          loadPage: async (before) => {
            const page = await getJson('/api/v1/chat/' + encodeURIComponent(name) + '/history?before=' + encodeURIComponent(String(before)));
            if (page.error) throw new Error(page.error);
            return page.data;
          } });
        body.appendChild(panel.node);
        jumpSlot.appendChild(panel.jumps);
        panel.apply(result.data);
        // Unread messages below the snapshot (a stored cursor older than its window) are read back now.
        if (panel.gaps.length) void panel.recover();
        if (replyAllowed(identity)) {
          const dock = el('div', { class: 'chat-dock' });
          body.appendChild(dock);
          dock.appendChild(createReplyFlow({ target: name, identity, deps: {
            fetch: (url, init) => globalThis.fetch(url, init), confirm: (text) => globalThis.confirm(text),
            randomUUID: () => globalThis.crypto.randomUUID(),
            media: browserMedia({ mediaDevices: globalThis.navigator?.mediaDevices,
              AudioContext: globalThis.AudioContext ?? globalThis.webkitAudioContext }),
          } }).node);
        }
        say(message(result.data.truncated ? 'chat.bounded' : 'chat.loaded'));
        onVisibilityChange = () => { if (!document.hidden) void poll(); };
        document.addEventListener('visibilitychange', onVisibilityChange);
        timer = setInterval(poll, POLL_MS);
        timer.unref?.();
      } catch {
        if (!closed) {
          say('');
          failed({ offline: true }, retryLoad);
        }
      }
    };
    /** Retry of a first read that failed: nothing was shown, so it starts over. */
    const retryLoad = () => { if (closed) return; show(null); say(message('chat.loading')); void load(); };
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
      .then((data) => { if (!closed && data) stripSlot.appendChild(runningStrip(data)); })
      .catch(() => { /* without the read the strip is left out */ });
  },
  leave() {
    leaveChat?.();
    leaveChat = null;
  },
});

export { POLL_MS };
