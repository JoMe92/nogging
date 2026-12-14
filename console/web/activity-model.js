// The words of the activity views (console-product-workspace TASK-NCW-005), as a pure model: what is
// current activity and what is history, what pausing the display does and does not do, and what a
// model or a quota reading means for a request. No DOM and no fetch; the views put every string in
// as text. A pause only stops this page from reading: it never reaches a worker.
import { sessionState } from './format.js';
import { message } from './messages.js';

export const REFRESH_LABEL = 'Refresh now';
export const PAUSE_LABEL = 'Pause live updates';
export const RESUME_LABEL = 'Resume live updates';

/**
 * Whether a session is doing something now: a running one is current activity, an idle one waits
 * and an ended one is a record. `word` is the chip text, `current` is true only while it runs.
 * @param {{state?: string}} session
 */
export function activityLine(session, locale = 'en') {
  const state = sessionState(session);
  return {
    state,
    current: state === 'running',
    word: { running: message('session.activeNow', {}, locale), idle: message('session.notWorking', {}, locale), ended: message('status.ended', {}, locale) }[state] ?? message('status.unknown', {}, locale),
  };
}

/**
 * The heading and note of the latest signal. A signal older than the current state is history: it
 * says what the worker reported once, not what it does now.
 * @param {{before?: boolean} | null} summary what `signalSummary` returned
 */
export function signalHeading(summary, locale = 'en') {
  if (!summary) return { title: message('session.latestSignal', {}, locale), note: message('session.signalRecorded', {}, locale), historical: false };
  if (summary.before) {
    return { title: message('session.historicalSignal', {}, locale), note: message('session.signalHistory', {}, locale), historical: true };
  }
  return { title: message('session.latestSignal', {}, locale), note: message('session.signalCurrent', {}, locale), historical: false };
}

/**
 * The label of the display control and the sentence that says what it does. Pausing is display
 * only: the worker continues, and resuming reads the current evidence without sending anything to
 * the worker.
 * @param {{paused: boolean, active: boolean}} state
 */
export function displayControl({ paused, active }) {
  if (!active) {
    return {
      label: PAUSE_LABEL, disabled: true,
      note: 'The session has ended, so nothing more arrives. Refresh reads the record again.',
    };
  }
  if (paused) {
    return {
      label: RESUME_LABEL, disabled: false,
      note: 'Live updates are paused on this page only. The worker continues. Resume reads the current evidence and sends nothing to the worker.',
    };
  }
  return {
    label: PAUSE_LABEL, disabled: false,
    note: 'Pausing stops this page from reading; it does not stop or message the worker.',
  };
}

/** The sentence of the Refresh button, which is secondary: it reads the same evidence once, now. */
export const refreshNote = 'Refresh reads the evidence once, now. It never changes a worker.';

/**
 * What a model cell of the table says about availability. `cell` is what `cellModel` returned,
 * null when the model table lists nothing for that harness and tier.
 */
export function modelAvailability(cell) {
  if (cell === null || cell === undefined) {
    return { listed: false, text: 'The model table lists no model here; the Console shows none.' };
  }
  return {
    listed: true,
    text: cell.source === 'project'
      ? 'Set by this project only; the table value is shown beside it.'
      : 'From the model table.',
  };
}

/** What a model name and a quota reading do and do not tell, shown once above the model table and the form. */
export const PROVIDER_NOTE = 'A name in the table is not a check that the provider offers it or has quota left: the Console never asks a provider. '
  + 'Quota readings are on Usage and belong to the account, not to this project.';

/** What a settings request covers: this project's key only, tracked as work, applied by a merged pull request. */
export const REQUEST_NOTE = 'A request limits only this project\'s tier_overrides. It creates a tracked settings Bead and does nothing else now; '
  + 'the change applies when its pull request is merged.';

/** The line above the Usage page: whose limits these are and how a gap reads. */
export const USAGE_SCOPE_NOTE = 'Provider limits belong to the account and are shared by every project on it; the token counts below are this project\'s only. '
  + 'An unknown or stale reading is said so, never shown as zero.';
