// TASK-NCW-012/013: Claude Code and Codex as separately selected planning clients. Small: which client a
// capabilities answer offers, the turn fields of a client, the pin of a chat to its client and the
// digest of a request. Medium: a Console with a stub nogg whose capabilities list Pi and Claude
// Code: an unavailable Claude leaves Pi intact, a Claude turn names its client in the grant, streams,
// is cancelled by its owner and resumes after a restart, a fork into another client or model needs
// the owner's consent to the model, the transferred context and the charges, and a deleted Claude
// chat leaves no transcript behind. The stub Claude process itself is scripts/planner-claude.test.sh.
import { test, after } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { csrfToken } from '../server/csrf.js';
import plannerRoute from '../server/routes/planner.js';
import { ChatRefused, clientOf, turnFields } from '../server/planner/chat.js';
import { claudeSessionId, forgetClaudeSession, forgetCodexSession } from '../server/planner/conversation-route.js';
import { openPlannerState } from '../server/planner/store.js';
import { createDrafts } from '../server/planner/drafts.js';
import { ConversationRefused, createConversations, requestDigest } from '../server/planner/conversation.js';

const NOW = Date.parse('2026-12-12T12:00:00Z');
const SECRET = Buffer.alloc(32, 9);
const OWNER = 'c'.repeat(32);
const PI = { provider: 'zai', model: 'glm-5.3', thinking: 'high' };
const CLAUDE = { runtime: 'claude', provider: 'anthropic', model: 'claude-opus-5-5', thinking: 'high' };
const CODEX = { runtime: 'codex', provider: 'openai', model: 'gpt-6-luna', thinking: 'high' };
const CHARGES = 'Counts toward the usage limits of the Claude plan this host is signed in to.';
const cleanups = [];
after(() => { for (const fn of cleanups.splice(0)) fn(); });

const piClient = { runtime: 'pi', available: true, reason: null, efforts: ['high'], tools: ['project_read'],
  models: [{ provider: PI.provider, model: PI.model, effort: 'high', state: 'ready' }] };
const claudeClient = (available = true) => ({
  runtime: 'claude', available, reason: available ? null : 'Claude Code is not signed in on this host; run `claude auth login`',
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'], tools: [], billing: 'subscription', charges: CHARGES,
  modes: [{ mode: 'chat', available: true, reason: null }, { mode: 'files_shell_web', available: false, reason: 'never' }],
  models: available ? [{ provider: CLAUDE.provider, model: CLAUDE.model, effort: 'high', state: 'ready' }] : [],
});
const codexClient = (available = true) => ({
  runtime: 'codex', available, reason: available ? null : 'Codex is not signed in on this host; run `codex login`',
  efforts: ['minimal', 'low', 'medium', 'high', 'xhigh'], tools: [], billing: 'ChatGPT account',
  modes: [{ mode: 'chat', available: true, reason: null }, { mode: 'files_shell_web', available: false, reason: 'disabled' }],
  models: available ? [{ provider: CODEX.provider, model: CODEX.model, effort: 'high', state: 'ready' }] : [],
});
const capsWith = (claude, codex = codexClient()) => ({ ...piClient, clients: [piClient, claude, codex] });

function project() {
  const root = mkdtempSync(join(tmpdir(), 'nogg-runtime-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  return { root, stateDir };
}

test('the client of a capabilities answer: listed clients, Pi for an older nogg, nothing unknown', () => {
  const caps = capsWith(claudeClient(false), codexClient(false));
  assert.equal(clientOf(caps, 'claude').available, false);
  assert.equal(clientOf(caps, 'codex').available, false);
  assert.equal(clientOf(caps, 'pi'), piClient);
  assert.equal(clientOf(piClient, 'pi'), piClient, 'a nogg without clients is Pi');
  assert.equal(clientOf(piClient, 'claude'), null);
  assert.equal(clientOf(caps, 'shell'), null);
  assert.equal(clientOf(caps), piClient);
});

test('turn fields name their client and only its models', () => {
  const body = { request: 'req-00000001', message: 'hi', ...CLAUDE };
  assert.deepEqual(turnFields(body, claudeClient().models), body);
  assert.throws(() => turnFields(body, piClient.models), (e) => e instanceof ChatRefused && e.code === 'model_unavailable');
  assert.throws(() => turnFields({ ...body, runtime: 'shell' }, claudeClient().models), (e) => e instanceof ChatRefused && e.code === 'bad_request');
  assert.deepEqual(turnFields({ request: 'req-00000001', message: 'hi', ...CODEX }, codexClient().models), { request: 'req-00000001', message: 'hi', ...CODEX });
  assert.throws(() => turnFields({ request: 'req-00000001', message: 'hi', ...CODEX }, piClient.models), (e) => e instanceof ChatRefused && e.code === 'model_unavailable');
});

test('an unavailable Codex stays disabled and never falls back to Pi or Claude', async () => {
  const where = project();
  const codexOff = codexClient(false);
  const { nogg, laptop } = await enrolled(where, () => capsWith(claudeClient(), codexOff));
  const { body: { draft } } = await laptop.post('/api/v1/planner/drafts', { title: 'Choose Codex explicitly' });
  const refused = await laptop.turn(draft.id, { request: 'req-00000001', message: 'Plan it', ...CODEX });
  assert.equal(refused.status, 503);
  assert.match(refused.body.error.message, /not signed in/);
  assert.equal(nogg.turns.length, 0, 'no other provider starts');
  assert.equal((await laptop.get(`/api/v1/planner/drafts/${draft.id}/conversation`)).body.turns.length, 0, 'nothing is recorded');
});

test('a scope-decision draft stores only Bead and task IDs and remains owner-private', async () => {
  const where = project();
  const { laptop, port } = await enrolled(where, () => capsWith(claudeClient(false), codexClient(false)));
  const title = 'SPEC-ajln TASK-NCW-025';
  const created = await laptop.post('/api/v1/planner/drafts', {
    title, request_id: '123e4567-e89b-12d3-a456-426614174000',
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.draft.title, title);
  assert.deepEqual((await laptop.get('/api/v1/planner/drafts')).body.drafts.map((draft) => draft.id), [created.body.draft.id]);
  const otherDevice = device(port, 'session-other');
  assert.equal((await otherDevice.get(`/api/v1/planner/drafts/${created.body.draft.id}`)).status, 403);
});

test('a Codex turn keeps its selected client and model on the draft', async () => {
  const where = project();
  const codexOnly = () => ({ ...piClient, clients: [piClient, codexClient()] });
  const nogg = stubNogg(where, codexOnly);
  const first = device(await startServer(where, nogg), 'session-laptop');
  assert.equal((await first.post('/api/v1/planner/owner/enrol', { label: 'Laptop' })).status, 201);
  const draft = (await first.post('/api/v1/planner/drafts', { title: 'Codex planning' })).body.draft;
  const completed = await first.turn(draft.id, { request: 'req-00000001', message: 'Plan it', ...CODEX });
  assert.equal(completed.status, 200);
  assert.equal(nogg.turns[0].params.runtime, 'codex');
  const transcript = await first.get(`/api/v1/planner/drafts/${draft.id}/conversation`);
  assert.equal(transcript.body.chat.runtime, 'codex');
  const pi = await first.turn(draft.id, { request: 'req-00000002', message: 'Continue', ...PI });
  assert.equal(pi.body.error.code, 'model_pinned');
  const resumed = await first.turn(draft.id, { request: 'req-00000003', message: 'Continue', ...CODEX });
  assert.equal(resumed.status, 200);
  assert.equal(nogg.turns.at(-1).params.runtime, 'codex');
});

test('a chat is pinned to its client; a Pi request keeps the digest it always had', () => {
  const where = project();
  const state = openPlannerState(where);
  const drafts = createDrafts(state, { now: () => NOW });
  const chats = createConversations(state, { drafts, now: () => NOW, live: () => false });
  const draft = drafts.create(OWNER, { title: 'Pinned' });
  chats.begin(OWNER, draft.id, { request: 'req-00000001', message: 'Plan', ...CLAUDE });
  chats.record(OWNER, draft.id, 'req-00000001', { status: 'completed', text: 'Done.' });
  assert.equal(chats.snapshot(OWNER, draft.id).chat.runtime, 'claude');
  // The same provider and model through another client is another conversation: a fork.
  assert.throws(() => chats.begin(OWNER, draft.id, { request: 'req-00000002', message: 'Again', ...CLAUDE, runtime: 'pi' }),
    (e) => e instanceof ConversationRefused && e.code === 'model_pinned');
  const fields = { message: 'Plan', ...PI };
  assert.equal(requestDigest(fields), requestDigest({ ...fields, runtime: 'pi' }));
  const before = createHash('sha256').update(`${PI.provider}\0${PI.model}\0${PI.thinking}\0Plan`, 'utf8').digest('hex').slice(0, 32);
  assert.equal(requestDigest(fields), before, 'the digest of TASK-NCW-009');
  assert.notEqual(requestDigest({ ...fields, runtime: 'claude' }), requestDigest(fields));
});

// --- a Console with a stub nogg -------------------------------------------------------------------

/** A stub nogg: capabilities from `caps()`, turns the test drives, each with its grant's params. */
function stubNogg(where, caps) {
  const turns = [];
  return {
    turns,
    plannerCapabilities: async () => caps(),
    plannerTurn({ grant, message }, { onEvent, onEnd }) {
      const params = JSON.parse(readFileSync(join(where.stateDir, 'grants', `${grant}.json`), 'utf8')).params;
      let ended = false;
      const end = (event) => { if (!ended) { ended = true; onEvent(event); onEnd(null); } };
      const turn = { params, message, end };
      turns.push(turn);
      setImmediate(() => {
        onEvent({ event: 'started', request: params.request, model: { provider: params.provider, id: params.model, name: params.model }, thinking: params.thinking });
        onEvent({ event: 'delta', text: 'partial ' });
        if (!message.includes('hold')) end({ event: 'done', status: 'completed', text: 'An answer.' });
      });
      return { cancel: () => end({ event: 'done', status: 'cancelled', text: 'partial ' }), stop: () => end({ event: 'done', status: 'cancelled' }) };
    },
  };
}

async function startServer(where, nogg) {
  const sessionCheck = { check: (req) => (req.headers['x-test-session'] ? { ok: true, session: { id: String(req.headers['x-test-session']) } }
    : { ok: false, status: 401, code: 'login_required', message: 'log in' }) };
  const server = createConsoleServer({
    address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck, routes: [plannerRoute],
    deps: { stateDir: where.stateDir, root: where.root, secrets: { current: () => SECRET }, now: () => NOW, nogg },
  });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  return port;
}

function device(port, session) {
  const origin = `http://127.0.0.1:${port}`;
  let cookie = null;
  const headers = (post) => ({ 'x-test-session': session, ...(cookie ? { cookie } : {}),
    ...(post ? { origin, 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, session) } : {}) });
  const call = async (method, path, body) => {
    const answer = await fetch(`${origin}${path}`, { method, headers: headers(method === 'POST'), body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined });
    const set = answer.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: answer.status, body: await answer.json() };
  };
  /** A turn: its status and its events (NDJSON) or its JSON answer. */
  const turn = async (id, body) => {
    const answer = await fetch(`${origin}/api/v1/planner/drafts/${id}/turn`, { method: 'POST', headers: headers(true), body: JSON.stringify(body) });
    const text = await answer.text();
    const json = answer.headers.get('content-type')?.includes('ndjson');
    return { status: answer.status, events: json ? text.split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [], body: json ? null : JSON.parse(text) };
  };
  return { get: (path) => call('GET', path), post: (path, body) => call('POST', path, body), turn };
}

async function enrolled(where, caps) {
  const nogg = stubNogg(where, caps);
  const port = await startServer(where, nogg);
  const laptop = device(port, 'session-laptop');
  assert.equal((await laptop.post('/api/v1/planner/owner/enrol', { label: 'Laptop' })).status, 201);
  return { nogg, port, laptop };
}

test('an unavailable Claude client is refused with its reason and the Pi chat stays intact', async () => {
  const where = project();
  const { nogg, laptop } = await enrolled(where, () => capsWith(claudeClient(false)));
  const { body: { draft } } = await laptop.post('/api/v1/planner/drafts', { title: 'Idea' });
  const refused = await laptop.turn(draft.id, { request: 'req-00000001', message: 'Plan it', ...CLAUDE });
  assert.equal(refused.status, 503);
  assert.match(refused.body.error.message, /not signed in/);
  assert.equal(nogg.turns.length, 0, 'nothing started');
  assert.equal((await laptop.get(`/api/v1/planner/drafts/${draft.id}/conversation`)).body.turns.length, 0, 'nothing recorded');
  const pi = await laptop.turn(draft.id, { request: 'req-00000002', message: 'Plan it', ...PI });
  assert.equal(pi.status, 200);
  assert.equal(pi.events.at(-1).status, 'completed');
  assert.equal('runtime' in nogg.turns[0].params, false, 'a Pi grant is as it always was');
});

test('a host without Pi still runs Claude Code when it is selected, and refuses Pi with Pi\'s reason', async () => {
  const piOff = { ...piClient, available: false, reason: 'Pi is not installed on this host', models: [] };
  const caps = () => ({ ...piOff, clients: [piOff, claudeClient()] });
  const where = project();
  const { nogg, laptop } = await enrolled(where, caps);
  const { body: { draft } } = await laptop.post('/api/v1/planner/drafts', { title: 'Idea' });
  const claude = await laptop.turn(draft.id, { request: 'req-00000001', message: 'Plan it', ...CLAUDE });
  assert.equal(claude.status, 200, 'the top-level fields are Pi\'s: they never gate another client');
  assert.equal(claude.events.at(-1).status, 'completed');
  assert.equal(nogg.turns[0].params.runtime, 'claude');

  const other = (await laptop.post('/api/v1/planner/drafts', { title: 'Another' })).body.draft;
  const pi = await laptop.turn(other.id, { request: 'req-00000002', message: 'Plan it', ...PI });
  assert.equal(pi.status, 503);
  assert.match(pi.body.error.message, /Pi is not installed/);
  assert.equal(nogg.turns.length, 1, 'no Pi turn started');

  // The panel offers the chat with Claude Code chosen, not the whole chat as unavailable.
  const { find, textOf } = await import('./helpers/fake-dom.js');
  const { controlsNodes } = await import('../web/views/planner-chat-panel.js');
  const node = document.createElement('div');
  node.append(...controlsNodes({ caps: caps(), choice: { ...CLAUDE } }, {}));
  assert.doesNotMatch(textOf(node), /Der Planungschat ist hier nicht verfügbar/);
  assert.ok(find(node, (n) => n.tag === 'select' && (n.name ?? n.attrs.name) === 'model'), 'Claude Code offers its models');
  const none = document.createElement('div');
  none.append(...controlsNodes({ caps: { ...piOff, clients: [piOff, claudeClient(false)] }, choice: null }, {}));
  assert.match(textOf(none), /Der Planungschat ist hier nicht verfügbar/, 'only when no client is available');
});

test('a Claude turn names its client, streams, is cancelled by its owner and resumes after a restart', async () => {
  const where = project();
  const { nogg, laptop, port } = await enrolled(where, () => capsWith(claudeClient()));
  const { body: { draft } } = await laptop.post('/api/v1/planner/drafts', { title: 'Idea' });
  const done = await laptop.turn(draft.id, { request: 'req-00000001', message: 'Plan it', ...CLAUDE });
  assert.equal(done.status, 200);
  assert.deepEqual(done.events.map((e) => e.event), ['started', 'delta', 'done']);
  assert.equal(nogg.turns[0].params.runtime, 'claude');
  assert.equal(readdirSync(join(where.stateDir, 'grants')).length, 0, 'the grant is gone');

  const pinned = await laptop.turn(draft.id, { request: 'req-00000002', message: 'Now with Pi', ...PI });
  assert.equal(pinned.status, 409);
  assert.equal(pinned.body.error.code, 'model_pinned');

  const held = laptop.turn(draft.id, { request: 'req-00000003', message: 'hold on', ...CLAUDE });
  while (nogg.turns.length < 2) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await device(port, 'session-other').post(`/api/v1/planner/drafts/${draft.id}/turn/cancel`, { request: 'req-00000003' })).status, 403);
  assert.equal((await laptop.post(`/api/v1/planner/drafts/${draft.id}/turn/cancel`, { request: 'req-00000003' })).status, 202);
  const cancelled = await held;
  assert.deepEqual(cancelled.events.at(-1), { event: 'done', status: 'cancelled', text: 'partial ' });

  // A restart: a new Console over the same files resumes the same chat with the same client.
  const again = device(await startServer(where, stubNogg(where, () => capsWith(claudeClient()))), 'session-laptop');
  const owner = readdirSync(join(where.stateDir, 'planner', 'owners'))[0];
  const state = openPlannerState(where);
  const head = createConversations(state, { drafts: createDrafts(state, { now: () => NOW }), now: () => NOW }).snapshot(owner, draft.id);
  assert.equal(head.chat.runtime, 'claude');
  assert.deepEqual(head.turns.map((t) => t.status), ['completed', 'completed', 'completed', 'cancelled']);
  assert.equal((await again.get(`/api/v1/planner/drafts/${draft.id}/conversation`)).status, 403, 'a new device needs pairing');
});

test('a fork into another client needs consent to the model, the transferred context and the charges', async () => {
  const where = project();
  const { nogg, laptop } = await enrolled(where, () => capsWith(claudeClient()));
  const { body: { draft } } = await laptop.post('/api/v1/planner/drafts', { title: 'Idea' });
  await laptop.turn(draft.id, { request: 'req-00000001', message: 'Plan the import', ...PI });
  const base = `/api/v1/planner/drafts/${draft.id}`;
  const { chat } = (await laptop.get(`${base}/conversation`)).body;
  const ask = { seq: 2, revision: chat.revision, request_id: 'f0000000-0000-4000-8000-0000000000c1',
    client: { runtime: 'claude', provider: CLAUDE.provider, model: CLAUDE.model } };

  const first = await laptop.post(`${base}/fork`, ask);
  assert.equal(first.status, 409);
  assert.equal(first.body.error.code, 'consent_required');
  const { preview } = first.body;
  assert.deepEqual(preview.from, { runtime: 'pi', provider: PI.provider, model: PI.model });
  assert.deepEqual(preview.to, ask.client);
  assert.deepEqual(preview.transfer.turns, 2);
  assert.ok(preview.transfer.bytes > 0);
  assert.equal(preview.charges, CHARGES);
  assert.match(preview.consent, /^[0-9a-f]{32}$/);
  const contract = JSON.parse(readFileSync(new URL('../../schemas/console-api/v1/planner-conversation.schema.json', import.meta.url), 'utf8')).$defs.fork_consent;
  assert.deepEqual(Object.keys(first.body).sort(), [...contract.required].sort());
  assert.deepEqual(Object.keys(preview).sort(), [...contract.properties.preview.required].sort());
  assert.equal((await laptop.post(`${base}/fork`, { ...ask, consent: 'f'.repeat(32) })).body.error.code, 'consent_required');
  assert.equal((await laptop.post(`${base}/fork`, { ...ask, client: { ...ask.client, model: 'claude-haiku' } })).body.error.code, 'model_unavailable');
  assert.equal((await laptop.post(`${base}/fork`, { ...ask, client: { ...ask.client, shell: 'x' } })).status, 400);
  assert.equal(readdirSync(join(where.stateDir, 'planner', 'owners', readdirSync(join(where.stateDir, 'planner', 'owners'))[0], 'drafts')).length, 1, 'no draft was made');

  const made = await laptop.post(`${base}/fork`, { ...ask, consent: preview.consent });
  assert.equal(made.status, 201);
  const forked = `/api/v1/planner/drafts/${made.body.draft.id}`;
  assert.equal((await laptop.get(`${forked}/conversation`)).body.chat.runtime, 'claude');
  assert.equal((await laptop.turn(made.body.draft.id, { request: 'req-00000002', message: 'Go on', ...PI })).body.error.code, 'model_pinned');
  const next = await laptop.turn(made.body.draft.id, { request: 'req-00000003', message: 'Go on', ...CLAUDE });
  assert.equal(next.status, 200);
  const sent = nogg.turns.at(-1);
  assert.equal(sent.params.runtime, 'claude');
  assert.match(sent.message, /<earlier-conversation>[\s\S]*Plan the import[\s\S]*<\/earlier-conversation>\n\nGo on$/);

  // The same client and model forks as before, without a question.
  const plain = await laptop.post(`${base}/fork`, { ...ask, request_id: 'f0000000-0000-4000-8000-0000000000c2', client: { runtime: 'pi', provider: PI.provider, model: PI.model } });
  assert.equal(plain.status, 201);
});

test('a deleted Claude chat leaves no session record, transcript or working directory; links are never followed', () => {
  const where = project();
  const chat = '0123456789abcdef0123456789abcdef';
  const session = claudeSessionId(chat);
  assert.equal(session, '01234567-89ab-cdef-0123-456789abcdef');
  const projects = join(where.root, 'claude', 'projects');
  const cwd = join(where.root, 'cache', chat);
  const record = join(where.stateDir, 'planner-claude', chat);
  const lay = () => {
    for (const dir of [join(projects, '-a', session), join(projects, '-b'), cwd, record]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(projects, '-a', `${session}.jsonl`), '{"user":"private"}\n');
    writeFileSync(join(projects, '-b', 'other.jsonl'), 'kept\n');
    writeFileSync(join(record, 'session.json'), JSON.stringify({ v: 1, session, model: 'm', projects_dir: projects, cwd }));
  };
  lay();
  assert.equal(forgetClaudeSession(where.stateDir, chat), true);
  assert.equal(existsSync(join(projects, '-a', `${session}.jsonl`)) || existsSync(join(projects, '-a', session)), false);
  assert.equal(existsSync(cwd) || existsSync(record), false);
  assert.equal(readFileSync(join(projects, '-b', 'other.jsonl'), 'utf8'), 'kept\n');
  assert.equal(forgetClaudeSession(where.stateDir, chat), true, 'nothing left is nothing to forget');

  lay();
  const outside = join(where.root, 'outside.txt');
  writeFileSync(outside, 'not ours');
  rmSync(join(projects, '-a', `${session}.jsonl`));
  symlinkSync(outside, join(projects, '-a', `${session}.jsonl`));
  assert.equal(forgetClaudeSession(where.stateDir, chat), false, 'a link where a transcript was is not followed');
  assert.equal(readFileSync(outside, 'utf8'), 'not ours');
  assert.equal(existsSync(join(record, 'session.json')), true, 'the record stays so the sweep retries');
  assert.equal(forgetClaudeSession(where.stateDir, '../x'), false);
});

test('a deleted Codex chat removes only its private home and scratch directory', () => {
  const where = project();
  const chat = 'fedcba9876543210fedcba9876543210';
  const recordDir = join(where.stateDir, 'planner-codex', chat);
  const home = join(recordDir, 'codex-home');
  const cwd = join(where.root, 'cache', chat);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  writeFileSync(join(home, 'auth.json'), '{"private":"credential"}');
  writeFileSync(join(recordDir, 'session.json'), JSON.stringify({
    v: 1, session: '018f47d1-92ab-7abc-8def-0123456789ab', model: 'gpt-6-luna', home, cwd,
  }));
  const outside = join(where.root, 'outside.txt');
  writeFileSync(outside, 'keep');
  assert.equal(forgetCodexSession(where.stateDir, chat), true);
  assert.equal(existsSync(recordDir) || existsSync(cwd), false);
  assert.equal(readFileSync(outside, 'utf8'), 'keep');
  assert.equal(forgetCodexSession(where.stateDir, chat), true, 'nothing left is nothing to forget');
});

test('the consent answer is in the conversation contract', () => {
  const schema = JSON.parse(readFileSync(new URL('../../schemas/console-api/v1/planner-conversation.schema.json', import.meta.url), 'utf8'));
  const def = schema.$defs.fork_consent;
  assert.ok(schema.oneOf.some((o) => o.$ref === '#/$defs/fork_consent'));
  for (const example of def.examples) {
    assert.deepEqual(Object.keys(example).sort(), [...def.required].sort());
    assert.deepEqual(Object.keys(example.preview).sort(), [...def.properties.preview.required].sort());
  }
});

// --- the panel on the fake document ---------------------------------------------------------------

const tick = () => new Promise((r) => setTimeout(r, 20));

test('the panel offers both clients, explains an unavailable one and forks into another only after the preview', async () => {
  const { find, findAll, textOf } = await import('./helpers/fake-dom.js');
  const { mountChat, controlsNodes } = await import('../web/views/planner-chat-panel.js');
  const fire = (node, kind, event = {}) => node.listeners[kind].forEach((fn) => fn({ preventDefault() {}, target: node, ...event }));
  const button = (root, label) => find(root, (n) => n.tag === 'button' && textOf(n).startsWith(label));

  // Claude signed out: its reason is shown and Pi stays the chosen, usable client.
  const off = document.createElement('div');
  off.append(...controlsNodes({ caps: capsWith(claudeClient(false)), choice: { runtime: 'claude' } }, {}));
  assert.match(textOf(off), /Claude Code ist hier nicht verfügbar/);
  assert.match(textOf(off), /not signed in/);
  assert.equal(find(off, (n) => n.tag === 'select' && (n.name ?? n.attrs.name) === 'model'), null);

  const forks = [];
  const opened = [];
  const recorded = { reset: true, more_before: false,
    chat: { chat: 'd'.repeat(32), revision: 3, cursor: 2, turns: 2, runtime: 'pi', provider: PI.provider, model: PI.model, thinking: 'high', active: null, unresolved: null },
    turns: [
      { seq: 1, request: 'req-00000001', author: 'owner', status: 'completed', text: 'Plan the import', model: null, tools: [], usage: null, code: null, changed: 1 },
      { seq: 2, request: 'req-00000001', author: 'planner', status: 'completed', text: 'Three steps.', model: { provider: PI.provider, model: PI.model, thinking: 'high' }, tools: [], usage: null, code: null, changed: 2 },
    ] };
  const preview = { from: { runtime: 'pi', provider: PI.provider, model: PI.model }, to: { runtime: 'claude', provider: CLAUDE.provider, model: CLAUDE.model },
    transfer: { turns: 2, bytes: 40 }, charges: CHARGES, notes: ['The source chat stays as it is.'], consent: 'e'.repeat(32) };
  const sent = [];
  const api = {
    chat: async () => ({ ok: true, body: capsWith(claudeClient()) }),
    conversation: async () => ({ ok: true, body: recorded }),
    turn: async (id, fields) => { sent.push(fields); return { ok: true }; },
    fork: async (id, seq, revision, requestId, extra) => {
      forks.push({ seq, revision, requestId, ...extra });
      return extra?.consent === preview.consent ? { ok: true, body: { draft: { id: 'f'.repeat(32) } } }
        : { ok: false, status: 409, code: 'consent_required', body: { preview }, text: 'confirm' };
    },
  };
  const host = document.createElement('div');
  const chat = mountChat(host, { api, draftId: 'd'.repeat(32), storage: null, onForked: (id) => opened.push(id) });
  await tick();
  const client = find(host, (n) => n.tag === 'select' && (n.name ?? n.attrs.name) === 'client');
  assert.deepEqual(findAll(client, (n) => n.tag === 'option').map(textOf), ['Pi', 'Claude Code', 'Codex']);
  const chosen = (select) => findAll(select, (n) => n.tag === 'option' && n.hasAttribute('selected')).map((n) => n.attrs.value);
  assert.deepEqual(chosen(client), ['pi'], 'the chat opens with the client it started with');

  client.value = 'claude';
  fire(client, 'change');
  assert.match(textOf(host), /Kosten: Counts toward the usage limits/);
  assert.match(textOf(host), /Nicht verfügbar: never/);
  assert.match(textOf(host), /wird mit dem ursprünglichen Client und Modell fortgesetzt/);
  // Sending would switch clients silently: it is refused in the panel and nothing is sent.
  const textarea = find(host, (n) => n.tag === 'textarea');
  textarea.value = 'Go on';
  fire(find(host, (n) => n.tag === 'form'), 'submit');
  await tick();
  assert.deepEqual(sent, []);

  fire(button(host, 'Zu Claude Code claude-opus-5-5 abzweigen'), 'click');
  await tick();
  assert.deepEqual(forks[0].client, { runtime: 'claude', provider: CLAUDE.provider, model: CLAUDE.model });
  assert.equal(forks[0].consent, undefined);
  assert.match(textOf(host), /Diesen Chat zu Claude Code claude-opus-5-5 abzweigen\?/);
  assert.match(textOf(host), /2 frühere Nachrichten \(40 Byte\)/);
  assert.deepEqual(opened, [], 'nothing is forked before the owner confirms');

  fire(button(host, 'Abzweigen und dort fortfahren'), 'click');
  await tick();
  assert.equal(forks[1].consent, preview.consent);
  assert.equal(forks[1].requestId, forks[0].requestId, 'the confirmation is the same fork request');
  assert.deepEqual(opened, ['f'.repeat(32)]);
  chat.leave();
});
