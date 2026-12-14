// The health panel's pure model (console-observability Decision 4): one line per section of
// `nogg api health` with its level and a sentence. No DOM and no read: the view
// (views/cockpit.js) builds nodes from what this returns, and every string from an answer stays
// text there. A section that could not be read is the level `unknown` and says so in words.
import { GROUPS, describeTime, formatAge } from './format.js';
import { message, relativeAgeText } from './messages.js';

/** How often "Today" asks the Console for the health, the pace of its shared read (Decision 2). */
export const HEALTH_POLL_MS = 15_000;

/** The words of a level and the chip colour it takes; a chip carries the words, never colour alone. */
export const HEALTH_LEVELS = Object.freeze({
  ok: { text: message('health.level.ok'), status: 'ready' },
  watch: { text: message('health.level.watch'), status: 'in_progress' },
  act: { text: message('health.level.act'), status: 'blocked' },
  unknown: { text: message('health.level.unknown'), status: 'unknown' },
});

/** The sections in the order of the panel, with the label of each line. */
export const HEALTH_SECTIONS = Object.freeze([
  { key: 'host', label: message('delivery.partLabels.host') },
  { key: 'tests', label: message('delivery.partLabels.tests') },
  { key: 'loops', label: message('delivery.partLabels.loops') },
  { key: 'pause', label: message('delivery.partLabels.pause') },
  { key: 'sessions', label: message('delivery.partLabels.sessions') },
  { key: 'sync', label: message('delivery.partLabels.sync') },
]);

const asArray = (value) => (Array.isArray(value) ? value : []);
const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const ago = (iso, nowMs) => {
  const age = formatAge(iso, nowMs);
  return age ? relativeAgeText(age) : '';
};
const inTime = (iso, nowMs) => {
  const at = Date.parse(iso ?? '');
  if (Number.isNaN(at)) return '';
  const minutes = Math.ceil((at - nowMs) / 60_000);
  if (minutes <= 0) return message('usage.now');
  if (minutes < 60) return message('health.inMinutes', { minutes });
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? message('health.inHours', { hours }) : message('health.inDays', { days: Math.floor(hours / 24) });
};
const load = (value) => (Number.isFinite(value) ? value.toFixed(2) : '?');

function hostText(section) {
  const [one, five, fifteen] = asArray(section.load);
  const cores = Number.isInteger(section.cores) ? message('health.core', { count: section.cores, unit: message(section.cores === 1 ? 'health.coreOne' : 'health.coreMany') }) : '';
  const memory = Number.isFinite(section.memory_used_percent) ? message('health.memory', { percent: Math.round(section.memory_used_percent) }) : '';
  const busy = section.level === 'watch' ? message('health.busy') : '';
  return message('health.load', { one: load(one), cores, five: load(five), fifteen: load(fifteen), memory, busy });
}

function testsText(section, nowMs) {
  const held = asArray(section.held).filter((row) => row && typeof row === 'object');
  const holders = held.map((row) => {
    const age = formatAge(row.since, nowMs);
    return age && age !== 'now' ? message('health.stageAge', { stage: String(row.stage ?? 'unknown'), age: relativeAgeText(age) }) : String(row.stage ?? 'unknown');
  });
  const slots = count(section.slots);
  const parts = [held.length === 0
    ? message('health.noSlot')
    : message('health.held', { count: held.length, slots: `${slots} ${message(slots === 1 ? 'health.slotOne' : 'health.slotMany')}`, holders: holders.join(', ') })];
  const queue = count(section.queue);
  parts.push(queue === 0 ? message('health.noRunWaits') : message(queue === 1 ? 'health.runWaitOne' : 'health.runWaitMany', { count: queue }));
  const night = section.nightly;
  let nightly = message('health.noNightly');
  if (night && (night.status === 'passed' || night.status === 'failed')) {
    const when = ago(night.at, nowMs);
    nightly = message('health.nightly', { status: message(night.status === 'passed' ? 'health.nightlyPassed' : 'health.nightlyFailed'), age: when ? ` ${when}` : '', head: typeof night.head === 'string' ? message('health.head', { head: night.head }) : '' });
  }
  return `${parts.join('; ')}. ${nightly}`;
}

function loopsText(section, nowMs) {
  const total = count(section.total);
  if (total === 0) return message('health.noLoop');
  const kinds = [['active', 'health.loopActive'], ['paused', 'health.loopPaused'], ['suspended', 'health.loopSuspended'], ['inactive', 'health.loopInactive']]
    .filter(([key]) => count(section[key]) > 0).map(([key, word]) => `${count(section[key])} ${message(word)}`);
  const parts = [message('health.loopCounts', { total, unit: message(total === 1 ? 'health.loopOne' : 'health.loopMany'), kinds: kinds.join(', ') })];
  if (section.next && typeof section.next.loop === 'string') {
    const when = inTime(section.next.at, nowMs);
    parts.push(message('health.next', { loop: section.next.loop, when: when ? ` ${when}` : '' }));
  }
  const failed = section.last_failed;
  if (failed && typeof failed.loop === 'string') {
    const when = ago(failed.at, nowMs);
    const others = asArray(section.failing).length - 1;
    parts.push(message('health.lastFailed', { loop: failed.loop, outcome: failed.outcome === 'failed' ? message('health.failed') : String(failed.outcome ?? message('health.failed')), when: when ? `, ${when}` : '', others: others === 1 ? message('health.otherLoopOne') : others > 1 ? message('health.otherLoopMany', { count: others }) : '' }));
  }
  return parts.join(' ');
}

function pauseText(section, nowMs, timeZone) {
  if (section.paused !== true) {
    return typeof section.problem === 'string' && section.problem
      ? message('health.notPausedProblem', { problem: section.problem })
      : message('health.notPaused');
  }
  const until = describeTime(section.until, nowMs, timeZone);
  const keep = asArray(section.keep_loops).filter((name) => typeof name === 'string');
  return message('health.pausedUntil', { until: until ? until.text : message('health.unknownTime'), keep: keep.length ? message('health.keeps', { loops: keep.join(', ') }) : '' });
}

/** "3 running · 4 idle" as the Agents page badge says it, "none running" when neither. */
const groupCount = (row) => {
  const running = count(row?.running);
  const idle = count(row?.idle);
  if (running === 0 && idle === 0) return message('health.noneRunning');
  return [running > 0 ? message('health.running', { count: running }) : null, idle > 0 ? message('health.idle', { count: idle }) : null].filter(Boolean).join(' · ');
};

function sessionsText(section) {
  const groups = section.groups && typeof section.groups === 'object' ? section.groups : {};
  const parts = GROUPS.map(({ key, title }) => `${title} ${groupCount(groups[key])}`);
  const ended = count(section.ended);
  return message('health.endedLastDay', { groups: parts.join('; '), ended: ended === 0 ? message('health.endedNone') : message('health.endedCount', { count: ended }) });
}

function syncText(section, nowMs) {
  const ahead = count(section.ahead);
  const behind = count(section.behind);
  const commits = (n) => message(n === 1 ? 'health.commitOne' : 'health.commitMany', { count: n });
  let text;
  if (ahead === 0 && behind === 0) text = message('health.syncLevel');
  else if (ahead > 0 && behind > 0) text = message('health.syncDiverged', { ahead: commits(ahead), behind: commits(behind) });
  else if (ahead > 0) text = message('health.syncAhead', { count: commits(ahead) });
  else text = message('health.syncBehind', { count: commits(behind) });
  const fetched = ago(section.fetched_at, nowMs);
  return `${text}; ${fetched ? message('health.lastFetch', { age: fetched }) : message('health.neverFetched')}.`;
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
    const text = ok ? TEXT[key](section, nowMs, timeZone) : message('health.unavailable');
    return { key, label, level, levelText: HEALTH_LEVELS[level].text, status: HEALTH_LEVELS[level].status, text };
  });
}

/** The sentence above the lines: how many need watching, or that all is well. */
export function healthSummary(lines) {
  const watch = lines.filter((line) => line.level === 'watch' || line.level === 'act').length;
  const unknown = lines.filter((line) => line.level === 'unknown').length;
  const parts = [watch === 0 ? message('health.nothingWatch') : message(watch === 1 ? 'health.partWatch' : 'health.partsWatch', { count: watch })];
  if (unknown > 0) parts.push(message('health.unknownCount', { count: unknown }));
  return `${parts.join('; ')}.`;
}
