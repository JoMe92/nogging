// The notification opt-in on Mehr (console-agentic-ux Decision 10). An enrolled device chooses
// "Aus", "Braucht dich" or "Braucht dich und Info"; the browser's push subscription is made with
// the host's public VAPID key and only its endpoint goes to the Console. Off on the host
// (`console.notifications`), the control says so and offers nothing; on a device that is not
// enrolled it asks for the enrolment first and links Geräte. Off on the device, one button turns
// on "Braucht dich"; the choice of topics shows only once on (console-simplify-stage-2 TASK-CS2-016). With a choice on, the device may also choose "Neue
// Antworten des Orchestrators" (console-chat-ux-3 Decision 5), off until the owner turns it on.
// The browser objects come in through `env`, so the control is tested without a browser.
import { el, clear } from './dom.js';
import { message } from './messages.js';

export const BASE = '/api/v1/planner/owner/notifications';
export const CHOICES = Object.freeze(['off', 'needs_you', 'all']);

/** What the status answer allows: `{state: 'off' | 'enrol' | 'error' | 'ready', choice?, replies?, key?}`. */
export function stateOf(answer) {
  if (!answer) return { state: 'error' };
  if (answer.status === 503 && answer.body?.error?.code === 'unavailable') return { state: 'off' };
  if (answer.status === 403 && answer.body?.error?.code === 'owner_required') return { state: 'enrol' };
  if (answer.status !== 200 || typeof answer.body?.public_key !== 'string') return { state: 'error' };
  const choice = answer.body.subscribed && CHOICES.includes(answer.body.kind) ? answer.body.kind : 'off';
  return { state: 'ready', choice, replies: choice !== 'off' && answer.body.replies === true, key: answer.body.public_key };
}

/** The fetch side: `{status, body}` per call; a POST first fetches this session's CSRF token. */
export function notificationApi(fetchFn) {
  const answer = async (response) => ({ status: response.status, body: await response.json().catch(() => null) });
  return {
    status: () => fetchFn(BASE, { credentials: 'same-origin', cache: 'no-store' }).then(answer, () => null),
    async post(path, body) {
      const token = await fetchFn('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' });
      if (!token.ok) return answer(token);
      const csrf = (await token.json())?.token;
      if (typeof csrf !== 'string' || !csrf) return null;
      return answer(await fetchFn(`${BASE}/${path}`, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nogg-Csrf': csrf }, body: JSON.stringify(body),
      }));
    },
  };
}

/** Whether a subscription's key (an ArrayBuffer, or none) is this one. */
function sameKey(given, bytes) {
  if (!given) return false;
  const other = new Uint8Array(given);
  return other.length === bytes.length && other.every((b, i) => b === bytes[i]);
}

const keyBytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/**
 * @param {{api: ReturnType<typeof notificationApi>, env: {registration: () => Promise<any>, permission: () => Promise<string>, supported: boolean}}} options
 */
export function buildNotificationControl({ api, env }) {
  const box = el('div', { class: 'nav-notifications' });
  const show = (...nodes) => {
    clear(box);
    box.append(el('p', { class: 'nav-notifications-title' }, message('notify.title')), ...nodes);
  };
  const say = (key) => show(el('p', { class: 'nav-notifications-note' }, message(key)));

  async function change(controls, choice, replies, key) {
    for (const control of controls) control.disabled = true;
    let ok = false;
    let denied = false;
    try {
      const registration = await env.registration();
      const existing = await registration?.pushManager?.getSubscription?.();
      if (choice === 'off') {
        await existing?.unsubscribe?.();
        ok = (await api.post('unsubscribe', {}))?.status === 200;
      } else if ((await env.permission()) === 'granted') {
        // A subscription made with an earlier host key would be refused by the push service.
        const reuse = existing && sameKey(existing.options?.applicationServerKey, keyBytes(key));
        if (existing && !reuse) await existing.unsubscribe?.();
        const sub = reuse ? existing : await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
        ok = (await api.post('subscribe', { endpoint: sub.endpoint, kind: choice, replies }))?.status === 200;
      } else {
        denied = true;
      }
    } catch {
      ok = false;
    }
    for (const control of controls) control.disabled = false;
    return ok ? render() : render(message(denied ? 'notify.denied' : 'notify.failed'));
  }

  async function render(note = null) {
    if (!env.supported) return say('notify.unsupported');
    const found = stateOf(await api.status());
    if (found.state === 'off') return say('notify.off');
    if (found.state === 'enrol') {
      return show(el('p', { class: 'nav-notifications-note' }, message('notify.enrol'), ' ', el('a', { href: '#/devices' }, message('nav.devices'))));
    }
    if (found.state === 'error') return say('notify.failed');
    // Off: one tap subscribes to what needs the owner; the choice of topics shows only once on.
    if (found.choice === 'off') {
      const on = el('button', { type: 'button', class: 'ds-btn ds-btn-primary nav-notifications-on' }, message('notify.turnOn'));
      on.addEventListener('click', () => change([on], 'needs_you', false, found.key));
      return show(on, el('p', { class: 'nav-notifications-note' }, note ?? message('notify.hint')));
    }
    const select = el('select', { class: 'nav-notifications-choice', 'aria-label': message('notify.title') },
      ...CHOICES.map((choice) => el('option', { value: choice }, message(choice === 'off' ? 'notify.off.choice' : `notify.${choice}`))));
    select.value = found.choice;
    const nodes = [select];
    const controls = [select];
    const replyBox = el('input', { type: 'checkbox', class: 'nav-notifications-replies' });
    replyBox.checked = found.replies;
    controls.push(replyBox);
    nodes.push(el('label', { class: 'nav-notifications-replies-label' }, replyBox, ' ', message('notify.replies')));
    replyBox.addEventListener('change', () => change(controls, found.choice, replyBox.checked === true, found.key));
    select.addEventListener('change', () => change(controls, select.value, select.value !== 'off' && found.replies, found.key));
    return show(...nodes, el('p', { class: 'nav-notifications-note' }, note ?? message('notify.hint')));
  }

  return { node: box, render };
}
