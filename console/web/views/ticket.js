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
import { message } from '../messages.js';
import { el, clear } from '../dom.js';
import {
  button, card, chip, emptyState, field, notice, pageHeading, setBusy, setField, textarea,
} from '../components.js';
import { PROGRESS_SCOPE, plainText, statusLabel, ticketFields, ticketHref } from '../ticket-format.js';
import { taskNote } from './roadmap.js';
import { readJson } from '../ticket-read.js';
import { needsNoChange, planConfirmation, planPanel, planProgress } from '../ticket-plan.js';
import { resultsPanel } from '../ticket-results.js';
import { BACKLOG_TEXT, COMPARISON_LIMIT, liveIndex, planComparison, progressRows, releaseConfirmation, releaseOffer, releaseProgress, scopeChoices }
  from '../ticket-release.js';
import { NOT_SIGNED, acceptConfirmation, acceptFields, rejectFields, noteFacts, reviewPanel, reviewProgress } from '../ticket-review.js';
import { nextStep, stageTimeline } from '../ticket-stage.js';
import { createLiveClient } from '../live.js';
import { browserDeps, networkError, runAction } from '../actions.js';
import { createKeys } from '../ticket-create.js';
import { planHref } from '../plan-reader.js';
import { STAGES, workStage } from '../work-stage.js';
import { sessionState } from '../format.js';
import { changesHref } from '../diff-reader.js';
import { clearComments, clearsComments, commentRef, loadComments, quoteComments, storageKey } from '../diff-comments.js';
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
    el('h2', { id: 'ticket-plan' }, message('ticket.plan')));
  if (ticket?.kind !== 'ticket') return section;
  if (panel.routine) {
    section.append(el('p', { class: 'detail-none plan-routine' },
      message('ticket.noRoutineChange')));
    if (panel.offer) {
      section.append(el('p', { class: 'plan-offer' },
      button({ label: message('ticket.handToPlanner'), class: 'plan-hand', 'data-action': 'ticket.plan',
          on: onHandToPlanner ? { click: onHandToPlanner } : null }), ' ',
        el('span', { class: 'detail-none' }, message('ticket.plannerOnly'))));
    }
    return section;
  }
  if (panel.offer) {
    section.append(el('p', { class: 'plan-offer' },
      button({ label: message('ticket.handToPlanner'), variant: 'primary', class: 'plan-hand', 'data-action': 'ticket.plan',
        on: onHandToPlanner ? { click: onHandToPlanner } : null })));
  }
  section.append(el('h3', null, message('ticket.planners')),
    panel.planners.length === 0
      ? el('p', { class: 'detail-none' }, message('ticket.noPlanner'))
      : el('ul', { class: 'related-list' }, panel.planners.map(plannerItem)));
  section.append(el('h3', null, message('ticket.change')),
    panel.change
      ? el('p', null, el('span', { class: 'plan-change' }, panel.change), ' ',
        el('span', { class: 'detail-none' }, panel.onDevelop ? 'on develop' : 'not on develop yet'),
        panel.onDevelop && planHref(panel.change) ? [' ', el('a', { class: 'plan-read-link', href: planHref(panel.change) }, message('plan.read'))] : null)
      : el('p', { class: 'detail-none' }, message('ticket.noChangeLinked')));
  if (panel.change) {
    const integration = panel.integration;
    const integrationText = {
      integrated: `${integration.baseRef} contains plan commit ${integration.planCommit || '(commit unavailable)'} and its mapped task list.`,
      missing_base: `${integration.baseRef} does not contain plan commit ${integration.planCommit || '(commit unavailable)'}. No implementation Lead can start from this base.`,
      diverged: `${integration.baseRef} and local develop have diverged. Stop integration and inspect both histories through the approved planning recovery path.`,
      mapping_mismatch: `${integration.baseRef} does not match the approved task mapping. No implementation Lead can start from this base.`,
      dependency_mismatch: `${integration.baseRef} contains the plan commit, but Bead dependency wiring does not match the approved plan.`,
      planning: message('ticket.planStillValidating'),
      unavailable: message('ticket.baseUnavailable'),
    }[integration.status];
    const integrationNodes = [el('h3', null, message('ticket.workerBase')),
      el('p', { class: 'plan-integration', 'data-integration': integration.status }, integrationText),
      el('p', { class: 'detail-none plan-validation', 'data-validation': integration.validation.status },
        message('ticket.validation', { status: `${integration.validation.status === 'recorded' ? integration.validation.evidence
          : `not recorded. ${integration.validation.evidence}`}` })),
      integration.baseCommit ? el('p', { class: 'detail-none' }, message('ticket.baseCommit', { commit: integration.baseCommit })) : null,
      integration.taskMapping.planned.length
        ? el('p', { class: 'detail-none' },
          message('ticket.materialized', { found: integration.taskMapping.materialized.length, total: integration.taskMapping.planned.length }))
        : null,
      el('p', { class: 'detail-none plan-dependencies', 'data-dependencies': integration.dependencyWiring.status },
        integration.dependencyWiring.status === 'matches'
          ? message('ticket.dependenciesPresent', { count: integration.dependencyWiring.expected.length })
            + (integration.dependencyWiring.unexpected.length
              ? ` Additional edges: ${integration.dependencyWiring.unexpected.join(', ')}.` : '')
          : message('ticket.dependenciesMismatch', { missing: integration.dependencyWiring.missing.join(', ') || message('common.no'), unexpected: integration.dependencyWiring.unexpected.join(', ') || message('common.no') })),
      integration.taskMapping?.status === 'mismatch'
        ? el('p', { class: 'detail-none' },
          message('ticket.mappingMismatch', { missing: integration.taskMapping.missing?.join(', ') || message('common.no'),
            unexpected: integration.taskMapping.unexpected?.join(', ') || message('common.no') }))
        : null,
      integration.next ? el('p', { class: 'detail-none plan-integration-next' }, message('ticket.next', { text: integration.next })) : null]
      .filter(Boolean);
    section.append(...integrationNodes);
    if (panel.briefComparison) {
      const brief = panel.briefComparison;
      section.append(el('h3', null, message('ticket.approvedBrief')),
        el('p', { class: 'detail-none plan-brief-comparison', 'data-brief-comparison': brief.status },
          brief.status === 'unavailable'
            ? message('ticket.briefUnavailable', { reason: brief.reason || 'receipt evidence missing' })
            : message('ticket.previewDigest', { digest: brief.previewDigest, brief: brief.approvedTasks.join(', ') || message('common.no'), plan: brief.planTasks.join(', ') || message('common.no') })
              + (brief.missingTasks.length ? ` Missing from plan: ${brief.missingTasks.join(', ')}.` : '')
              + (brief.unexpectedTasks.length ? ` Not listed in brief: ${brief.unexpectedTasks.join(', ')}.` : '')
              + (brief.scopeReviewRequired ? ' Compare the approved and formal scope text below.' : '')),
        brief.approvedScope ? el('details', {}, el('summary', {}, message('ticket.approvedBriefScope')), el('pre', {}, brief.approvedScope)) : null,
        brief.formalScope ? el('details', {}, el('summary', {}, message('ticket.formalScope')), el('pre', {}, brief.formalScope)) : null);
    }
    if (panel.progress && panel.tasks.length > 0) {
      section.append(el('p', { class: 'plan-progress' }, message('roadmap.tasksClosed', { count: panel.progress.text }),
        panel.progress.facts ? ` · ${panel.progress.facts}` : '', '.'),
      el('p', { class: 'detail-none' }, PROGRESS_SCOPE));
    }
    section.append(panel.tasks.length === 0
      ? el('p', { class: 'detail-none' }, message('ticket.noPlanTasks'))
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
      ? el('details', { class: 'result-scenarios' }, el('summary', null, message('ticket.scenarios', { count: checks.scenarios.length })),
        el('ul', null, checks.scenarios.map((name) => el('li', null, name))), el('p', { class: 'detail-none' }, checks.note))
      : el('p', { class: 'detail-none' }, checks.note),
    el('p', { class: 'result-handoff' }, chip({ kind: 'ci', value: checks.handoff.complete ? 'passing' : 'pending',
      text: checks.handoff.label }), ' ', checks.handoff.reason),
    el('p', { class: 'result-decision' }, message('ticket.humanDecision', { decision: checks.decision })));
}

function resultRow(row, ticketId) {
  const pr = row.pr;
  const changes = changesHref(ticketId, row.beadId);
  return card({ tag: 'li', nested: true, class: 'task result-bead', 'data-bead': row.beadId },
    el('p', { class: 'task-head' },
      el('a', { class: 'task-bead', href: ticketHref(row.beadId) }, row.beadId),
      pr && pr.url
        ? el('a', { class: 'result-pr', href: pr.url, target: '_blank', rel: 'noopener noreferrer' }, pr.label)
        : pr ? el('span', { class: 'result-pr' }, pr.label) : el('span', { class: 'detail-none' }, message('ticket.noPullRequest')),
      pr && pr.state ? chip({ text: pr.state }) : null,
      pr ? chip({ kind: 'ci', value: pr.ci, text: pr.ciLabel }) : null,
      changes ? el('a', { class: 'result-changes', href: changes, 'data-changes-link': '' }, message('changes.link')) : null),
    row.summary
      ? el('pre', { class: 'ticket-text result-summary', tabindex: '0', 'aria-label': `Summary of ${row.beadId}` }, row.summary)
      : el('p', { class: 'detail-none' }, message('ticket.noSummary')),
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
    el('h2', { id: 'ticket-results' }, message('ticket.results')));
  section.append(panel.rows.length === 0
    ? el('p', { class: 'detail-none' }, needsNoChange(ticket)
      ? message('ticket.resultsEmptyRoutine')
      : message('ticket.resultsEmpty'))
    : el('ul', { class: 'task-list' }, panel.rows.map((row) => resultRow(row, ticket?.id))));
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
        ? el('p', { class: 'detail-none' }, message('ticket.noLeadYet'))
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
    el('legend', { class: 'ds-label' }, message('ticket.tasksInRelease')),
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
    el('h2', { id: 'ticket-release' }, message('ticket.release')));
  if (ticket?.kind !== 'ticket' || !ticket.plan?.change) {
    section.append(el('p', { class: 'detail-none' }, needsNoChange(ticket)
      ? message('ticket.releaseEmptyRoutine')
      : message('ticket.releaseEmpty')));
    return section;
  }
  const offer = releaseOffer(ticket, liveState);
  if (offer) {
    const scope = scopeFieldset(ticket, liveState, selected, onSelect);
    if (scope) section.append(scope);
    section.append(el('p', { class: 'plan-offer' },
      button({ label: message(offer.first ? 'ticket.releasePlan' : 'ticket.startReady', { count: offer.ready }), variant: 'primary', class: 'release-start', 'data-action': 'ticket.release',
        on: onRelease ? { click: onRelease } : null }),
      ' ',
      button({ label: message('ticket.keepBacklog'), class: 'release-keep', 'data-keep': '', on: onKeep ? { click: onKeep } : null })));
  }
  const release = ticket.plan.release;
  section.append(el('p', { class: 'detail-none' }, release
    ? message('ticket.released', { at: release.at ? ` am ${plainText(String(release.at), 40)}` : '',
      commit: release.plan_commit ? ` (Plan-Commit ${plainText(String(release.plan_commit), 64).slice(0, 12)})` : '' })
    : message('ticket.notReleased')));
  // Why the plan commit moved since the release (workspace-delivery-trust Decision 2): text only.
  const comparison = planComparison(ticket);
  if (comparison) {
    section.append(el('div', { class: 'plan-comparison', 'data-comparison': comparison.status, role: 'note' },
      el('p', {}, comparison.headline), el('p', {}, comparison.next), el('p', { class: 'detail-none' }, COMPARISON_LIMIT)));
  }
  const rows = progressRows(ticket, liveState);
  const rework = reworkIds(ticket);
  section.append(rows.length === 0
      ? el('p', { class: 'detail-none' }, message('ticket.noTicketBeads'))
    : el('ul', { class: 'task-list progress-list' }, rows.map((row) => progressItem(row, rework.has(row.beadId)))));
  return section;
}

/** The browser key of a ticket's diff comments: per ticket and plan commit. */
export const commentsKey = (ticket) => storageKey(String(ticket?.id ?? ''), ticket?.plan?.integration?.plan_commit);

/** The reject dialog's choice of where the result goes; `onChange(value)` follows it. */
function destinationChoice(onChange) {
  return el('fieldset', { class: 'ds-field ds-choices review-destination' },
    el('legend', { class: 'ds-label' }, message('ticket.destination')),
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
export function reviewSection(ticket, { onAccept = null, onReject = null, onSendBack = null, liveState = null, comments = [] } = {}) {
  const panel = reviewPanel(ticket);
  const offer = sendBackOffer(ticket, liveState);
  if (!panel.shown && !offer.leads) return null;
  const section = el('section', { class: 'detail-section ticket-review', 'aria-labelledby': 'ticket-review', 'data-review': '' },
    el('h2', { id: 'ticket-review' }, message('ticket.review')));
  if (panel.accept) {
    section.append(
      el('p', { class: 'plan-offer' },
        button({ label: message('ticket.accept'), variant: 'primary', class: 'review-accept', 'data-action': 'ticket.accept',
          on: onAccept ? { click: onAccept } : null })),
      el('p', { class: 'detail-none review-unsigned' }, NOT_SIGNED));
  }
  if (panel.reject) {
    // The counter keeps its own class (a test reads it); the field's problem slot is the shared one.
    const count = el('p', { id: 'review-note-count', class: 'field-count' });
    const note = textarea({ name: 'note', rows: '4' });
    const noteField = field({ id: 'review-note', label: message('ticket.reviewNote'), control: note, live: true });
    note.setAttribute('aria-describedby', 'review-note-problem review-note-count');
    noteField.append(count);
    const reject = button({ label: message('ticket.reject'), variant: 'danger', class: 'review-reject', 'data-action': 'ticket.reject' });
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
    // The owner's diff comments (TASK-CAX-006): pressing quotes them under the owner's own text.
    // It only fills the field; the reject below, its confirmation and limits stay as they are.
    const quote = comments.length
      ? el('p', { class: 'plan-offer' }, button({ label: message('ticket.quoteComments', { count: comments.length }), class: 'review-quote-comments',
        on: { click: () => { note.value = quoteComments(note.value, comments); check(); note.focus?.(); } } }))
      : null;
    if (quote) section.append(quote);
    section.append(
      noteField,
      destinationChoice((value) => { destination = value; }),
      el('p', { class: 'plan-offer' }, reject));
    check();
  }
  if (offer.planner || offer.leads) {
    const press = (destination) => (onSendBack ? { click: (event) => onSendBack(destination, event) } : null);
    section.append(...[el('p', { class: 'ds-actions plan-offer review-sendback' },
      offer.planner
        ? button({ label: message('ticket.backPlanner'), class: 'sendback-planner', 'data-action': 'ticket.plan', on: press('planner') })
        : null,
      button({ label: message('ticket.backLeads'), class: 'sendback-leads', 'data-action': 'ticket.rework', on: press('leads') })),
    offer.rework
      ? el('p', { class: 'detail-none' }, message('ticket.reworkWaits', { id: offer.rework.id }))
      : null].filter(Boolean));
  }
  section.append(el('h3', null, message('ticket.reviewRounds')),
    panel.rounds.length === 0
      ? el('p', { class: 'detail-none' }, message('ticket.noVerdict'))
      : el('ul', { class: 'related-list review-rounds' }, panel.rounds.map((line) => el('li', { class: 'related' }, line))));
  return section;
}

const MARKS = Object.freeze({ past: '✓', current: '●', later: '○', skipped: '–' });
const SECTION_OF = Object.freeze({
  handoff: message('ticket.plan'), release: message('ticket.release'), accept: message('ticket.review'), 'sendback-leads': message('ticket.review'),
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
    el('h2', { id: 'ticket-stage' }, message('ticket.where')),
    el('p', { class: 'stage-now' },
      chip({ kind: 'status', value: ticket.status === 'closed' ? 'closed' : 'open', text: step.stage.label || message('ticket.unknownStage') }),
      step.routine ? [' ', chip({ text: message('ticket.routine') })] : null),
    el('ol', { class: 'stage-timeline', 'aria-label': message('ticket.timeline') }, steps.map((entry) =>
      el('li', { class: `stage-step stage-${entry.state}`, ...(entry.state === 'current' ? { 'aria-current': 'step' } : {}) },
        el('span', { class: 'stage-mark', 'aria-hidden': 'true' }, MARKS[entry.state]), ' ', entry.text))),
    el('p', { class: 'stage-next' },
      step.primary
        ? [el('strong', null, message('ticket.nextStep', { label: step.primary.label })), ` (${SECTION_OF[step.primary.id] ?? message('ticket.page')} ${message('ticket.sectionBelow')}). `]
        : el('strong', null, message('ticket.nextNone') + ' '),
      step.summary),
    step.unavailable.length
      ? el('details', { class: 'stage-unavailable' }, el('summary', null, message('ticket.notAvailable', { count: step.unavailable.length })),
        el('ul', { class: 'related-list' }, step.unavailable.map((row) =>
          el('li', { class: 'related' }, el('strong', null, row.label), `: ${row.reason}`))))
      : null);
}

// The section that holds a primary action's control, and the one an agents' stage reports in.
const ACTION_SECTION = Object.freeze({
  handoff: 'ticket-plan', release: 'ticket-release', accept: 'ticket-review', 'sendback-leads': 'ticket-review',
});
const STAGE_SECTION = Object.freeze({
  none: 'ticket-plan', planning: 'ticket-plan', 'planner-ended': 'ticket-plan', 'plan-review': 'ticket-release',
  'in-work': 'ticket-release', review: 'ticket-review', rejected: 'ticket-review',
});
// Who works when it is the agents' turn, and where their progress shows.
const AGENTS_TURN = Object.freeze({
  planning: { text: 'next.agentsPlanner', section: 'ticket-plan' },
  'in-work': { text: 'next.agentsLeads', section: 'ticket-release' },
});

/** A link to a section of this page: it opens the disclosure and moves focus there, never the route. */
function sectionLink(id, text) {
  const link = el('a', { href: `#${id}`, class: 'next-card-link' }, text);
  link.addEventListener('click', (event) => {
    event.preventDefault();
    const target = globalThis.document?.getElementById?.(id);
    // Show the segment (or open Details ▸) that holds the section first.
    const holder = target?.closest?.('[data-segment-panel]');
    if (holder?.tagName?.toLowerCase?.() === 'details') holder.open = true;
    else if (holder) globalThis.document?.getElementById?.(`ticket-tab-${holder.dataset?.segmentPanel}`)?.click?.();
    if (target && 'open' in target) target.open = true;
    target?.scrollIntoView?.({ block: 'start' });
    target?.focus?.({ preventScroll: true });
  });
  return link;
}

/** The id of the section that holds the next step's details, or null (console-agentic-ux Decision 4). */
export function nextSectionId(ticket, liveState = null) {
  if (ticket?.kind !== 'ticket' || ticket.status === 'closed') return null;
  const step = nextStep(ticket, liveState);
  if (step.primary) return ACTION_SECTION[step.primary.id] ?? null;
  return STAGE_SECTION[ticket.stage] ?? null;
}

/**
 * The "Nächster Schritt" card below a human ticket's title (console-agentic-ux Decision 4): the
 * stage, one sentence of what happens next and, when the owner can act, the section's own control
 * built the same way and bound to the same handler, so its confirmation, grant, idempotency key
 * and refusals are the section's. When the agents work it names who and links to the progress,
 * with no control. Null for an execution Bead.
 */
export function nextStepCard(ticket, { onHandToPlanner = null, onRelease = null, onAccept = null, onSendBack = null, liveState = null } = {}) {
  if (ticket?.kind !== 'ticket') return null;
  const step = nextStep(ticket, liveState);
  const on = (handler) => (handler ? { click: handler } : null);
  const controls = {
    handoff: () => button({ label: step.primary.label, variant: 'primary', class: 'plan-hand', 'data-action': 'ticket.plan', on: on(onHandToPlanner) }),
    release: () => button({ label: step.primary.label, variant: 'primary', class: 'release-start', 'data-action': 'ticket.release', on: on(onRelease) }),
    accept: () => button({ label: step.primary.label, variant: 'primary', class: 'review-accept', 'data-action': 'ticket.accept', on: on(onAccept) }),
    'sendback-leads': () => button({ label: step.primary.label, class: 'sendback-leads', 'data-action': 'ticket.rework',
      on: onSendBack ? { click: (event) => onSendBack('leads', event) } : null }),
  };
  const agents = !step.primary && ticket.status !== 'closed' ? AGENTS_TURN[ticket.stage] : null;
  const box = card({ tag: 'section', class: 'ticket-next-card', 'aria-label': message('next.card'), 'data-next-card': '' },
    el('h2', { class: 'next-card-title' }, message('next.card')),
    el('p', { class: 'stage-now' }, chip({ kind: 'status', value: ticket.status === 'closed' ? 'closed' : 'open',
      text: step.stage.label || message('ticket.unknownStage') })),
    el('p', { class: 'next-card-text' }, step.primary ? `${message('next.ownerTurn', { label: step.primary.label })} ` : '', step.summary));
  // At plan review the plan is what the owner decides on, so the card links to the reader.
  const planned = ticket.stage === 'plan-review' ? planPanel(ticket) : null;
  const readPlan = planned?.change && planned.onDevelop ? planHref(planned.change) : null;
  if (step.primary && controls[step.primary.id]) {
    box.append(el('p', { class: 'ds-actions next-card-actions' }, controls[step.primary.id](),
      readPlan ? [' ', el('a', { class: 'next-card-link plan-read-link', href: readPlan }, message('plan.read'))] : null,
      step.primary.id === 'accept' && reviewPanel(ticket).reject
        ? [' ', sectionLink('ticket-review', message('next.rejectBelow'))] : null));
  } else if (agents) {
    box.append(el('p', { class: 'next-card-agents' }, message(agents.text), ' ',
      sectionLink(agents.section, message('next.progress'))));
  } else {
    box.append(el('p', { class: 'detail-none' }, message('next.noAction')));
  }
  return box;
}

/** The four in-page segments of a ticket (console-chat-first-stage-3 Decision 6); Details ▸ follows them. */
export const SEGMENTS = Object.freeze(['overview', 'plan', 'changes', 'evidence']);
/** The sections Details ▸ holds, in their order. */
export const DETAIL_SECTIONS = Object.freeze(['ticket-stage', 'ticket-fields', 'ticket-description', 'ticket-notes',
  'ticket-dependencies', 'ticket-dependents', 'ticket-parent', 'ticket-children']);
const SEGMENT_OF = Object.freeze({
  'ticket-review': 'overview', 'ticket-plan': 'plan', 'ticket-changes': 'changes', 'ticket-results': 'evidence',
  'ticket-work-record': 'evidence',
});

/** The segment that holds a section id ('details' for Details ▸): the release progress sits in Überblick while in work. */
export function segmentOf(sectionId, ticket = null) {
  if (sectionId === 'ticket-release') return ticket?.stage === 'in-work' ? 'overview' : 'plan';
  if (DETAIL_SECTIONS.includes(sectionId)) return 'details';
  return SEGMENT_OF[sectionId] ?? null;
}

/** The segment that holds the next step's section, or null. */
export const nextSegment = (ticket, liveState = null) => {
  const id = nextSectionId(ticket, liveState);
  return id ? segmentOf(id, ticket) : null;
};

const ROLES = new Set(['lead', 'planning']);
const startedAt = (entry) => {
  const at = Date.parse(entry?.started_at ?? '');
  return Number.isNaN(at) ? 0 : at;
};

/**
 * The running Leads and Planners of the live session read whose recorded Bead is this ticket or a
 * Bead of its plan, newest first. Ended sessions and other roles are left out. Reads nothing.
 */
export function ticketAgents(ticket, liveState) {
  if (ticket?.kind !== 'ticket' || typeof ticket.id !== 'string') return [];
  const beads = new Set([ticket.id]);
  for (const bead of asArray(ticket.progress?.beads)) if (typeof bead?.bead_id === 'string') beads.add(bead.bead_id);
  for (const task of asArray(ticket.plan?.tasks)) if (typeof task?.bead_id === 'string') beads.add(task.bead_id);
  return [...liveIndex(liveState).values()]
    .filter((entry) => ROLES.has(entry.role) && sessionState(entry) !== 'ended' && beads.has(entry.bead_id))
    .sort((a, b) => startedAt(b) - startedAt(a));
}

const chatHref = (name) => `#/chat/${encodeURIComponent(name)}`;

/** "Mit dem Agenten sprechen ›" to the newest matching agent's conversation, the others listed under it. Always a holder, empty when none. */
export function agentLink(ticket, liveState) {
  const holder = el('div', { class: 'ticket-agent-link', 'data-agent-link': '' });
  const [newest, ...others] = ticketAgents(ticket, liveState);
  if (!newest) return holder;
  holder.append(el('p', null, el('a', { class: 'next-card-link agent-talk', href: chatHref(newest.name) }, message('seg.agentTalk')),
    ' ', el('span', { class: 'detail-none' }, plainText(newest.name, 80))));
  if (others.length) {
    holder.append(el('p', { class: 'detail-none' }, message('seg.agentMore')),
      el('ul', { class: 'related-list' }, others.map((entry) =>
        el('li', { class: 'related' }, el('a', { href: chatHref(entry.name) }, plainText(entry.name, 80))))));
  }
  return holder;
}

/** The Änderungen section: per Bead of the plan a link to its changes reader, and the owner's diff comments. */
export function changesSection(ticket, comments = []) {
  const section = el('section', { class: 'detail-section ticket-changes', 'aria-labelledby': 'ticket-changes', 'data-changes': '' },
    el('h2', { id: 'ticket-changes' }, message('seg.changes')));
  const beads = [];
  for (const bead of asArray(ticket?.progress?.beads)) if (typeof bead?.bead_id === 'string') beads.push(bead.bead_id);
  for (const row of resultsPanel(ticket).rows) if (!beads.includes(row.beadId)) beads.push(row.beadId);
  const links = beads.map((bead) => [bead, changesHref(ticket?.id, bead)]).filter(([, href]) => href);
  section.append(links.length === 0
    ? el('p', { class: 'detail-none' }, message('seg.changesNone'))
    : el('ul', { class: 'related-list' }, links.map(([bead, href]) => el('li', { class: 'related' },
      el('a', { class: 'result-changes', href, 'data-changes-link': '' }, `${plainText(bead, 80)} · ${message('changes.link')}`)))));
  const list = asArray(comments);
  section.append(el('h3', null, message('seg.comments')), list.length === 0
    ? el('p', { class: 'detail-none' }, message('seg.commentsNone'))
    : el('ul', { class: 'related-list diff-comment-list' }, list.map((comment) =>
      el('li', { class: 'related' }, el('span', { class: 'plan-session' }, commentRef(comment)), ' ', plainText(String(comment.text ?? ''), 300)))));
  return section;
}

const sectionIdOf = (section) => section.getAttribute?.('aria-labelledby') ?? section.attrs?.['aria-labelledby'] ?? null;

/** Show one segment: its tab selected, its panel shown, the others hidden. */
function showSegment(tabs, panels, name) {
  for (const [segment, tab] of tabs) {
    const on = segment === name;
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
    tab.setAttribute('tabindex', on ? '0' : '-1');
    panels.get(segment).hidden = !on;
  }
  // TASK-CFT-006: the wide ticket shows Überblick and Plan together while either is chosen.
  for (const segment of ['overview', 'plan']) {
    const panel = panels.get(segment);
    if (!panel) continue;
    panel.setAttribute('data-pair-open', name === 'overview' || name === 'plan' ? 'true' : 'false');
  }
}

/** The detail for one answer of /api/v1/tickets/<id>: header, segment tabs, panels and Details ▸. */
export function ticketNodes(ticket, actions = {}) {
  const labels = asArray(ticket.labels).filter((label) => typeof label === 'string');
  const stageId = workStage(ticket);
  const stage = STAGES.find((entry) => entry.id === stageId);
  const lead = el('header', { class: 'detail-lead ticket-header' },
    el('span', { class: 'ticket-title' }, plainText(ticket.title ?? '(no title)', 300)), ' ',
    chip({ kind: 'status', value: ticket.status, text: stage?.label ?? statusLabel(ticket.status) }), ' ',
    el('span', { class: 'ticket-id' }, plainText(String(ticket.id ?? ''), 80)));
  const human = ticket?.kind === 'ticket';
  const liveState = actions.liveState ?? null;
  const comments = actions.comments ?? loadComments(commentsKey(ticket));
  const bySegment = { overview: [], plan: [], changes: [], evidence: [], details: [] };
  const detailSections = [
    stageSection(ticket, actions),
    el('section', { class: 'detail-section', 'aria-labelledby': 'ticket-fields' },
      el('h2', { id: 'ticket-fields' }, message('ticket.fields')), fieldsList(ticket),
      labels.length ? el('p', { class: 'ticket-labels' }, labels.map((label) => chip({ text: plainText(label, 80) }))) : null),
    textSection('ticket-description', message('ticket.description'), ticket.description, ticket.description_truncated, message('ticket.noDescription'), message('ticket.descriptionHidden')),
    textSection('ticket-notes', message('ticket.notes'), ticket.notes, ticket.notes_truncated, message('ticket.noNotes'), message('ticket.earlierNotes')),
    relatedSection('ticket-dependencies', message('ticket.dependencies'), ticket.dependencies, message('ticket.noDependencies')),
    relatedSection('ticket-dependents', message('ticket.dependents'), ticket.dependents, message('ticket.noDependents')),
    relatedSection('ticket-parent', message('ticket.parent'), ticket.parent_ticket ? [ticket.parent_ticket] : [], message('ticket.noParent')),
    relatedSection('ticket-children', message('ticket.children'), ticket.children, message('ticket.noChildren')),
  ];
  const sections = [
    ...detailSections,
    reviewSection(ticket, { ...actions, comments }),
    planSection(ticket, actions),
    releaseSection(ticket, actions),
    changesSection(ticket, comments),
    resultsSection(ticket),
  ].filter(Boolean);
  // A human ticket opens only the section that holds its next step; an execution Bead keeps all open.
  const openId = human ? nextSectionId(ticket, liveState) : null;
  for (const section of sections) {
    bySegment[segmentOf(sectionIdOf(section), ticket)].push(collapsibleSection(section, human ? openId : undefined));
  }
  const next = human ? nextSegment(ticket, liveState) : null;
  const tabs = new Map();
  const panels = new Map();
  const tabRow = el('div', { class: 'ticket-segments', role: 'tablist', 'aria-label': message('seg.tabs') });
  for (const segment of SEGMENTS) {
    const tab = el('button', { type: 'button', role: 'tab', class: 'ticket-segment-tab', id: `ticket-tab-${segment}`,
      'aria-controls': `ticket-seg-${segment}`, 'data-segment-tab': segment, ...(segment === next ? { 'data-next': '' } : {}) },
    message(`seg.${segment}`), segment === next ? el('span', { class: 'segment-next', 'aria-label': message('seg.next') }, ' •') : null);
    tab.addEventListener('click', () => {
      showSegment(tabs, panels, segment);
      actions.onSegment?.(segment);
    });
    tabs.set(segment, tab);
    const panel = el('div', { class: 'ticket-segment', role: 'tabpanel', id: `ticket-seg-${segment}`, 'aria-labelledby': `ticket-tab-${segment}`,
      'data-segment-panel': segment });
    if (segment === 'overview') panel.append(...[nextStepCard(ticket, actions), agentLink(ticket, liveState)].filter(Boolean));
    panel.append(...bySegment[segment]);
    panels.set(segment, panel);
    tabRow.append(tab);
  }
  // Arrow keys, Home and End move between the tabs (only the selected one is in the tab order).
  tabRow.addEventListener('keydown', (event) => {
    const order = [...tabs.keys()];
    const at = order.findIndex((segment) => tabs.get(segment).getAttribute?.('aria-selected') === 'true'
      || tabs.get(segment).attrs?.['aria-selected'] === 'true');
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: order.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault?.();
    const segment = order[(to + order.length) % order.length];
    showSegment(tabs, panels, segment);
    actions.onSegment?.(segment);
    tabs.get(segment).focus?.();
  });
  showSegment(tabs, panels, SEGMENTS.includes(actions.segment) ? actions.segment : 'overview');
  const details = el('details', { class: 'ticket-more', 'data-segment-panel': 'details' },
    el('summary', { class: 'detail-section-summary' }, message('seg.details')), ...bySegment.details);
  return [lead, tabRow, ...panels.values(), details];
}

/** Native disclosures preserve their children and expose expanded state to assistive technology. */
function collapsibleSection(section, openId = undefined) {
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
  disclosure.open = openId === undefined || openId === headingId;
  const summary = el('summary', { class: 'detail-section-summary' });
  heading.setAttribute('id', `${headingId}-heading`);
  summary.append(heading);
  disclosure.append(summary, ...children.filter((child) => child !== heading));
  return disclosure;
}

let leaveView = null;

registerView('ticket', {
  title: message('work.ticket'),
  render(container, params) {
    const id = params.id;
    const refresh = button({ label: message('ticket.refresh'), variant: 'primary' });
    const status = el('p', { class: 'freshness', role: 'status' }, message('ticket.loading'));
    const actionStatus = notice({ kind: 'info', class: 'plan-progress', 'aria-live': 'polite' });
    const body = el('div', { class: 'detail-body' });
    container.append(
      el('p', { class: 'detail-back' }, el('a', { href: '#/board' }, message('ticket.openBoard'))),
      pageHeading(id, { actions: refresh }),
      status, actionStatus, body);
    let closed = false;
    let reading = false;
    let acting = false;
    let shown = null;
    let liveState = null;
    let live = null;
    // The shown segment survives a reload after Refresh or an action.
    let segment = 'overview';
    // The release section and the "Nächster Schritt" card follow the live stream, since both
    // read the live state; the rest of the view stays as read.
    const disableIfActing = (node) => {
      // A redraw during an action keeps its controls disabled until the action ends.
      if (acting) node.querySelectorAll?.('button[data-action]').forEach((control) => { control.disabled = true; });
    };
    const redrawRelease = () => {
      if (!shown) return;
      const card = body.querySelector?.('[data-next-card]');
      if (card) {
        const nextCard = nextStepCard(shown, { onHandToPlanner: handToPlanner, onRelease: release, onAccept: accept,
          onSendBack: sendBack, liveState });
        if (nextCard) {
          card.replaceWith(nextCard);
          disableIfActing(nextCard);
        }
      }
      // The agent link follows the same live read: a Lead starting or ending shows without a reload.
      body.querySelector?.('[data-agent-link]')?.replaceWith(agentLink(shown, liveState));
      const current = body.querySelector?.('[data-release]');
      if (!current) return;
      const section = releaseSection(shown, { onRelease: release, onKeep: keep, liveState, selected: scopeSelected, onSelect: selectTask });
      if (!section) return;
      // Keep the disclosure: same summary, id and link target, and its open or closed state.
      const disclosed = current.tagName?.toLowerCase?.() === 'details' || current.tag === 'details';
      const next = disclosed ? collapsibleSection(section) : section;
      if (disclosed) next.open = Boolean(current.open);
      current.replaceWith(next);
      disableIfActing(next);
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
      let ended = networkError();
      try {
        const [board, routing] = await Promise.all([readJson('/api/v1/tickets'), readJson('/api/v1/routing')]);
        const confirmation = planConfirmation(shown, board.body?.data ?? null, routing.body?.data ?? null);
        ended = await runAction({ name: 'ticket.plan', ticket: id, ...confirmation }, browserDeps((action) => {
          if (!closed) actionStatus.textContent = planProgress(action);
        }));
      } catch {
        // ended stays the network error
      } finally {
        acting = false;
        if (event?.target) setBusy(event.target, false);
      }
      if (closed) return;
      actionStatus.textContent = planProgress(ended);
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
      let ended = networkError();
      try {
        const [board, routing] = await Promise.all([readJson('/api/v1/tickets'), readJson('/api/v1/routing')]);
        const confirmation = releaseConfirmation(shown, board.body?.data ?? null, routing.body?.data ?? null, liveState,
          scopeSelected ? [...scopeSelected] : null);
        if (!confirmation.tasks.length) {
          actionStatus.textContent = message('ticket.sendNothing');
          return;
        }
        ended = await runAction({ name: 'ticket.release', ticket: id, planCommit: confirmation.planCommit,
          fields: confirmation.fields, title: confirmation.title, lines: confirmation.lines }, browserDeps((action) => {
          if (!closed) actionStatus.textContent = releaseProgress(action);
        }));
      } catch {
        // ended stays the network error
      } finally {
        acting = false;
        if (event?.target) setBusy(event.target, false);
      }
      if (closed) return;
      actionStatus.textContent = releaseProgress(ended);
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
      let ended = networkError();
      try {
        ended = await runAction({ name, ticket: id, fields, title: confirmation.title, lines: confirmation.lines },
          browserDeps((action) => {
            if (!closed) actionStatus.textContent = reviewProgress(action);
          }));
      } catch {
        // ended stays the network error
      } finally {
        acting = false;
        if (event?.target) setBusy(event.target, false);
      }
      if (closed) return;
      actionStatus.textContent = reviewProgress(ended);
      if (ended.state !== 'cancelled') load();
    };
    const accept = (event) => judge('ticket.accept', acceptConfirmation(shown), acceptFields(), event);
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
      let ended = { reject: networkError(), sendBack: null };
      try {
        const [board, routing] = destination === 'later' ? [null, null] : await sendBackFacts();
        const confirmation = rejectSendBackConfirmation(shown, note, destination, board, routing);
        const fields = rejectFields(note);
        // The send-back's round is the one this reject adds.
        const next = { ...shown, review: { rounds: [...(shown.review?.rounds ?? []), { verdict: 'rejected' }] } };
        ended = await rejectThenSendBack({ ticket: id, note, destination, key: rejectKeys.keyFor(fields),
          sendBackKey: () => sendBackKeys.keyFor(next, destination), confirmation }, browserDeps(), runAction, (step, action) => {
            if (!closed) actionStatus.textContent = step === 'reject' ? reviewProgress(action) : sendBackProgress(action);
          });
      } catch {
        // ended stays the network error
      } finally {
        acting = false;
        if (event?.target) setBusy(event.target, false);
      }
      if (closed) return;
      if (ended.reject.state === 'done') rejectKeys.done();
      if (clearsComments(ended.reject)) clearComments(commentsKey(shown));
      if (ended.sendBack) sendBackKeys.ended(ended.sendBack);
      actionStatus.textContent = chainProgress(ended);
      if (ended.reject.state !== 'cancelled') load();
    };
    // "Back to planner" / "Back to Leads" at stage `rejected`: confirm with the send-back's lines,
    // run `ticket.plan` (a revision planner) or `ticket.rework`, then read again.
    const sendBack = async (destination, event) => {
      if (acting || closed || !shown) return;
      acting = true;
      if (event?.target) setBusy(event.target, true);
      let ended = networkError();
      try {
        const [board, routing] = await sendBackFacts();
        const confirmation = sendBackConfirmation(destination, shown, board, routing, liveState);
        ended = await runAction({ name: confirmation.name, ticket: id, key: sendBackKeys.keyFor(shown, destination),
          title: confirmation.title, lines: confirmation.lines }, browserDeps((action) => {
          if (!closed) actionStatus.textContent = sendBackProgress(action);
        }));
      } catch {
        // ended stays the network error
      } finally {
        acting = false;
        if (event?.target) setBusy(event.target, false);
      }
      if (closed) return;
      sendBackKeys.ended(ended);
      actionStatus.textContent = sendBackProgress(ended);
      if (ended.state !== 'cancelled') load();
    };
    // The Work record (TASK-CDB-003) is read on its own after the fields are shown, so a slow
    // token store never holds the ticket back. A newer read replaces an older one's answer.
    let workReads = 0;
    const loadWorkRecord = () => {
      const mine = ++workReads;
      attachWorkRecord(body.querySelector?.('[data-segment-panel="evidence"]') ?? body, () => readJson(`/api/v1/tickets/${encodeURIComponent(id)}/work-record`),
        () => !closed && mine === workReads);
    };
    const load = async () => {
      if (closed || reading) return;
      reading = true;
      setBusy(refresh, true, message('ticket.reading'));
      status.textContent = message('ticket.reading');
      const result = await readJson(`/api/v1/tickets/${encodeURIComponent(id)}`);
      if (closed) return;
      clear(body);
      if (result.failure || !result.body?.data) {
        body.appendChild(emptyState({
          title: result.status === 404 ? message('ticket.noSuch') : message('ticket.unavailable'),
          text: result.failure ?? message('ticket.notSent'),
          hint: `nogg api ticket ${id}`,
        }));
        status.textContent = message('ticket.retryRefresh');
      } else {
        shown = result.body.data;
        body.append(...ticketNodes(shown, { onHandToPlanner: handToPlanner, onRelease: release, onKeep: keep, onAccept: accept,
          onReject: reject, onSendBack: sendBack, liveState, selected: scopeSelected, onSelect: selectTask,
          segment, onSegment: (name) => { segment = name; } }));
        follow();
        loadWorkRecord();
        status.textContent = message(result.body.stale ? 'ticket.readStale' : 'ticket.readAt', { time: new Date().toLocaleTimeString() });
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
