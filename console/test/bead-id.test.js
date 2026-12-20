import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BEAD_ID, BEAD_ID_SOURCE } from '../web/bead-id.js';
import { TICKET_ID } from '../server/action-body.js';
import { BEAD_ID as TICKET_BEAD_ID } from '../server/routes/ticket.js';
import { BEAD_ID as DIFF_BEAD_ID } from '../server/routes/diff.js';
import { TICKET_TARGET } from '../server/planner/transfer.js';
import { BEAD_ID as PAGE_DIFF_BEAD_ID } from '../web/diff-reader.js';

test('accepts valid ids', () => {
  for (const id of ['a', 'A1._-x', 'a'.repeat(64), 'SPEC-vsjbd']) assert.ok(BEAD_ID.test(id), id);
});

test('refuses everything else', () => {
  for (const id of ['', 'a'.repeat(65), '-x', '.x', '_x', 'a b', 'a/b', 'a:b', 'a\n', 'é', 'aé']) {
    assert.equal(BEAD_ID.test(id), false, JSON.stringify(id));
  }
});

test('source text and flags', () => {
  assert.equal(BEAD_ID_SOURCE, '[A-Za-z0-9][A-Za-z0-9._-]{0,63}');
  assert.equal(BEAD_ID.source, '^' + BEAD_ID_SOURCE + '$');
  assert.equal(BEAD_ID.flags, '');
});

test('named exports are the shared regex', () => {
  for (const r of [TICKET_ID, TICKET_BEAD_ID, DIFF_BEAD_ID, TICKET_TARGET]) assert.equal(r, BEAD_ID);
});

test('module imports nothing', () => {
  const text = readFileSync(new URL('../web/bead-id.js', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /\bimport\b|\brequire\(/);
});

test('the page shares the one rule and keeps no copy', () => {
  assert.equal(PAGE_DIFF_BEAD_ID, BEAD_ID);
  const pages = ['router.js', 'waiting-model.js', 'session-intervention.js', 'cockpit-model.js', 'diff-reader.js',
    'usage-model.js', 'ticket-results.js', 'workspace-review.js', 'ticket-review.js', 'ticket-sendback.js',
    'diff-comments.js', 'discoveries-model.js', 'ticket-create.js'];
  for (const page of pages) {
    const text = readFileSync(new URL(`../web/${page}`, import.meta.url), 'utf8');
    assert.match(text, /from '\.\/bead-id\.js'/, page);
    assert.doesNotMatch(text, /\{0,63\}/, page);
  }
});
