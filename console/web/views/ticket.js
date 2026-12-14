// A ticket's detail view at #/ticket/<id> (design Decision 3): its fields, labels, description
// and notes as pre-wrapped text, its dependencies, dependents, parent and children linked to
// their own detail, and the plan (Decision 7): the planner sessions with their live status, the
// linked change and its tasks, and "Hand to planner" at the stages `none` and `planner-ended`.
// It reads /api/v1/tickets/<id> on arrival, when Refresh is pressed and when an action ends,
// and never again on its own. The release part (Decision 8) offers "Release plan" at
// `plan-review` and "Start next ready tasks (N)" afterwards, and shows per Bead of the change its
// status, Lead session and live status; that panel follows the live session stream (live.js), so
// a Lead going from working to blocked shows without a reload. The controls that change state
// confirm first and run the named actions `ticket.plan` and `ticket.release` (actions.js). A
// routine ticket (a bug, chore or task) with no change and no planner says it needs no change in
// its plan, release and results parts, and offers "Hand to planner" only as a secondary action. The
// review part (console-board-actions Decision 5) offers "Accept" at `review` and `rejected` and
// "Reject" with a note at `review`, and lists the review rounds. The reject dialog asks where the
// result goes (Decision 6): back to the planner, back to the Leads or decide later; it confirms once
// and posts the send-back only after the reject is done. At `rejected` "Back to planner" and "Back
// to Leads" stay, and the progress panel marks rework Beads. Every string goes in as text (dom.js),
// never as markup.
import { registerView } from '../router.js';
import { el, clear } from '../dom.js';
import {
  button, card, chip, emptyState, field, notice, pageHeading, setBusy, setField, textarea,
} from '../components.js';
import { PROGRESS_SCOPE, plainText, statusLabel, ticketFields, ticketHref } from '../ticket-format.js';
import { taskNote } from './roadmap.js';
import { readJson } from '../ticket-read.js';
import { needsNoChange, planConfirmation, planPanel, planProgress } from '../ticket-plan.js';
import { resultsPanel } from '../ticket-results.js';
import { BACKLOG_TEXT, COMPARISON_LIMIT, planComparison, progressRows, releaseConfirmation, releaseOffer, releaseProgress, scopeChoices }
  from '../ticket-release.js';
import { NOT_SIGNED, acceptConfirmation, noteFacts, reviewPanel, reviewProgress } from '../ticket-review.js';
import { nextStep, stageTimeline } from '../ticket-stage.js';
import { createLiveClient } from '../live.js';
import { browserDeps, runAction } from '../actions.js';
import { createKeys } from '../ticket-create.js';
import { attachWorkRecord } from '../ticket-work-record.js';
import {
  DESTINATIONS, chainProgress, createSendBackKeys, rejectSendBackConfirmation, rejectThenSendBack, reworkIds, sendBackConfirmation,
  sendBackOffer, sendBackProgress,
} from '../ticket-sendback.js';

const asArray = (value) => (Array.isArray(value) ? value : []);

/** One related Bead: its id links to its detail, with its status and title as text. */
export function relatedItem(related) {
  const status = /^[a-z_]+$/.test(String(related?.status)) ? related.status : 'unknown';
  return el('li', { class: 'related' },
    el('a', { href: ticketHref(related.id) }, plainText(String(related.id), 80)), ' ',
    chip({ kind: 'status', value: status, text: statusLabel(related.status) }), ' ',
    el('span', { class: 'related-title' }, plainText(related.title ?? '(no title)', 300)));
}

function relatedSection(id, title, list, none) {
  const items = asArray(list);
  return el('section', { class: 'detail-section', 'aria-labelledby': id },
    el('h2', { id }, title),
    items.length === 0 ? el('p', { class: 'detail-none' }, none) : el('ul', { class: 'related-list' }, items.map(relatedItem)));
}

function textSection(id, title, text, truncated, none, truncatedNote) {
  const shown = plainText(text);
  return el('section', { class: 'detail-section', 'aria-labelledby': id },
    el('h2', { id }, title),
    shown === ''
      ? el('p', { class: 'detail-none' }, none)
      : el('pre', { class: 'ticket-text', tabindex: '0', 'aria-label': title }, shown),
    truncated ? el('p', { class: 'detail-none' }, truncatedNote) : null);
}

function fieldsList(ticket) {
  const list = el('dl', { class: 'detail-fields' });
  for (const { label, value } of ticketFields(ticket)) list.append(el('dt', null, label), el('dd', null, value));
  return list;
}

function plannerItem(planner) {
  return el('li', { class: 'related' },
    el('span', { class: 'plan-session' }, planner.name), ' ',
    chip({ kind: 'live', value: planner.live ? 'live' : 'ended', text: planner.status }),
    planner.started ? el('span', { class: 'related-title' }, ` started ${planner.started}`) : null);
}

function taskItem(line) {
  return card({ tag: 'li', nested: true, class: line.done ? 'task task-done' : 'task' },
    el('p', { class: 'task-head' },
      el('span', { class: 'task-mark', 'aria-hidden': 'true' }, line.done ? '✓' : '○'),
      el('span', { class: 'task-id' }, plainText(String(line.id), 40)),
      line.beadId ? el('a', { class: 'task-bead', href: ticketHref(line.beadId) }, plainText(line.beadId, 80)) : null),
    el('p', { class: 'task-text' }, line.text),
    taskNote(line));
}

/**
 * The plan section of a human ticket. "Hand to planner" is there only at the stages `none` and
 * `planner-ended`; `onHandToPlanner` is what pressing it does. A routine ticket that needs no
 * change says so, and offers it as a secondary action for one that turns out to need a plan.
 */
export function planSection(ticket, { onHandToPlanner = null } = {}) {
  const panel = planPanel(ticket);
  const section = el('section', { class: 'detail-section ticket-plan', 'aria-labelledby': 'ticket-plan', 'data-plan': '' },
    el('h2', { id: 'ticket-plan' }, 'Plan'));
  if (ticket?.kind !== 'ticket') return section;
  if (panel.routine) {
    section.append(el('p', { class: 'detail-none plan-routine' },
      'No change needed for a routine ticket: a bug, chore or task is worked directly, without an OpenSpec change.'));
    if (panel.offer) {
      section.append(el('p', { class: 'plan-offer' },
        button({ label: 'Hand to planner', class: 'plan-hand', 'data-action': 'ticket.plan',
          on: onHandToPlanner ? { click: onHandToPlanner } : null }), ' ',
        el('span', { class: 'detail-none' }, 'Only if it turns out to need a planned change.')));
    }
    return section;
  }
  if (panel.offer) {
    section.append(el('p', { class: 'plan-offer' },
      button({ label: 'Hand to planner', variant: 'primary', class: 'plan-hand', 'data-action': 'ticket.plan',
        on: onHandToPlanner ? { click: onHandToPlanner } : null })));
  }
  section.append(el('h3', null, 'Planner sessions'),
    panel.planners.length === 0
      ? el('p', { class: 'detail-none' }, 'No planner has worked on this ticket yet.')
      : el('ul', { class: 'related-list' }, panel.planners.map(plannerItem)));
  section.append(el('h3', null, 'Change'),
    panel.change
      ? el('p', null, el('span', { class: 'plan-change' }, panel.change), ' ',
        el('span', { class: 'detail-none' }, panel.onDevelop ? 'on develop' : 'not on develop yet'))
      : el('p', { class: 'detail-none' }, 'No change is linked yet.'));
  if (panel.change) {
    const integration = panel.integration;
    const integrationText = {
      integrated: `${integration.baseRef} contains plan commit ${integration.planCommit || '(commit unavailable)'} and its mapped task list.`,
      missing_base: `${integration.baseRef} does not contain plan commit ${integration.planCommit || '(commit unavailable)'}. No implementation Lead can start from this base.`,
      diverged: `${integration.baseRef} and local develop have diverged. Stop integration and inspect both histories through the approved planning recovery path.`,
      mapping_mismatch: `${integration.baseRef} does not match the approved task mapping. No implementation Lead can start from this base.`,
      dependency_mismatch: `${integration.baseRef} contains the plan commit, but Bead dependency wiring does not match the approved plan.`,
      planning: 'The formal plan is still being validated, committed, materialised or integrated.',
      unavailable: `The implementation base could not be verified. No implementation Lead can start until it can be checked.`,
    }[integration.status];
    const integrationNodes = [el('h3', null, 'Worker base'),
      el('p', { class: 'plan-integration', 'data-integration': integration.status }, integrationText),
      el('p', { class: 'detail-none plan-validation', 'data-validation': integration.validation.status },
        `Validation: ${integration.validation.status === 'recorded' ? integration.validation.evidence
          : `not recorded. ${integration.validation.evidence}`}`),
      integration.baseCommit ? el('p', { class: 'detail-none' }, `Base commit: ${integration.baseCommit}.`) : null,
      integration.taskMapping.planned.length
        ? el('p', { class: 'detail-none' },
          `Task materialisation: ${integration.taskMapping.materialized.length} of ${integration.taskMapping.planned.length} mapped Beads found.`)
        : null,
      el('p', { class: 'detail-none plan-dependencies', 'data-dependencies': integration.dependencyWiring.status },
        integration.dependencyWiring.status === 'matches'
          ? `Required dependency wiring is present (${integration.dependencyWiring.expected.length} approved edges).`
            + (integration.dependencyWiring.unexpected.length
              ? ` Additional edges: ${integration.dependencyWiring.unexpected.join(', ')}.` : '')
          : `Dependency wiring does not match the approved plan. Missing: ${integration.dependencyWiring.missing.join(', ') || 'none'}; unexpected: ${integration.dependencyWiring.unexpected.join(', ') || 'none'}.`),
      integration.taskMapping?.status === 'mismatch'
        ? el('p', { class: 'detail-none' },
          `Task mapping differs: missing ${integration.taskMapping.missing?.join(', ') || 'none'}; `
          + `unexpected ${integration.taskMapping.unexpected?.join(', ') || 'none'}.`)
        : null,
      integration.next ? el('p', { class: 'detail-none plan-integration-next' }, `Next: ${integration.next}`) : null]
      .filter(Boolean);
    section.append(...integrationNodes);
    if (panel.briefComparison) {
      const brief = panel.briefComparison;
      section.append(el('h3', null, 'Approved brief comparison'),
        el('p', { class: 'detail-none plan-brief-comparison', 'data-brief-comparison': brief.status },
          brief.status === 'unavailable'
            ? `The approved brief comparison is unavailable (${brief.reason || 'receipt evidence missing'}).`
            : `Preview digest ${brief.previewDigest}. Brief tasks: ${brief.approvedTasks.join(', ') || 'none listed'}; formal plan tasks: ${brief.planTasks.join(', ') || 'none listed'}.`
              + (brief.missingTasks.length ? ` Missing from plan: ${brief.missingTasks.join(', ')}.` : '')
              + (brief.unexpectedTasks.length ? ` Not listed in brief: ${brief.unexpectedTasks.join(', ')}.` : '')
              + (brief.scopeReviewRequired ? ' Compare the approved and formal scope text below.' : '')),
        brief.approvedScope ? el('details', {}, el('summary', {}, 'Approved brief scope'), el('pre', {}, brief.approvedScope)) : null,
        brief.formalScope ? el('details', {}, el('summary', {}, 'Formal plan scope'), el('pre', {}, brief.formalScope)) : null);
    }
    if (panel.progress && panel.tasks.length > 0) {
      section.append(el('p', { class: 'plan-progress' }, `${panel.progress.text} tasks closed`,
        panel.progress.facts ? ` · ${panel.progress.facts}` : '', '.'),
      el('p', { class: 'detail-none' }, PROGRESS_SCOPE));
    }
    section.append(panel.tasks.length === 0
      ? el('p', { class: 'detail-none' }, 'The change has no tasks yet.')
      : el('ul', { class: 'task-list' }, panel.tasks.map(taskItem)));
  }
  return section;
}

// The checks of one result (agent-work-context Decision 7): proof, hand-off and decision apart,
// each with `nogg`'s own reason as text.
function checksBlock(checks) {
  if (!checks) return null;
  return el('div', { class: 'result-checks', 'data-checks': '' },
    el('ul', { class: 'related-list' }, checks.stages.map((stage) => el('li', { class: 'result-check', 'data-stage': stage.stage },
      el('span', { class: 'plan-session' }, stage.label), ' ',
      chip({ kind: 'ci', value: stage.tone, text: stage.status }), ' ',
      el('span', { class: 'result-check-reason' }, stage.reason)))),
    checks.scenarios.length
      ? el('details', { class: 'result-scenarios' }, el('summary', null, `Scenarios to review (${checks.scenarios.length})`),
        el('ul', null, checks.scenarios.map((name) => el('li', null, name))), el('p', { class: 'detail-none' }, checks.note))
      : el('p', { class: 'detail-none' }, checks.note),
    el('p', { class: 'result-handoff' }, chip({ kind: 'ci', value: checks.handoff.complete ? 'passing' : 'pending',
      text: checks.handoff.label }), ' ', checks.handoff.reason),
    el('p', { class: 'result-decision' }, `Human decision (read only): ${checks.decision}`));
}

function resultRow(row) {
  const pr = row.pr;
  return card({ tag: 'li', nested: true, class: 'task result-bead', 'data-bead': row.beadId },
    el('p', { class: 'task-head' },
      el('a', { class: 'task-bead', href: ticketHref(row.beadId) }, row.beadId),
      pr && pr.url
        ? el('a', { class: 'result-pr', href: pr.url, target: '_blank', rel: 'noopener noreferrer' }, pr.label)
        : pr ? el('span', { class: 'result-pr' }, pr.label) : el('span', { class: 'detail-none' }, 'No pull request yet.'),
      pr && pr.state ? chip({ text: pr.state }) : null,
      pr ? chip({ kind: 'ci', value: pr.ci, text: pr.ciLabel }) : null),
    row.summary
      ? el('pre', { class: 'ticket-text result-summary', tabindex: '0', 'aria-label': `Summary of ${row.beadId}` }, row.summary)
      : el('p', { class: 'detail-none' }, 'No summary yet.'),
    row.screenshots.length
      ? el('ul', { class: 'result-shots' }, row.screenshots.map((shot) =>
        el('li', null, el('img', { src: shot.src, alt: shot.alt, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }))))
      : null,
    checksBlock(row.checks));
}

/**
 * The results section of a human ticket (Decision 9): per Bead of its change, the PR link and
 * CI state, the Lead's summary as text and its screenshots as images from this Console only.
 */
export function resultsSection(ticket) {
  const panel = resultsPanel(ticket);
  if (!panel.available) return null;
  const section = el('section', { class: 'detail-section ticket-results', 'aria-labelledby': 'ticket-results', 'data-results': '' },
    el('h2', { id: 'ticket-results' }, 'Results'));
  section.append(panel.rows.length === 0
    ? el('p', { class: 'detail-none' }, needsNoChange(ticket)
      ? 'No change needed, so there are no Lead results to show here.'
      : 'No results until a change is linked and its Leads report back.')
    : el('ul', { class: 'task-list' }, panel.rows.map(resultRow)));
  return section;
}

function leadItem(session) {
  return el('li', { class: 'progress-session' },
    el('span', { class: 'plan-session' }, session.name), ' ',
    chip({ kind: 'live', value: session.live ? 'live' : 'ended', text: session.status }));
}

function progressItem(row, rework = false) {
  // The row keeps its two classes (a test reads them); the shared card inside it draws the box.
  return el('li', { class: rework ? 'task progress-bead progress-rework' : 'task progress-bead', 'data-bead': row.beadId },
    card({ nested: true },
      el('p', { class: 'task-head' },
        el('a', { class: 'task-bead', href: ticketHref(row.beadId) }, row.beadId),
        row.taskId ? el('span', { class: 'task-id' }, row.taskId) : null,
        rework ? chip({ kind: 'status', value: 'blocked', text: 'rework' }) : null,
        chip({ kind: 'status', value: row.status, text: statusLabel(row.status) }),
        row.ready ? chip({ kind: 'status', value: 'ready', text: 'ready' }) : null),
      el('p', { class: 'task-text' }, row.title),
      row.sessions.length === 0
        ? el('p', { class: 'detail-none' }, 'No Lead yet.')
        : el('ul', { class: 'related-list' }, row.sessions.map(leadItem))));
}

/**
 * The reviewed scope (console-product-workspace TASK-NCW-022): one checkbox per task of the plan,
 * a closed one or one without its Bead disabled. `selected` is the view's current choice (null:
 * the default), `onSelect(id, checked)` follows a change, so a live redraw keeps the choice.
 */
function scopeFieldset(ticket, liveState, selected, onSelect) {
  const choices = scopeChoices(ticket, liveState);
  if (!choices.length) return null;
  return el('fieldset', { class: 'ds-field ds-choices release-scope', 'data-release-scope': '' },
    el('legend', { class: 'ds-label' }, 'Tasks in this release'),
    choices.map((choice) => el('label', { class: 'ds-choice' },
      el('input', { type: 'checkbox', name: 'release-scope', value: choice.id, 'data-scope-task': choice.id,
        disabled: !choice.selectable,
        checked: choice.selectable && (selected ? selected.has(choice.id) : choice.selected),
        on: onSelect ? { change: (event) => onSelect(choice.id, event?.target?.checked === true) } : null }),
      ` ${choice.id}${choice.title ? ` · ${choice.title}` : ''} (${choice.status}${choice.held ? ', a Lead holds it' : ''})`)));
}

/**
 * The release section of a human ticket with a linked change: the release control when it is
 * offered (`onRelease` is what pressing it does), the reviewed scope with "Keep in backlog"
 * (`onKeep`), and the progress panel, joined with `liveState`.
 */
export function releaseSection(ticket, { onRelease = null, onKeep = null, liveState = null, selected = null, onSelect = null } = {}) {
  const section = el('section', { class: 'detail-section ticket-release', 'aria-labelledby': 'ticket-release', 'data-release': '' },
    el('h2', { id: 'ticket-release' }, 'Release and progress'));
  if (ticket?.kind !== 'ticket' || !ticket.plan?.change) {
    section.append(el('p', { class: 'detail-none' }, needsNoChange(ticket)
      ? 'No change needed, so there is nothing to release here.'
      : 'Nothing to release until a change is linked.'));
    return section;
  }
  const offer = releaseOffer(ticket, liveState);
  if (offer) {
    const scope = scopeFieldset(ticket, liveState, selected, onSelect);
    if (scope) section.append(scope);
    section.append(el('p', { class: 'plan-offer' },
      button({ label: offer.label, variant: 'primary', class: 'release-start', 'data-action': 'ticket.release',
        on: onRelease ? { click: onRelease } : null }),
      ' ',
      button({ label: 'Keep in backlog', class: 'release-keep', 'data-keep': '', on: onKeep ? { click: onKeep } : null })));
  }
  const release = ticket.plan.release;
  section.append(el('p', { class: 'detail-none' }, release
    ? `Released${release.at ? ` at ${plainText(String(release.at), 40)}` : ''}${release.plan_commit ? ` for plan commit ${plainText(String(release.plan_commit), 64).slice(0, 12)}` : ''}.`
    : 'Not released yet: no Lead starts until the plan is released.'));
  // Why the plan commit moved since the release (workspace-delivery-trust Decision 2): text only.
  const comparison = planComparison(ticket);
  if (comparison) {
    section.append(el('div', { class: 'plan-comparison', 'data-comparison': comparison.status, role: 'note' },
      el('p', {}, comparison.headline), el('p', {}, comparison.next), el('p', { class: 'detail-none' }, COMPARISON_LIMIT)));
  }
  const rows = progressRows(ticket, liveState);
  const rework = reworkIds(ticket);
  section.append(rows.length === 0
    ? el('p', { class: 'detail-none' }, 'The change has no Beads yet.')
    : el('ul', { class: 'task-list progress-list' }, rows.map((row) => progressItem(row, rework.has(row.beadId)))));
  return section;
}

/** The reject dialog's choice of where the result goes; `onChange(value)` follows it. */
function destinationChoice(onChange) {
  return el('fieldset', { class: 'ds-field ds-choices review-destination' },
    el('legend', { class: 'ds-label' }, 'Where the result goes after the rejection'),
    DESTINATIONS.map((entry) => el('label', { class: 'ds-choice' },
      el('input', { type: 'radio', name: 'review-destination', value: entry.value, checked: entry.value === 'later',
        on: { change: () => onChange(entry.value) } }),
      ` ${entry.label}`)));
}

/**
 * The review section of a human ticket (console-board-actions Decisions 5 and 6): "Accept" with
 * the line that it signs nothing, "Reject" with a note field, its byte counter and where the
 * result goes, "Back to planner" and "Back to Leads" at stage `rejected`, and the review rounds as
 * text. `onAccept(event)`, `onReject(note, destination, event)` and `onSendBack(destination, event)`
 * are what pressing them does; each confirms first. Null when there is nothing to offer and
 * nothing recorded.
 */
export function reviewSection(ticket, { onAccept = null, onReject = null, onSendBack = null, liveState = null } = {}) {
  const panel = reviewPanel(ticket);
  const offer = sendBackOffer(ticket, liveState);
  if (!panel.shown && !offer.leads) return null;
  const section = el('section', { class: 'detail-section ticket-review', 'aria-labelledby': 'ticket-review', 'data-review': '' },
    el('h2', { id: 'ticket-review' }, 'Review'));
  if (panel.accept) {
    section.append(
      el('p', { class: 'plan-offer' },
        button({ label: 'Accept', variant: 'primary', class: 'review-accept', 'data-action': 'ticket.accept',
          on: onAccept ? { click: onAccept } : null })),
      el('p', { class: 'detail-none review-unsigned' }, NOT_SIGNED));
  }
  if (panel.reject) {
    // The counter keeps its own class (a test reads it); the field's problem slot is the shared one.
    const count = el('p', { id: 'review-note-count', class: 'field-count' });
    const note = textarea({ name: 'note', rows: '4' });
    const noteField = field({ id: 'review-note', label: 'Note for a rejection (what is wrong, as you would tell the Lead)', control: note, live: true });
    note.setAttribute('aria-describedby', 'review-note-problem review-note-count');
    noteField.append(count);
    const reject = button({ label: 'Reject', variant: 'danger', class: 'review-reject', 'data-action': 'ticket.reject' });
    const check = () => {
      const facts = noteFacts(note.value);
      count.textContent = facts.count;
      setField(noteField, { problem: note.value ? facts.problem : '' });
      reject.disabled = !facts.ready;
      return facts;
    };
    let destination = 'later';
    note.addEventListener('input', check);
    reject.addEventListener('click', (event) => {
      if (check().ready && onReject) onReject(note.value, destination, event);
    });
    section.append(
      noteField,
      destinationChoice((value) => { destination = value; }),
      el('p', { class: 'plan-offer' }, reject));
    check();
  }
  if (offer.planner || offer.leads) {
    const press = (destination) => (onSendBack ? { click: (event) => onSendBack(destination, event) } : null);
    section.append(el('p', { class: 'ds-actions plan-offer review-sendback' },
      offer.planner
        ? button({ label: 'Back to planner', class: 'sendback-planner', 'data-action': 'ticket.plan', on: press('planner') })
        : null,
      button({ label: 'Back to Leads', class: 'sendback-leads', 'data-action': 'ticket.rework', on: press('leads') })),
    offer.rework
      ? el('p', { class: 'detail-none' }, `Rework Bead ${offer.rework.id} waits for a Lead: press "Back to Leads" to start one.`)
      : null);
  }
  section.append(el('h3', null, 'Review rounds'),
    panel.rounds.length === 0
      ? el('p', { class: 'detail-none' }, 'No verdict yet.')
      : el('ul', { class: 'related-list review-rounds' }, panel.rounds.map((line) => el('li', { class: 'related' }, line))));
  return section;
}

const MARKS = Object.freeze({ past: '✓', current: '●', later: '○', skipped: '–' });
const SECTION_OF = Object.freeze({
  handoff: 'Plan', release: 'Release and progress', accept: 'Review', 'sendback-leads': 'Review',
});

/**
 * Where a human ticket stands, for its owner (TASK-NCW-004): the stage in words, the timeline
 * (a state has a word and a mark, never colour alone), the one primary action and which section
 * holds its control, and why each other transition is not offered. It holds no control itself:
 * the sections below keep the buttons, so an action has one place. Null for an execution Bead.
 */
export function stageSection(ticket, { liveState = null } = {}) {
  if (ticket?.kind !== 'ticket') return null;
  const step = nextStep(ticket, liveState);
  const steps = stageTimeline(ticket);
  return el('section', { class: 'detail-section ticket-stage', 'aria-labelledby': 'ticket-stage', 'data-stage': '' },
    el('h2', { id: 'ticket-stage' }, 'Where this stands'),
    el('p', { class: 'stage-now' },
      chip({ kind: 'status', value: ticket.status === 'closed' ? 'closed' : 'open', text: step.stage.label || 'Unknown stage' }),
      step.routine ? [' ', chip({ text: 'Routine ticket' })] : null),
    el('ol', { class: 'stage-timeline', 'aria-label': 'Stage timeline' }, steps.map((entry) =>
      el('li', { class: `stage-step stage-${entry.state}`, ...(entry.state === 'current' ? { 'aria-current': 'step' } : {}) },
        el('span', { class: 'stage-mark', 'aria-hidden': 'true' }, MARKS[entry.state]), ' ', entry.text))),
    el('p', { class: 'stage-next' },
      step.primary
        ? [el('strong', null, `Next step: ${step.primary.label}`), ` (in the ${SECTION_OF[step.primary.id] ?? 'page'} section below). `]
        : el('strong', null, 'Next step: none. '),
      step.summary),
    step.unavailable.length
      ? el('details', { class: 'stage-unavailable' }, el('summary', null, `Not available now (${step.unavailable.length})`),
        el('ul', { class: 'related-list' }, step.unavailable.map((row) =>
          el('li', { class: 'related' }, el('strong', null, row.label), `: ${row.reason}`))))
      : null);
}

/** The detail for one answer of /api/v1/tickets/<id>. */
export function ticketNodes(ticket, actions = {}) {
  const labels = asArray(ticket.labels).filter((label) => typeof label === 'string');
  const sections = [
    el('p', { class: 'detail-lead' }, chip({ kind: 'status', value: ticket.status, text: statusLabel(ticket.status) }), ' ',
      el('span', { class: 'ticket-title' }, plainText(ticket.title ?? '(no title)', 300))),
    stageSection(ticket, actions),
    el('section', { class: 'detail-section', 'aria-labelledby': 'ticket-fields' },
      el('h2', { id: 'ticket-fields' }, 'Fields'), fieldsList(ticket),
      labels.length ? el('p', { class: 'ticket-labels' }, labels.map((label) => chip({ text: plainText(label, 80) }))) : null),
    textSection('ticket-description', 'Description', ticket.description, ticket.description_truncated, 'No description.', 'The rest of the description is not shown.'),
    textSection('ticket-notes', 'Notes', ticket.notes, ticket.notes_truncated, 'No notes.', 'Earlier notes are not shown.'),
    relatedSection('ticket-dependencies', 'Dependencies', ticket.dependencies, 'This ticket waits for nothing.'),
    relatedSection('ticket-dependents', 'Dependents', ticket.dependents, 'Nothing waits for this ticket.'),
    relatedSection('ticket-parent', 'Parent', ticket.parent_ticket ? [ticket.parent_ticket] : [], 'No parent.'),
    relatedSection('ticket-children', 'Children', ticket.children, 'No children.'),
    planSection(ticket, actions),
    releaseSection(ticket, actions),
    resultsSection(ticket),
    reviewSection(ticket, actions),
  ].filter(Boolean);
  return [
    sectionNavigation(sections),
    ...sections.map(collapsibleSection),
  ];
}

/** Native disclosures preserve their children and expose expanded state to assistive technology. */
function collapsibleSection(section) {
  const attr = (node, name) => node.getAttribute?.(name) ?? node.attrs?.[name] ?? null;
  const headingId = attr(section, 'aria-labelledby');
  const children = Array.from(section.children ?? []);
  const heading = children.find((child) => attr(child, 'id') === headingId);
  if (!headingId || !heading) return section;
  const names = section.getAttributeNames?.() ?? Object.keys(section.attrs ?? {});
  const attrs = Object.fromEntries(names.filter((name) => name !== 'aria-labelledby').map((name) => [name, attr(section, name)]));
  attrs.id = headingId;
  attrs['aria-labelledby'] = `${headingId}-heading`;
  attrs.class = `${attrs.class ?? ''} ticket-detail-section`.trim();
  attrs.tabindex = '-1';
  const disclosure = el('details', attrs);
  disclosure.open = true;
  const summary = el('summary', { class: 'detail-section-summary' });
  heading.setAttribute('id', `${headingId}-heading`);
  summary.append(heading);
  disclosure.append(summary, ...children.filter((child) => child !== heading));
  return disclosure;
}

function sectionNavigation(sections) {
  const attr = (node, name) => node.getAttribute?.(name) ?? node.attrs?.[name] ?? null;
  const textOf = (node) => node.textContent ?? (node.text ?? '') + Array.from(node.childNodes ?? node.children ?? []).map(textOf).join('');
  return el('nav', { class: 'ticket-section-nav', 'aria-label': 'Ticket sections' },
    el('h2', null, 'On this ticket'),
    el('ul', null, sections.map((section) => {
      const headingId = attr(section, 'aria-labelledby');
      const heading = Array.from(section.children ?? []).find((child) => attr(child, 'id') === headingId);
      const id = attr(section, 'id') ?? headingId;
      if (!id || !heading) return null;
      heading.setAttribute('tabindex', '-1');
      const link = el('a', { href: `#${id}` }, textOf(heading));
      link.addEventListener('click', (event) => {
        event.preventDefault();
        const target = globalThis.document?.getElementById?.(id);
        target?.scrollIntoView?.({ block: 'start' });
        target?.focus?.({ preventScroll: true });
      });
      return el('li', null, link);
    }).filter(Boolean)));
}

let leaveView = null;

registerView('ticket', {
  title: 'Ticket',
  render(container, params) {
    const id = params.id;
    const refresh = button({ label: 'Refresh', variant: 'primary' });
    const status = el('p', { class: 'freshness', role: 'status' }, 'Loading…');
    const actionStatus = notice({ kind: 'info', class: 'plan-progress', 'aria-live': 'polite' });
    const body = el('div', { class: 'detail-body' });
    container.append(
      el('p', { class: 'detail-back' }, el('a', { href: '#/board' }, '← Board')),
      pageHeading(id, { actions: refresh }),
      status, actionStatus, body);
    let closed = false;
    let reading = false;
    let acting = false;
    let shown = null;
    let liveState = null;
    let live = null;
    // Only the release section follows the live stream; the rest of the view stays as read.
    const redrawRelease = () => {
      const current = body.querySelector?.('[data-release]');
      if (!current || !shown) return;
      const next = releaseSection(shown, { onRelease: release, onKeep: keep, liveState, selected: scopeSelected, onSelect: selectTask });
      current.replaceWith(next);
      // A redraw during an action keeps its control disabled until the action ends.
      if (acting) next.querySelectorAll?.('button[data-action]').forEach((node) => { node.disabled = true; });
    };
    const follow = () => {
      if (live || closed || !shown?.plan?.change) return;
      live = createLiveClient({
        onUpdate: ({ answer }) => {
          if (closed) return;
          liveState = answer?.data ?? null;
          redrawRelease();
        },
      });
      live.start();
    };
    // "Hand to planner": read what the confirmation shows (the board answer for the settings and
    // the planning lock, the routing view), confirm, run the action, then read the ticket again.
    const handToPlanner = async (event) => {
      if (acting || closed || !shown) return;
      acting = true;
      if (event?.target) setBusy(event.target, true);
      const [board, routing] = await Promise.all([readJson('/api/v1/tickets'), readJson('/api/v1/routing')]);
      const confirmation = planConfirmation(shown, board.body?.data ?? null, routing.body?.data ?? null);
      const ended = await runAction({ name: 'ticket.plan', ticket: id, ...confirmation }, browserDeps((action) => {
        if (!closed) actionStatus.textContent = planProgress(action);
      }));
      acting = false;
      if (closed) return;
      actionStatus.textContent = planProgress(ended);
      if (event?.target) setBusy(event.target, false);
      if (ended.state !== 'cancelled') load();
    };
    // The reviewed scope the owner selected (TASK-NCW-022); null until a checkbox changes.
    let scopeSelected = null;
    function selectTask(task, checked) {
      if (!scopeSelected) {
        scopeSelected = new Set(scopeChoices(shown, liveState).filter((c) => c.selected).map((c) => c.id));
      }
      if (checked) scopeSelected.add(task);
      else scopeSelected.delete(task);
    }
    // "Keep in backlog": a choice of its own that writes nothing and starts nothing.
    function keep() {
      if (acting || closed) return;
      actionStatus.textContent = BACKLOG_TEXT;
    }
    // "Release plan" / "Start next ready tasks": read the board (cap, live Leads, access level)
    // and the routing view, confirm the plan commit and the reviewed scope shown, run the action
    // with that scope, read again. Nothing is sent without a selected task.
    async function release(event) {
      if (acting || closed || !shown) return;
      acting = true;
      if (event?.target) setBusy(event.target, true);
      const [board, routing] = await Promise.all([readJson('/api/v1/tickets'), readJson('/api/v1/routing')]);
      const confirmation = releaseConfirmation(shown, board.body?.data ?? null, routing.body?.data ?? null, liveState,
        scopeSelected ? [...scopeSelected] : null);
      if (!confirmation.tasks.length) {
        acting = false;
        if (event?.target) setBusy(event.target, false);
        actionStatus.textContent = 'Nothing was sent: select at least one task, or keep the work in the backlog.';
        return;
      }
      const ended = await runAction({ name: 'ticket.release', ticket: id, planCommit: confirmation.planCommit,
        fields: confirmation.fields, title: confirmation.title, lines: confirmation.lines }, browserDeps((action) => {
        if (!closed) actionStatus.textContent = releaseProgress(action);
      }));
      acting = false;
      if (closed) return;
      actionStatus.textContent = releaseProgress(ended);
      if (event?.target) setBusy(event.target, false);
      if (ended.state !== 'cancelled') {
        scopeSelected = null;
        load();
      }
    }
    // "Accept": confirm (the dialog says it signs nothing), run the action, then read again.
    // A reject retried with the same note reuses its idempotency key, so nogg writes the note once.
    const rejectKeys = createKeys(() => globalThis.crypto.randomUUID());
    // A send-back keeps its key until it reaches a verdict, so a repeated post starts nothing twice.
    const sendBackKeys = createSendBackKeys(() => globalThis.crypto.randomUUID());
    const judge = async (name, confirmation, fields, event) => {
      if (acting || closed || !shown) return;
      acting = true;
      if (event?.target) setBusy(event.target, true);
      const ended = await runAction({ name, ticket: id, fields, title: confirmation.title, lines: confirmation.lines },
        browserDeps((action) => {
          if (!closed) actionStatus.textContent = reviewProgress(action);
        }));
      acting = false;
      if (closed) return;
      actionStatus.textContent = reviewProgress(ended);
      if (event?.target) setBusy(event.target, false);
      if (ended.state !== 'cancelled') load();
    };
    const accept = (event) => judge('ticket.accept', acceptConfirmation(shown), {}, event);
    // The board (settings, planning lock, live Leads) and the routing view, for a send-back's lines.
    const sendBackFacts = async () => {
      const [board, routing] = await Promise.all([readJson('/api/v1/tickets'), readJson('/api/v1/routing')]);
      return [board.body?.data ?? null, routing.body?.data ?? null];
    };
    // "Reject" with where the result goes: one confirmation, then the reject and, only once it is
    // done, the chosen send-back. A retry of the same note reuses the reject's idempotency key.
    const reject = async (note, destination, event) => {
      if (acting || closed || !shown) return;
      acting = true;
      if (event?.target) setBusy(event.target, true);
      const [board, routing] = destination === 'later' ? [null, null] : await sendBackFacts();
      const confirmation = rejectSendBackConfirmation(shown, note, destination, board, routing);
      const fields = { note };
      // The send-back's round is the one this reject adds.
      const next = { ...shown, review: { rounds: [...(shown.review?.rounds ?? []), { verdict: 'rejected' }] } };
      const ended = await rejectThenSendBack({ ticket: id, note, destination, key: rejectKeys.keyFor(fields),
        sendBackKey: () => sendBackKeys.keyFor(next, destination), confirmation }, browserDeps(), runAction, (step, action) => {
          if (!closed) actionStatus.textContent = step === 'reject' ? reviewProgress(action) : sendBackProgress(action);
        });
      acting = false;
      if (closed) return;
      if (ended.reject.state === 'done') rejectKeys.done();
      sendBackKeys.ended(ended.sendBack);
      actionStatus.textContent = chainProgress(ended);
      if (event?.target) setBusy(event.target, false);
      if (ended.reject.state !== 'cancelled') load();
    };
    // "Back to planner" / "Back to Leads" at stage `rejected`: confirm with the send-back's lines,
    // run `ticket.plan` (a revision planner) or `ticket.rework`, then read again.
    const sendBack = async (destination, event) => {
      if (acting || closed || !shown) return;
      acting = true;
      if (event?.target) setBusy(event.target, true);
      const [board, routing] = await sendBackFacts();
      const confirmation = sendBackConfirmation(destination, shown, board, routing, liveState);
      const ended = await runAction({ name: confirmation.name, ticket: id, key: sendBackKeys.keyFor(shown, destination),
        title: confirmation.title, lines: confirmation.lines }, browserDeps((action) => {
        if (!closed) actionStatus.textContent = sendBackProgress(action);
      }));
      acting = false;
      if (closed) return;
      sendBackKeys.ended(ended);
      actionStatus.textContent = sendBackProgress(ended);
      if (event?.target) setBusy(event.target, false);
      if (ended.state !== 'cancelled') load();
    };
    // The Work record (TASK-CDB-003) is read on its own after the fields are shown, so a slow
    // token store never holds the ticket back. A newer read replaces an older one's answer.
    let workReads = 0;
    const loadWorkRecord = () => {
      const mine = ++workReads;
      attachWorkRecord(body, () => readJson(`/api/v1/tickets/${encodeURIComponent(id)}/work-record`),
        () => !closed && mine === workReads);
    };
    const load = async () => {
      if (closed || reading) return;
      reading = true;
      setBusy(refresh, true, 'Reading…');
      status.textContent = 'Reading…';
      const result = await readJson(`/api/v1/tickets/${encodeURIComponent(id)}`);
      if (closed) return;
      clear(body);
      if (result.failure || !result.body?.data) {
        body.appendChild(emptyState({
          title: result.status === 404 ? 'No such ticket' : 'The ticket is not available',
          text: result.failure ?? 'The Console did not send the ticket.',
          hint: `nogg api ticket ${id}`,
        }));
        status.textContent = 'Press Refresh to try again.';
      } else {
        shown = result.body.data;
        body.append(...ticketNodes(shown, { onHandToPlanner: handToPlanner, onRelease: release, onKeep: keep, onAccept: accept,
          onReject: reject, onSendBack: sendBack, liveState, selected: scopeSelected, onSelect: selectTask }));
        follow();
        loadWorkRecord();
        status.textContent = `Read at ${new Date().toLocaleTimeString()}${result.body.stale ? '; the last refresh failed, so this is the last good read' : ''}. Press Refresh to read again.`;
      }
      reading = false;
      setBusy(refresh, false);
    };
    refresh.addEventListener('click', load);
    leaveView = () => {
      closed = true;
      live?.stop();
      live = null;
    };
    load();
  },
  leave() {
    leaveView?.();
    leaveView = null;
  },
});
