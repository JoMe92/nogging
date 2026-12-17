// TASK-AIN-004 (small, pure): the Console's one hidden-character rule and the five scripts that
// use it remove or refuse the same characters as scripts/lib/hidden_chars.py.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanHidden, hasHidden } from '../web/hidden-chars.js';
import { safeChatText } from '../web/chat.js';
import { checkGuidance } from '../web/session-intervention.js';
import { plainText } from '../web/ticket-format.js';
import { checkDraft } from '../web/worker-answer.js';
import { cleanPrefill } from '../web/new-idea.js';
import { oneLine, stripInvisible } from '../web/diff-reader.js';
import { commentRef, setComment } from '../web/diff-comments.js';
import { REPO_DIR } from './helpers/root.js';

// The characters the old private sets missed, then a sample of the ones they held.
const NEW = '\u00ad\u180e\u2060\ufeff\ufff9\u{e0041}';
const HIDDEN = `${NEW}\u0000\u0007\u001b\u007f\u0085\u009f\u061c\u200b\u200d\u202e\u2066\u2028\u2029`;

const FIXTURE = JSON.parse(readFileSync(join(REPO_DIR, 'scripts/fixtures/hidden-chars/cases.json'), 'utf8'));
const OPTION = { keep_newline: 'keepNewline', keep_tab: 'keepTab', replace: 'replace', separator: 'separator' };

test('the shared fixture: the Console rule agrees with scripts/lib/hidden_chars.py', () => {
  for (const ch of FIXTURE.hidden) assert.ok(hasHidden(ch), ch.codePointAt(0).toString(16));
  for (const ch of FIXTURE.visible) assert.ok(!hasHidden(ch), ch.codePointAt(0).toString(16));
  for (const { input, options, output } of FIXTURE.cases) {
    const mapped = Object.fromEntries(Object.entries(options).map(([key, value]) => [OPTION[key], value]));
    assert.equal(cleanHidden(input, mapped), output, JSON.stringify(input));
  }
});

test('the rule removes every Cc, Cf, Zl and Zp character and keeps a line feed or tab only when asked', () => {
  assert.equal(cleanHidden(`a${HIDDEN}\n\tb`), 'ab');
  assert.equal(cleanHidden('a\nb\tc', { keepNewline: true }), 'a\nbc');
  assert.equal(cleanHidden('a\nb\tc', { keepTab: true }), 'ab\tc');
  assert.equal(cleanHidden(`a${NEW}\nb\tc`, { keepNewline: true, keepTab: true }), 'a\nb\tc');
  assert.equal(cleanHidden('a\u200bb', { replace: ' ' }), 'a b');
  assert.equal(cleanHidden('Grüße — 日本語'), 'Grüße — 日本語');
  for (const ch of HIDDEN) assert.ok(hasHidden(`x${ch}y`), ch.codePointAt(0).toString(16));
  assert.ok(!hasHidden('a\nb\t', { keepNewline: true, keepTab: true }));
  assert.ok(hasHidden('a\nb', { keepTab: true }));
});

test('the five Console scripts remove or refuse the newly covered characters', () => {
  assert.equal(safeChatText(`a${NEW}\r\nb\tc`), 'a\nb\tc');
  assert.equal(plainText(`a${NEW}\r\nb\tc`), 'a\nb\tc');
  assert.equal(cleanPrefill(`one${NEW}\r\ntwo\nthree`), 'one\ntwo\nthree', 'a prefill keeps its line feeds');
  const active = { active: true, reason: null };
  for (const ch of NEW) {
    assert.equal(checkGuidance(active, `stop${ch}`).ok, false);
    assert.equal(checkDraft({ options: [] }, { kind: 'free', text: `yes${ch}` }).ok, false);
  }
  assert.equal(checkDraft({ options: [] }, { kind: 'free', text: 'a\nb' }).ok, true);
});

test('the diff reader and stored comment paths use the rule; a path stays one line', () => {
  assert.equal(stripInvisible(`a${NEW}\nb\tc`), 'a\nb\tc');
  assert.equal(oneLine(`a${NEW}\nb\tc\u2028d`), 'a?b?c?d');
  const [stored] = setComment([], { path: `sr${NEW}c/a\nb.js`, line: 3, text: 'look' });
  assert.equal(stored.path, 'src/a?b.js');
  assert.equal(commentRef({ path: `x${NEW}.js`, line: 1 }), 'x.js:1');
});

test('no Console script defines its own hidden-character class', () => {
  const marker = /\\u0000|\\u001f|\\u007f|\\u009f|\\u200b|\\u202a|\\u2066|\\ufeff|\\u00ad|\\p\{C[cf]\}/i;
  for (const name of ['chat.js', 'chat-rows.js', 'session-intervention.js', 'ticket-format.js', 'worker-answer.js', 'new-idea.js', 'diff-reader.js', 'diff-comments.js']) {
    const source = readFileSync(join(REPO_DIR, 'console/web', name), 'utf8');
    assert.doesNotMatch(source, marker, name);
    if (name !== 'diff-comments.js' && name !== 'chat.js') assert.match(source, /from '\.\/hidden-chars\.js'/, name);
  }
});
