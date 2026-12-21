// TASK-SNC-006 (console-simple-new-chat Decision 4): the starting conversation of one pending start,
// at its own address `#/chat/start/<key>`. It is the ordinary chat layout: the owner's text as a sent
// bubble "Wird gesendet", the status "Der Chat wird gestartet" and an inactive composer. When the start
// returns a session the address is replaced (Back skips this view) by the real conversation, whose
// first row the receipt rule already shows as the owner's, so the bubble is never shown twice.
//
// Security: this view posts nothing by itself. It only waits on the tab's one `session.start` request
// (chat-starts.js), which a reload resumes with the same key. A first message that was not delivered is
// said and its text kept; nothing sends it again. A refusal shows the German sentence chosen by its code,
// never the server's text; Senden asks again with the same key until the text changes; Verwerfen drops
// the start. Every string goes in as text (dom.js).
import { el, clear } from './dom.js';
import { button, textarea } from './components.js';
import { message as msg } from './messages.js';
import { pendingNode } from './chat-pending.js';
import { inactiveComposer } from './chat-reply.js';
import { startRefusal } from './quick-capture.js';
import { startTitle, tabChatStarts } from './chat-starts.js';
import { chatPageHash, chatStartHash } from './chat-routes.js';

/** What the view shows for `entry`: gone, real, firstFailed, starting or refused. */
export function startingState(entry) {
  if (!entry) return 'gone';
  if (entry.state === 'started') return entry.first === 'failed' ? 'firstFailed' : 'real';
  return entry.state === 'failed' ? 'refused' : 'starting';
}

/**
 * Render the starting conversation of `key` into `container`; returns the function that leaves it.
 * `replace(hash)` changes the address without a history entry.
 */
export function renderStartingConversation(container, key, { starts = tabChatStarts(), backHref = '#/cockpit',
  replace = (hash) => globalThis.location.replace(hash) } = {}) {
  let closed = false;
  let shown = '';
  const status = el('p', { class: 'chat-status', role: 'status' });
  const heading = el('span', { class: 'chat-agent-name' });
  const back = el('a', { class: 'chat-back', href: backHref, 'aria-label': msg('chat.backLabel'), title: msg('chat.backLabel') }, '←');
  const header = el('header', { class: 'chat-header' }, back, el('h1', { class: 'chat-heading' }, heading), status);
  const list = el('ol', { class: 'chat-messages' });
  const notice = el('div', { class: 'chat-notices' });
  const pane = el('div', { class: 'chat-pane', role: 'region', 'aria-label': msg('chat.paneLabel') }, list);
  const dock = el('div', { class: 'chat-dock' });
  const view = el('div', { class: 'chat-view chat-starting', 'data-start': key }, header, notice,
    el('div', { class: 'chat-body' }, el('div', { class: 'chat-panel' }, el('div', { class: 'chat-pane-wrap' }, pane)), dock));
  container.append(view);

  const leaveTo = (hash) => { if (!closed) { closed = true; stop(); replace(hash); } };

  /** A refused start: its sentence, the text back in a field with Senden and Verwerfen. */
  function refusedDock(entry) {
    const field = textarea({ rows: 3, class: 'chat-start-text', value: entry.text, 'aria-label': msg('reply.textLabel') });
    field.value = entry.text;
    const send = button({ label: msg('chat.start.send'), variant: 'primary', class: 'chat-start-send' });
    const discard = button({ label: msg('chat.start.discard'), variant: 'quiet', class: 'chat-start-discard' });
    const sync = () => { send.disabled = !field.value.trim(); if (send.disabled) send.setAttribute('disabled', ''); else send.removeAttribute('disabled'); };
    field.addEventListener('input', sync);
    sync();
    send.addEventListener('click', () => {
      // The same string the entry holds, so an unchanged text keeps its key; trim only decides empty.
      const text = field.value;
      if (!text.trim() || closed) return;
      // Unchanged text resumes this start with its key; a changed text is a new start at its own address.
      const again = starts.submit({ agent: entry.agent, tier: entry.tier, text });
      if (!again.key) { void again.then((ended) => { if (!closed) say(startRefusal(ended?.code), true); }); return; }
      if (again.key !== key) { leaveTo(chatStartHash(again.key)); starts.discard(key); }
      void again.catch(() => {});
    });
    discard.addEventListener('click', () => { leaveTo('#/chat'); starts.discard(key); });
    return el('div', { class: 'chat-start-refused' }, field, el('div', { class: 'chat-reply-row' }, discard, send));
  }

  const say = (text, alert = false) => {
    clear(notice);
    if (text) notice.appendChild(el('p', { class: 'chat-start-notice', role: alert ? 'alert' : 'status' }, text));
  };

  function paint() {
    if (closed) return;
    const entry = starts?.get?.(key) ?? null;
    const now = startingState(entry);
    if (now === 'gone') return leaveTo('#/chat');
    if (now === 'real') return leaveTo(chatPageHash(entry.session));
    const sign = now + ':' + (entry.code ?? '');
    if (sign === shown) return undefined;
    shown = sign;
    heading.textContent = startTitle(entry.text || entry.title) || msg('chat.start.title');
    clear(list);
    clear(dock);
    if (now === 'starting') {
      list.appendChild(pendingNode({ id: key, text: entry.text, state: 'pending' }));
      status.textContent = msg('chat.start.starting');
      say('');
      dock.appendChild(inactiveComposer({ reason: msg('chat.start.starting') }));
    } else if (now === 'firstFailed') {
      list.appendChild(pendingNode({ id: key, text: entry.text, state: 'faded' }));
      status.textContent = msg('capture.firstFailed');
      clear(notice);
      notice.appendChild(el('p', { class: 'chat-start-notice', role: 'alert' }, msg('capture.firstFailed'), ' ',
        el('a', { class: 'chat-start-open', href: chatPageHash(entry.session) }, msg('capture.openChat'))));
      dock.appendChild(inactiveComposer());
    } else {
      status.textContent = startRefusal(entry.code);
      say(startRefusal(entry.code), true);
      dock.appendChild(refusedDock(entry));
    }
    return undefined;
  }

  const stop = starts?.subscribe?.(paint) ?? (() => {});
  paint();
  // After a reload the start is asked again with its own key; a running request is not doubled.
  if (!closed) void starts?.wait?.(key)?.then?.(() => paint(), () => paint());
  return () => { closed = true; stop(); };
}
