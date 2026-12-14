// The Planner page (TASK-NCW-007): private planning drafts of an enrolled owner. `#/planner`
// lists them with search, New chat and archive; `#/planner/<id>` opens one to rename or archive
// it. A device that is not enrolled sees how to enrol it or pair it, never a list: a login alone
// shows no chat. Drafts make no ticket and take no planning lock; the page says so. The builders
// are pure (they take a state and callbacks), so the tests render them on the fake document.
import { registerView } from '../router.js';
import { el, clear } from '../dom.js';
import {
  button, emptyState, errorState, field, input, loadingState, notice, pageHeading, panel, row, time,
} from '../components.js';
import { deviceLabel, plannerClient } from '../planner-client.js';
import { readJson } from '../ticket-read.js';
import { mountChat } from './planner-chat-panel.js';
import { mountInterview } from './planner-interview-panel.js';
import { mountContext } from './planner-context-panel.js';
import { mountPlanPane } from './planner-artifacts-panel.js';
import { mountTransfer } from './planner-transfer-panel.js';
import { plannerPanes } from './planner-panes.js';
import { lifetimeNodes, retentionNodes } from './planner-lifetime.js';

const PRIVATE_NOTE = 'Drafts are private to you and your paired devices. They create no ticket and take no planning lock.';

/** The page of a device that is not enrolled: what a login does not show, and the two ways in. */
export function enrolNodes({ problem = null, onEnrol, onPair }) {
  const code = input({ name: 'code', autocomplete: 'one-time-code', inputmode: 'text', spellcheck: 'false', maxlength: '16' });
  const form = el('form', { class: 'planner-pair', on: { submit: (event) => { event.preventDefault(); onPair(code.value); } } },
    field({ id: 'planner-pair-code', label: 'Pairing code', hint: 'Make one on a device that is enrolled: Planner, then Pair another device.', control: code }),
    button({ label: 'Pair this device', type: 'submit' }));
  return [
    pageHeading('Planner'),
    problem ? notice({ kind: 'warning' }, el('p', null, problem)) : null,
    panel({ title: 'This device is not enrolled' },
      el('p', null, 'Planning chats belong to an owner, not to a login. Logging in shows no chat of anyone.'),
      el('p', null, 'Enrol this device to start a new private history of your own, or pair it with a code to resume the history of a device you have enrolled.'),
      el('div', { class: 'ds-actions' }, button({ label: 'Enrol this device', variant: 'primary', on: { click: () => onEnrol() } }))),
    panel({ title: 'Pair with an enrolled device' }, form),
  ];
}

/** One draft in the list. */
function draftRow(draft, nowMs, onArchive) {
  return row({ class: 'planner-draft' },
    el('a', { href: `#/planner/${encodeURIComponent(draft.id)}`, class: 'planner-draft-title' }, draft.title),
    el('span', { class: 'planner-draft-age' }, 'changed ', time(draft.updated_at, { nowMs })),
    button({ label: draft.archived ? 'Restore' : 'Archive', variant: 'quiet', on: { click: () => onArchive(draft) } }));
}

/** The draft list: New chat, search, the archived switch, the rows, and the devices panel. */
export function listNodes({ list, query = '', archived = false, problem = null, nowMs = Date.now() }, on) {
  const search = input({ type: 'search', name: 'q', value: query, maxlength: '120' });
  const form = el('form', { class: 'planner-search', role: 'search', on: { submit: (event) => { event.preventDefault(); on.search(search.value); } } },
    field({ id: 'planner-search', label: 'Search drafts by title', control: search }),
    button({ label: 'Search', type: 'submit' }));
  const drafts = list?.drafts ?? [];
  const body = drafts.length
    ? el('ul', { class: 'planner-drafts' }, drafts.map((draft) => draftRow(draft, nowMs, on.archive)))
    : emptyState({ title: archived ? 'No archived drafts' : 'No drafts yet', text: query ? 'Nothing matches that search.' : 'Start one with New chat.' });
  return [
    pageHeading('Planner', { actions: [button({ label: 'New chat', variant: 'primary', on: { click: () => on.create() } })] }),
    el('p', { class: 'planner-note' }, PRIVATE_NOTE),
    problem ? notice({ kind: 'warning' }, el('p', null, problem)) : null,
    form,
    el('p', null, el('a', { href: archived ? '#/planner' : '#/planner?archived=1' }, archived ? 'Show active drafts' : 'Show archived drafts')),
    body,
    list?.truncated ? el('p', null, `Showing the newest ${drafts.length} of ${list.total}. Search to find the others.`) : null,
  ];
}

/** The owner's devices: pair another one, revoke any of them. */
export function devicesPanel({ devices, pairing, nowMs }, on) {
  const rows = (devices ?? []).filter((d) => !d.revoked_at).map((d) => row({ class: 'planner-device' },
    el('span', null, d.label, d.current ? ' (this device)' : ''),
    el('span', null, 'paired ', time(d.created_at, { nowMs })),
    button({ label: d.current ? 'Revoke this device' : 'Revoke', variant: 'danger', on: { click: () => on.revoke(d) } })));
  return panel({ title: 'Your devices' },
    el('p', null, 'A pairing code works once, for five minutes. Revoking a device ends its access to these drafts at once; its login stays.'),
    pairing ? notice({ kind: 'info', title: 'Pairing code' },
      el('p', null, el('code', { class: 'planner-code' }, pairing.code)),
      el('p', null, 'Type it on the other device under Planner, Pair with an enrolled device. It expires ', time(pairing.expires_at, { nowMs }), '.')) : null,
    el('div', { class: 'ds-actions' }, button({ label: 'Pair another device', on: { click: () => on.pairCode() } })),
    rows.length ? el('ul', { class: 'planner-devices' }, rows) : null);
}

/** One draft: its title with a rename form, its times, archive or restore. */
export function draftNodes({ draft, problem = null, nowMs = Date.now() }, on) {
  const title = input({ name: 'title', value: draft.title, maxlength: '120', required: true });
  return [
    el('p', null, el('a', { href: '#/planner' }, 'All drafts')),
    pageHeading(draft.title),
    el('p', { class: 'planner-note' }, PRIVATE_NOTE),
    problem ? notice({ kind: 'warning' }, el('p', null, problem)) : null,
    el('p', null, 'Started ', time(draft.created_at, { nowMs }), ', changed ', time(draft.updated_at, { nowMs }),
      draft.archived ? '. Archived.' : '.'),
    el('form', { class: 'planner-rename', on: { submit: (event) => { event.preventDefault(); on.rename(title.value); } } },
      field({ id: 'planner-title', label: 'Title', control: title }),
      button({ label: 'Rename', type: 'submit' })),
    el('div', { class: 'ds-actions' },
      button({ label: draft.archived ? 'Restore' : 'Archive', variant: 'quiet', on: { click: () => on.archive(draft) } })),
  ];
}

let leaveCurrent = () => {};

registerView('planner', {
  title: 'Planner',
  render(container, params) {
    const api = plannerClient((url, init) => window.fetch(url, init));
    const state = { query: '', archived: params.archived === '1', problem: null, pairing: null, preview: null, pane: 'chat' };
    let closed = false;
    const show = (nodes) => {
      if (closed) return;
      clear(container);
      container.append(...nodes.filter(Boolean));
    };
    const fail = (result) => show([pageHeading('Planner'), errorState({ title: 'The planner cannot answer', text: result.text })]);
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
        const workspace = plannerPanes(state.pane, (name) => { state.pane = name; });
        const { root: host, panes } = workspace;
        const chatPane = panes.chat; const planPane = panes.plan; const sourcesPane = panes.sources;
        const readUsage = async () => (await readJson('/api/v1/usage')).body?.data ?? null;
        // The three pane roots stay mounted while hidden so tab switches preserve chat text/focus.
        const attached = mountContext(sourcesPane, { api, draftId: draft.id });
        const plan = mountPlanPane(planPane, { api, draftId: draft.id });
        // The hand-over to formal planning sits below the plan it shares (TASK-NCW-020).
        const transfer = mountTransfer(planPane, { api, draftId: draft.id });
        const mounted = mountChat(chatPane, { api, draftId: draft.id, readUsage, onTurnEnd: () => attached.refresh(),
          onSuggestion: (text) => { plan.suggest(text); workspace.activate('plan'); } });
        // The guided interview is optional and sits after the chat, never instead of it (TASK-NCW-011).
        const interview = mountInterview(chatPane, { api, draftId: draft.id });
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
    };
    const paintDraft = (draft) => {
      state.draft = draft;
      show([...draftNodes({ draft, problem: state.problem }, draftOn), chatFor(draft),
        lifetimeNodes({ draft, exportHref: api.exportHref(draft.id), preview: state.preview }, lifetimeOn)]);
    };

    const listOn = {
      search: (q) => { state.query = q; paintList(); },
      create: async () => {
        const r = await api.create(null, window.crypto.randomUUID());
        if (r.ok) window.location.hash = `#/planner/${encodeURIComponent(r.body.draft.id)}`;
        else { note(r); paintList(); }
      },
      archive: async (draft) => { note(await api.archive(draft.id, !draft.archived, draft.version)); paintList(); },
      retention: async (days) => { note(await api.setRetention(days)); paintList(); },
    };
    const paintList = async () => {
      const [list, retention] = await Promise.all([api.list({ q: state.query, archived: state.archived }), api.retention()]);
      if (!list.ok) return list.code === 'owner_required' ? start() : fail(list);
      show([...listNodes({ list: list.body, ...state }, listOn),
        retention.ok ? retentionNodes({ retention: retention.body.retention }, listOn) : null]);
    };

    const enrolOn = {
      onEnrol: async () => { const r = await api.enrol(deviceLabel()); note(r); start(); },
      onPair: async (code) => { const r = await api.pair(code, deviceLabel()); note(r); start(); },
    };
    const start = async () => {
      const owner = await api.owner();
      if (!owner.ok) return fail(owner);
      if (!owner.body.enrolled) return show(enrolNodes({ problem: state.problem, ...enrolOn }));
      if (!params.id) return paintList();
      const one = await api.get(params.id);
      if (!one.ok) return show([el('p', null, el('a', { href: '#/planner' }, 'All drafts')), errorState({ title: 'This draft is not available', text: one.text })]);
      return paintDraft(one.body.draft);
    };

    container.append(pageHeading('Planner'), loadingState());
    start();
    leaveCurrent = () => { closed = true; chat?.mounted.leave(); };
  },
  leave() {
    leaveCurrent();
  },
});

registerView('devices', {
  title: 'Devices',
  render(container) {
    const api = plannerClient((url, init) => window.fetch(url, init));
    const state = { problem: null, pairing: null };
    const show = (nodes) => { clear(container); container.append(...nodes.filter(Boolean)); };
    const note = (result) => { state.problem = result.ok ? null : result.text; };
    const on = {
      pairCode: async () => { const result = await api.pairCode(); note(result); state.pairing = result.ok ? result.body : null; start(); },
      revoke: async (device) => {
        const what = device.current ? 'this device' : `“${device.label}”`;
        if (!window.confirm(`Revoke ${what}? It loses access to these drafts at once and needs a new pairing code to return. Its Console login stays.`)) return;
        note(await api.revoke(device.id));
        start();
      },
    };
    const start = async () => {
      const owner = await api.owner();
      if (!owner.ok) return show([pageHeading('Devices'), errorState({ title: 'Device access is not available', text: owner.text })]);
      if (!owner.body.enrolled) return show([...enrolNodes({ problem: state.problem,
        onEnrol: async () => { note(await api.enrol(deviceLabel())); start(); },
        onPair: async (code) => { note(await api.pair(code, deviceLabel())); start(); },
      }), el('p', null, el('a', { href: '#/planner' }, 'Open Planner'))]);
      const result = await api.devices();
      if (!result.ok) return show([pageHeading('Devices'), errorState({ title: 'Devices are not available', text: result.text })]);
      show([pageHeading('Devices'), state.problem ? notice({ kind: 'warning' }, el('p', null, state.problem)) : null,
        devicesPanel({ devices: result.body.devices, pairing: state.pairing }, on)]);
    };
    show([pageHeading('Devices'), loadingState()]);
    start();
  },
});
