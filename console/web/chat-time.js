// TASK-AIY-001: chat time presentation: cached formatters, full and short times, local-day labels and byline grouping.
import { message as msg, DEFAULT_LOCALE } from './messages.js';
import { senderOf, sourceTime } from './chat-history.js';

// TASK-AIK-001: one formatter per language, zone and format, built the first time it is needed.
const FORMATTERS = new Map();
function formatter(locale, options) {
  const key = JSON.stringify([locale, options]);
  let made = FORMATTERS.get(key);
  if (!made) { made = new Intl.DateTimeFormat(locale, options); FORMATTERS.set(key, made); }
  return made;
}

/** A source time's full date and time in the Console's language and the reader's zone, or null when the transcript recorded none. */
export function formatChatTime(value, { locale = DEFAULT_LOCALE, timeZone } = {}) {
  const time = sourceTime(value);
  if (!time) return null;
  try {
    return formatter(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(time));
  } catch { return null; }
}

/** TASK-CPX-006: the short time ("16:03") in the Console's language, or null without a source time. */
export function formatChatShortTime(value, { locale = DEFAULT_LOCALE, timeZone } = {}) {
  const time = sourceTime(value);
  if (!time) return null;
  try { return formatter(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(time)); } catch { return null; }
}

/** The local calendar day of an epoch time as YYYY-MM-DD in the reader's zone. */
export function dayKey(ms, timeZone) {
  try { return formatter('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(new Date(ms)); }
  catch { return null; }
}

/** TASK-CPX-006: "Heute", "Gestern" or a short date for a message's local day; null without a source time. */
export function chatDayLabel(value, { locale = DEFAULT_LOCALE, timeZone, now = Date.now() } = {}) {
  const time = sourceTime(value);
  if (!time) return null;
  const at = Date.parse(time);
  return dayLabel(at, dayKey(at, timeZone), todayKeys(now, timeZone), locale, timeZone);
}

/** Today's and yesterday's day keys, computed once per repaint. */
export function todayKeys(now, timeZone) {
  const today = dayKey(now, timeZone);
  // Noon of today's key minus a day stays on yesterday across a daylight-saving change.
  const yesterday = today && dayKey(Date.parse(today + 'T12:00:00Z') - 86_400_000, 'UTC');
  return { today, yesterday };
}

export function dayLabel(at, day, { today, yesterday }, locale, timeZone) {
  if (!day) return null;
  if (day === today) return msg('chat.today');
  if (day === yesterday) return msg('chat.yesterday');
  const sameYear = day.slice(0, 4) === today?.slice(0, 4);
  try {
    return formatter(locale, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone }).format(new Date(at));
  } catch { return day; }
}

const GROUP_MS = 5 * 60 * 1000;

/** Whether `message` follows `previous` from the same sender within five minutes and so shares its byline. */
export function chatSharesByline(previous, message) {
  if (!previous || previous.sender !== message.sender || !senderOf(message.sender)?.sharesByline) return false;
  const a = Date.parse(sourceTime(previous.time) ?? '');
  const b = Date.parse(sourceTime(message.time) ?? '');
  return Number.isFinite(a) && Number.isFinite(b) && b >= a && b - a < GROUP_MS;
}
