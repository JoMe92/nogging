// The Planner page (TASK-NCW-007): private planning drafts of an enrolled owner. `#/planner`
// lists them with search, New chat and archive; `#/planner/<id>` opens one to rename or archive
// it. A device that is not enrolled sees how to enrol it or pair it, never a list: a login alone
// shows no chat. Drafts make no ticket and take no planning lock; the page says so. The builders
// are pure (they take a state and callbacks), so the tests render them on the fake document.
import { cameFrom, registerView } from '../router.js';
import { message } from '../messages.js';
import { el, clear } from '../dom.js';
import {
  button, emptyState, errorState, field, input, loadingState, notice, pageHeading, panel, row, textarea, time,
} from '../components.js';
import { cleanPrefill, ideaRequests, ideaTitle, leaveForTicket } from '../new-idea.js';
import { loadGuide, localStore, starterNodes } from '../onboarding.js';
import { composerKeeper } from '../planner-resume.js';
import { deviceLabel, plannerClient } from '../planner-client.js';
import { readJson } from '../ticket-read.js';
import { mountChat } from './planner-chat-panel.js';
import { mountInterview } from './planner-interview-panel.js';
import { mountContext } from './planner-context-panel.js';
import { mountPlanPane } from './planner-artifacts-panel.js';
import { mountTransfer } from './planner-transfer-panel.js';
import { plannerPanes } from './planner-panes.js';
import { lifetimeNodes, retentionNodes } from './planner-lifetime.js';

const PRIVATE_NOTE = message('planner.privateNote');

/** The two ways in for a device that is not enrolled: enrol it, or pair it with a code. */
function enrolPanels({ onEnrol, onPair }) {
  const code = input({ name: 'code', autocomplete: 'one-time-code', inputmode: 'text', spellcheck: 'false', maxlength: '16' });
  const form = el('form', { class: 'planner-pair', on: { submit: (event) => { event.preventDefault(); onPair(code.value); } } },
    field({ id: 'planner-pair-code', label: message('planner.pairCode'), hint: message('planner.pairHint'), control: code }),
    button({ label: message('planner.pairThis'), type: 'submit' }));
  return [
    panel({ title: message('planner.notEnrolled') },
      el('p', null, message('planner.ownerNotLogin')),
      el('p', null, message('planner.enrolExplain')),
      el('div', { class: 'ds-actions' }, button({ label: message('planner.enrol'), variant: 'primary', on: { click: () => onEnrol() } }))),
    panel({ title: message('planner.pairWithEnrolled') }, form),
  ];
}

/** The page of a device that is not enrolled: what a login does not show, and the two ways in. */
export function enrolNodes({ problem = null, onEnrol, onPair }) {
  return [
    pageHeading(message('nav.planner')),
    problem ? notice({ kind: 'warning' }, el('p', null, problem)) : null,
    ...enrolPanels({ onEnrol, onPair }),
  ];
}

/**
 * The "Neue Idee" form at the top of Ideen (TASK-CAX-002): one field and two choices. Typing only
 * reports the text (`on.input`); a draft or the New ticket form follows only a press. A device that
 * is not enrolled gets the enrol and pair controls inside the form, and the planner choice waits
 * for them; the field keeps what was typed because the caller paints it from its own state.
 * @param {{idea?: string, enrolled: boolean, busy?: boolean, starters?: boolean}} state
 * @param {{input: (text: string) => void, plan: (text: string) => void, ticket: (text: string) => void,
 *          onEnrol?: () => void, onPair?: (code: string) => void}} on
 */
export function newIdeaNodes({ idea = '', enrolled, busy = false, starters = false }, on) {
  const text = textarea({ name: 'idea', rows: '4', value: idea });
  text.value = idea; // as text, never as markup
  const plan = button({ label: message('idea.plan'), variant: 'primary', class: 'new-idea-plan', on: { click: () => on.plan(text.value) } });
  const ticket = button({ label: message('idea.ticket'), class: 'new-idea-ticket', on: { click: () => on.ticket(text.value) } });
  const sync = () => {
    plan.disabled = !enrolled || busy || !ideaTitle(text.value);
    ticket.disabled = busy || !text.value.trim();
  };
  sync();
  text.addEventListener('input', () => { on.input(text.value); sync(); });
  // A starter idea only fills the field, as text; the owner still chooses what happens with it.
  const pick = (raw) => { const idea = cleanPrefill(raw); text.value = idea; on.input(idea); sync(); text.focus?.(); };
  return panel({ title: message('idea.title'), class: 'new-idea' },
    field({ id: 'new-idea-text', label: message('idea.field'), hint: message('idea.hint'), control: text }),
    el('div', { class: 'ds-actions' }, plan, ticket),
    starters ? starterNodes({ onPick: pick }) : null,
    enrolled ? null : el('div', { class: 'new-idea-enrol' },
      el('p', null, message('idea.enrolFirst')),
      ...enrolPanels({ onEnrol: on.onEnrol, onPair: on.onPair })));
}

/** One draft in the list. */
function draftRow(draft, nowMs, onArchive) {
  return row({ class: 'planner-draft' },
    el('a', { href: `#/planner/${encodeURIComponent(draft.id)}`, class: 'planner-draft-title' }, draft.title),
    el('span', { class: 'planner-draft-age' }, message('planner.changed'), time(draft.updated_at, { nowMs })),
    button({ label: draft.archived ? message('planner.restore') : message('planner.archive'), variant: 'quiet', on: { click: () => onArchive(draft) } }));
}

/** The draft list: New chat, search, the archived switch, the rows, and the devices panel. */
export function listNodes({ list, query = '', archived = false, problem = null, nowMs = Date.now(), top = null }, on) {
  const search = input({ type: 'search', name: 'q', value: query, maxlength: '120' });
  const form = el('form', { class: 'planner-search', role: 'search', on: { submit: (event) => { event.preventDefault(); on.search(search.value); } } },
    field({ id: 'planner-search', label: message('planner.searchTitle'), control: search }),
    button({ label: message('planner.search'), type: 'submit' }));
  const drafts = list?.drafts ?? [];
  const body = drafts.length
    ? el('ul', { class: 'planner-drafts' }, drafts.map((draft) => draftRow(draft, nowMs, on.archive)))
    : emptyState({ title: archived ? message('planner.noArchived') : message('planner.noDrafts'), text: query ? message('planner.noMatch') : message('planner.startNew') });
  return [
    // The idea form above is the one control that creates a draft (TASK-CS2-011).
    pageHeading(message('nav.planner')),
    top,
    el('p', { class: 'planner-note' }, PRIVATE_NOTE),
    problem ? notice({ kind: 'warning' }, el('p', null, problem)) : null,
    form,
    el('p', null, el('a', { href: archived ? '#/planner' : '#/planner?archived=1' }, archived ? message('planner.activeDrafts') : message('planner.archivedDrafts'))),
    body,
    list?.truncated ? el('p', null, message('planner.showingNewest', { shown: drafts.length, total: list.total })) : null,
  ];
}

/** The owner's devices: pair another one, revoke any of them. */
export function devicesPanel({ devices, pairing, nowMs }, on) {
  const rows = (devices ?? []).filter((d) => !d.revoked_at).map((d) => row({ class: 'planner-device' },
    el('span', null, d.label, d.current ? message('planner.currentDevice') : ''),
    el('span', null, message('planner.paired'), time(d.created_at, { nowMs })),
    button({ label: d.current ? message('planner.revokeCurrent') : message('planner.revoke'), variant: 'danger', on: { click: () => on.revoke(d) } })));
  return panel({ title: message('planner.yourDevices') },
    el('p', null, message('planner.deviceNote')),
    pairing ? notice({ kind: 'info', title: message('planner.pairingCode') },
      el('p', null, el('code', { class: 'planner-code' }, pairing.code)),
      el('p', null, message('planner.pairInstructions'), time(pairing.expires_at, { nowMs }), '.')) : null,
    el('div', { class: 'ds-actions' }, button({ label: message('planner.pairAnother'), on: { click: () => on.pairCode() } })),
    rows.length ? el('ul', { class: 'planner-devices' }, rows) : null);
}

/**
 * One draft (TASK-CFT-005): its title with ⋯ and the visible rename form. The ⋯ menu holds the
 * times, archive or restore and, when given, export with the deletion preview (`exportHref`) and
 * the retention for archived drafts (`retention`). Nothing of the former page is dropped.
 */
export function draftNodes({ draft, problem = null, nowMs = Date.now(), exportHref = null, preview = null, retention = undefined, moreOpen = false }, on) {
  const title = input({ name: 'title', value: draft.title, maxlength: '120', required: true });
  const more = el('details', { class: 'planner-more', on: { toggle: () => on.more?.(Boolean(more.open)) } },
    el('summary', { class: 'planner-more-toggle', 'aria-label': message('chat.more'), title: message('chat.more') }, '⋯'),
    el('div', { class: 'planner-more-menu' },
      el('p', null, message('planner.started'), time(draft.created_at, { nowMs }), message('planner.changedAt'), time(draft.updated_at, { nowMs }),
        draft.archived ? message('planner.archivedSuffix') : '.'),
      el('div', { class: 'ds-actions' },
        button({ label: draft.archived ? message('planner.restore') : message('planner.archive'), variant: 'quiet', on: { click: () => on.archive(draft) } })),
      exportHref ? lifetimeNodes({ draft, exportHref, preview }, on) : null,
      retention !== undefined ? retentionNodes({ retention }, on) : null));
  // A deletion waiting for its confirmation keeps the menu open, so the preview is in view.
  if (preview || moreOpen) more.setAttribute('open', '');
  return [
    el('p', null, el('a', { href: '#/planner' }, message('planner.allDrafts'))),
    pageHeading(draft.title, { actions: [more] }),
    el('p', { class: 'planner-note' }, PRIVATE_NOTE),
    problem ? notice({ kind: 'warning' }, el('p', null, problem)) : null,
    el('form', { class: 'planner-rename', on: { submit: (event) => { event.preventDefault(); on.rename(title.value); } } },
      field({ id: 'planner-title', label: message('planner.title'), control: title }),
      button({ label: message('planner.rename'), type: 'submit' })),
  ];
}

let leaveCurrent = () => {};

registerView('planner', {
  title: message('nav.planner'),
  render(container, params) {
    const api = plannerClient((url, init) => window.fetch(url, init));
    const state = { query: '', archived: params.archived === '1', problem: null, pairing: null, preview: null, pane: 'chat',
      idea: params.new === '1' ? String(params.q ?? '') : '', busy: false };
    // A repeated "Mit dem Planer ausarbeiten" for the same idea sends the same request id, so the
    // draft route answers with the draft the first press made (TASK-CAX-002).
    const requests = ideaRequests(() => window.crypto.randomUUID());
    let closed = false;
    const show = (nodes) => {
      if (closed) return;
      clear(container);
      container.append(...nodes.filter(Boolean));
    };
    const fail = (result) => show([pageHeading(message('nav.planner')), errorState({ title: message('planner.cannotAnswer'), text: result.text })]);
    const note = (result) => { state.problem = result.ok ? null : result.text; };

    const draftOn = {
      rename: async (title) => { const r = await api.rename(params.id, title, state.draft.version); note(r); if (!r.ok && r.body?.draft) state.draft = r.body.draft; paintDraft(r.ok ? r.body.draft : state.draft); },
      archive: async (draft) => { const r = await api.archive(draft.id, !draft.archived, draft.version); note(r); if (!r.ok && r.body?.draft) state.draft = r.body.draft; paintDraft(r.ok ? r.body.draft : state.draft); },
    };
    // The chat lives in one node per draft, appended after every repaint, so a rename keeps an
    // answer streaming and the composer's unsent text (TASK-NCW-008).
    let chat = null;
    const chatFor = (draft) => {
      if (chat?.draftId !== draft.id) {
        chat?.mounted.leave();
        // A draft opens on its chat; Plan and Quellen are closed sheets over it (TASK-CFT-005).
        let plan = null;
        const workspace = plannerPanes('chat', (name) => { state.pane = name; if (name === 'plan') plan?.open(); });
        const { root: host, panes } = workspace;
        const chatPane = panes.chat; const planPane = panes.plan; const sourcesPane = panes.sources;
        const readUsage = async () => (await readJson('/api/v1/usage')).body?.data ?? null;
        // The three pane roots stay mounted while hidden so tab switches preserve chat text/focus.
        const attached = mountContext(sourcesPane, { api, draftId: draft.id });
        plan = mountPlanPane(planPane, { api, draftId: draft.id });
        // The hand-over to formal planning sits below the plan it shares (TASK-NCW-020).
        const transfer = mountTransfer(planPane, { api, draftId: draft.id });
        const mounted = mountChat(chatPane, { api, draftId: draft.id, readUsage, onTurnEnd: () => attached.refresh(),
          onSuggestion: (text) => { plan.suggest(text); workspace.activate('plan'); } });
        // The guided interview is optional and offers its answers as chips in the chat, above the
        // composer, never instead of it (TASK-NCW-011, TASK-CFT-005).
        const interview = mountInterview(mounted.chips ?? chatPane, { api, draftId: draft.id });
        chat = { draftId: draft.id, host, mounted: { leave: () => { mounted.leave(); interview.leave(); attached.leave(); plan.leave(); transfer.leave(); } } };
      }
      return chat.host;
    };
    const lifetimeOn = {
      preview: async () => { const r = await api.deletion(params.id); note(r); state.preview = r.ok ? r.body.preview : null; paintDraft(state.draft); },
      cancel: () => { state.preview = null; paintDraft(state.draft); },
      remove: async (confirm) => {
        const r = await api.remove(params.id, confirm);
        if (r.ok) { window.location.hash = '#/planner'; return; }
        note(r);
        state.preview = r.body?.preview ?? null;
        paintDraft(state.draft);
      },
      retention: async (days) => {
        const r = await api.setRetention(days); note(r);
        if (r.ok && r.body?.retention) state.retention = r.body.retention;
        paintDraft(state.draft);
      },
    };
    // Retention is read only when ⋯ first opens, so opening a draft sends the requests it always did.
    const moreOn = async (open) => {
      state.moreOpen = open;
      if (!open || state.retention !== undefined || state.retentionLoading) return;
      state.retentionLoading = true;
      const r = await api.retention();
      state.retentionLoading = false;
      state.retention = r.ok ? r.body.retention : null;
      if (!closed && state.draft) paintDraft(state.draft);
    };
    const paintDraft = (draft) => {
      state.draft = draft;
      show([...draftNodes({ draft, problem: state.problem, exportHref: api.exportHref(draft.id), preview: state.preview,
        retention: state.retention, moreOpen: state.moreOpen }, { ...draftOn, ...lifetimeOn, more: moreOn }), chatFor(draft)]);
    };

    const listOn = {
      search: (q) => { state.query = q; paintList(); },
      archive: async (draft) => { note(await api.archive(draft.id, !draft.archived, draft.version)); paintList(); },
      retention: async (days) => { note(await api.setRetention(days)); paintList(); },
    };
    const paintList = async () => {
      const [list, retention] = await Promise.all([api.list({ q: state.query, archived: state.archived }), api.retention()]);
      if (!list.ok) return list.code === 'owner_required' ? start() : fail(list);
      const drafts = (list.body?.drafts?.length ?? 0) > 0 || Boolean(state.query) || state.archived;
      const guide = await guideFor(drafts);
      const [heading, ...rest] = listNodes({ list: list.body, ...state, top: ideaNode(true) }, listOn);
      show([heading, guide, ...rest,
        retention.ok ? retentionNodes({ retention: retention.body.retention }, listOn) : null]);
    };

    const enrolOn = {
      onEnrol: async () => { const r = await api.enrol(deviceLabel()); note(r); start(); },
      onPair: async (code) => { const r = await api.pair(code, deviceLabel()); note(r); start(); },
    };
    const store = () => { try { return window.sessionStorage ?? null; } catch { return null; } };
    const ideaOn = (enrolled) => ({
      ...enrolOn,
      input: (text) => { state.idea = text; },
      // One private draft through the existing route; the idea waits unsent in its composer.
      plan: async (text) => {
        if (state.busy || !enrolled || !ideaTitle(text)) return;
        state.idea = text;
        state.busy = true;
        let r;
        try {
          r = await api.create(ideaTitle(text), requests.idFor(text));
        } finally {
          state.busy = false;
        }
        if (r.ok) {
          composerKeeper(store(), r.body.draft.id).write(text.trim());
          window.location.hash = `#/planner/${encodeURIComponent(r.body.draft.id)}`;
          return;
        }
        note(r);
        start();
      },
      // The Board's existing New ticket form, filled in; nothing is created before its Create.
      ticket: (text) => {
        if (!text.trim()) return;
        state.idea = text;
        if (!leaveForTicket(store(), text)) { state.problem = message('idea.noStorage'); start(); return; }
        window.location.hash = '#/board';
      },
    });
    const ideaNode = (enrolled, starters = true) => newIdeaNodes({ idea: state.idea, enrolled, busy: state.busy, starters }, ideaOn(enrolled));
    // The five-step guide, while the project has no human ticket and the owner no draft.
    const guideFor = (drafts) => loadGuide({
      readTickets: async () => (await readJson('/api/v1/tickets')).body?.data ?? null,
      readDrafts: () => ({ ok: true, body: { drafts: drafts ? [null] : [] } }),
      storage: localStore(),
    });
    const start = async () => {
      const owner = await api.owner();
      if (!owner.ok) return fail(owner);
      if (!owner.body.enrolled) {
        return show([pageHeading(message('nav.planner')), state.problem ? notice({ kind: 'warning' }, el('p', null, state.problem)) : null,
          await guideFor(false), ideaNode(false)]);
      }
      if (!params.id) return paintList();
      const one = await api.get(params.id);
      if (!one.ok) return show([el('p', null, el('a', { href: '#/planner' }, message('planner.allDrafts'))), errorState({ title: message('planner.draftUnavailable'), text: one.text })]);
      return paintDraft(one.body.draft);
    };

    container.append(pageHeading(message('nav.planner')), loadingState());
    start();
    leaveCurrent = () => { closed = true; chat?.mounted.leave(); };
  },
  leave() {
    leaveCurrent();
  },
});

registerView('devices', {
  title: message('nav.devices'),
  render(container) {
    const api = plannerClient((url, init) => window.fetch(url, init));
    const state = { problem: null, pairing: null, back: null };
    // After an enrolment or a pairing, the way back to the page the owner came from.
    const from = cameFrom();
    const backTo = from && !/^#\/devices\b/.test(from) ? from : '#/';
    const joined = (result) => { note(result); state.back = result.ok ? backTo : null; start(); };
    const show = (nodes) => { clear(container); container.append(...nodes.filter(Boolean)); };
    const note = (result) => { state.problem = result.ok ? null : result.text; };
    const on = {
      pairCode: async () => { const result = await api.pairCode(); note(result); state.pairing = result.ok ? result.body : null; start(); },
      revoke: async (device) => {
        const what = device.current ? message('planner.thisDevice') : `“${device.label}”`;
        if (!window.confirm(message('planner.revokeConfirm', { what }))) return;
        note(await api.revoke(device.id));
        start();
      },
    };
    const start = async () => {
      const owner = await api.owner();
      if (!owner.ok) return show([pageHeading(message('nav.devices')), errorState({ title: message('planner.deviceAccessUnavailable'), text: owner.text })]);
      if (!owner.body.enrolled) return show([...enrolNodes({ problem: state.problem,
        onEnrol: async () => joined(await api.enrol(deviceLabel())),
        onPair: async (code) => joined(await api.pair(code, deviceLabel())),
      }), el('p', null, el('a', { href: '#/planner' }, message('planner.openPlanner')))]);
      const result = await api.devices();
      if (!result.ok) return show([pageHeading(message('nav.devices')), errorState({ title: message('planner.devicesUnavailable'), text: result.text })]);
      show([pageHeading(message('nav.devices')),
        state.back ? el('p', { class: 'planner-back' }, el('a', { class: 'ds-btn ds-btn-primary', href: state.back }, message('planner.back'))) : null,
        state.problem ? notice({ kind: 'warning' }, el('p', null, state.problem)) : null,
        devicesPanel({ devices: result.body.devices, pairing: state.pairing }, on)]);
    };
    show([pageHeading(message('nav.devices')), loadingState()]);
    start();
  },
});
