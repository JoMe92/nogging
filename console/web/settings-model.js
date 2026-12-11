// The pure model of the Settings area (design Decision 2): what each sub-page shows, computed from
// the answers of /api/v1/routing and /api/v1/tickets. No DOM and no fetch, so the node tests read
// them directly. Every value is plain data; the views put it into the page as text.

export const TIERS = Object.freeze(['routine', 'standard', 'complex']);
const ROLE_ORDER = Object.freeze(['lead', 'specialist', 'planning']);
const HARNESS_ORDER = Object.freeze(['claude', 'codex', 'antigravity', 'pi']);
const DEFAULT_MAX_LEADS = 5;

/** The sub-pages in order: the key is the address part, the label the submenu text. */
export const SETTINGS_PAGES = Object.freeze([
  { page: 'models', label: 'Models per tier', href: '#/settings/models' },
  { page: 'routing', label: 'Routing', href: '#/settings/routing' },
  { page: 'defaults', label: 'Defaults', href: '#/settings/defaults' },
]);

const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const asArray = (value) => (Array.isArray(value) ? value : []);

/** The line above the routing order: which routing file is in force, or that there is none. */
export function fileSummary(data) {
  const file = asObject(data?.routing_file);
  const fallback = data?.default_harness ?? 'claude';
  if (file.status === 'present') return { kind: 'present', text: `Routing file ${file.path ?? ''}`.trim() };
  if (file.status === 'invalid') {
    return { kind: 'invalid', text: `The routing file ${file.path ?? '(unknown)'} is invalid and is not used`, error: file.error ?? '' };
  }
  return { kind: 'absent', text: `No routing file: every launch uses ${fallback}.` };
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
    tiers: asArray(e.tiers).length ? e.tiers.join(', ') : 'all tiers',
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
 * from an older answer, which counts as the table.
 */
export function cellModel(raw) {
  const cell = asObject(raw);
  if (!cell.model && !cell.effort) return null;
  const overridden = [];
  if (cell.model_source === 'project') overridden.push(cell.table_model ?? 'none');
  if (cell.effort_source === 'project') overridden.push(cell.table_effort ?? 'none');
  const project = overridden.length > 0;
  return {
    model: cell.model ?? null,
    effort: cell.effort ?? null,
    source: project ? 'project' : 'table',
    sourceText: project ? `project, table: ${overridden.join(' · ')}` : 'table',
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
    return 'No project override is in force: every model and effort comes from the model table (nogg models). A project sets one in the tier_overrides key of the Nogging config file.';
  }
  return `${count === 1 ? '1 cell is' : `${count} cells are`} set by a project override (marked "project", with the table's value). The others come from the model table.`;
}

/** What each running session uses; unrecorded values show as a dash, not a guess. */
export function sessionRows(sessions) {
  return asArray(sessions).map((s) => ({
    name: s?.name ?? '(unnamed)',
    harness: s?.harness ?? null,
    model: s?.model ?? '—',
    tier: s?.tier ?? '—',
    profile: s?.profile_label ?? '—',
  }));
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
    { label: 'Default harness', value: known(r.default_harness) ?? 'not read', where: 'session_agent in the Nogging config file, or --agent on a launch; a routing file is tried first' },
    { label: 'Default backend', value: known(r.default_backend) ?? 'not read', where: 'session_backend in the Nogging config file, or --backend on a launch' },
    {
      label: 'Lead cap',
      value: capKnown ? String(cap) : `${cap} (the default; the Console did not read the setting)`,
      where: 'console.max_leads in the Nogging config file, from 1 to 5: the most live Leads of this checkout',
    },
    {
      label: 'Lead access',
      value: access === 'full-access' ? 'full-access: a Lead may commit, push and open a pull request' : 'default: the restricted profile, which cannot push',
      where: 'console.lead_access in the Nogging config file: default or full-access',
    },
  ];
}
