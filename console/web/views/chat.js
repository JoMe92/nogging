// A read-only view over the selected recorded Claude or Codex orchestrator transcript. Below it, the
// separate Reply flow (chat-reply.js) sends one confirmed message after a fresh step-up; no other
// session page has a composer.
import { registerView } from '../router.js';
import { el } from '../dom.js';
import { errorState, pageHeading } from '../components.js';
import { createChatPanel, readChatCursor, writeChatCursor } from '../chat.js';
import { message } from '../messages.js';
import { createReplyFlow } from '../chat-reply.js';
import { browserMedia } from '../chat-voice.js';

const POLL_MS = 3000;
let leaveChat = null;

async function getJson(path) {
  const response = await fetch(path, { headers: { Accept: 'application/json' } });
  let body = null;
  try { body = await response.json(); } catch { /* a bad source answer becomes a readable error */ }
  if (!response.ok || !body?.data) return { error: body?.error?.message ?? 'the Console answered ' + response.status };
  return { data: body.data };
}

registerView('chat', {
  title: message('chat.title'),
  render(container, params) {
    if (!params.name) {
      const status = el('p', { role: 'status' }, message('chat.finding'));
      container.append(pageHeading(message('chat.heading')), status);
      let closed = false;
      fetch('/api/v1/sessions', { headers: { Accept: 'application/json' } }).then((response) => response.ok ? response.json() : null)
        .then(async (answer) => {
          if (closed) return;
          const candidates = [...(answer?.data?.groups?.orchestrator ?? [])]
            .filter((session) => typeof session?.name === 'string')
            .sort((a, b) => Date.parse(b.started_at ?? '') - Date.parse(a.started_at ?? ''));
          for (const session of candidates) {
            try {
              const response = await fetch('/api/v1/chat/' + encodeURIComponent(session.name), { headers: { Accept: 'application/json' } });
              if (response.ok && !closed) { window.location.hash = '#/chat/' + encodeURIComponent(session.name); return; }
            } catch { /* try the next recorded orchestrator session */ }
          }
          if (!closed) {
            status.textContent = message('chat.none');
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
    container.append(el('p', { class: 'detail-back' }, el('a', { href: '#/session/' + encodeURIComponent(name) }, message('chat.back'))),
      pageHeading(message('chat.title')), el('p', { class: 'chat-read-only-note' }, message('chat.readOnly')),
      status, body);
    let closed = false;
    let timer = null;
    let onVisibilityChange = null;
    let panel = null;
    let identity = null;
    let reading = false;
    const say = (text) => { status.textContent = text; };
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
        if (result.error) { say(message('chat.refreshError', { error: result.error })); return; }
        if (result.data.reset) {
          const snapshot = await getJson('/api/v1/chat/' + encodeURIComponent(name));
          if (closed) return;
          if (snapshot.error) { say(message('chat.refreshError', { error: snapshot.error })); return; }
          panel.apply({ ...snapshot.data, reset: true });
          say(message('chat.connected'));
        } else {
          panel.apply(result.data);
          say(message('chat.polling'));
        }
      } catch {
        if (!closed) say(message('chat.refreshOffline'));
      } finally { reading = false; }
    };

    const load = async () => {
      try {
        const result = await getJson('/api/v1/chat/' + encodeURIComponent(name));
        if (closed) return;
        if (result.error) {
          say('');
          body.appendChild(errorState({ title: message('chat.unavailable'), text: result.error,
            hint: message('chat.hint') }));
          return;
        }
        identity = result.data.identity;
        let storage = null;
        try { storage = window.localStorage; } catch { /* this Console may have storage disabled */ }
        const stored = readChatCursor(storage, identity);
        panel = createChatPanel({ identity, readCursor: stored,
          isPhone: () => window.matchMedia('(max-width: 767px)').matches,
          onRead: (cursor) => writeChatCursor(storage, identity, cursor) });
        body.appendChild(panel.node);
        panel.apply(result.data);
        if ((identity.agent === 'claude' || identity.agent === 'codex') && typeof identity.conversation === 'string' && identity.conversation) {
          body.appendChild(createReplyFlow({ target: name, identity, deps: {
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
          body.appendChild(errorState({ title: message('chat.unavailable'), text: message('chat.readFailure') }));
        }
      }
    };
    leaveChat?.();
    leaveChat = () => {
      closed = true;
      if (timer !== null) clearInterval(timer);
      if (onVisibilityChange) document.removeEventListener('visibilitychange', onVisibilityChange);
    };
    void load();
  },
  leave() {
    leaveChat?.();
    leaveChat = null;
  },
});

export { POLL_MS };
