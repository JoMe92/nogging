// The Usage page's pure model (console-observability Decisions 5 and 6): what each quota window
// says in words, the bar's value, and the token rows. No DOM and no read. Unknown and stale are
// said in words and carry no bar value, so they can never look like 0 %; tokens are counts, and
// nothing here knows a price. Every string from an answer stays text in the view.
import { formatAge } from './format.js';

/** How often the page asks the Console, the pace of the shared read (Decision 2). */
export const USAGE_POLL_MS = 60_000;

const BEAD_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const asArray = (value) => (Array.isArray(value) ? value : []);

export const HARNESS_STATE_TEXT = Object.freeze({
  ok: 'Read',
  stale: 'Stale',
  unknown: 'Unknown',
  not_sampled: 'Not sampled',
  unavailable: 'Not readable',
});

const agoText = (iso, nowMs) => {
  const age = formatAge(iso, nowMs);
  return age ? (age === 'now' ? 'just now' : `${age} ago`) : '';
};

/** "in 2 h" for a time ahead of `nowMs`, "now" when it has passed or cannot be read. */
export function untilText(iso, nowMs) {
  const at = Date.parse(iso ?? '');
  if (Number.isNaN(at) || at <= nowMs) return 'now';
  const minutes = Math.ceil((at - nowMs) / 60_000);
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `in ${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
  return `in ${Math.floor(hours / 24)} d`;
}

/**
 * One window as the page shows it. `bar` is the used share for the bar and exists only for a
 * known window; every other state has `bar: null` and says why in `note`.
 */
export function windowView(window, nowMs) {
  const state = window?.state === 'known' || window?.state === 'stale' ? window.state : 'unknown';
  const share = state === 'known' && Number.isFinite(window.used_percent) ? Math.min(100, Math.max(0, window.used_percent)) : null;
  const known = share !== null;
  const read = agoText(window?.observed_at, nowMs);
  let note;
  if (known) note = window.stale ? `Last read ${read}; older than its freshness limit` : (read ? `Read ${read}` : 'Read now');
  else if (state === 'stale') note = `Stale: last read ${read || 'a while ago'}, so no share is shown`;
  else note = `Unknown${window?.reason ? `: ${window.reason}` : ''}`;
  return {
    key: String(window?.bucket ?? 'window'),
    label: String(window?.label ?? window?.bucket ?? 'Window'),
    known,
    bar: known ? share : null,
    usedText: known ? `${Number.isInteger(share) ? share : share.toFixed(1)} % used` : (state === 'stale' ? 'Stale' : 'Unknown'),
    resetText: known && window.resets_at ? `Resets ${untilText(window.resets_at, nowMs)}` : null,
    resetAt: known ? window.resets_at ?? null : null,
    observedAt: typeof window?.observed_at === 'string' ? window.observed_at : null,
    note,
    hint: typeof window?.hint === 'string' && window.hint ? window.hint : null,
  };
}

/** The four harnesses of an answer, in the order the verb gave them. */
export function harnessViews(data, nowMs) {
  return asArray(data?.quota?.harnesses).filter((item) => item && typeof item === 'object').map((item) => {
    const state = Object.hasOwn(HARNESS_STATE_TEXT, item.state) ? item.state : 'unknown';
    const windows = asArray(item.windows).map((window) => windowView(window, nowMs));
    let summary = null;
    if (state === 'unknown') summary = 'Whether this provider is available is not known; each window says why.';
    else if (state === 'not_sampled') summary = 'No local reading exists yet. Nothing is sampled from the Console.';
    else if (state === 'unavailable') summary = 'The reading could not be taken; the others still answer.';
    else if (state === 'stale') summary = `The last reading is ${agoText(new Date(nowMs - (Number(item.age_seconds) || 0) * 1000).toISOString(), nowMs) || 'old'}.`;
    return {
      key: String(item.harness ?? ''),
      label: String(item.label ?? item.harness ?? ''),
      state,
      stateText: HARNESS_STATE_TEXT[state],
      group: typeof item.model_group === 'string' && item.model_group ? item.model_group : null,
      summary,
      command: typeof item.command === 'string' && item.command ? item.command : null,
      windows,
    };
  });
}

/** A token count as a figure with thin grouping, and a plus when some counts were not reported. */
export const tokenText = (count, partial = false) => {
  const value = Number.isInteger(count) && count >= 0 ? count : 0;
  return `${value.toLocaleString('en-US')}${partial ? '+' : ''}`;
};

/**
 * The rows of one token window: a row per runtime and, below it, one per model.
 * @param {{runtimes?: unknown[]} | null | undefined} window `today` or `week` of the tokens section
 * @returns {{key: string, runtime: string, model: string | null, input: string, output: string, cache: string, total: string, partial: boolean}[]}
 */
export function tokenRows(window) {
  const rows = [];
  for (const runtime of asArray(window?.runtimes)) {
    if (!runtime || typeof runtime !== 'object') continue;
    const cells = (item) => ({
      input: tokenText(item.input_tokens, item.partial), output: tokenText(item.output_tokens, item.partial),
      cache: tokenText(item.cache_read_tokens, false), total: tokenText(item.total_tokens, item.partial), partial: Boolean(item.partial),
    });
    rows.push({ key: `r:${runtime.runtime}`, runtime: String(runtime.runtime ?? 'unknown'), model: null, ...cells(runtime) });
    for (const model of asArray(runtime.models)) {
      if (model && typeof model === 'object') rows.push({ key: `m:${runtime.runtime}:${model.model}`, runtime: String(runtime.runtime ?? 'unknown'), model: String(model.model ?? 'unknown'), ...cells(model) });
    }
  }
  return rows;
}

/** The top Beads of the week, each with a link to its ticket page when its id is a plain Bead id. */
export function topBeadRows(data) {
  return asArray(data?.tokens?.top_beads).filter((item) => item && typeof item === 'object').map((item) => ({
    key: String(item.bead),
    bead: String(item.bead ?? ''),
    href: typeof item.bead === 'string' && BEAD_ID.test(item.bead) ? `#/ticket/${item.bead}` : null,
    total: tokenText(item.total_tokens, item.partial),
    runtimes: asArray(item.runtimes).map(String).join(', '),
  }));
}

/** What a failed tokens section says, or "" when it is fine. */
export function tokensUnavailableText(data) {
  const section = data?.tokens;
  if (!section || section.state === 'ok') return '';
  return section.error === 'store_absent'
    ? 'No token store exists on this host yet, so no tokens are counted.'
    : 'The token store could not be read just now.';
}
