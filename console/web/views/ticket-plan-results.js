import { message } from '../messages.js';
import { el } from '../dom.js';
import { button, card, chip } from '../components.js';
import { PROGRESS_SCOPE, plainText, statusLabel, ticketFields, ticketHref } from '../ticket-format.js';
import { taskNote } from './roadmap.js';
import { changesHref } from '../diff-reader.js';
import { resultsPanel } from '../ticket-results.js';
import { needsNoChange, planPanel } from '../ticket-plan.js';
import { planHref } from '../plan-reader.js';

export const asArray = (value) => (Array.isArray(value) ? value : []);

/** One related Bead: its id links to its detail, with its status and title as text. */
export function relatedItem(related) {
  const status = /^[a-z_]+$/.test(String(related?.status)) ? related.status : 'unknown';
  return el('li', { class: 'related' },
    el('a', { href: ticketHref(related.id) }, plainText(String(related.id), 80)), ' ',
    chip({ kind: 'status', value: status, text: statusLabel(related.status) }), ' ',
    el('span', { class: 'related-title' }, plainText(related.title ?? message('ticket.noTitle'), 300)));
}

export function relatedSection(id, title, list, none) {
  const items = asArray(list);
  return el('section', { class: 'detail-section', 'aria-labelledby': id },
    el('h2', { id }, title),
    items.length === 0 ? el('p', { class: 'detail-none' }, none) : el('ul', { class: 'related-list' }, items.map(relatedItem)));
}

export function textSection(id, title, text, truncated, none, truncatedNote) {
  const shown = plainText(text);
  return el('section', { class: 'detail-section', 'aria-labelledby': id },
    el('h2', { id }, title),
    shown === ''
      ? el('p', { class: 'detail-none' }, none)
      : el('pre', { class: 'ticket-text', tabindex: '0', 'aria-label': title }, shown),
    truncated ? el('p', { class: 'detail-none' }, truncatedNote) : null);
}

export function fieldsList(ticket) {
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
