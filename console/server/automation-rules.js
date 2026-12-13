// The body rule of `ticket.automation` (console-product-workspace TASK-NCW-027), apart from actions.js so
// the table there only names it. These are the browser-side bounds; `nogg ticket automation` checks
// every field again (scripts/lib/console_automation.py) and stays the authority.
export const AUTOMATION_OPS = Object.freeze(['policy', 'pause', 'resume', 'enrol', 'withdraw']);
export const AUTOMATION_DAYS = Object.freeze(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
export const AUTOMATION_AGENTS = Object.freeze(['claude', 'codex', 'pi', 'antigravity']);
export const AUTOMATION_LIMITS = Object.freeze({ reasonChars: 200, budgetMax: 10 ** 12, quotaMax: 100, capacityMax: 5,
  versionMax: 2 ** 31 - 1 });
const POLICY_KEYS = Object.freeze(['enabled', 'timezone', 'window', 'budget_tokens', 'agents', 'quota_percent', 'capacity']);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ZONE = /^(UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){1,2})$/;
// Control and invisible format characters, as nogg refuses them: the categories Cc and Cf (C0, C1,
// zero-width, bidi marks, overrides and isolates, the BOM), the line and paragraph separators, and the
// same code point ranges.
const CONTROL = new RegExp(`[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}${[[0x00, 0x1f], [0x7f, 0x9f], [0x061c, 0x061c], [0x180e, 0x180e],
  [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x2069], [0xfeff, 0xfeff]]
  .map(([low, high]) => `${String.fromCharCode(low)}-${String.fromCharCode(high)}`).join('')}]`, 'u');
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const wholeIn = (v, low, high) => v === null || (Number.isInteger(v) && v >= low && v <= high);
const subset = (v, allowed) => Array.isArray(v) && new Set(v).size === v.length && v.every((item) => allowed.includes(item));

/** A policy as the owner saved it: only its own keys, each null (unset) or well formed. */
export function validPolicy(v) {
  if (!isObject(v) || Object.keys(v).some((key) => !POLICY_KEYS.includes(key))) return false;
  if (v.enabled !== undefined && typeof v.enabled !== 'boolean') return false;
  if (v.timezone != null && !(typeof v.timezone === 'string' && v.timezone.length <= 64 && ZONE.test(v.timezone))) return false;
  if (v.window != null) {
    const w = v.window;
    if (!isObject(w) || Object.keys(w).some((key) => !['start', 'end', 'days'].includes(key))) return false;
    if (!HHMM.test(String(w.start)) || !HHMM.test(String(w.end)) || w.start === w.end) return false;
    if (w.days !== undefined && !(subset(w.days, AUTOMATION_DAYS) && w.days.length > 0)) return false;
  }
  return wholeIn(v.budget_tokens ?? null, 1, AUTOMATION_LIMITS.budgetMax) && wholeIn(v.quota_percent ?? null, 1, AUTOMATION_LIMITS.quotaMax)
    && wholeIn(v.capacity ?? null, 1, AUTOMATION_LIMITS.capacityMax) && (v.agents === undefined || subset(v.agents, AUTOMATION_AGENTS));
}

export const automationFields = Object.freeze({
  op: (v) => AUTOMATION_OPS.includes(v),
  version: (v) => Number.isInteger(v) && v >= 0 && v <= AUTOMATION_LIMITS.versionMax,
  policy: validPolicy,
  reason: (v) => typeof v === 'string' && v.length <= AUTOMATION_LIMITS.reasonChars && !CONTROL.test(v),
  target: (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(v),
  digest: (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v),
});
