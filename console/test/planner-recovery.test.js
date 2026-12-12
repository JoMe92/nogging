// TASK-NCW-009: resume the exact conversation and manage its lifetime. Small: duplicate request
// ids, a cursor gap, a stale edit and a tombstone, against the conversation store directly.
// Medium: exact resume after a restart, a lost acknowledgement, a fork and the deletion of private
// attachments, with a fresh store per "restart" over the same files; nothing sleeps.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync, mkdtempSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPlannerState } from '../server/planner/store.js';
import { createDrafts } from '../server/planner/drafts.js';
import {
  ConversationRefused, EVENT_WINDOW, PART_BYTES, SNAPSHOT_TURNS, createConversations, splitBytes,
} from '../server/planner/conversation.js';

const NOW = Date.parse('2026-12-12T12:00:00Z');
const OWNER = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const MODEL = { provider: 'anthropic', model: 'claude-sonnet-5-5', thinking: 'medium' };
const cleanups = [];
after(() => { for (const fn of cleanups.splice(0)) fn(); });

function project() {
  const root = mkdtempSync(join(tmpdir(), 'nogg-recovery-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  return { root, stateDir };
}

/** A Console over `where`: a new one over the same files is a restart. */
function consoleOver(where, { now = () => NOW, live = () => false } = {}) {
  const state = openPlannerState(where);
  const drafts = createDrafts(state, { now });
  return { state, drafts, chats: createConversations(state, { drafts, now, live }) };
}

const running = () => true;
const send = (chats, chat, request, message, model = MODEL) => chats.begin(OWNER, chat, { request, message, ...model });
const refused = (code) => (e) => e instanceof ConversationRefused && e.code === code;

test('splitBytes never cuts a code point and keeps every byte', () => {
  const text = `${'ä'.repeat(PART_BYTES)}🙂end`;
  const parts = splitBytes(text);
  assert.equal(parts.join(''), text);
  for (const part of parts) assert.ok(Buffer.byteLength(part, 'utf8') <= PART_BYTES);
  assert.deepEqual(splitBytes(''), ['']);
});

test('a repeated request id is one turn; the same id with another message is refused', () => {
  const { drafts, chats } = consoleOver(project());
  const { id } = drafts.create(OWNER, { title: 'Idea' });
  const first = send(chats, id, 'req-00000001', 'Compare two queues');
  assert.equal(first.repeat, false);
  assert.deepEqual(first.turns.map((t) => [t.seq, t.author, t.status]), [[1, 'owner', 'completed'], [2, 'planner', 'pending']]);
  chats.record(OWNER, id, 'req-00000001', { status: 'completed', text: 'Queue A is simpler.' });
  const again = send(chats, id, 'req-00000001', 'Compare two queues');
  assert.equal(again.repeat, true);
  assert.equal(again.turns[1].text, 'Queue A is simpler.');
  assert.throws(() => send(chats, id, 'req-00000001', 'Something else'), refused('request_mismatch'));
  assert.throws(() => send(chats, id, 'req-00000001', 'Compare two queues', { ...MODEL, thinking: 'high' }), refused('request_mismatch'));
  assert.throws(() => send(chats, id, 'bad id', 'x'), refused('bad_request'));
  assert.equal(chats.snapshot(OWNER, id).turns.length, 2);
});

test('the model is pinned and one turn runs at a time', () => {
  const { drafts, chats } = consoleOver(project(), { live: running });
  const { id } = drafts.create(OWNER, {});
  send(chats, id, 'req-00000001', 'one');
  assert.throws(() => send(chats, id, 'req-00000002', 'two'), refused('turn_running'));
  chats.record(OWNER, id, 'req-00000001', { status: 'completed', text: 'ok' });
  assert.throws(() => send(chats, id, 'req-00000003', 'three', { ...MODEL, model: 'other-model' }), refused('model_pinned'));
  assert.equal(send(chats, id, 'req-00000004', 'four', { ...MODEL, thinking: 'high' }).repeat, false);
});

test('a reader gets what changed after its cursor; a gap or a cursor ahead reloads the snapshot', () => {
  const { drafts, chats } = consoleOver(project(), { live: running });
  const { id } = drafts.create(OWNER, {});
  send(chats, id, 'req-00000001', 'one');
  const { chat: { cursor } } = chats.snapshot(OWNER, id);
  chats.record(OWNER, id, 'req-00000001', { status: 'running', text: 'par' });
  chats.record(OWNER, id, 'req-00000001', { status: 'completed', text: 'partial answer' });
  const delta = chats.since(OWNER, id, cursor);
  assert.equal(delta.reset, false);
  assert.deepEqual(delta.turns.map((t) => [t.seq, t.status, t.text]), [[2, 'completed', 'partial answer']]);
  assert.deepEqual(chats.since(OWNER, id, delta.chat.cursor).turns, []);
  assert.equal(chats.since(OWNER, id, delta.chat.cursor + 5).reset, true);
  assert.equal(chats.since(OWNER, id, 'x').reset, true);
  // Push the first change out of the event window: the old cursor is a gap.
  for (let i = 2; i < EVENT_WINDOW / 3 + 3; i += 1) {
    const request = `req-${String(i).padStart(8, '0')}`;
    send(chats, id, request, `more ${i}`);
    chats.record(OWNER, id, request, { status: 'completed', text: 'ok' });
  }
  const gap = chats.since(OWNER, id, cursor);
  assert.equal(gap.reset, true);
  assert.equal(gap.turns.length, SNAPSHOT_TURNS);
  assert.equal(gap.chat.cursor, chats.snapshot(OWNER, id).chat.cursor);
});

test('the snapshot is bounded and pages backwards', () => {
  const { drafts, chats } = consoleOver(project(), { live: running });
  const { id } = drafts.create(OWNER, {});
  for (let i = 0; i < SNAPSHOT_TURNS; i += 1) {
    send(chats, id, `req-${String(i).padStart(8, '0')}`, `message ${i}`);
    chats.record(OWNER, id, `req-${String(i).padStart(8, '0')}`, { status: 'completed', text: `answer ${i}` });
  }
  const top = chats.snapshot(OWNER, id);
  assert.equal(top.turns.length, SNAPSHOT_TURNS);
  assert.equal(top.more_before, true);
  assert.equal(top.turns.at(-1).seq, SNAPSHOT_TURNS * 2);
  const older = chats.snapshot(OWNER, id, { before: top.turns[0].seq });
  assert.equal(older.turns.at(-1).seq, top.turns[0].seq - 1);
  assert.equal(older.more_before, false);
});

test('a long reply is stored in parts and read back whole', () => {
  const { drafts, chats } = consoleOver(project(), { live: running });
  const { id } = drafts.create(OWNER, {});
  send(chats, id, 'req-00000001', 'long');
  const text = 'x'.repeat(PART_BYTES * 2 + 10);
  chats.record(OWNER, id, 'req-00000001', { status: 'completed', text });
  const reply = consoleOver(project()).chats; // another project sees nothing of it
  assert.throws(() => reply.snapshot(OWNER, id), (e) => e.code === 'unknown_draft');
  assert.equal(chats.snapshot(OWNER, id).turns[1].text, text);
});

test('exact resume: a reply interrupted by a restart is unknown until the owner resolves it', () => {
  const where = project();
  const before = consoleOver(where, { live: () => true });
  const { id } = before.drafts.create(OWNER, {});
  send(before.chats, id, 'req-00000001', 'Plan the import');
  before.chats.record(OWNER, id, 'req-00000001', { status: 'running', text: 'First, the ' });
  // Restart: the new Console runs no turn.
  const { chats } = consoleOver(where);
  const resumed = chats.snapshot(OWNER, id);
  assert.equal(resumed.chat.chat, id);
  assert.equal(resumed.chat.unresolved, 'req-00000001');
  assert.deepEqual(resumed.turns.map((t) => [t.status, t.text]), [['completed', 'Plan the import'], ['unknown', 'First, the ']]);
  // Two tabs resend the same message: one turn, nothing to send, no second provider call.
  const tabA = send(chats, id, 'req-00000001', 'Plan the import');
  const tabB = send(chats, id, 'req-00000001', 'Plan the import');
  assert.equal(tabA.repeat && tabB.repeat, true);
  assert.equal(chats.snapshot(OWNER, id).chat.turns, 2);
  assert.throws(() => send(chats, id, 'req-00000002', 'Plan the import'), refused('turn_unknown'));
  // A late event of the lost turn changes nothing.
  chats.record(OWNER, id, 'req-00000001', { status: 'completed', text: 'late' });
  assert.throws(() => chats.resolve(OWNER, id, { request: 'req-00000001', revision: 0 }), refused('stale_version'));
  const solved = chats.resolve(OWNER, id, { request: 'req-00000001', revision: resumed.chat.revision });
  assert.equal(solved.turns[1].status, 'abandoned');
  assert.equal(solved.turns[1].text, 'First, the ');
  const next = send(chats, id, 'req-00000002', 'Plan the import');
  assert.equal(next.session_ref, id, 'the same provider session continues');
});

test('a lost acknowledgement: the retry after a recorded answer returns that answer', () => {
  const where = project();
  const one = consoleOver(where, { live: running });
  const { id } = one.drafts.create(OWNER, {});
  send(one.chats, id, 'req-00000001', 'hello');
  one.chats.record(OWNER, id, 'req-00000001', { status: 'completed', text: 'hi', usage: { tokens: 12 } });
  const retry = send(consoleOver(where).chats, id, 'req-00000001', 'hello');
  assert.equal(retry.repeat, true);
  assert.equal(retry.session_ref, undefined, 'a repeat gives nothing to send');
  assert.deepEqual(retry.turns[1].usage, { tokens: 12 });
});

test('a lock of a dead process is taken over; a live one makes a change wait and then refuse', () => {
  const { state, drafts, chats } = consoleOver(project());
  const { id } = drafts.create(OWNER, {});
  const lock = join(state.ensure('owners', OWNER, 'chats'), `${id}.lock`);
  writeFileSync(lock, JSON.stringify({ v: 1, pid: 2 ** 22 + 17, at: new Date(NOW).toISOString() }), { mode: 0o600 });
  assert.equal(send(chats, id, 'req-00000001', 'one').repeat, false);
  writeFileSync(lock, JSON.stringify({ v: 1, pid: process.pid, at: new Date(NOW).toISOString() }), { mode: 0o600 });
  assert.throws(() => chats.snapshot(OWNER, id), refused('busy'));
  rmSync(lock);
});
