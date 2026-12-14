// TASK-NCW-020: hand one approved revision to the formal planner exactly once. Small: consent, digest,
// target and project mismatch, duplicate request. Medium (private state in a temporary repository,
// nogg's write call faked at its process boundary): the receipt is on disk before any side effect,
// a lost answer and a held planning lock are retried on the same receipt, and a double press makes
// one call. scripts/planner-transfer.test.sh runs the real `nogg ticket transfer` with a stub planner.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPlannerState } from '../server/planner/store.js';
import { createDrafts } from '../server/planner/drafts.js';
import { createPlanArtifacts } from '../server/planner/artifacts.js';
import { createInterviews } from '../server/planner/interview.js';
import { grantsDir } from '../server/grants.js';
import { briefOf, createTransfers } from '../server/planner/transfer.js';
import { serverPreview, transferRoute } from '../server/routes/planner-transfer.js';

const OWNER = 'a'.repeat(32);
const cleanup = [];
after(() => cleanup.splice(0).forEach((fn) => fn()));

async function fixture(answer = () => ({ outcome: 'planning', ticket: 'SPEC-t1', ticket_outcome: 'created', session: 'sf-planning-ticket-spec-t1-tmux' })) {
  const root = mkdtempSync(join(tmpdir(), 'nogg-plan-transfer-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const state = openPlannerState({ root, stateDir });
  const drafts = createDrafts(state);
  const draft = drafts.create(OWNER, { title: 'Board filters' });
  const plans = createPlanArtifacts(state, drafts);
  const interviews = createInterviews(state, drafts);
  await plans.edit(OWNER, draft.id, { version: 0, sections: { goals: 'Filter the board by priority', acceptance_scenarios: 'A filter persists.' } });
  const calls = [];
  const nogg = { async ticket(verb, args) {
    const grant = args[args.indexOf('--grant') + 1];
    const receipt = args[args.indexOf('--receipt') + 1];
    const doc = JSON.parse(readFileSync(join(grantsDir(stateDir), `${grant}.json`), 'utf8'));
    const persisted = JSON.parse(readFileSync(state.path('owners', OWNER, 'transfers', `${receipt}.json`), 'utf8'));
    calls.push({ verb, args, grant: doc, persisted });
    return answer(calls.length);
  } };
  const transfers = createTransfers(state, { nogg, stateDir });
  const preview = (target = 'new') => serverPreview({ plans, interviews }, OWNER, draft.id, target);
  const confirm = (extra = {}) => {
    const p = preview(extra.target);
    return { request: '0f8fad5b-d9cb-469f-a165-70867728950e', digest: p.digest, project: state.project, target: 'new', consent: true, ...extra };
  };
  const request = (body, target) => transfers.request(OWNER, draft.id, { title: draft.title, preview: preview(target ?? body.target), body });
  return { state, stateDir, draft, interviews, transfers, preview, confirm, request, calls };
}

const refusedWith = (code) => (error) => error.code === code;

test('consent, digest, target and project are checked before anything is recorded or run', async () => {
  const f = await fixture();
  await assert.rejects(f.request(f.confirm({ consent: undefined })), refusedWith('consent_required'));
  await assert.rejects(f.request(f.confirm({ consent: 'yes' })), refusedWith('consent_required'));
  await assert.rejects(f.request(f.confirm({ digest: 'e'.repeat(64) })), refusedWith('digest_mismatch'));
  await assert.rejects(f.request(f.confirm({ project: 'f'.repeat(32) })), refusedWith('project_mismatch'));
  // A digest of the new-ticket preview cannot be spent on an existing ticket, nor the reverse.
  await assert.rejects(f.request({ ...f.confirm(), target: 'SPEC-ab12' }, 'SPEC-ab12'), refusedWith('digest_mismatch'));
  await assert.rejects(f.transfers.request(OWNER, f.draft.id, { title: 'x', preview: f.preview('SPEC-ab12'),
    body: { ...f.confirm(), digest: f.preview('SPEC-ab12').digest } }), refusedWith('target_mismatch'));
  await assert.rejects(f.request({ ...f.confirm(), surprise: 1 }), refusedWith('bad_request'));
  assert.equal(f.calls.length, 0);
  assert.equal(existsSync(f.state.path('owners', OWNER, 'transfers')) ? readdirSync(f.state.path('owners', OWNER, 'transfers')).filter((n) => n.endsWith('.json')).length : 0, 0);
});

test('an open interview question blocks the hand-over', async () => {
  const f = await fixture();
  const iv = f.interviews.get(OWNER, f.draft.id);
  f.interviews.ask(OWNER, f.draft.id, { topic: 'users', text: 'Which users first?', version: iv.version });
  assert.equal(f.preview().blocked, true);
  await assert.rejects(f.request(f.confirm()), refusedWith('scope_blocked'));
  assert.equal(f.calls.length, 0);
});

test('the receipt is on disk before nogg runs and the grant binds receipt, digest, project, target and brief', async () => {
  const f = await fixture();
  const body = f.confirm();
  const transfer = await f.request(body);
  assert.equal(transfer.state, 'planning');
  assert.equal(transfer.ticket, 'SPEC-t1');
  assert.equal(transfer.session, 'sf-planning-ticket-spec-t1-tmux');
  const [call] = f.calls;
  assert.equal(call.verb, 'transfer');
  assert.equal(call.persisted.state, 'requested');
  assert.equal(call.persisted.id, transfer.receipt);
  assert.equal(call.grant.action, 'ticket.transfer');
  assert.equal(call.grant.ticket, null);
  assert.deepEqual(call.grant.params, { receipt: transfer.receipt, digest: body.digest, project: f.state.project, target: 'new',
    title: 'Board filters', brief: briefOf(f.preview()) });
  assert.match(call.grant.params.brief, /Filter the board by priority/);
  assert.deepEqual(call.args.slice(0, 8), ['--receipt', transfer.receipt, '--digest', body.digest, '--project', f.state.project, '--target', 'new']);
  assert.deepEqual(readdirSync(grantsDir(f.stateDir)), [], 'the grant is removed after the call');
});

test('a duplicate request returns the recorded receipt; a reused request id for another preview conflicts', async () => {
  const f = await fixture();
  const first = await f.request(f.confirm());
  const again = await f.request(f.confirm());
  const other = await f.request(f.confirm({ request: '1f8fad5b-d9cb-469f-a165-70867728950e' }));
  assert.equal(again.receipt, first.receipt);
  assert.equal(other.receipt, first.receipt);
  assert.equal(again.duplicate, true);
  assert.equal(f.calls.length, 1);
  await createPlanArtifacts(f.state, createDrafts(f.state)).edit(OWNER, f.draft.id, { version: 1, sections: { goals: 'Filter the board by owner instead' } });
  await assert.rejects(f.request(f.confirm()), refusedWith('idempotency_conflict'));
  assert.equal(f.transfers.list(OWNER, f.draft.id).length, 1);
});

test('a double press while nogg runs makes one call', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const f = await fixture(async () => { await gate; return { outcome: 'planning', ticket: 'SPEC-t1', session: 's' }; });
  const one = f.request(f.confirm());
  const two = f.request(f.confirm({ request: '2f8fad5b-d9cb-469f-a165-70867728950e' }));
  const second = await two;
  release();
  const first = await one;
  assert.equal(second.receipt, first.receipt);
  assert.equal(f.calls.length, 1);
});

test('a lost answer is unknown until a retry of the same receipt reconciles it', async () => {
  const f = await fixture((n) => {
    if (n === 1) throw Object.assign(new Error('nogg ticket transfer timed out'), { code: 'timeout' });
    return { outcome: 'planning', ticket: 'SPEC-t1', ticket_outcome: 'existing', session: 'sf-planning-ticket-spec-t1-tmux' };
  });
  const lost = await f.request(f.confirm());
  assert.equal(lost.state, 'unknown');
  assert.equal(lost.retryable, true);
  assert.match(lost.message, /may have happened/);
  const retried = await f.transfers.retry(OWNER, lost.receipt);
  assert.equal(retried.receipt, lost.receipt);
  assert.equal(retried.state, 'planning');
  assert.equal(retried.attempts, 2);
  assert.equal(f.calls[1].grant.params.receipt, lost.receipt);
  // A settled receipt is not run again.
  assert.equal((await f.transfers.retry(OWNER, lost.receipt)).state, 'planning');
  assert.equal(f.calls.length, 2);
});

test('a held planning lock names its owner and the retry path; a refusal is final', async () => {
  const f = await fixture((n) => (n === 1
    ? { outcome: 'waiting_for_lock', ticket: 'SPEC-t1', ticket_outcome: 'created', lock_owner: 'sf-planning-other-tmux',
      retry: 'the ticket stands; retry this receipt once the planning lock is free', plan: { code: 'planning_lock_held', message: 'held' } }
    : { outcome: 'planning', ticket: 'SPEC-t1', ticket_outcome: 'existing', session: 'sf-planning-ticket-spec-t1-tmux' }));
  const waiting = await f.request(f.confirm());
  assert.equal(waiting.state, 'waiting_for_lock');
  assert.equal(waiting.lock_owner, 'sf-planning-other-tmux');
  assert.match(waiting.retry, /retry this receipt/);
  assert.equal(f.transfers.get(OWNER, waiting.receipt).ticket, 'SPEC-t1');
  assert.equal((await f.transfers.retry(OWNER, waiting.receipt)).state, 'planning');

  const g = await fixture(() => { throw Object.assign(new Error('this receipt was confirmed for another target'), { code: 'target_mismatch' }); });
  const refused = await g.request(g.confirm());
  assert.equal(refused.state, 'refused');
  assert.equal(refused.code, 'target_mismatch');
  assert.equal(refused.retryable, false);
  assert.equal((await g.transfers.retry(OWNER, refused.receipt)).state, 'refused');
  assert.equal(g.calls.length, 1);
});

test('receipts are the owner\'s and the route takes only a draft and a receipt id', async () => {
  const f = await fixture();
  const transfer = await f.request(f.confirm());
  assert.throws(() => f.transfers.get('b'.repeat(32), transfer.receipt), refusedWith('unknown_receipt'));
  assert.throws(() => f.transfers.get(OWNER, '../x'), refusedWith('bad_receipt'));
  assert.deepEqual(transferRoute(`/api/v1/planner/drafts/${'c'.repeat(32)}/transfer`), { id: 'c'.repeat(32), receipt: null });
  assert.deepEqual(transferRoute(`/api/v1/planner/drafts/${'c'.repeat(32)}/transfer/${'d'.repeat(32)}/retry`), { id: 'c'.repeat(32), receipt: 'd'.repeat(32) });
  assert.equal(transferRoute(`/api/v1/planner/drafts/${'c'.repeat(32)}/transfer/../retry`), null);
});

// The panel: pure view tests with a fake document (helpers/fake-dom.js).
const dom = await import('./helpers/fake-dom.js');
const { CONSENT_TEXT, mountTransfer, transferNodes, transferStatus } = await import('../web/views/planner-transfer-panel.js');
const buttonsOf = (nodes) => dom.findAll(nodes, (n) => n.tag === 'button');
const labelled = (nodes, label) => buttonsOf(nodes).find((b) => dom.textOf(b).includes(label));
const openPreview = { digest: 'd'.repeat(64), shared_text: '## goals\nFilter the board', warnings: [], unresolved_questions: [], blocked: false };

test('Hand over needs explicit consent and stays off for a blocked preview', () => {
  const base = { preview: openPreview, transfers: [], consent: false, busy: false, problem: null };
  const off = transferNodes(base, {});
  assert.ok(dom.textOf(off).includes('## goals\nFilter the board'));
  assert.ok(dom.textOf(off).includes(CONSENT_TEXT));
  assert.equal(labelled(off, 'An den Planer übergeben').attrs.disabled !== undefined, true);
  assert.equal(labelled(transferNodes({ ...base, consent: true }, {}), 'An den Planer übergeben').attrs.disabled, undefined);
  const blocked = transferNodes({ ...base, consent: true, preview: { ...openPreview, blocked: true, unresolved_questions: ['Which users?'] } }, {});
  assert.ok(dom.textOf(blocked).includes('Offene Frage: Which users?'));
  assert.notEqual(labelled(blocked, 'An den Planer übergeben').attrs.disabled, undefined);
});

test('a receipt shows its planner, the lock owner and a retry only where one is safe', () => {
  const lock = transferStatus({ state: 'waiting_for_lock', ticket: 'SPEC-t1', lock_owner: 'sf-planning-other-tmux' });
  assert.match(lock.text, /Planer sf-planning-other-tmux hält die Planungssperre/);
  assert.equal(lock.retry, true);
  assert.match(transferStatus({ state: 'unknown' }).text, /kein zweites Ticket/);
  // Before any ticket exists (Beads did not answer), no ticket is claimed to be recorded.
  const early = transferStatus({ state: 'not_started', ticket: null, message: 'Beads did not answer' });
  assert.equal(early.retry, true);
  assert.doesNotMatch(early.text, /recorded/);
  assert.match(transferStatus({ state: 'not_started', ticket: 'SPEC-t1' }).text, /Ticket SPEC-t1 ist erfasst/);
  assert.equal(transferStatus({ state: 'planning', ticket: 'SPEC-t1', session: 's1' }).retry, false);
  assert.equal(transferStatus({ state: 'refused', message: 'no' }).retry, false);
  const nodes = transferNodes({ preview: null, transfers: [{ receipt: 'r'.repeat(32), state: 'unknown' }, { receipt: 'q'.repeat(32), state: 'planning', session: 's' }], busy: false }, {});
  assert.equal(buttonsOf(nodes).filter((b) => dom.textOf(b).includes('erneut versuchen')).length, 1);
  const followed = transferNodes({ preview: null, transfers: [{ receipt: 'z'.repeat(32), state: 'planning', ticket: 'SPEC-t1' }], busy: false }, {});
  const progressLink = dom.findAll(followed, (node) => node.tag === 'a')[0];
  assert.equal(progressLink.attrs.href, '#/ticket/SPEC-t1');
  assert.match(dom.textOf([progressLink]), /Aufgaben-Zuordnung und Arbeitsbasis prüfen/);
});

test('the mounted panel confirms with the server digest and retries the receipt it shows', async () => {
  const sent = [];
  const receipt = { receipt: 'r'.repeat(32), state: 'waiting_for_lock', ticket: 'SPEC-t1', lock_owner: 'other' };
  let transfers = [];
  const api = {
    transferPreview: async () => ({ ok: true, body: { preview: openPreview, project: 'p'.repeat(32), transfers } }),
    transfer: async (id, fields) => { sent.push(['transfer', fields]); transfers = [receipt]; return { ok: true, body: { transfer: receipt } }; },
    retryTransfer: async (id, r) => { sent.push(['retry', r]); return { ok: true, body: { transfer: { ...receipt, state: 'planning' } } }; },
  };
  let n = 0;
  const host = new dom.FakeNode('div');
  const panel = mountTransfer(host, { api, draftId: 'c'.repeat(32), randomUUID: () => `0000000${n++}-0000-4000-8000-000000000000` });
  await panel.refresh();
  const press = (label) => labelled(host, label).listeners.click[0]();
  const box = dom.find(host, (node) => node.tag === 'input' && node.attrs.type === 'checkbox');
  box.listeners.change[0]({ target: { checked: true } });
  await press('An den Planer übergeben');
  assert.deepEqual(sent[0], ['transfer', { request: '00000000-0000-4000-8000-000000000000', digest: openPreview.digest,
    project: 'p'.repeat(32), target: 'new', consent: true }]);
  assert.ok(dom.textOf(host).includes('hält die Planungssperre'));
  await press('Übergabe erneut versuchen');
  assert.deepEqual(sent[1], ['retry', receipt.receipt]);
  panel.leave();
});

test('the transfer contract: its examples and a live receipt conform', async () => {
  const schema = JSON.parse(readFileSync(new URL('../../schemas/console-api/v1/planner-transfer.schema.json', import.meta.url), 'utf8'));
  const f = await fixture();
  const live = await f.request(f.confirm());
  const required = [...schema.$defs.receipt.required].sort();
  for (const value of [...schema.$defs.receipt.examples, live]) {
    assert.deepEqual(Object.keys(value).filter((key) => key !== 'duplicate').sort(), required);
    assert.ok(schema.$defs.receipt.properties.state.enum.includes(value.state));
    assert.ok(schema.$defs.receipt.properties.ticket_outcome.enum.includes(value.ticket_outcome));
  }
  const [example] = schema.$defs.confirmation.examples;
  assert.deepEqual(Object.keys(example).sort(), [...schema.$defs.confirmation.required].sort());
  assert.deepEqual(Object.keys(f.confirm()).sort(), Object.keys(example).sort());
});

test('a transient refusal stays retryable and a re-confirm runs it again', async () => {
  const f = await fixture((n) => {
    if (n === 1) throw Object.assign(new Error('Beads did not answer'), { code: 'beads_unavailable' });
    return { outcome: 'planning', ticket: 'SPEC-t1', ticket_outcome: 'created', session: 'sf-planning-ticket-spec-t1-tmux' };
  });
  const first = await f.request(f.confirm());
  assert.deepEqual([first.state, first.code, first.retryable], ['not_started', 'beads_unavailable', true]);
  // The same preview confirmed again, under a new request id, runs the same receipt again.
  const again = await f.request(f.confirm({ request: '3f8fad5b-d9cb-469f-a165-70867728950e' }));
  assert.deepEqual([again.receipt, again.state, again.duplicate], [first.receipt, 'planning', true]);
  assert.equal(f.calls.length, 2);
});

test('a receipt a crash left requested is run by the next confirmation', async () => {
  const { readDoc, writeDoc } = await import('../server/planner/store.js');
  const f = await fixture();
  const done = await f.request(f.confirm());
  const path = f.state.path('owners', OWNER, 'transfers', `${done.receipt}.json`);
  const { v, ...doc } = readDoc(path);
  writeDoc(path, { ...doc, state: 'requested', ticket: null, session: null });
  const again = await f.request(f.confirm());
  assert.deepEqual([again.receipt, again.state], [done.receipt, 'planning']);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].grant.params.receipt, done.receipt);
});

test('a later answer clears what an earlier attempt said, and the listing skips an unreadable receipt', async () => {
  const { writeFileSync } = await import('node:fs');
  const f = await fixture((n) => {
    if (n === 1) return { outcome: 'waiting_for_lock', ticket: 'SPEC-t1', ticket_outcome: 'created', lock_owner: 'sf-planning-other-tmux', retry: 'retry this receipt' };
    throw Object.assign(new Error('timed out'), { code: 'timeout' });
  });
  const waiting = await f.request(f.confirm());
  const lost = await f.transfers.retry(OWNER, waiting.receipt);
  assert.equal(lost.state, 'unknown');
  assert.deepEqual([lost.lock_owner, lost.retry, lost.ticket, lost.ticket_outcome], [null, null, null, null]);
  writeFileSync(f.state.path('owners', OWNER, 'transfers', `${'e'.repeat(32)}.json`), 'not json', { mode: 0o600 });
  writeFileSync(f.state.path('owners', OWNER, 'transfers', `${'f'.repeat(32)}.json`), JSON.stringify({ v: 1, id: 'x' }), { mode: 0o600 });
  assert.deepEqual(f.transfers.list(OWNER, f.draft.id).map((item) => item.receipt), [waiting.receipt]);
});

// --- medium: the route on a real server ---
const { createConsoleServer } = await import('../server/server.js');
const { csrfToken } = await import('../server/csrf.js');
const plannerRoutes = (await import('../server/routes/planner.js')).default;
const artifactRoutes = (await import('../server/routes/planner-artifacts.js')).default;
const transferRoutes = (await import('../server/routes/planner-transfer.js')).default;
const SECRET = Buffer.alloc(32, 9);

test('the route: CSRF, an enrolled owner, and a retry only of this draft\'s receipt', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nogg-transfer-route-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const calls = [];
  const nogg = { ticket: async (verb, args) => { calls.push(args); return { outcome: 'waiting_for_lock', ticket: 'SPEC-t1', ticket_outcome: 'created', lock_owner: 'other', retry: 'retry this receipt' }; } };
  const sessionCheck = { check: (req) => (req.headers['x-test-session'] ? { ok: true, session: { id: String(req.headers['x-test-session']) } }
    : { ok: false, status: 401, code: 'login_required', message: 'log in' }) };
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck,
    routes: [plannerRoutes, artifactRoutes, transferRoutes], deps: { stateDir, root, nogg, secrets: { current: () => SECRET } } });
  const { port } = await server.listen();
  cleanup.push(() => server.close());
  const origin = `http://127.0.0.1:${port}`;
  let cookie = null;
  const call = async (method, path, body, { csrf = true, owner = true } = {}) => {
    const headers = { 'x-test-session': 's1' };
    if (cookie && owner) headers.cookie = cookie;
    if (method === 'POST') Object.assign(headers, { origin, 'content-type': 'application/json', ...(csrf ? { 'x-nogg-csrf': csrfToken(SECRET, 's1') } : {}) });
    const answer = await fetch(`${origin}${path}`, { method, headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined });
    const set = answer.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: answer.status, body: await answer.json() };
  };
  assert.equal((await call('POST', '/api/v1/planner/owner/enrol', {})).status, 201);
  const draftOf = async (request) => (await call('POST', '/api/v1/planner/drafts', { title: 'Board filters', request_id: request })).body.draft.id;
  const one = await draftOf('0f8fad5b-d9cb-469f-a165-70867728950a');
  const two = await draftOf('0f8fad5b-d9cb-469f-a165-70867728950b');
  for (const id of [one, two]) {
    assert.equal((await call('POST', `/api/v1/planner/drafts/${id}/plan/edit`, { version: 0, sections: { goals: `Goal of ${id}` } })).status, 200);
  }
  const base = `/api/v1/planner/drafts/${one}/transfer`;
  const read = await call('GET', base);
  assert.equal(read.status, 200);
  const body = { request: '1f8fad5b-d9cb-469f-a165-70867728950e', digest: read.body.preview.digest, project: read.body.project, target: 'new', consent: true };
  assert.deepEqual([(await call('POST', base, body, { csrf: false })).body.error.code], ['csrf_required']);
  const anonymous = await call('POST', base, body, { owner: false });
  assert.deepEqual([anonymous.status, anonymous.body.error.code], [403, 'owner_required']);
  assert.equal((await call('GET', base, null, { owner: false })).status, 403);
  assert.equal(calls.length, 0);
  const made = await call('POST', base, body);
  assert.deepEqual([made.status, made.body.transfer.state, made.body.transfer.lock_owner], [201, 'waiting_for_lock', 'other']);
  const receipt = made.body.transfer.receipt;
  const elsewhere = await call('POST', `/api/v1/planner/drafts/${two}/transfer/${receipt}/retry`, {});
  assert.deepEqual([elsewhere.status, elsewhere.body.error.code], [404, 'unknown_receipt']);
  assert.equal(calls.length, 1);
  const retried = await call('POST', `${base}/${receipt}/retry`, {});
  assert.deepEqual([retried.status, retried.body.transfer.receipt], [200, receipt]);
  assert.equal(calls.length, 2);
  assert.equal((await call('GET', `${base}/${receipt}/retry`)).status, 405);
});
