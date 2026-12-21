// TASK-AKC-001: the Chat landing rules, moved from views/chat.js unchanged: from the recorded
// sessions to the one thing the bare Chat address shows. It imports no view.
import { el } from './dom.js';
import { button, pageHeading } from './components.js';
import { openQuickCapture } from './quick-capture.js';
import { chatChoices, chatHref } from './chat.js';
import { message } from './messages.js';
import { loadGuide, localStore } from './onboarding.js';
import { plannerClient } from './planner-client.js';
import { chatTitle, choiceLabel, pendingLabel, sessionFacts } from './chat-switcher.js';
import { pendingEntries, tabChatStarts } from './chat-starts.js';
import { chatUnread } from './chat-unread.js';
import { chatStateNotice, sessionStarting } from './chat-access.js';
import { chatPageHash, chatReadPath } from './chat-routes.js';

/** Add the five-step guide to `slot` when this project and owner have nothing yet. */
function addGuide(slot, isClosed) {
  loadGuide({
    readTickets: async () => { const r = await fetch('/api/v1/tickets', { headers: { Accept: 'application/json' } }); return r.ok ? (await r.json())?.data ?? null : null; },
    readDrafts: () => plannerClient((url, init) => fetch(url, init)).list(),
    storage: localStore(),
  }).then((node) => { if (node && !isClosed()) slot.appendChild(node); }, () => {});
}

/**
 * The landing page: finds the newest readable orchestrator conversation, or lists the others.
 * `toLogin` opens the login page; `notice` is the transport notice node or null. Returns the
 * function that marks the landing closed, so no late answer writes.
 */
export function renderLanding(container, { toLogin, notice, pending = tabChatStarts() }) {
      const status = el('p', { role: 'status' }, message('chat.finding'));
      container.append(pageHeading(message('chat.heading')), status);
      let closed = false;
      const loginRequired = () => {
        status.textContent = message('chat.loginNeeded');
        container.append(chatStateNotice('login'));
        toLogin();
      };
      const insecure = notice;
      if (insecure) container.append(insecure);
      // TASK-CS2-008: the landing replaces its address, so Back from the conversation leaves the chat.
      const open = (session) => {
        const to = chatPageHash(session);
        if (typeof window.location.replace === 'function') window.location.replace(to); else window.location.hash = to;
      };
      let action = null;
      const offer = (node) => { if (action) container.removeChild(action); action = node; if (node) container.appendChild(node); };
      const read = () => fetch('/api/v1/sessions', { headers: { Accept: 'application/json' } }).then((response) => {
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
              const response = await fetch(chatReadPath(session.name), { headers: { Accept: 'application/json' } });
              if (response.ok && !closed) { open(session.name); return; }
              if (response.status === 401 && !closed) { loginRequired(); return; }
              // TASK-HS3-003: a young open session without its transcript yet opens and waits there.
              const code = response.ok ? null : (await response.json().catch(() => null))?.error?.code;
              if (sessionStarting(code, session) && !closed) { open(session.name); return; }
            } catch { /* try the next recorded orchestrator session */ }
          }
          if (!closed) {
            const all = chatChoices(answer?.data?.groups);
            const others = all.filter((choice) => choice.role !== 'orchestrator');
            // TASK-SNC-005: this tab's pending starts lead the list until their session is listed.
            const names = all.map((choice) => choice.name);
            pending?.seen?.(names);
            const starts = pendingEntries(pending, names);
            const facts = sessionFacts(answer?.data?.groups);
            if (others.length || starts.length) {
              status.textContent = message('chat.noOrchestrator');
              container.append(el('ul', { class: 'chat-landing-list' },
                starts.map((p) => el('li', { class: 'chat-landing-pending' },
                  p.session ? el('a', { href: chatHref(p.session) }, pendingLabel(p)) : el('span', {}, pendingLabel(p)))),
                others.map((choice) =>
                  el('li', {}, el('a', { href: chatHref(choice.name) }, choiceLabel({ ...choice, title: chatTitle(choice.name, facts) }, chatUnread.isUnread(choice.name)))))));
              return;
            }
            status.textContent = message('chat.none');
            offer(button({ label: message('chat.newChat'), variant: 'primary', class: 'chat-landing-new', on: { click: () => openQuickCapture() } }));
            addGuide(container, () => closed);
          }
        }).catch(() => {
          if (closed) return;
          status.textContent = message('chat.noneError');
          offer(button({ label: message('chat.retry'), class: 'chat-landing-retry', on: { click: () => {
            offer(null);
            status.textContent = message('chat.finding');
            read();
          } } }));
        });
      read();
      return () => { closed = true; };
}

