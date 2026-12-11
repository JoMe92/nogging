// The login view. A login link is `http://<addr>:<port>/#login=<code>`: the code rides in the
// fragment, so it never reaches a server log or a Referer. This view reads it, removes it
// from the address with history.replaceState before anything else happens, posts it once to
// /api/v1/login, and opens the overview when the Console answers with a session cookie.
import { registerView } from './router.js';
import { clear } from './dom.js';
import { emptyState, errorState, loadingState } from './components.js';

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
 * What the view says after the Console answered a login, by HTTP status.
 * @param {number} status 0 when the request did not reach the Console
 * @returns {{title: string, text: string, hint?: string} | null} null on success
 */
export function loginOutcome(status) {
  if (status >= 200 && status < 300) return null;
  if (status === 429) {
    return { title: 'Too many attempts', text: 'The Console refuses logins for a minute after repeated failures. Wait, then use a fresh link from', hint: 'nogg console login' };
  }
  if (status === 0) {
    return { title: 'The Console did not answer', text: 'Check that it is running, then use a fresh link from', hint: 'nogg console login' };
  }
  return { title: 'This link does not work', text: 'A login link works once and for 10 minutes. Print a fresh one at your own terminal with', hint: 'nogg console login' };
}

const INSTRUCTIONS = {
  title: 'Log in',
  text: 'The Console opens with a one-time link printed on the operator’s own terminal. Run',
  hint: 'nogg console login',
};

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
  title: 'Log in',
  render(container) {
    const token = {};
    active = token;
    const code = loginCodeFrom(window.location.hash);
    if (window.location.hash.startsWith('#login=')) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    if (!code || posted.has(code)) {
      container.appendChild(emptyState(INSTRUCTIONS));
      return;
    }
    posted.add(code);
    container.appendChild(loadingState({ title: 'Logging in', text: 'Checking the one-time link…' }));
    redeem(code).then((status) => {
      const outcome = loginOutcome(status);
      if (!outcome) {
        if (active === token) window.location.hash = '#/';
        return;
      }
      if (active === token) {
        clear(container);
        container.appendChild(errorState(outcome));
      }
    });
  },
  leave() {
    active = null;
  },
});
