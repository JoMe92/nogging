// TASK-NCW-004 (small, pure): the owner's stage, the timeline, the one primary action and the
// reason each other transition is unavailable, for a planned feature and a routine ticket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOARD_NOTES, OWNER_STAGES, STEPS, TECHNICAL_FILTER, cardNext, isRoutine, nextStep, ownerStage, stageTimeline, transitions,
} from '../web/ticket-stage.js';

const feature = (stage, extra = {}) => ({
  id: 'SPEC-f1', kind: 'ticket', type: 'feature', status: 'open', stage, change: null, labels: [], ...extra,
});
const routine = (stage = 'none', extra = {}) => feature(stage, { type: 'bug', ...extra });
const ready = { progress: { beads: [{ bead_id: 'SPEC-t1', task_id: 'TASK-1', status: 'open', ready: true, sessions: [] }] },
  plan: { change: 'c', release: { at: 'x' } } };

test('every stage the API derives has an owner word and a step', () => {
  for (const stage of ['none', 'planning', 'planner-ended', 'plan-review', 'in-work', 'review', 'rejected', 'done']) {
    const own = ownerStage(feature(stage));
    assert.ok(own.label && own.known, stage);
    assert.ok(STEPS.some((step) => step.id === own.step), stage);
  }
  assert.deepEqual(Object.keys(OWNER_STAGES).length, 8);
  assert.deepEqual(ownerStage(feature('shiny-new-stage')), { label: 'shiny-new-stage', step: null, known: false });
  assert.equal(ownerStage({ kind: 'execution', stage: 'none' }).label, '', 'a technical task has no owner stage');
  assert.equal(ownerStage(feature('in-work', { status: 'closed' })).label, 'Erledigt', 'a closed ticket is done');
});

test('the timeline marks past, current and later steps of a planned feature', () => {
  const states = (stage) => stageTimeline(feature(stage)).map((s) => s.state).join(' ');
  assert.equal(states('none'), 'current later later later later later');
  assert.equal(states('plan-review'), 'past past current later later later');
  assert.equal(states('review'), 'past past past past current later');
  assert.equal(states('rejected'), 'past past past past current later');
  assert.equal(states('done'), 'past past past past past current');
  assert.equal(states('mystery'), 'later later later later later later', 'an unknown stage has no current step');
  assert.deepEqual(stageTimeline(feature('planning')).map((s) => s.text),
    ['Anfrage: erledigt', 'Plan: aktuell', 'Plan freigeben: als Nächstes', 'Entwicklung: als Nächstes', 'Ergebnis annehmen: als Nächstes', 'Erledigt: als Nächstes']);
});

test('a routine ticket skips the plan, approval, development and review steps', () => {
  assert.equal(isRoutine(routine()), true);
  for (const type of ['bug', 'chore', 'task']) assert.equal(isRoutine(routine('none', { type })), true, type);
  for (const type of ['feature', 'epic', null]) assert.equal(isRoutine(feature('none', { type })), false, String(type));
  const line = stageTimeline(routine());
  assert.deepEqual(line.map((s) => s.state), ['current', 'skipped', 'skipped', 'skipped', 'skipped', 'later']);
  assert.match(line[1].text, /nicht nötig/);
  assert.equal(ownerStage(routine()).label, 'Direkt erledigt');
});

test('the routine exceptions: a change, a planner or a later stage make it a planned ticket', () => {
  assert.equal(isRoutine(routine('none', { change: 'a-change' })), false);
  assert.equal(isRoutine(routine('planning')), false);
  assert.equal(isRoutine(routine('planner-ended')), false);
  assert.equal(isRoutine(routine('none', { plan: { change: null, planners: [{ name: 'p' }] } })), false);
  assert.equal(isRoutine(routine('none', { plan: { change: null, planners: [] } })), true);
  assert.equal(isRoutine({ kind: 'execution', type: 'task', stage: 'none' }), false);
  assert.equal(ownerStage(routine('planner-ended')).label, 'Planung beendet, noch kein Plan');
});

test('the stage matrix: one primary action per stage and a reason for every other transition', () => {
  const primary = (ticket) => nextStep(ticket).primary?.label ?? null;
  assert.equal(primary(feature('none')), 'An die Planung übergeben');
  assert.equal(primary(feature('planner-ended')), 'An die Planung übergeben');
  assert.equal(primary(feature('planning')), null);
  assert.equal(primary(feature('plan-review')), 'Plan freigeben');
  assert.equal(primary(feature('in-work')), null);
  assert.equal(primary(feature('in-work', ready)), 'Nächste bereite Aufgaben starten (1)');
  assert.equal(primary(feature('review')), 'Annehmen');
  assert.equal(primary(feature('rejected')), 'Zurück zu den Leads');
  assert.equal(primary(feature('done', { status: 'closed' })), null);
  for (const stage of ['none', 'planning', 'plan-review', 'in-work', 'review', 'rejected']) {
    const step = nextStep(feature(stage));
    for (const entry of step.unavailable) assert.ok(entry.reason.length > 10, `${stage}: ${entry.label} has a reason`);
    assert.ok(!step.unavailable.some((entry) => entry.label === step.primary?.label), `${stage}: the primary is not listed as unavailable`);
  }
});

test('the reasons name what has to happen first', () => {
  const reasons = (ticket) => Object.fromEntries(transitions(ticket).filter((t) => !t.available).map((t) => [t.id, t.reason]));
  assert.match(reasons(feature('none')).release, /Übergib das Ticket zuerst an die Planung/);
  assert.match(reasons(feature('planning')).handoff, /arbeitet bereits/);
  assert.match(reasons(feature('planning')).release, /Plan wird noch geschrieben/);
  assert.match(reasons(feature('plan-review')).accept, /erst angenommen werden/);
  assert.match(reasons(feature('review')).release, /Arbeit daran abgeschlossen/);
  assert.match(reasons(feature('rejected')).reject, /bereits abgelehnt/);
  assert.match(reasons(feature('plan-review', { status: 'closed' })).handoff, /geschlossen/);
  assert.equal(transitions({ kind: 'execution' }).length, 0);
});

test('a routine ticket offers no primary action and says why nothing needs approving', () => {
  const step = nextStep(routine());
  assert.equal(step.primary, null);
  assert.equal(step.routine, true);
  assert.match(step.summary, /Nichts freizugeben/);
  assert.match(step.summary, /einfache Aufgabe wird direkt bearbeitet/);
  assert.match(step.unavailable.find((t) => t.label === 'Plan freigeben').reason, /keinen Plan freizugeben/);
  assert.match(step.unavailable.find((t) => t.label === 'Annehmen').reason, /kein Ergebnis zu prüfen/);
  // "Hand to planner" is still possible, but it is not the primary action.
  assert.equal(transitions(routine()).find((t) => t.id === 'handoff').available, true);
});

test('the card says where the next step is, or what it waits for', () => {
  assert.equal(cardNext(feature('none')), 'Als Nächstes: An die Planung übergeben (im Ticket)');
  assert.equal(cardNext(feature('planning')), 'Wartet, keine Aktion nötig');
  assert.equal(cardNext(routine()), 'Kein Plan nötig');
  assert.equal(cardNext(feature('review', { status: 'closed' })), '');
  assert.equal(cardNext({ kind: 'execution' }), '');
});

test('the labels are in one vocabulary and say what moving a card does', () => {
  assert.deepEqual(TECHNICAL_FILTER.map((o) => o.value), ['ticket', 'all', 'execution']);
  assert.match(BOARD_NOTES.moving, /startet weder eine Planung noch einen Lead/);
  assert.match(BOARD_NOTES.rank, /Priorität \(P0 bis P4\) ist die Ausführungspriorität/);
  assert.match(BOARD_NOTES.routine, /ohne Plan, Freigabe oder Prüfung/);
});
