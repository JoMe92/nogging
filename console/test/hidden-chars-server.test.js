// TASK-AIX-001 (small, pure): the Console server modules and the remaining Console scripts take
// their hidden characters from the one rule (console/web/hidden-chars.js), each keeping its own
// line-feed, tab, replace-or-refuse and length choices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hasControl, hasFormat } from '../web/hidden-chars.js';
import { parseActionBody } from '../server/actions.js';
import { parseSendBody } from '../server/chat-send.js';
import { draftText } from '../server/chat-voice.js';
import { ApprovalRefused, PROTOCOL, parseSubmission } from '../server/pi-search.js';
import { automationFields } from '../server/automation-rules.js';
import { cleanTitle } from '../server/planner/drafts.js';
import { cleanText as cleanAnswer } from '../server/planner/interview.js';
import { cleanLabel } from '../server/planner/owner.js';
import { checkName, cleanText as cleanExtracted } from '../server/planner/extract.js';
import { noteFacts } from '../web/ticket-review.js';
import { reasonProblem } from '../web/ticket-board.js';
import { formFacts } from '../web/ticket-create.js';
import { readDiagramPlan } from '../web/planner-diagrams.js';
import { REPO_DIR } from './helpers/root.js';

/** A bidi override, a zero-width space, the byte-order mark and a tag character. */
const FORMAT = ['\u202e', '\u200b', '\ufeff', '\u{e0041}'];
const KEY = '12345678-1234-4123-8123-123456789abc';
const body = (doc) => Buffer.from(JSON.stringify(doc));

test('the rule tells a format character from a control character', () => {
  for (const ch of FORMAT) assert.ok(hasFormat(ch) && !hasControl(ch), ch.codePointAt(0).toString(16));
  assert.ok(hasControl('\u0007') && !hasFormat('\u0007'));
  assert.ok(hasControl('\u2028'));
  assert.ok(!hasControl('a\nb\tc', { keepNewline: true, keepTab: true }));
  assert.ok(hasControl('a\nb'));
});

test('cleaning server modules treat a format character as they treat a control character', () => {
  for (const ch of FORMAT) {
    assert.equal(cleanTitle(`a${ch}b`), cleanTitle('a\u0007b'));
    assert.equal(cleanLabel(`a${ch}b`), cleanLabel('a\u0007b'));
    assert.equal(cleanAnswer(`a${ch}b\nc\td`), 'a b\nc\td');
    assert.equal(cleanExtracted(`a${ch}b\r\nc\td`), 'ab\nc\td');
    assert.equal(draftText(`a${ch}b\nc`), draftText('a\u0007b\nc'));
    assert.throws(() => checkName(`a${ch}.txt`));
  }
  assert.equal(cleanExtracted('a\u2028b'), 'ab');
  assert.equal(cleanTitle('plain title'), 'plain title');
  assert.equal(cleanAnswer('line one\nline\ttwo'), 'line one\nline\ttwo');
  assert.equal(checkName('notes.txt').name, 'notes.txt');
});

test('refusing server modules refuse a format character and keep their line feeds and tabs', () => {
  for (const ch of FORMAT) {
    assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, note: `no${ch}` }), 'ticket.reject').ok, false);
    assert.equal(parseSendBody(body({ idempotency_key: KEY, text: `hi${ch}`, confirmed: true, agent: 'claude', conversation: 'c1' })).ok, false);
    assert.equal(automationFields.reason(`why${ch}`), false);
    assert.throws(() => parseSubmission({ v: PROTOCOL, session: 's1', query: `q${ch}` }), ApprovalRefused);
  }
  assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, note: 'line\nnext\tcol' }), 'ticket.reject').ok, true);
  assert.equal(automationFields.reason('a plain reason'), true);
  // pi-search keeps its stricter refusal: a private-use character and non-space whitespace.
  assert.throws(() => parseSubmission({ v: PROTOCOL, session: 's1', query: 'q\ue000' }), ApprovalRefused);
  assert.throws(() => parseSubmission({ v: PROTOCOL, session: 's1', query: 'a\u00a0b' }), ApprovalRefused);
});

test('the Console scripts refuse a format character in a title, a reject note and a Board reason', () => {
  for (const ch of FORMAT) {
    assert.equal(noteFacts(`no${ch}`).ready, false);
    assert.notEqual(reasonProblem(`why${ch}`), '');
    assert.notEqual(formFacts({ title: `Ti${ch}tle` }).problems.title, undefined);
    assert.equal(readDiagramPlan(JSON.stringify({ alternatives: [{ id: 'a', label: `L${ch}`,
      layout: { type: 'graph', width: 10, height: 10, nodes: [], edges: [] } }] })).ok, false);
  }
  assert.equal(noteFacts('a\u0007').problem, noteFacts('b\u0007').problem);
  assert.notEqual(noteFacts('a\u200b').problem, noteFacts('a\u0007').problem);
  assert.equal(noteFacts('fine\nnote\twith tab').ready, true);
  assert.equal(reasonProblem('a plain reason'), '');
  assert.equal(formFacts({ title: 'Title', description: 'a\nb' }).problems.title, undefined);
});

test('no listed server module or Console script defines its own hidden-character class', () => {
  const marker = /\\x00|\\0-|\\x1f|\\u0000|\\u001f|\\u007f|\\u009f|\\u200b|\\u202a|\\u2028|\\u2066|\\ufeff|\\u00ad|\\p\{C[cf]\}/i;
  const server = ['actions', 'audit', 'chat-send', 'chat-voice', 'pi-search', 'automation-rules']
    .map((name) => `console/server/${name}.js`);
  const planner = ['artifacts', 'context', 'context-route', 'diagrams', 'drafts', 'extract', 'interview', 'owner', 'transfer', 'waiting']
    .map((name) => `console/server/planner/${name}.js`);
  const web = ['ticket-review', 'ticket-board', 'ticket-create', 'workspace-review', 'planner-diagrams']
    .map((name) => `console/web/${name}.js`);
  for (const path of [...server, ...planner, ...web]) {
    const source = readFileSync(join(REPO_DIR, path), 'utf8');
    assert.doesNotMatch(source, marker, path);
    assert.match(source, /from '(\.\.\/){0,2}(web\/|\.\/)hidden-chars\.js'/, path);
  }
  // nogg-client's path and query checks are tested by behaviour in nogg-client.test.js.
  // The two named exceptions keep their own class: unit quoting and replay indentation.
  for (const path of ['console/server/service.js', 'console/server/planner/conversation.js']) {
    assert.match(readFileSync(join(REPO_DIR, path), 'utf8'), /\\x[01]f|\\x00|\\u00/i, path);
  }
});

test('the shared fixture: every hidden character is cleaned or refused by the server modules', () => {
  const fixture = JSON.parse(readFileSync(join(REPO_DIR, 'scripts/fixtures/hidden-chars/cases.json'), 'utf8'));
  for (const ch of fixture.hidden) {
    const name = ch.codePointAt(0).toString(16);
    assert.equal(cleanTitle(`a${ch}b`), 'a b', name);
    assert.equal(cleanLabel(`a${ch}b`), 'a b', name);
    assert.equal(cleanExtracted(`a${ch}b`), 'ab', name);
    assert.equal(automationFields.reason(`a${ch}b`), false, name);
    assert.throws(() => checkName(`a${ch}.txt`), undefined, name);
    assert.equal(parseActionBody(body({ ticket: 'SPEC-ab12', idempotency_key: KEY, note: `a${ch}b` }), 'ticket.reject').ok, false, name);
    assert.equal(parseSendBody(body({ idempotency_key: KEY, text: `a${ch}b`, confirmed: true, agent: 'claude', conversation: 'c1' })).ok, false, name);
    assert.throws(() => parseSubmission({ v: PROTOCOL, session: 's1', query: `a${ch}b` }), ApprovalRefused, name);
    assert.equal(draftText(`a${ch}b`), ch === '\n' ? 'a\nb' : 'a b', name);
  }
  // U+2065, unassigned in nogg's U+2060-U+2069 range, is refused on top of the rule.
  assert.equal(automationFields.reason('a\u2065b'), false);
  assert.throws(() => parseSubmission({ v: PROTOCOL, session: 's1', query: 'a\u2065b' }), ApprovalRefused);
  for (const ch of fixture.visible.filter((c) => c !== ' ' && c !== '\u00a0')) {
    assert.equal(cleanTitle(`a${ch}b`), `a${ch}b`);
    assert.equal(automationFields.reason(`a${ch}b`), true);
    assert.equal(parseSendBody(body({ idempotency_key: KEY, text: `a${ch}b`, confirmed: true, agent: 'claude', conversation: 'c1' })).ok, true);
    assert.doesNotThrow(() => parseSubmission({ v: PROTOCOL, session: 's1', query: `a${ch}b` }));
    assert.equal(draftText(`a${ch}b`), `a${ch}b`);
  }
});
