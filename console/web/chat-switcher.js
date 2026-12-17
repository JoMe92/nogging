// The Chat selector (TASK-CCU-003): pick another recorded Orchestrator, Planning or Lead conversation
// without leaving Chat. It reads the session list once and changes only the route (`#/chat/<name>`);
// the Chat view then performs its existing authenticated, bounded transcript read. Nothing here
// starts, resumes, sends to or controls a session.
import { el, clear } from './dom.js';
import { field, select } from './components.js';
import { agentName, chatChoices, chatHref } from './chat.js';
import { message } from './messages.js';

const ROLE_KEYS = { orchestrator: 'chat.roleOrchestrator', planning: 'chat.rolePlanning', lead: 'chat.roleLead' };

export function roleLabel(role) {
  return ROLE_KEYS[role] ? message(ROLE_KEYS[role]) : message('chat.roleOther');
}

export function choiceLabel(choice, unread = false) {
  const text = roleLabel(choice.role) + ' · ' + agentName(choice.agent) + ' · ' + choice.name;
  const named = choice.ended ? text + ' ' + message('chat.ended') : text;
  // TASK-CX3-004: a conversation with agent messages this device has not read.
  return unread ? named + ' ' + message('chat.unreadMark') : named;
}

/**
 * @param {{current: string, sessions: () => Promise<{groups?: object}|null>, navigate: (hash: string) => void}} options
 * `sessions` resolves to the session-list `data` (or null on a failed read); `navigate` sets the route.
 * `unread` (TASK-CX3-004) is the shared unread marks: `isUnread(name)` and `subscribe(listener)`.
 */
export function createChatSwitcher({ current, sessions, navigate, compact = false, unread = null }) {
  let choices = [];
  let identity = null;
  const control = select({ options: [{ value: current, label: current }], value: current, class: 'chat-switcher-select',
    'aria-label': message('chat.switcherLabel') });
  const selected = el('p', { class: 'chat-switcher-selected', role: 'status', 'aria-live': 'polite' });
  const node = el('nav', { class: 'chat-switcher' + (compact ? ' chat-switcher-compact' : ''),
    'aria-label': message('chat.switcherLabel') }, compact ? control
      : [field({ id: 'chat-switcher', label: message('chat.switcherLabel'), control }), selected]);

  function paint() {
    const options = choices.map((choice) => ({ value: choice.name, label: choiceLabel(choice, unread?.isUnread(choice.name) === true),
      ended: choice.ended }));
    // A conversation opened by a direct link (a specialist, an unlisted session) stays shown as selected.
    if (!choices.some((choice) => choice.name === current)) options.unshift({ value: current, label: current });
    clear(control);
    // TASK-CX4-003: ended conversations sit in their own group after the others.
    let ended = null;
    for (const option of options) {
      const node = el('option', { value: option.value, selected: option.value === current }, option.label);
      if (option.ended) {
        if (!ended) control.appendChild(ended = el('optgroup', { label: message('chat.endedGroup') }));
        ended.appendChild(node);
      } else control.appendChild(node);
    }
    control.value = current;
    const choice = choices.find((item) => item.name === current);
    const role = choice?.role ?? identity?.role;
    const agent = choice?.agent ?? identity?.agent;
    selected.textContent = !compact && (role || agent) ? message('chat.selected', {
      role: role ? roleLabel(role) : message('chat.roleOther'), agent: agentName(agent), name: current }) : '';
  }

  control.addEventListener('change', () => {
    const value = control.value;
    if (value && value !== current && choices.some((choice) => choice.name === value)) navigate(chatHref(value));
  });

  const ready = Promise.resolve().then(sessions).then((data) => {
    choices = chatChoices(data?.groups);
  }).catch(() => { choices = []; }).then(paint);
  paint();
  const stopUnread = unread?.subscribe(paint) ?? (() => {});
  return { node, control, ready, stop: stopUnread, setIdentity(value) { identity = value; paint(); }, get choices() { return [...choices]; } };
}
