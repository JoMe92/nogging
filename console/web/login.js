// The login view. A login link is `http://<addr>:<port>/#login=<code>`: the code rides in the
// fragment, so it never reaches a server log or a Referer. This view reads it, removes it
// from the address with history.replaceState before anything else happens, posts it once to
// /api/v1/login, and opens the remembered Chat route (or home) when the Console answers with a session cookie.
import { registerView } from './router.js';
import { clear, el } from './dom.js';
import { actionable, button } from './components.js';
import { takeChatReturn } from './chat-access.js';
import { message as t } from './messages.js';

/** A code as `nogg console login` prints it: 43 characters of unpadded base64url. */
const CODE = /^[A-Za-z0-9_-]{43}$/;

/**
 * The login code in a location fragment, or null.
 * @param {string} hash with or without its leading `#`
 */
export function loginCodeFrom(hash) {
  const fragment = String(hash ?? '').replace(/^#/, '');
  if (!fragment.startsWith('login=')) return null;
  const code = fragment.slice('login='.length);
  return CODE.test(code) ? code : null;
}

/**
 * What the view says after the Console answered a login, by HTTP status: what happened (`title`),
 * why (`why`), what to do (`next` and the command in `hint`), in the role it deserves (`kind`).
 * `text` is `why` and `next` as one line.
 * @param {number} status 0 when the request did not reach the Console
 * @returns {{title: string, why: string, next: string, text: string, hint: string, kind: string} | null} null on success
 */
export function loginOutcome(status) {
  if (status >= 200 && status < 300) return null;
  const hint = 'nogg console login';
  const make = (kind, title, why, next) => ({ kind, title, why, next, text: `${why} ${next}`, hint });
  if (status === 429) {
    return make('warning', t('login.tooMany'), t('login.tooManyWhy'), t('login.tooManyNext'));
  }
  if (status === 0) {
    return make('danger', t('login.down'), t('login.downWhy'), t('login.downNext'));
  }
  return make('danger', t('login.bad'), t('login.badWhy'), t('login.badNext'));
}

const COMMAND = 'nogg console login';

/** The "Copy command" button and the line that says what happened; the clipboard may be missing or refused. */
function copyCommand() {
  const status = el('p', { class: 'ds-hint', role: 'status' });
  const copy = button({
    label: t('login.copy'),
    variant: 'secondary',
    on: {
      click: async () => {
        try {
          await window.navigator.clipboard.writeText(COMMAND);
          status.textContent = t('login.copied');
        } catch {
          status.textContent = t('login.copyFailed');
        }
      },
    },
  });
  return [copy, status];
}

/**
 * The login screen in one of its states: `instructions` (no link yet), `busy` (checking a link) or
 * `refused` (with the outcome). The same narrow card in both themes, so the screen does not jump
 * when it changes state; every state names the next step.
 * @param {{state: 'instructions' | 'busy' | 'refused', outcome?: ReturnType<typeof loginOutcome>}} options
 */
export function loginScreen({ state, outcome }) {
  const heading = el('h1', { class: 'ds-auth-title', id: 'login-title' }, t('login.heading'));
  let body;
  if (state === 'busy') {
    body = el('div', { class: 'ds-auth-busy', role: 'status', 'aria-busy': 'true' },
      el('span', { class: 'ds-spinner', 'aria-hidden': 'true' }), el('p', null, t('login.checking')));
  } else if (state === 'refused' && outcome) {
    body = actionable({ kind: outcome.kind, title: outcome.title, why: outcome.why, next: outcome.next, command: outcome.hint, actions: copyCommand() });
  } else {
    body = el('div', { class: 'ds-auth-steps-wrap' },
      el('p', null, t('login.intro')),
      el('ol', { class: 'ds-auth-steps' },
        el('li', null, t('login.stepRun'), el('code', null, COMMAND), t('login.stepRunAfter')),
        el('li', null, t('login.stepOpen'))),
      el('div', { class: 'ds-actions' }, copyCommand()));
  }
  return el('section', { class: 'ds-auth', 'aria-labelledby': 'login-title' },
    el('div', { class: 'ds-auth-card' }, heading, body));
}

/** Codes this page has already posted: each is sent once, whatever re-renders the view. */
const posted = new Set();
/** The render that may still write into the view; a later render or leaving the view ends it. */
let active = null;

async function redeem(code) {
  try {
    const answer = await fetch('/api/v1/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
      credentials: 'same-origin',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    return answer.status;
  } catch {
    return 0;
  }
}

registerView('login', {
  title: t('login.title'),
  render(container) {
    const token = {};
    active = token;
    const code = loginCodeFrom(window.location.hash);
    if (window.location.hash.startsWith('#login=')) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    if (!code || posted.has(code)) {
      container.appendChild(loginScreen({ state: 'instructions' }));
      return;
    }
    posted.add(code);
    container.appendChild(loginScreen({ state: 'busy' }));
    redeem(code).then((status) => {
      const outcome = loginOutcome(status);
      if (!outcome) {
        // Back to the Chat route an ended login interrupted, if any; otherwise the home page.
        let back = null;
        try { back = takeChatReturn(window.sessionStorage); } catch { /* no session storage */ }
        if (active === token) window.location.hash = back ?? '#/';
        return;
      }
      if (active === token) {
        clear(container);
        container.appendChild(loginScreen({ state: 'refused', outcome }));
      }
    });
  },
  leave() {
    active = null;
  },
});
