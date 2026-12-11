// The health panel's pure model (console-observability Decision 4): one line per section of
// `nogg api health` with its level and a sentence. No DOM and no read: the view
// (views/cockpit.js) builds nodes from what this returns, and every string from an answer stays
// text there. A section that could not be read is the level `unknown` and says so in words.
import { GROUPS, describeTime, formatAge } from './format.js';

/** How often "Today" asks the Console for the health, the pace of its shared read (Decision 2). */
export const HEALTH_POLL_MS = 15_000;

/** The words of a level and the chip colour it takes; a chip carries the words, never colour alone. */
export const HEALTH_LEVELS = Object.freeze({
  ok: { text: 'OK', status: 'ready' },
  watch: { text: 'Watch', status: 'in_progress' },
  act: { text: 'Act now', status: 'blocked' },
  unknown: { text: 'Unknown', status: 'unknown' },
});

/** The sections in the order of the panel, with the label of each line. */
export const HEALTH_SECTIONS = Object.freeze([
  { key: 'host', label: 'Host' },
  { key: 'tests', label: 'Tests' },
  { key: 'loops', label: 'Loops' },
  { key: 'pause', label: 'Pause' },
  { key: 'sessions', label: 'Sessions' },
  { key: 'sync', label: 'Develop' },
]);

const asArray = (value) => (Array.isArray(value) ? value : []);
const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const ago = (iso, nowMs) => {
  const age = formatAge(iso, nowMs);
  return age ? (age === 'now' ? 'just now' : `${age} ago`) : '';
};
const inTime = (iso, nowMs) => {
  const at = Date.parse(iso ?? '');
  if (Number.isNaN(at)) return '';
  const minutes = Math.ceil((at - nowMs) / 60_000);
  if (minutes <= 0) return 'due now';
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `in ${hours} h` : `in ${Math.floor(hours / 24)} d`;
};
const load = (value) => (Number.isFinite(value) ? value.toFixed(2) : '?');

function hostText(section) {
  const [one, five, fifteen] = asArray(section.load);
  const cores = Number.isInteger(section.cores) ? ` on ${plural(section.cores, 'core', 'cores')}` : '';
  const memory = Number.isFinite(section.memory_used_percent) ? ` Memory ${Math.round(section.memory_used_percent)} % in use.` : '';
  const busy = section.level === 'watch' ? ' Busy: the load is above the core count.' : '';
  return `Load ${load(one)}${cores} (5 min ${load(five)}, 15 min ${load(fifteen)}).${memory}${busy}`;
}

function testsText(section, nowMs) {
  const held = asArray(section.held).filter((row) => row && typeof row === 'object');
  const holders = held.map((row) => {
    const age = formatAge(row.since, nowMs);
    return `${String(row.stage ?? 'unknown')}${age && age !== 'now' ? ` for ${age}` : ''}`;
  });
  const slots = count(section.slots);
  const parts = [held.length === 0
    ? 'No heavy test slot is held'
    : `${held.length} of ${plural(slots, 'heavy slot', 'heavy slots')} held: ${holders.join(', ')}`];
  const queue = count(section.queue);
  parts.push(queue === 0 ? 'no run waits' : `${plural(queue, 'run waits', 'runs wait')} for a slot`);
  const night = section.nightly;
  let nightly = 'No nightly run is recorded.';
  if (night && (night.status === 'passed' || night.status === 'failed')) {
    const when = ago(night.at, nowMs);
    nightly = `The last nightly run ${night.status}${when ? ` ${when}` : ''}${typeof night.head === 'string' ? ` (${night.head})` : ''}.`;
  }
  return `${parts.join('; ')}. ${nightly}`;
}

function loopsText(section, nowMs) {
  const total = count(section.total);
  if (total === 0) return 'No loop is defined.';
  const kinds = [['active', 'active'], ['paused', 'paused'], ['suspended', 'suspended'], ['inactive', 'not running']]
    .filter(([key]) => count(section[key]) > 0).map(([key, word]) => `${count(section[key])} ${word}`);
  const parts = [`${plural(total, 'loop', 'loops')}: ${kinds.join(', ')}.`];
  if (section.next && typeof section.next.loop === 'string') {
    const when = inTime(section.next.at, nowMs);
    parts.push(`Next: ${section.next.loop}${when ? ` ${when}` : ''}.`);
  }
  const failed = section.last_failed;
  if (failed && typeof failed.loop === 'string') {
    const when = ago(failed.at, nowMs);
    const others = asArray(section.failing).length - 1;
    parts.push(`Last failed: ${failed.loop} (${String(failed.outcome ?? 'failed')}${when ? `, ${when}` : ''})${others > 0 ? `, and ${plural(others, 'other loop', 'other loops')}` : ''}.`);
  }
  return parts.join(' ');
}

function pauseText(section, nowMs, timeZone) {
  if (section.paused !== true) {
    return typeof section.problem === 'string' && section.problem
      ? `Not paused: the pause file cannot be used (${section.problem}), so it holds nothing.`
      : 'Not paused.';
  }
  const until = describeTime(section.until, nowMs, timeZone);
  const keep = asArray(section.keep_loops).filter((name) => typeof name === 'string');
  return `Paused until ${until ? until.text : 'an unknown time'}${keep.length ? `; keeps ${keep.join(', ')}` : ''}.`;
}

/** "3 running · 4 idle" as the Agents page badge says it, "none running" when neither. */
const groupCount = (row) => {
  const running = count(row?.running);
  const idle = count(row?.idle);
  if (running === 0 && idle === 0) return 'none running';
  return [running > 0 ? `${running} running` : null, idle > 0 ? `${idle} idle` : null].filter(Boolean).join(' · ');
};

function sessionsText(section) {
  const groups = section.groups && typeof section.groups === 'object' ? section.groups : {};
  const parts = GROUPS.map(({ key, title }) => `${title} ${groupCount(groups[key])}`);
  const ended = count(section.ended);
  return `${parts.join('; ')}. ${ended === 0 ? 'None ended' : `${ended} ended`} in the last 24 hours.`;
}

function syncText(section, nowMs) {
  const ahead = count(section.ahead);
  const behind = count(section.behind);
  const commits = (n) => plural(n, 'commit', 'commits');
  let text;
  if (ahead === 0 && behind === 0) text = 'Local develop is level with origin/develop';
  else if (ahead > 0 && behind > 0) text = `Local develop has diverged: ${commits(ahead)} ahead of and ${commits(behind)} behind origin/develop`;
  else if (ahead > 0) text = `Local develop is ${commits(ahead)} ahead of origin/develop`;
  else text = `Local develop is ${commits(behind)} behind origin/develop`;
  const fetched = ago(section.fetched_at, nowMs);
  return `${text}; ${fetched ? `last fetch ${fetched}` : 'never fetched'}.`;
}

const TEXT = { host: hostText, tests: testsText, loops: loopsText, pause: pauseText, sessions: sessionsText, sync: syncText };

/**
 * The panel's lines, one per section in a fixed order, each with its level and sentence.
 * @param {{sections?: Record<string, any>} | null | undefined} data the `data` of `health`
 * @param {number} nowMs
 * @param {string} [timeZone] the zone a time of day is told in (the browser's own by default)
 * @returns {Array<{key: string, label: string, level: string, levelText: string, status: string, text: string}>}
 */
export function healthLines(data, nowMs, timeZone) {
  const sections = data?.sections && typeof data.sections === 'object' ? data.sections : {};
  return HEALTH_SECTIONS.map(({ key, label }) => {
    const section = sections[key];
    const ok = section && typeof section === 'object' && section.state === 'ok';
    const level = ok && Object.hasOwn(HEALTH_LEVELS, section.level) && section.level !== 'unknown' ? section.level : 'unknown';
    const text = ok ? TEXT[key](section, nowMs, timeZone) : 'Could not be read; the Console tries again shortly.';
    return { key, label, level, levelText: HEALTH_LEVELS[level].text, status: HEALTH_LEVELS[level].status, text };
  });
}

/** The sentence above the lines: how many need watching, or that all is well. */
export function healthSummary(lines) {
  const watch = lines.filter((line) => line.level === 'watch' || line.level === 'act').length;
  const unknown = lines.filter((line) => line.level === 'unknown').length;
  const parts = [watch === 0 ? 'Nothing to watch' : `${plural(watch, 'part', 'parts')} to watch`];
  if (unknown > 0) parts.push(`${unknown} could not be read`);
  return `${parts.join('; ')}.`;
}
