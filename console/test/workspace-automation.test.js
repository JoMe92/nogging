// TASK-NCW-027: which releases are eligible for automatic work, in the Console. Small (pure): the model of
// the automation answer and its headline, the policy form with time windows and unset fields, an unknown
// budget, enrolment drift and a missing operator setup as the panel states them. Medium: two owners
// changing the policy through the writer, a refused replay, withdraw and refresh, and the
// `ticket.automation` action from its body rule to the grant.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { parseActionBody, createActions, stateAudit } from '../server/actions.js';
import { automationHandler, automationMessage } from '../server/actions/automation.js';
import { grantsDir } from '../server/grants.js';
import { TICKET_VERBS } from '../server/nogg-client.js';
import { parseRoute, sectionOf } from '../web/router.js';

const {
  automationModel, headline, policyFromForm, policyChanges, enrolLines, automationOutcome, createAutomationWriter,
} = await import('../web/automation-model.js');
const { automationNodes, policyForm } = await import('../web/views/automation.js');

const NOW = Date.parse('2026-12-14T10:00:00Z');
const KEY = '11111111-2222-4333-8444-555555555555';
const PLAN = 'a'.repeat(40);
const DIGEST = 'd'.repeat(64);
const POLICY = { enabled: true, timezone: 'Europe/Berlin', window: { start: '08:00', end: '18:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
  budget_tokens: 50000, agents: ['claude'], quota_percent: 80, capacity: 2 };
const OFF = { enabled: false, timezone: null, window: null, budget_tokens: null, agents: [], quota_percent: null, capacity: null };
const check = (name, ok, reason, action = null) => ({ check: name, ok, reason, action: ok ? null : action });
const CHECKS = (overrides = {}) => ['enabled', 'configured', 'not_paused', 'setup', 'window', 'budget', 'quota', 'capacity']
  .map((name) => overrides[name] ?? check(name, true, `${name} passes`));
const entry = (extra = {}) => ({ ticket: 'SPEC-t1', change: 'alpha', plan_commit: PLAN, tasks: ['TASK-A-1'], digest: DIGEST,
  policy_version: 2, enrolled_at: '2026-12-13T00:00:00Z', revoked_at: null, revoked_reason: null, eligible: true, why: null, ...extra });

/** An automation answer: enabled and complete, SPEC-t1 enrolled and next, SPEC-t2 released and enrolable. */
const answer = (extra = {}) => ({
  version: 4, state: 'ready', policy: POLICY, errors: [], paused: null, checks: CHECKS(),
  enrolments: [entry()], withdrawn: [],
  candidates: [{ ticket: 'SPEC-t2', change: 'beta', plan_commit: 'b'.repeat(40), tasks: ['TASK-B-1', 'TASK-B-2'], digest: 'e'.repeat(64) }],
  next: 'SPEC-t1', explanation: 'The next automatic admission would start SPEC-t1 (alpha); this preview starts nothing.',
  merges: 'Automatic work never merges a pull request or signs an acceptance report; reviews and checks stay as they are.',
  audit: [{ at: '2026-12-13T00:00:00Z', op: 'enrol', via: 'grant', detail: 'enrolled SPEC-t1 at plan aaaaaaaaaaaa' }],
  ...extra,
});
const formValues = (extra = {}) => ({ enabled: true, timezone: 'Europe/Berlin', start: '08:00', end: '18:00', days: ['mon', 'fri'],
  budget: '50000', agents: ['claude'], quota: '80', capacity: '2', ...extra });

// ---- small ----

test('a disabled default says every start is manual and offers enrolment, never a start', () => {
  const model = automationModel(answer({ policy: OFF, state: 'enabled', enrolments: [], next: null,
    checks: CHECKS({ enabled: check('enabled', false, 'automatic starts are off; every start is manual', 'enable automatic starts') }),
    explanation: 'No automatic start: automatic starts are off; every start is manual.' }));
  assert.equal(headline(model), 'Automatische Starts sind aus');
  const nodes = automationNodes(model, { onEnrol: () => {} });
  assert.match(textOf(nodes), /Nichts ist angemeldet; jeder Start ist manuell/);
  assert.match(textOf(nodes), /Die manuelle Freigabe funktioniert wie bisher/);
  assert.match(textOf(find(nodes, (n) => hasClass(n, 'automation-merges'))), /never merges a pull request/);
  assert.ok(find(nodes, (n) => hasClass(n, 'automation-enrol')), 'a released ticket can be enrolled');
  assert.equal(find(nodes, (n) => /start now|launch/i.test(n.getAttribute('aria-label') ?? '')), null);
  assert.equal(automationModel(null), null);
  assert.equal(automationModel({ checks: 'x', version: 1 }), null);
  assert.match(textOf(automationNodes(null)), /jeder Start bleibt manuell/);
});

test('every check is shown with its reason and next step, and a pause says exactly what paused', () => {
  const paused = automationModel(answer({ state: 'not_paused', paused: { at: '2026-12-14T09:00:00Z', reason: 'release freeze' }, next: null,
    checks: CHECKS({ not_paused: check('not_paused', false, 'new automatic starts are paused since 2026-12-14T09:00:00Z: release freeze; running Leads continue',
      'resume automatic starts') }) }));
  assert.equal(headline(paused), 'Neue automatische Starts sind pausiert');
  const nodes = automationNodes(paused, { onResume: () => {}, onPause: () => {} });
  const held = find(nodes, (n) => n.getAttribute('data-check') === 'not_paused');
  assert.match(textOf(held), /Pause: new automatic starts are paused since .*release freeze; running Leads continue.*Nächster Schritt: resume automatic starts\./);
  assert.ok(find(nodes, (n) => hasClass(n, 'automation-resume')));
  assert.equal(find(nodes, (n) => hasClass(n, 'automation-pause')), null, 'a paused panel offers resume, not pause');
  assert.equal(findAll(nodes, (n) => hasClass(n, 'automation-check')).length, 8);
});

test('missing setup and an unknown budget are held states, not passes', () => {
  const setup = automationModel(answer({ state: 'setup', next: null,
    checks: CHECKS({ setup: check('setup', false, 'awaiting operator setup: no Orchestration Agent is running', 'ask the operator') }) }));
  assert.equal(headline(setup), 'Wartet auf die Einrichtung durch den Betreiber');
  const budget = automationModel(answer({ state: 'budget', next: null,
    checks: CHECKS({ budget: check('budget', false, "today's token use is unknown, so the budget cannot be checked", 'make token metering available') }) }));
  assert.equal(headline(budget), 'Automatische Starts werden zurückgehalten: Tagesbudget');
  assert.match(textOf(automationNodes(budget)), /Tagesbudget: today's token use is unknown/);
  assert.equal(headline(automationModel(answer({ state: 'unreadable' }))), 'Die Automatisierung kann ihren gespeicherten Zustand nicht lesen');
});

test('enrolment drift names why an enrolled release cannot start and what to do', () => {
  const model = automationModel(answer({ next: null, enrolments: [entry({ eligible: false,
    why: { code: 'enrolment_drift', reason: 'the plan changed since it was enrolled', action: 'review the plan, release and enrol it again' } })] }));
  const nodes = automationNodes(model, { onWithdraw: () => {} });
  const enrolled = find(nodes, (n) => hasClass(n, 'automation-entry'));
  assert.match(textOf(enrolled), /Warum nicht jetzt: the plan changed since it was enrolled\. Nächster Schritt: review the plan, release and enrol it again\./);
  assert.ok(find(enrolled, (n) => hasClass(n, 'automation-withdraw')));
});

test('the policy form reads time windows, days and unset fields without defaulting them', () => {
  assert.deepEqual(policyFromForm(formValues()).policy, { ...POLICY, window: { start: '08:00', end: '18:00', days: ['mon', 'fri'] } });
  // An overnight window is valid; an empty field stays unset, which an enabled policy reports as an error.
  assert.deepEqual(policyFromForm(formValues({ start: '22:00', end: '06:00' })).policy.window, { start: '22:00', end: '06:00', days: ['mon', 'fri'] });
  const unset = policyFromForm(formValues({ start: '', end: '', budget: '', quota: '' })).policy;
  assert.deepEqual([unset.window, unset.budget_tokens, unset.quota_percent], [null, null, null]);
  for (const [values, problem] of [[{ start: '08:00', end: '08:00' }, /zwei verschiedenen/], [{ start: '25:00' }, /HH:MM/],
    [{ days: [] }, /mindestens einen Tag/], [{ timezone: 'Not a zone!' }, /IANA/], [{ budget: '0' }, /Budget/],
    [{ quota: '101' }, /Kontingent/], [{ capacity: '6' }, /Kapazität/], [{ budget: '1e9' }, /Budget/]]) {
    const { policy, problems } = policyFromForm(formValues(values));
    assert.equal(policy, null, JSON.stringify(values));
    assert.match(problems.join(' '), problem);
  }
});

test('a save previews each changed field and an enrolment previews exactly what it binds', () => {
  const model = automationModel(answer());
  const next = policyFromForm(formValues({ timezone: 'America/New_York', capacity: '1' })).policy;
  assert.deepEqual(policyChanges(model, next), ['Zeitzone: Europe/Berlin → America/New_York', 'Startfenster: 08:00–18:00 am mon, tue, wed, thu, fri → 08:00–18:00 am mon, fri',
    'Kapazität: 2 Leads → 1 Leads']);
  assert.deepEqual(policyChanges(model, policyFromForm(formValues({ days: ['mon', 'tue', 'wed', 'thu', 'fri'] })).policy), []);
  const lines = enrolLines(model.candidates[0]);
  assert.equal(lines[0], 'SPEC-t2 (beta) beim Plan-Commit bbbbbbbbbbbb');
  assert.equal(lines[1], 'Aufgaben: TASK-B-1, TASK-B-2');
  assert.match(lines.join(' '), /Nur genau diese Revision.*nie einen Pull Request zusammen oder unterschreibt eine Abnahme/);
});

test('the policy form shows the saved policy and its configuration errors, and saves what it reads', () => {
  const model = automationModel(answer({ policy: { ...OFF, enabled: true }, errors: [{ field: 'timezone', message: 'name the time zone of the start window' }] }));
  const saved = [];
  const { node, read } = policyForm(model, { onSave: (policy) => saved.push(policy) });
  assert.match(textOf(node), /name the time zone of the start window/);
  const timezone = find(node, (n) => n.getAttribute('name') === 'timezone');
  timezone.value = 'UTC';
  assert.equal(read().policy.timezone, 'UTC');
  for (const listener of find(node, (n) => hasClass(n, 'automation-save')).listeners.click) listener();
  assert.equal(saved[0].timezone, 'UTC');
  assert.equal(saved[0].enabled, true);
});

test('#/automation is its own page under Queue and Roadmap', () => {
  assert.deepEqual(parseRoute('#/automation'), { view: 'automation', params: {} });
  assert.equal(sectionOf(parseRoute('#/automation')), 'queue');
});

// ---- medium ----

test('two owners change the policy: the second is told the newer state is shown and nothing is guessed', async () => {
  let model = automationModel(answer());
  const sent = [];
  const writer = createAutomationWriter({
    shown: () => model,
    run: async (fields) => {
      sent.push(fields);
      return sent.length === 1 ? { state: 'done', message: 'saved the automation policy (automation version 5)' }
        : { state: 'refused', code: 'automation_changed', message: 'the automation policy is at version 5, not 4' };
    },
    show: () => {},
    reread: async () => { model = automationModel(answer({ version: 5 })); },
  });
  await writer.savePolicy(POLICY);
  assert.deepEqual(sent[0], { op: 'policy', policy: POLICY, version: 4 });
  assert.match(writer.state.note.text, /Saved the automation policy/);
  // The second owner's panel still shows version 4: the server refuses it and the newer state is read.
  model = automationModel(answer());
  await writer.pause('freeze');
  assert.deepEqual(sent[1], { op: 'pause', reason: 'freeze', version: 4 });
  assert.match(writer.state.note.text, /Jemand hat die Automatisierung seit dem Lesen geändert/);
  assert.equal(model.version, 5);
});

test('a replayed or stale enrolment is refused with a reason, and withdraw then refresh shows the history', async () => {
  let model = automationModel(answer());
  const runs = [];
  const answers = [{ state: 'refused', code: 'bad_grant', message: 'there is no such grant' },
    { state: 'refused', code: 'scope_changed', message: 'the release scope changed' },
    { state: 'done', message: 'withdrew SPEC-t1 (automation version 5)' }];
  const writer = createAutomationWriter({
    shown: () => model,
    run: async (fields) => { runs.push(fields); return answers[runs.length - 1]; },
    show: () => {},
    reread: async () => {
      model = automationModel(answer({ version: 5, enrolments: [], next: null,
        withdrawn: [entry({ revoked_at: '2026-12-14T10:00:00Z', revoked_reason: 'withdrawn' })],
        candidates: [{ ticket: 'SPEC-t1', change: 'alpha', plan_commit: PLAN, tasks: ['TASK-A-1'], digest: DIGEST }] }));
    },
  });
  await writer.enrol(model.candidates[0]);
  assert.match(writer.state.note.text, /Nicht gespeichert: there is no such grant/);
  await writer.enrol(model.candidates[0]);
  assert.match(writer.state.note.text, /Die Freigabe oder ihr Plan hat sich seit der Anzeige geändert/);
  assert.deepEqual(runs[0], { op: 'enrol', target: 'SPEC-t2', digest: 'e'.repeat(64), version: 4 });
  await writer.withdraw('SPEC-t1');
  assert.deepEqual(runs[2], { op: 'withdraw', target: 'SPEC-t1', version: 5 });
  const nodes = automationNodes(model, { onEnrol: () => {} });
  assert.match(textOf(find(nodes, (n) => hasClass(n, 'automation-history'))), /withdrawn am 2026-12-14T10:00:00Z/);
  assert.ok(find(nodes, (n) => hasClass(n, 'automation-enrol')), 'the withdrawn release can be enrolled again');
  // One write at a time: a second click while one runs sends nothing.
  let release;
  const slow = createAutomationWriter({ shown: () => model, run: () => new Promise((resolve) => { release = resolve; }),
    show: () => {}, reread: async () => {} });
  const first = slow.resume();
  assert.equal(await slow.pause(), null);
  release({ state: 'done', message: '' });
  await first;
  assert.equal(automationOutcome({ state: 'cancelled' }), null);
});

test('ticket.automation takes only its fields, runs nogg ticket automation with them in the grant and reads the roadmap once', async () => {
  const body = (doc) => Buffer.from(JSON.stringify({ ...doc, idempotency_key: KEY }));
  assert.ok(TICKET_VERBS.includes('automation'));
  for (const good of [{ op: 'policy', version: 0, policy: POLICY }, { op: 'policy', version: 1, policy: OFF },
    { op: 'pause', version: 2, reason: 'freeze' }, { op: 'resume', version: 3 },
    { op: 'enrol', version: 3, target: 'SPEC-t1', digest: DIGEST }, { op: 'withdraw', version: 4, target: 'SPEC-t1' }]) {
    assert.ok(parseActionBody(body(good), 'ticket.automation').ok, JSON.stringify(good));
  }
  for (const bad of [{ op: 'merge', version: 1 }, { op: 'pause' }, { op: 'pause', version: -1 },
    { op: 'policy', version: 1, policy: { ...POLICY, launch: true } }, { op: 'policy', version: 1, policy: { ...POLICY, capacity: 9 } },
    { op: 'policy', version: 1, policy: { ...POLICY, window: { start: '08:00', end: '08:00' } } },
    { op: 'policy', version: 1, policy: { ...POLICY, agents: ['gpt'] } }, { op: 'policy', version: 1, policy: [] },
    { op: 'enrol', version: 1, target: 'SPEC-t1', digest: 'short' }, { op: 'enrol', version: 1, target: 'bad id!', digest: DIGEST },
    { op: 'pause', version: 1, reason: 'x'.repeat(201) }, { op: 'pause', version: 1, reason: `a${String.fromCharCode(0x202e)}b` },
    ...[0x061c, 0x180e, 0x2066, 0x2069, 0x00ad].map((code) => ({ op: 'pause', version: 1, reason: `a${String.fromCharCode(code)}b` })),
    { op: 'pause', version: 1, ticket: 'SPEC-t1' }]) {
    assert.equal(parseActionBody(body(bad), 'ticket.automation').ok, false, JSON.stringify(bad));
  }
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-automation-'));
  try {
    const calls = [];
    let refreshed = 0;
    const nogg = { ticket: async (verb, args) => {
      calls.push({ verb, args, grant: JSON.parse(readFileSync(join(grantsDir(stateDir), `${args[1]}.json`), 'utf8')) });
      return { result: 'enrol', version: 5, detail: 'enrolled SPEC-t1 at plan aaaaaaaaaaaa' };
    } };
    const runner = createActions({ handlers: new Map([['ticket.automation', automationHandler({ nogg, stateDir, now: () => NOW,
      refreshRoadmap: async () => { refreshed += 1; } })]]), audit: stateAudit(stateDir, { now: () => NOW }), now: () => NOW });
    const params = { op: 'enrol', version: 4, target: 'SPEC-t1', digest: DIGEST };
    const started = runner.submit({ name: 'ticket.automation', ticket: 'roadmap', key: KEY, params, sessionHash: 'h1' });
    await runner.settled(started.action.id);
    const ended = runner.get(started.action.id);
    assert.deepEqual([ended.state, ended.message], ['done', 'enrolled SPEC-t1 for automatic starts (automation version 5)']);
    assert.deepEqual([calls[0].verb, calls[0].args.length, calls[0].args[0], calls[0].grant.action, calls[0].grant.ticket, calls[0].grant.params],
      ['automation', 2, '--grant', 'ticket.automation', null, params]);
    assert.equal(refreshed, 1);
    assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is removed after the call');
    const refused = await automationHandler({ nogg: { ticket: async () => { throw Object.assign(new Error('stale'), { code: 'automation_changed' }); } },
      stateDir })({ params, actionId: 'a', sessionHash: 'h' });
    assert.deepEqual([refused.state, refused.code], ['refused', 'automation_changed']);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
  assert.equal(automationMessage({ result: 'pause', version: 6 }), 'paused new automatic starts; running Leads continue (automation version 6)');
  for (const data of [null, {}, { result: 'launch' }, { result: 'enrol' }]) assert.equal(automationMessage(data), '');
  assert.equal(automationMessage({ result: 'withdraw', version: 2 }, '<b>'), '');
});
