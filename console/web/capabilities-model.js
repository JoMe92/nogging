// The capability lines of the Agents page (pi-primary-runtime TASK-PPR-001, design Decisions 2
// and 3): for each agent of /api/v1/capabilities, the isolation answer in words, the answers that
// are not `yes` and the control that enforces each. Pure: no DOM and no fetch, so the words are
// tested without a browser. Missing isolation is reported here, never enforced.
import { harnessBadge } from './format.js';

/** The answers in the order the CLI prints them; `isolation` is said in words, not listed. */
export const CAPABILITY_LABELS = Object.freeze({
  launch_child_sessions: 'Launch child sessions',
  reach_dolt: 'Reach Dolt',
  push: 'Push',
  open_pull_request: 'Open a pull request',
  rebase_without_operator: 'Rebase without an operator',
  in_process_specialists: 'Run in-process specialists',
});

const CONTROL_WORDS = Object.freeze({
  profile: 'the permission profile',
  sandbox: 'the OS sandbox',
  guard: 'the guard',
  launch: 'the launcher',
  none: 'nothing',
});

/** A control in words; an unknown value is `nothing`, never passed through. */
export function controlWords(control) {
  return Object.hasOwn(CONTROL_WORDS, control) ? CONTROL_WORDS[control] : CONTROL_WORDS.none;
}

function list(words) {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/**
 * The isolation answer of one agent in words: inside an OS boundary, without OS isolation and
 * what limits it instead, or not known.
 * @param {string} label the agent's display name
 * @param {{answer?: string, enforced_by?: string, limited_by?: string[]} | null | undefined} isolation
 */
export function isolationText(label, isolation) {
  const answer = isolation?.answer;
  if (answer === 'yes') return `${label} runs inside an OS boundary, enforced by ${controlWords(isolation.enforced_by)}.`;
  if (answer === 'no') {
    const limits = (Array.isArray(isolation.limited_by) ? isolation.limited_by : [])
      .filter((item) => item !== 'none' && Object.hasOwn(CONTROL_WORDS, item)).map(controlWords);
    return limits.length
      ? `${label} runs without OS isolation; its limits come from ${list(limits)}.`
      : `${label} runs without OS isolation.`;
  }
  return `Whether ${label} runs inside an OS boundary is not known.`;
}

/**
 * One line per agent of the capabilities answer, in its order. `gaps` are the answers that are
 * not `yes`, each with its answer and its control in words; `error` says why an agent's answer
 * could not be derived. `data` is the `data` of /api/v1/capabilities; anything else is no lines.
 */
export function capabilityLines(data) {
  const agents = Array.isArray(data?.agents) ? data.agents : [];
  return agents.filter((entry) => entry && typeof entry === 'object').map((entry) => {
    const { label } = harnessBadge(entry.agent);
    const table = entry.capabilities && typeof entry.capabilities === 'object' ? entry.capabilities : null;
    const gaps = table
      ? Object.keys(CAPABILITY_LABELS).filter((name) => table[name]?.answer !== 'yes').map((name) => ({
        name,
        label: CAPABILITY_LABELS[name],
        answer: ['no', 'unknown'].includes(table[name]?.answer) ? table[name].answer : 'unknown',
        control: controlWords(table[name]?.enforced_by),
        reason: typeof table[name]?.reason === 'string' ? table[name].reason : '',
      }))
      : [];
    return {
      agent: typeof entry.agent === 'string' ? entry.agent : 'unknown',
      label,
      profile: typeof entry.profile === 'string' ? entry.profile : null,
      isolation: table ? isolationText(label, table.isolation) : null,
      isolationControl: table ? controlWords(table.isolation?.enforced_by) : null,
      gaps,
      error: typeof entry.error === 'string' && entry.error ? entry.error : null,
    };
  });
}

/** One gap as text: "Push: no, enforced by the guard". */
export function gapText(gap) {
  return `${gap.label}: ${gap.answer}, enforced by ${gap.control}`;
}
