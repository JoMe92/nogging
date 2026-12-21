// The Chat switcher (TASK-CCU-003; console-chat-first-stage-3 Decision 5, TASK-CFT-003): the
// conversation title opens a sheet that lists the recorded Orchestrator, Planning and Lead
// conversations grouped by role (Orchestrator, Planer, Leads, Meine Planer-Chats on an enrolled
// device, Beendet). It reads the session list once, and the owner's drafts only when the sheet first
// opens. Choosing an entry changes only the route (`#/chat/<name>` or `#/planner/<id>`); the Chat view
// then performs its existing authenticated, bounded transcript read. Nothing here starts, resumes,
// sends to or controls a session. Every name and title goes in as text, never as markup.
import { el, clear } from './dom.js';
import { agentName, chatChoices, chatHref } from './chat.js';
import { message } from './messages.js';
import { cleanHidden } from './hidden-chars.js';
import { pendingEntries, tabChatStarts } from './chat-starts.js';

/** TASK-SNC-005: a pending start's row text, "<first line> · wird gestartet" or "· nicht gestartet". */
export function pendingLabel(entry) {
  return cleanHidden(String(entry.title ?? ''), { replace: ' ' }) + ' · ' + message(entry.failed ? 'chat.pendingFailed' : 'chat.pendingStarting');
}

const ROLE_KEYS = { orchestrator: 'chat.roleOrchestrator', planning: 'chat.rolePlanning', lead: 'chat.roleLead' };
/** At most this many of the owner's drafts are listed, newest first. */
export const SWITCHER_DRAFTS = 10;

export function roleLabel(role) {
  return ROLE_KEYS[role] ? message(ROLE_KEYS[role]) : message('chat.roleOther');
}

export function choiceLabel(choice, unread = false) {
  const text = roleLabel(choice.role) + ' · ' + agentName(choice.agent) + ' · ' + choice.name;
  const named = choice.ended ? text + ' ' + message('chat.ended') : text;
  // TASK-CX3-004: a conversation with agent messages this device has not read.
  return unread ? named + ' ' + message('chat.unreadMark') : named;
}

const draftTitle = (draft) => cleanHidden(String(draft?.title || draft?.id || ''), { replace: ' ' }).slice(0, 120);

/**
 * The sheet's groups: `[{key, title, entries: [{href, label, name?, current}]}]`, empty groups left
 * out. `drafts` is the owner's draft list, or null on a device that is not enrolled (no group then).
 * A conversation opened by a direct link that the list does not name leads, as the current entry.
 */
export function switcherGroups(choices, { current = '', drafts = null, identity = null, isUnread = () => false, pending = [] } = {}) {
  const entry = (choice) => ({ name: choice.name, href: chatHref(choice.name), current: choice.name === current,
    label: choiceLabel(choice, isUnread(choice.name) === true) });
  // TASK-SNC-005: this tab's pending starts lead, until the listed session replaces each one.
  const listed = new Set(choices.map((choice) => choice.name));
  const groups = [{ key: 'pending', title: message('chat.switcher.pending'), entries: pending
    .filter((p) => !(p.session && listed.has(p.session)))
    .map((p) => ({ key: p.key, pending: true, href: p.session ? chatHref(p.session) : '', current: false, label: pendingLabel(p) })) }];
  if (current && !choices.some((choice) => choice.name === current)) {
    groups.push({ key: 'current', title: message('chat.switcher.current'),
      entries: [entry({ name: current, role: identity?.role, agent: identity?.agent, ended: false })] });
  }
  const running = (role) => choices.filter((choice) => !choice.ended && choice.role === role).map(entry);
  groups.push({ key: 'orchestrator', title: message('chat.switcher.orchestrator'), entries: running('orchestrator') });
  groups.push({ key: 'planning', title: message('chat.switcher.planning'), entries: running('planning') });
  groups.push({ key: 'lead', title: message('chat.switcher.lead'), entries: running('lead') });
  if (Array.isArray(drafts)) {
    const own = drafts.filter((draft) => typeof draft?.id === 'string' && draft.id && !draft.archived)
      .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')))
      .slice(0, SWITCHER_DRAFTS)
      .map((draft) => ({ href: '#/planner/' + encodeURIComponent(draft.id), label: draftTitle(draft), current: false }));
    groups.push({ key: 'drafts', title: message('chat.switcher.drafts'), entries: own });
  }
  groups.push({ key: 'ended', title: message('chat.endedGroup'), entries: choices.filter((choice) => choice.ended).map(entry) });
  return groups.filter((group) => group.entries.length > 0);
}

/**
 * @param {{current: string, sessions: () => Promise<{groups?: object}|null>, navigate: (hash: string) => void}} options
 * `sessions` resolves to the session-list `data` (or null on a failed read); `navigate` sets the route.
 * `unread` (TASK-CX3-004) is the shared unread marks: `isUnread(name)` and `subscribe(listener)`.
 * `drafts` resolves to the owner's drafts, or null when this device is not enrolled; it is called once,
 * when the sheet first opens. The session list is re-read on `show` once older than 15 s (`now` is
 * injectable); a failed read shows a notice with a retry instead of an empty sheet.
 */
export const SWITCHER_MAX_AGE_MS = 15000;

/**
 * TASK-HS6-008 (Decision 8): the switcher's own session-list reader. Its first read may share the page's
 * one read (`shared`); every later read (older than 15 s, or "Erneut versuchen") asks again (`fresh`).
 */
export function switcherSessions(shared, fresh) {
  let first = true;
  return () => {
    if (!first) return fresh();
    first = false;
    return shared();
  };
}

export function createChatSwitcher({ current, sessions, navigate, unread = null, drafts = null, pending = tabChatStarts(), focus = (node) => node?.focus?.(), now = () => Date.now() }) {
  let choices = [];
  let readAt = -Infinity;
  let failed = false;
  let reading = null;
  let identity = null;
  let ownDrafts = null;
  let draftsRead = null;
  let opener = null;
  const list = el('div', { class: 'chat-switcher-list' });
  const close = el('button', { type: 'button', class: 'ds-btn ds-btn-quiet chat-switcher-close' }, message('agents.sheet.close'));
  const node = el('div', { class: 'chat-switcher', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'chat-switcher-title', hidden: '' },
    el('div', { class: 'chat-switcher-panel' },
      el('div', { class: 'chat-switcher-head' }, el('h2', { id: 'chat-switcher-title' }, message('chat.switcherLabel')), close),
      list));
  const isOpen = () => !node.hasAttribute('hidden');
  const groups = () => switcherGroups(choices, { current, drafts: ownDrafts, identity, isUnread: (name) => unread?.isUnread(name) === true,
    pending: pendingEntries(pending, choices.map((choice) => choice.name)) });

  function hide() {
    if (!isOpen()) return;
    node.setAttribute('hidden', '');
    focus(opener);
  }

  function choose(href) {
    hide();
    if (href && href !== chatHref(current)) navigate(href);
  }

  function paint() {
    clear(list);
    if (failed) {
      // TASK-HS3-006: a failed read is said, with a retry; the last known list stays below it.
      list.appendChild(el('div', { class: 'chat-switcher-failed', role: 'status' },
        el('span', {}, message('chat.switcher.failed')),
        el('button', { type: 'button', class: 'ds-btn ds-btn-quiet chat-switcher-retry', on: { click: () => read() } }, message('chat.switcher.retry'))));
    }
    for (const group of groups()) {
      list.appendChild(el('section', { class: 'chat-switcher-group', 'data-group': group.key },
        el('h3', { class: 'chat-switcher-group-title' }, group.title),
        el('ul', { class: 'chat-switcher-entries' }, group.entries.map((entry) => el('li', {},
          el('button', { type: 'button', class: 'chat-switcher-entry', 'data-href': entry.href,
            ...(entry.current ? { 'aria-current': 'true' } : {}), on: { click: () => choose(entry.href) } }, entry.label))))));
    }
  }

  close.addEventListener('click', hide);
  node.addEventListener('click', (event) => { if (event?.target === node) hide(); });
  node.addEventListener('keydown', (event) => { if (event?.key === 'Escape') hide(); });

  // TASK-HS3-006: the session list is read at creation and again at each opening once it is
  // older than SWITCHER_MAX_AGE_MS, so a Planner started meanwhile is listed on reopen.
  function read() {
    if (reading) return reading;
    reading = Promise.resolve().then(sessions).then((data) => {
      if (!data) throw new Error('no session list');
      choices = chatChoices(data.groups);
      pending?.seen?.(choices.map((choice) => choice.name));
      failed = false;
      readAt = now();
    }).catch(() => { failed = true; }).then(() => { reading = null; paint(); });
    return reading;
  }
  const ready = read();
  paint();
  const stopUnread = unread?.subscribe(paint) ?? (() => {});
  const stopPending = pending?.subscribe?.(paint) ?? (() => {});
  return {
    node, close, ready,
    stop: () => { stopUnread(); stopPending(); },
    get open() { return isOpen(); },
    get choices() { return [...choices]; },
    get groups() { return groups(); },
    setIdentity(value) { identity = value; paint(); },
    /** Open the sheet; the first opening reads the owner's drafts once. Returns when they are in. */
    show(from = null) {
      opener = from;
      paint();
      node.removeAttribute('hidden');
      focus(close);
      if (typeof drafts === 'function' && !draftsRead) {
        draftsRead = Promise.resolve().then(drafts).then((value) => { ownDrafts = Array.isArray(value) ? value : null; })
          .catch(() => { ownDrafts = null; }).then(paint);
      }
      const fresh = failed || now() - readAt > SWITCHER_MAX_AGE_MS ? read() : Promise.resolve();
      return Promise.all([draftsRead, fresh]).then(() => {});
    },
    get failed() { return failed; },
    retry: () => read(),
    hide,
  };
}
