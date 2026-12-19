// A one-shot prefill for the orchestrator's composer (console-chat-first-stage-2 TASK-CST-002,
// design Decision 5). A Wartet card's "Orchestrator fragen" leaves a suggestion here and opens
// `#/chat`; the orchestrator conversation's composer takes it once when it mounts and removes it.
//
// Security: a prefill never sends. It lives in this browser's sessionStorage under one key as
// `{text, at}`, is cleaned with `cleanPrefill` (line breaks kept, control and format characters
// removed, at most 2000 characters), is only ever set as a textarea's value, never as markup, and
// is dropped after two minutes. Nothing here posts, marks a draft for retry or changes the send rules.
import { cleanPrefill } from './new-idea.js';

export const PREFILL_KEY = 'nogg.chat.prefill';
/** A prefill older than this is dropped unread. */
export const PREFILL_TTL_MS = 2 * 60 * 1000;

const sessionStore = () => {
  try { return globalThis.sessionStorage ?? null; } catch { return null; }
};

/**
 * Leave `text` for the orchestrator's composer. Returns the cleaned text, or '' when nothing was kept.
 * @param {unknown} text
 * @param {{storage?: Storage | null, now?: () => number}} [options]
 */
export function leavePrefill(text, { storage = sessionStore(), now = Date.now } = {}) {
  const clean = cleanPrefill(text);
  if (!storage || !clean.trim()) return '';
  try {
    storage.setItem(PREFILL_KEY, JSON.stringify({ text: clean, at: now() }));
    return clean;
  } catch {
    return '';
  }
}

/**
 * Take the prefill once: it is removed whether it is used, stale or unreadable. Returns the cleaned
 * text, or '' when there is none or it is older than two minutes.
 * @param {{storage?: Storage | null, now?: () => number}} [options]
 */
export function takePrefill({ storage = sessionStore(), now = Date.now } = {}) {
  if (!storage) return '';
  let raw = null;
  try {
    raw = storage.getItem(PREFILL_KEY);
    storage.removeItem(PREFILL_KEY);
  } catch {
    return '';
  }
  if (typeof raw !== 'string') return '';
  let entry = null;
  try { entry = JSON.parse(raw); } catch { return ''; }
  if (!entry || typeof entry.text !== 'string' || !Number.isFinite(entry.at)) return '';
  const age = now() - entry.at;
  if (age < 0 || age > PREFILL_TTL_MS) return '';
  return cleanPrefill(entry.text);
}

/** The orchestrator's merge suggestion for one pull request of one ticket. */
export function mergeSuggestion(pr, ticket) {
  return cleanPrefill(`Bitte PR #${Number(pr)} (Ticket ${String(ticket ?? '')}) zusammenführen, wenn alles grün ist.`);
}

/** True only for an explicit orchestrator conversation: its recorded role, or its session name. */
export function isOrchestratorConversation(identity, name) {
  return identity?.role === 'orchestrator' || (typeof name === 'string' && /^nogg-orchestrator-[A-Za-z0-9._-]+$/.test(name));
}

/**
 * The prefill a mounting composer gets: taken (and so cleared) on every mount, handed over only to an
 * explicit orchestrator conversation. A Planner, a Lead or a role-less other session never receives it.
 */
export function prefillFor(identity, name, options = {}) {
  const text = takePrefill(options);
  return isOrchestratorConversation(identity, name) ? text : '';
}
