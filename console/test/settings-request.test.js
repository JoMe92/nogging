// TASK-CSP-003: a settings change is requested from "Models per tier". The `ticket.settings` body
// rule, its grant and audit; the form's choices, request and confirmation; the busy button; the
// pending list. Small (pure): the nogg client is a fake that reads the grant it is given, and the
// view runs on the fake DOM.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeNode, find, findAll, hasClass, textOf } from './helpers/fake-dom.js';
import { REPO_DIR } from './helpers/root.js';
import { modelAvailability } from '../web/activity-model.js';
import { modelTable } from '../web/settings-model.js';
import { message } from '../web/messages.js';
import { grantsDir } from '../server/grants.js';
import { createActions, parseActionBody, stateAudit } from '../server/actions.js';
import { settingsHandler, settingsMessage } from '../server/actions/settings.js';
import {
  effortChoices, modelChoices, pendingRows, requestConfirmation, requestFields, requestOutcome, requestPreview, valueText,
} from '../web/settings-request.js';

FakeNode.prototype.querySelector = function querySelector() { return null; };
globalThis.document.addEventListener = () => {};
globalThis.document.removeEventListener = () => {};
const { pendingSection, requestForm, settingsNodes } = await import('../web/views/settings.js');
const { buildNodes } = await import('../web/views/settings-build.js');
const { diagnose, pageBuildId, readOf } = await import('../web/build-model.js');

const NOW = Date.parse('2026-12-11T09:30:00Z');
const KEY = '11111111-2222-4333-8444-555555555555';
const EXAMPLE = JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'routing.json'), 'utf8'));
const body = (doc) => Buffer.from(JSON.stringify(doc));
const cleanups = [];
after(() => {
  for (const fn of cleanups) fn();
});

test('A settings request takes only its own keys', () => {
  const doc = { tier: 'complex', agent: 'codex', model: 'gpt-6-luna', start_lead: true, idempotency_key: KEY };
  assert.deepEqual(parseActionBody(body(doc), 'ticket.settings'),
    { ok: true, ticket: 'settings', key: KEY, planCommit: null, params: { tier: 'complex', agent: 'codex', model: 'gpt-6-luna', start_lead: true } });
  const refused = parseActionBody(body({ ...doc, ticket: 'SPEC-ab12' }), 'ticket.settings');
  assert.deepEqual([refused.ok, refused.status], [false, 400]);
  for (const bad of [{ agent: 'antigravity' }, { tier: 'huge' }, { model: 'has space' }, { model: '-x' }, { model: 'm'.repeat(121) },
    { model: '`x`' }, { model: 'a"b' }, { model: '$(x)' }, { model: 'a;b' }, { model: 'a\\b' },
    { effort: 'LOW' }, { start_lead: 'yes' }, { model: null, effort: null }, { tier: null }, { title: 'x' }]) {
    assert.equal(parseActionBody(body({ ...doc, ...bad }), 'ticket.settings').ok, false, JSON.stringify(bad));
  }
  assert.ok(parseActionBody(body({ tier: 'routine', agent: 'claude', effort: 'table', idempotency_key: KEY }), 'ticket.settings').ok);
});

test('a settings request runs nogg ticket settings with its fields only in the grant, and is audited', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'nogg-settings-'));
  cleanups.push(() => rmSync(stateDir, { recursive: true, force: true }));
  const calls = [];
  const nogg = { ticket: async (verb, args) => {
    const grant = JSON.parse(readFileSync(join(grantsDir(stateDir), `${args[args.indexOf('--grant') + 1]}.json`), 'utf8'));
    calls.push({ verb, args, grant });
    return { outcome: 'launched', bead: 'SPEC-st01', created: true, key: 'tier_overrides.complex.codex', session: 'lead-st',
      launched: [{ bead: 'SPEC-st01', session: 'lead-st', kickoff: 'sent' }] };
  } };
  const runner = createActions({ handlers: new Map([['ticket.settings', settingsHandler({ nogg, stateDir, now: () => NOW })]]),
    audit: stateAudit(stateDir, { now: () => NOW }), now: () => NOW });
  const params = { tier: 'complex', agent: 'codex', model: 'gpt-6-luna', start_lead: true };
  const started = runner.submit({ name: 'ticket.settings', ticket: 'settings', key: KEY, params, sessionHash: 'h1' });
  await runner.settled(started.action.id);
  const ended = runner.get(started.action.id);
  assert.deepEqual([ended.state, ended.message, ended.launched],
    ['done', 'made settings Bead SPEC-st01 for tier_overrides.complex.codex; started Lead lead-st', ['lead-st']]);
  const [{ verb, args, grant }] = calls;
  assert.deepEqual([verb, args.length, args[0], grant.action, grant.ticket, grant.params],
    ['settings', 2, '--grant', 'ticket.settings', null, { ...params, key: KEY }]);
  assert.deepEqual(readdirSync(grantsDir(stateDir)), [], 'the grant is removed after the call');
  const lines = readFileSync(join(stateDir, 'audit.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((l) => [l.act, l.action, l.ticket, l.launched]),
    [['action-start', 'ticket.settings', 'settings', []], ['action-result', 'ticket.settings', 'SPEC-st01', ['lead-st']]]);
  for (const line of lines) {
    assert.ok(!('model' in line) && !('effort' in line) && !('tier' in line) && !('agent' in line), 'the audit line holds no request field');
  }
  const raw = readFileSync(join(stateDir, 'audit.jsonl'), 'utf8');
  assert.ok(!raw.includes('gpt-6-luna') && !raw.includes('complex'), 'the requested model and tier are not in the audit file');
});

test('the settings sentence names the Bead, the key and the Lead', () => {
  assert.equal(settingsMessage({ outcome: 'existing', bead: 'SPEC-st01', created: false, key: 'tier_overrides.routine.claude' }),
    "settings Bead SPEC-st01 already requests this for tier_overrides.routine.claude; it lands through a Lead's pull request");
  assert.equal(settingsMessage({ outcome: 'running', bead: 'SPEC-st01', created: false, key: 'tier_overrides.routine.claude', session: 'lead-st' }),
    'settings Bead SPEC-st01 already requests this for tier_overrides.routine.claude; Lead lead-st already works on it, nothing was started');
  assert.equal(settingsMessage({ outcome: 'created', bead: '<b>x</b>', key: 'tier_overrides.routine.claude' }), '');
});

test("the form's choices follow the table of the harness", () => {
  assert.deepEqual(modelChoices(EXAMPLE.data.models, 'codex').map((c) => c.value), ['', 'gpt-6-luna', 'table', 'other'],
    'the table model of an overridden cell, not the override');
  assert.deepEqual(modelChoices(EXAMPLE.data.models, 'claude').map((c) => c.value), ['', 'claude-sonnet-5-5', 'claude-opus-5-5', 'table', 'other']);
  assert.deepEqual(effortChoices('claude').map((c) => c.value), ['', 'table', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(effortChoices('antigravity').map((c) => c.value), ['', 'table']);
});

test('the form makes one request, or says what is missing', () => {
  assert.deepEqual(requestFields({ harness: 'codex', tier: 'complex', model: 'other', other: ' gpt-6-nova ', effort: '', startLead: true }),
    { ok: true, fields: { tier: 'complex', agent: 'codex', start_lead: true, model: 'gpt-6-nova' } });
  assert.deepEqual(requestFields({ harness: 'claude', tier: 'routine', model: '', effort: 'table' }),
    { ok: true, fields: { tier: 'routine', agent: 'claude', start_lead: false, effort: 'table' } });
  assert.equal(requestFields({ harness: 'antigravity', tier: 'routine', model: 'm' }).field, 'harness');
  assert.equal(requestFields({ harness: 'claude', tier: 'routine', model: '', effort: '' }).field, 'model');
  for (const name of ['has space', '`x`', 'a"b', '$(x)']) {
    assert.equal(requestFields({ harness: 'claude', tier: 'routine', model: 'other', other: name, effort: '' }).field, 'model', name);
  }
  assert.ok(requestFields({ harness: 'codex', tier: 'routine', model: 'other', other: 'vendor/model:tag@v2+x_y', effort: '' }).ok);
  assert.equal(requestFields({ harness: 'claude', tier: 'routine', model: '', effort: 'ultra' }).field, 'effort');
});

test('the confirmation names the exact key and value and the Lead cap', () => {
  const fields = { tier: 'standard', agent: 'codex', effort: 'high', start_lead: true };
  const shown = requestConfirmation(fields, EXAMPLE.data.models, { settings: { max_leads: 2 }, live_leads: 1 });
  assert.equal(shown.title, 'Änderung an tier_overrides.standard.codex anfragen?');
  assert.deepEqual(shown.lines.slice(0, 2), ['Schlüssel: tier_overrides.standard.codex', 'Wert: {"model": "gpt-6-luna-pro", "effort": "high"}'],
    'the project override in force is kept beside the new effort');
  assert.match(shown.lines[2], /Die Änderung erfolgt erst durch den Pull Request eines Leads/);
  assert.equal(shown.lines[3], 'Ein Lead startet jetzt. Lead-Grenze: 2, derzeit aktiv: 1, freie Plätze: 1.');
  const full = requestConfirmation({ ...fields, model: 'table', effort: 'table' }, EXAMPLE.data.models, { settings: { max_leads: 1 }, live_leads: 1 });
  assert.equal(full.lines[1], 'Wert: (Schlüssel entfernen: danach gelten wieder die Tabellenwerte)');
  assert.match(full.lines[3], /kein freier Platz\. Der Einstellungs-Bead wird erstellt, aber kein Lead startet/);
  assert.match(requestConfirmation({ ...fields, start_lead: false }, {}, null).lines[3], /^Jetzt startet kein Lead/);
  assert.equal(valueText({ model: 'a"b' }), '{"model": "a\\"b"}');
});

test('the outcome of a request is a notice in words', () => {
  assert.deepEqual(requestOutcome({ state: 'refused', code: 'unchanged', message: '' }).kind, 'info');
  assert.deepEqual(requestOutcome({ state: 'refused', code: 'settings_pending', message: 'settings Bead SPEC-st01 already requests' }),
    { kind: 'warning', text: 'settings Bead SPEC-st01 already requests' });
  assert.equal(requestOutcome({ state: 'error', code: 'refused', message: '' }).kind, 'danger');
  assert.equal(requestOutcome({ state: 'cancelled' }), null);
});

/** A form on the example's models whose actions the test answers; `confirm` decides the dialog. */
function formWith({ confirm, fetch }) {
  const asked = [];
  const fetched = [];
  const form = requestForm({
    models: () => EXAMPLE.data.models,
    board: () => ({ settings: { max_leads: 2 }, live_leads: 0 }),
    deps: (onProgress) => ({
      fetch: async (url, init) => { fetched.push(url); return fetch(url, init); },
      confirm: (text) => { asked.push(text); return confirm; },
      randomUUID: () => KEY,
      wait: async () => {},
      onProgress,
    }),
  });
  Object.assign(form.controls.harness, { value: 'codex' });
  Object.assign(form.controls.tier, { value: 'complex' });
  Object.assign(form.controls.model, { value: 'other' });
  Object.assign(form.controls.other, { value: 'gpt-6-nova' });
  Object.assign(form.controls.effort, { value: '' });
  const submit = () => form.form.listeners.submit[0]({ preventDefault() {} });
  return { form, asked, fetched, submit };
}

const answer = (status, doc) => ({ status, json: async () => doc });

test('A request without a Lead posts one ticket.settings and asks nothing', async () => {
  const { asked, fetched, submit } = formWith({ confirm: false, fetch: async (url) => (url === '/api/v1/csrf'
    ? answer(200, { token: 't' })
    : answer(202, { action: { id: 'a'.repeat(32), state: 'done', data: {} } })) });
  await submit();
  assert.deepEqual(asked, [], 'no browser dialog with the Lead box unticked');
  assert.deepEqual(fetched, ['/api/v1/csrf', '/api/v1/actions/ticket.settings']);
});

test('the Lead checkbox, "alle Stufen" and the profile word are German', () => {
  const { form } = formWith({ confirm: false, fetch: () => assert.fail('nothing is sent') });
  const text = textOf(form.form);
  assert.ok(text.includes('Lead jetzt starten (innerhalb der Lead-Grenze)'), text);
  assert.ok(!text.includes('Start a Lead now'));
  assert.equal(message('settings.allTiers'), 'alle Stufen');
  assert.equal(message('settings.profileLabel', { profile: 'restricted' }), 'Profil restricted');
});

test('A request that starts a Lead is confirmed first', async () => {
  const { asked, fetched, submit, form } = formWith({ confirm: false, fetch: () => assert.fail('nothing is sent') });
  form.controls.startLead.checked = true;
  await submit();
  assert.equal(asked.length, 1);
  assert.match(asked[0], /^Änderung an tier_overrides\.complex\.codex anfragen\?/);
  assert.match(asked[0], /Schlüssel: tier_overrides\.complex\.codex\nWert: \{"model": "gpt-6-nova"\}/);
  assert.deepEqual(fetched, [], 'nothing is sent until it is confirmed');
  assert.equal(form.submit.getAttribute('aria-busy'), null);
});

test('A busy control says so: "Request change" while the request runs', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { form, submit, fetched } = formWith({ confirm: true, fetch: async (url) => {
    if (url === '/api/v1/csrf') return answer(200, { token: 't' });
    await gate;
    return answer(202, { action: { id: 'a'.repeat(32), state: 'refused', code: 'settings_pending', message: 'settings Bead SPEC-st01 already requests another value' } });
  } });
  const running = submit();
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  assert.equal(form.submit.getAttribute('aria-busy'), 'true');
  assert.ok(form.submit.hasAttribute('disabled'));
  assert.equal(textOf(form.submit), 'Anfrage läuft…');
  release();
  await running;
  assert.equal(form.submit.getAttribute('aria-busy'), null);
  assert.equal(textOf(form.submit), 'Änderung anfragen');
  assert.deepEqual(fetched, ['/api/v1/csrf', '/api/v1/actions/ticket.settings']);
  assert.ok(hasClass(form.status, 'ds-notice-warning'));
  assert.equal(textOf(form.status), 'settings Bead SPEC-st01 already requests another value');
});

test('A pending request is listed', () => {
  const section = pendingSection(EXAMPLE.data.pending_settings);
  const text = textOf(section);
  for (const part of ['SPEC-0002', 'Aufwand low', 'lead-spec-0002', 'In Arbeit']) assert.ok(text.includes(part), part);
  assert.equal(find(section, (n) => n.tag === 'a' && textOf(n) === 'SPEC-0002').getAttribute('href'), '#/ticket/SPEC-0002');
  assert.equal(find(section, (n) => n.tag === 'a' && textOf(n) === 'lead-spec-0002').getAttribute('href'), '#/session/lead-spec-0002');
  assert.ok(find(pendingSection([]), (n) => hasClass(n, 'ds-state-empty')), 'none is said in the shared empty state');
  assert.ok(find(pendingSection(null), (n) => hasClass(n, 'ds-notice-warning')), 'an unread list is not shown as none');
  assert.deepEqual(pendingRows([{ id: '<img>', tier: 'routine' }]), []);
  const page = settingsNodes('models', { fetched_at: '2026-12-11T09:30:00Z', stale: false, data: EXAMPLE.data, error: null }, NOW);
  assert.ok(findAll(page.flat(Infinity), (n) => n.getAttribute?.('id') === 'settings-pending').length === 1, 'on "Models per tier"');
});

// ---- Which Console is this (workspace-delivery-trust TASK-WDT-003) ----

const A = 'a1b2c3d4e5f6';
const B = '0f1e2d3c4b5a';
const buildAnswer = (over = {}) => ({
  service: { build_id: A, files: 80, started_at: '2026-12-12T08:00:00.000Z', version: '3.6.0' },
  cli: { version: '3.6.0', state: 'known' },
  installed_files: { build_id: A, state: 'known' },
  release: { state: 'unknown', latest: null, source: null, checked_at: null },
  ...over,
});
const ok = (data) => ({ state: 'ok', data });
const valueOf = (verdict, label) => verdict.rows.find((row) => row.label === label).value;

test('one build everywhere is current, and the latest release stays unknown', () => {
  const verdict = diagnose({ pageId: A, read: ok(buildAnswer()) });
  assert.equal(verdict.state, 'current');
  assert.equal(verdict.reload, false);
  assert.deepEqual(verdict.guidance, []);
  assert.match(valueOf(verdict, 'Neuestes Release'), /^unbekannt: .*sagt also nichts darüber, ob alles aktuell ist/);
});

test('a tab that outlived a deployment is stale and offers a reload with the draft warning', () => {
  const verdict = diagnose({ pageId: B, read: ok(buildAnswer()) });
  assert.equal(verdict.state, 'stale-page');
  assert.equal(verdict.reload, true);
  assert.ok(verdict.guidance.some((line) => /Lade neu/.test(line)));
  assert.ok(verdict.guidance.some((line) => /verwirft, was du .*nichts wird für dich gespeichert/.test(line)), 'drafts are not silently dropped');
  const node = buildNodes(verdict);
  assert.equal(find(node, (n) => n.tag === 'button'), null, 'the update banner owns the reload button; the diagnostics row does not repeat it');
});

test('the same version with different files is a stale service, not current', () => {
  const verdict = diagnose({ pageId: A, read: ok(buildAnswer({ installed_files: { build_id: B, state: 'known' } })) });
  assert.equal(verdict.state, 'stale-service');
  assert.ok(verdict.guidance.some((line) => /dieselbe Version \(3\.6\.0\), aber ihre Dateien unterscheiden sich/.test(line)));
  assert.ok(verdict.guidance.some((line) => /Starte den Console-Dienst/.test(line)));
  assert.equal(verdict.reload, false, 'a reload cannot help while the service is the stale one');
});

test('an updated CLI with the old service names both versions and the unknown release', () => {
  const verdict = diagnose({ pageId: A, read: ok(buildAnswer({ cli: { version: '3.7.0', state: 'known' } })) });
  assert.equal(verdict.state, 'stale-service');
  assert.ok(verdict.guidance[0].includes('installierte CLI ist 3.7.0') && verdict.guidance[0].includes('mit 3.6.0 gestartet'));
  assert.match(valueOf(verdict, 'Installierte CLI'), /3\.7\.0/);
  assert.match(valueOf(verdict, 'Ausgelieferter Build'), /Version 3\.6\.0/);
  assert.match(valueOf(verdict, 'Neuestes Release'), /^unbekannt/);
});

test('both a stale service and a stale tab are told, the service first', () => {
  const verdict = diagnose({ pageId: B, read: ok(buildAnswer({ cli: { version: '3.7.0', state: 'known' } })) });
  assert.equal(verdict.state, 'stale-service');
  assert.equal(verdict.reload, true);
  assert.ok(verdict.guidance.findIndex((l) => /Starte/.test(l)) < verdict.guidance.findIndex((l) => /Lade neu/.test(l)));
});

test('unknown facts are unknown, never current', () => {
  const noCli = diagnose({ pageId: A, read: ok(buildAnswer({ cli: { version: null, state: 'unavailable' }, installed_files: { build_id: null, state: 'unavailable' } })) });
  assert.equal(noCli.state, 'unknown');
  assert.match(noCli.guidance.join(' '), /Nicht bekannt: .*installierte CLI-Version.*installierten Console-Dateien/);
  assert.match(noCli.guidance.join(' '), /Version und Dienststatus lassen sich auf dem Host nachsehen/);
  assert.equal(valueOf(noCli, 'Installierte CLI'), 'Version unbekannt');
  const older = diagnose({ pageId: null, read: ok(buildAnswer()) });
  assert.equal(older.state, 'unknown', 'a page an older service did not stamp');
  assert.match(valueOf(older, 'Diese Seite'), /^unbekannt/);
  assert.equal(diagnose({ pageId: A, read: ok({}) }).state, 'unknown');
  assert.equal(diagnose({ pageId: '<img>', read: ok(buildAnswer()) }).state, 'unknown', 'an unsafe identifier is not a build');
});

test('an old server, a lost login and an offline read are explicit states', () => {
  assert.equal(diagnose({ pageId: B, read: readOf({ failure: 'x', status: 404 }) }).state, 'old-server');
  assert.match(diagnose({ pageId: B, read: readOf({ failure: 'x', status: 404 }) }).guidance[0], /Starte/);
  assert.equal(diagnose({ pageId: B, read: readOf({ failure: 'x', status: 401 }) }).state, 'login');
  const first = readOf({ failure: 'x', status: 0 });
  assert.equal(diagnose({ pageId: A, read: first }).state, 'offline');
  const good = readOf({ body: { fetched_at: 'now', data: buildAnswer() }, status: 200 });
  const later = readOf({ failure: 'x', status: 0 }, good);
  assert.equal(later.state, 'offline');
  assert.equal(valueOf(diagnose({ pageId: A, read: later }), 'Ausgelieferter Build').split(' · ')[0], `Build ${A}`, 'the last good answer stays visible');
});

test('hostile text in an answer is shown as text and as nothing it is not', () => {
  const verdict = diagnose({ pageId: A, read: ok(buildAnswer({
    service: { build_id: A, version: '<script>x</script>', started_at: '2026-12-12T08:00:00.000Z' },
    cli: { version: '3.6.0\nX', state: 'known' },
  })) });
  const text = JSON.stringify(verdict);
  assert.doesNotMatch(text, /<script>/);
  assert.doesNotMatch(text, /\/home|\.git/);
  assert.equal(pageBuildId({ querySelector: () => ({ getAttribute: () => A }) }), A);
  assert.equal(pageBuildId({ querySelector: () => ({ getAttribute: () => '"><x' }) }), null);
  assert.equal(pageBuildId({ querySelector: () => null }), null);
});

test('the diagnostics row says its verdict in a notice, with the rows as a list of terms', () => {
  const node = buildNodes(diagnose({ pageId: A, read: ok(buildAnswer()) }));
  assert.ok(find(node, (n) => hasClass(n, 'ds-notice-success')));
  assert.equal(find(node, (n) => n.tag === 'button'), null, 'no reload when the page is current');
  const warn = buildNodes(diagnose({ pageId: B, read: ok(buildAnswer()) }));
  assert.ok(find(warn, (n) => hasClass(n, 'ds-notice-warning')));
  const terms = findAll(warn, (n) => n.tag === 'dt').map(textOf);
  assert.deepEqual(terms, ['Diese Seite', 'Ausgelieferter Build', 'Installierte Dateien', 'Installierte CLI', 'Neuestes Release']);
});

// ---- TASK-NCW-005: a request is previewed, tracked and limited to this project ----

test('an unlisted model says so, a project override says it is this project\'s only', () => {
  const { rows } = modelTable(EXAMPLE.data.models);
  const cells = rows.flatMap((row) => row.cells);
  assert.ok(cells.some((cell) => cell === null), 'the example has a harness and tier without a model');
  assert.match(modelAvailability(null).text, /Die Modelltabelle führt hier kein Modell auf/);
  assert.equal(modelAvailability(cells.find((cell) => cell?.source === 'project')).text, 'Nur durch dieses Projekt festgelegt; daneben steht der Tabellenwert.');
  assert.equal(modelAvailability(cells.find((cell) => cell?.source === 'table')).text, 'Aus der Modelltabelle.');
  const page = settingsNodes('models', { fetched_at: '2026-12-11T09:30:00Z', stale: false, data: EXAMPLE.data, error: null }, NOW).flat(Infinity);
  assert.ok(findAll(page, (n) => hasClass(n, 'cell-none')).every((n) => textOf(n) === 'Nicht aufgeführt'));
  assert.match(textOf(page), /Ein Modellname in der Tabelle bedeutet nicht, dass der Anbieter es bereitstellt/);
});

test('the preview shows the exact key and value before anything is asked, and the confirmation limits it to this project', () => {
  const models = EXAMPLE.data.models;
  const none = requestPreview({ harness: 'codex', tier: 'complex', model: '', effort: '' }, models);
  assert.deepEqual([none.ready, /^Noch keine Vorschau: /.test(none.text)], [false, true]);
  const ready = requestPreview({ harness: 'codex', tier: 'complex', model: 'other', other: 'gpt-6-nova', effort: '' }, models);
  assert.equal(ready.ready, true);
  assert.equal(ready.text, 'Vorschau: tier_overrides.complex.codex = {"model": "gpt-6-nova"}. Vor deiner Bestätigung wird nichts gesendet.');
  const lines = requestConfirmation({ tier: 'complex', agent: 'codex', model: 'gpt-6-nova' }, models, null).lines;
  assert.match(lines.at(-1), /Das gilt nur für dieses Projekt\. Das Kontingent des Anbieters wird hier nicht geprüft/);
});

test('the form is a tracked request: a keyboard path through labelled controls to one submit, previewed as it changes', () => {
  const { form } = formWith({ confirm: false, fetch: () => assert.fail('nothing is sent') });
  const text = textOf(form.form);
  assert.match(text, /Änderung anfragen \(verfolgte Aufgabe\)/);
  assert.match(text, /Sie erstellt einen Einstellungs-Bead und ändert jetzt nichts/);
  // Every control is a native one in reading order, each with a label, and the only button submits.
  const controls = findAll(form.form, (n) => ['select', 'input', 'button'].includes(n.tag));
  assert.deepEqual(controls.map((n) => n.tag), ['select', 'select', 'select', 'input', 'select', 'input', 'button']);
  for (const node of controls.filter((n) => n.tag !== 'button' && n.getAttribute('type') !== 'checkbox')) {
    assert.ok(find(form.form, (n) => n.tag === 'label' && n.getAttribute('for') === node.getAttribute('id')), `a label for ${node.getAttribute('id')}`);
  }
  assert.equal(form.submit.getAttribute('type'), 'submit');
  assert.equal(findAll(form.form, (n) => n.tag === 'button').length, 1);
  const toolbarNode = find(form.form, (n) => n.getAttribute('role') === 'toolbar');
  assert.ok(find(toolbarNode, (n) => n === form.submit), 'the submit sits in the toolbar');
  const preview = find(form.form, (n) => n.getAttribute('id') === 'settings-preview');
  assert.match(textOf(preview), /^Noch keine Vorschau/);
  assert.equal(form.controls.model.value, 'other', 'formWith chose another model name: codex, complex, no name yet');
  Object.assign(form.controls.other, { value: '' });
  Object.assign(form.controls.other, { value: 'gpt-6-nova' });
  form.controls.other.listeners.input[0]();
  assert.match(textOf(preview), /^Vorschau: tier_overrides\.complex\.codex = \{"model": "gpt-6-nova"\}/);
});

test('A dropped connection ends the request visibly and the button is usable again', async () => {
  const { form, submit } = formWith({ confirm: true, fetch: async (url) => {
    if (url === '/api/v1/csrf') return answer(200, { token: 't' });
    throw new TypeError('Failed to fetch');
  } });
  await submit();
  assert.equal(form.submit.getAttribute('aria-busy'), null);
  assert.ok(!form.submit.hasAttribute('disabled'));
  assert.match(textOf(form.status), /Console war nicht erreichbar/);
});

test('TASK-SNC-014: a failed settings read offers "Erneut versuchen", which retries; a good read has no Refresh', () => {
  let retried = 0;
  const failed = settingsNodes('models', { fetched_at: null, stale: false, data: null, error: { code: 'network', message: 'down' } }, Date.now(), null, () => { retried += 1; });
  const retry = find(failed.flat(Infinity), (n) => n.tag === 'button');
  assert.equal(textOf(retry), 'Erneut versuchen');
  retry.listeners.click[0]();
  assert.equal(retried, 1);
  const example = JSON.parse(readFileSync(join(REPO_DIR, 'schemas', 'console-api', 'v1', 'examples', 'routing.json'), 'utf8'));
  const good = settingsNodes('models', { fetched_at: new Date().toISOString(), stale: false, data: example.data, error: null }, Date.now(), null, () => {});
  assert.equal(findAll(good.flat(Infinity), (n) => n.tag === 'button' && /aktualisieren|Erneut/i.test(textOf(n))).length, 0);
});
