// A read-only view over the selected recorded Claude or Codex orchestrator transcript.
import { registerView } from '../router.js';
import { el } from '../dom.js';
import { emptyState, errorState, pageHeading } from '../components.js';
import { createChatPanel, readChatCursor, writeChatCursor } from '../chat.js';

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
  title: 'Conversation',
  render(container, params) {
    if (!params.name) {
      const status = el('p', { role: 'status' }, 'Looking for the current recorded Orchestration Agent conversation…');
      container.append(pageHeading('Chat'), status);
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
            status.replaceWith(emptyState({ title: 'No recorded conversation is available', text: 'The Console can show a recorded Orchestration Agent transcript when one exists. It will not start a session.' }));
          }
        }).catch(() => {
          if (!closed) status.replaceWith(emptyState({ title: 'No recorded conversation is available', text: 'The session list could not be read. The Console will not start a session.' }));
        });
      leaveChat?.();
      leaveChat = () => { closed = true; };
      return;
    }
    const name = params.name;
    const status = el('p', { class: 'chat-status', role: 'status' }, 'Loading the recorded conversation…');
    const body = el('div', { class: 'chat-body' });
    container.append(el('p', { class: 'detail-back' }, el('a', { href: '#/session/' + encodeURIComponent(name) }, '← Session details')),
      pageHeading('Conversation'), el('p', { class: 'chat-read-only-note' }, 'Read-only transcript. Messages are shown as plain text; nothing here reaches the session.'),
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
        if (result.error) { say('The conversation could not refresh: ' + result.error); return; }
        if (result.data.reset) {
          const snapshot = await getJson('/api/v1/chat/' + encodeURIComponent(name));
          if (closed) return;
          if (snapshot.error) { say('The conversation could not refresh: ' + snapshot.error); return; }
          panel.apply({ ...snapshot.data, reset: true });
          say('Connected. The transcript was refreshed.');
        } else {
          panel.apply(result.data);
          say('Connected. Checking for new messages every three seconds.');
        }
      } catch {
        if (!closed) say('The conversation could not refresh. The messages already loaded remain available.');
      } finally { reading = false; }
    };

    const load = async () => {
      try {
        const result = await getJson('/api/v1/chat/' + encodeURIComponent(name));
        if (closed) return;
        if (result.error) {
          say('');
          body.appendChild(errorState({ title: 'The conversation is not available', text: result.error,
            hint: 'Only recorded Claude or Codex orchestrator sessions are supported.' }));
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
        say(result.data.truncated ? 'Showing a bounded transcript window.' : 'Transcript loaded.');
        onVisibilityChange = () => { if (!document.hidden) void poll(); };
        document.addEventListener('visibilitychange', onVisibilityChange);
        timer = setInterval(poll, POLL_MS);
        timer.unref?.();
      } catch {
        if (!closed) {
          say('');
          body.appendChild(errorState({ title: 'The conversation is not available', text: 'The Console could not read the recorded transcript.' }));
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
