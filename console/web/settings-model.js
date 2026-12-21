// The pure model of the Settings area (design Decision 2): what each sub-page shows, computed from
// the answers of /api/v1/routing and /api/v1/tickets. No DOM and no fetch, so the node tests read
// them directly. Every value is plain data; the views put it into the page as text.

import { message } from './messages.js';

export const TIERS = Object.freeze(['routine', 'standard', 'complex']);
const ROLE_ORDER = Object.freeze(['lead', 'specialist', 'planning']);
const HARNESS_ORDER = Object.freeze(['claude', 'codex', 'antigravity', 'pi']);
const DEFAULT_MAX_LEADS = 5;

/** The sub-pages in order: the key is the address part, the label the submenu text. */
export const SETTINGS_PAGES = Object.freeze([
  { page: 'models', get label() { return message('settings.modelsTier'); }, href: '#/settings/models' },
  { page: 'routing', get label() { return message('settings.routing'); }, href: '#/settings/routing' },
  { page: 'defaults', get label() { return message('settings.defaults'); }, href: '#/settings/defaults' },
  { page: 'capabilities', get label() { return message('settings.capabilities'); }, href: '#/settings/capabilities' },
]);

const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const asArray = (value) => (Array.isArray(value) ? value : []);

/** The line above the routing order: which routing file is in force, or that there is none. */
export function fileSummary(data) {
  const file = asObject(data?.routing_file);
  const fallback = data?.default_harness ?? 'claude';
  if (file.status === 'present') return { kind: 'present', text: message('settings.routingFile', { path: file.path ?? '' }).trim() };
  if (file.status === 'invalid') {
    return { kind: 'invalid', text: message('settings.routingFileInvalid', { path: file.path ?? '(unknown)' }), error: file.error ?? '' };
  }
  return { kind: 'absent', text: message('settings.noRoutingFile', { harness: fallback }) };
}

/** One routing entry as display text, never markup. */
export function entryRow(entry, position) {
  const e = asObject(entry);
  const selections = Object.entries(asObject(e.models)).map(([tier, sel]) => {
    const s = asObject(sel);
    return `${tier}: ${[s.model, s.effort].filter(Boolean).join(' · ') || '—'}`;
  });
  const allow = asArray(e.allow).map((item) => {
    const efforts = asArray(item?.efforts);
    return `${item?.model ?? '?'}${efforts.length ? ` (${efforts.join(', ')})` : ''}`;
  });
  return {
    position,
    agent: e.agent ?? null,
    backend: e.backend ?? 'default',
    tiers: asArray(e.tiers).length ? e.tiers.join(', ') : message('settings.allTiers'),
    models: selections.join('; '),
    allow: allow.join('; '),
    onUnknown: e.on_unknown ?? '',
    note: e.note ?? '',
  };
}

/** The roles with entries, lead, specialist and planning first, in their written order. */
export function roleRows(roles) {
  const all = asObject(roles);
  const names = [...ROLE_ORDER.filter((name) => name in all), ...Object.keys(all).filter((name) => !ROLE_ORDER.includes(name)).sort()];
  return names.map((role) => ({ role, entries: asArray(all[role]).map((entry, index) => entryRow(entry, index + 1)) }));
}

/**
 * One cell: the model and effort with where each comes from. A key the project overrides says
 * "project, table: <the table's value>"; one it does not says "table". `model_source` is absent
 * from an older answer, which counts as the table. A Pi cell names its provider as Pi does,
 * `<provider>/<model>`, and its effort is a thinking level.
 */
export function cellModel(raw) {
  const cell = asObject(raw);
  if (!cell.model && !cell.effort) return null;
  const overridden = [];
  if (cell.model_source === 'project') overridden.push(cell.table_model ?? 'none');
  if (cell.effort_source === 'project') overridden.push(cell.table_effort ?? 'none');
  const project = overridden.length > 0;
  return {
    model: cell.model && cell.provider ? `${cell.provider}/${cell.model}` : cell.model ?? null,
    effort: cell.effort ?? null,
    source: project ? 'project' : 'table',
    sourceText: project ? message('settings.sourceBoth', { values: overridden.join(' · ') }) : message('settings.sourceTable'),
  };
}

/** The harness-by-tier table: a row per harness, a cell per tier (null when the table has none). */
export function modelTable(models) {
  const all = asObject(models);
  const harnesses = [...HARNESS_ORDER.filter((name) => name in all), ...Object.keys(all).filter((name) => !HARNESS_ORDER.includes(name)).sort()];
  return {
    tiers: TIERS,
    rows: harnesses.map((harness) => ({ harness, cells: TIERS.map((tier) => cellModel(asObject(all[harness])[tier])) })),
  };
}

/** The sentence under "Models per tier": how many project overrides are in force, in words. */
export function overrideSummary(models) {
  const count = modelTable(models).rows.flatMap((row) => row.cells).filter((cell) => cell?.source === 'project').length;
  if (count === 0) {
    return message('settings.overrideNone');
  }
  return message(count === 1 ? 'settings.overrideOne' : 'settings.overrideMany', { count });
}

/**
 * The rows of "Defaults": a label, the value in force and where it is set, read from the routing
 * answer (harness, backend) and the board answer (`settings`). A value nobody read says so.
 */
export function defaultsRows(routing, board) {
  const r = asObject(routing);
  const settings = asObject(asObject(board).settings);
  const cap = Number.isInteger(settings.max_leads) ? settings.max_leads : DEFAULT_MAX_LEADS;
  const capKnown = Number.isInteger(settings.max_leads);
  const access = settings.lead_access === 'full-access' ? 'full-access' : 'default';
  const known = (value) => (value === undefined || value === null ? null : String(value));
  return [
    { label: message('settings.defaultHarness'), value: known(r.default_harness) ?? message('settings.notReadValue'), where: message('settings.defaultHarnessWhere') },
    { label: message('settings.defaultBackend'), value: known(r.default_backend) ?? message('settings.notReadValue'), where: message('settings.defaultBackendWhere') },
    {
      label: message('settings.leadCap'),
      value: capKnown ? String(cap) : message('settings.capUnknown', { cap }),
      where: message('settings.leadCapWhere'),
    },
    {
      label: message('settings.leadAccess'),
      value: access === 'full-access' ? message('settings.fullLeadAccess') : message('settings.defaultLeadAccess'),
      where: message('settings.leadAccessWhere'),
    },
  ];
}
