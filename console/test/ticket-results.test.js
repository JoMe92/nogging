// TASK-TKT-006, view side. Small and pure: the results model checks every link and image address
// it passes on, and the view renders the PR link with `rel="noopener noreferrer"`, the summary as
// a text node and the screenshots from this Console's evidence route only. A small fake document
// records what the view creates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_DIR } from './helpers/root.js';

class FakeNode {
  constructor(tag, text = null) {
    this.tag = tag;
    this.text = text;
    this.attrs = {};
    this.children = [];
  }

  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener() {}
  appendChild(child) { this.children.push(child); return child; }
  append(...nodes) { this.children.push(...nodes); }
  get firstChild() { return this.children[0] ?? null; }
}
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => new FakeNode('#text', text),
};

const { resultsSection } = await import('../web/views/ticket.js');
const { checksPanel, evidenceSrc, prLine, resultsPanel, safePrUrl, sizeLabel } = await import('../web/ticket-results.js');

const example = JSON.parse(readFileSync(join(REPO_DIR, 'schemas/console-api/v1/examples/ticket.json'), 'utf8')).data;
const SHA = 'a'.repeat(64);

function all(node, found = []) {
  found.push(node);
  for (const child of node?.children ?? []) all(child, found);
  return found;
}

test('the results panel follows the shared example', () => {
  const panel = resultsPanel(example);
  assert.equal(panel.available, true);
  const first = panel.rows[0];
  assert.deepEqual(first.pr, { number: 482, label: 'PR #482', url: 'https://github.com/example/project/pull/482', state: 'merged',
    ci: 'passing', ciLabel: 'CI passing' });
  assert.match(first.screenshots[0].src, /^\/api\/v1\/evidence\/SPEC-e001\/[0-9a-f]{64}$/);
  assert.equal(panel.rows[1].pr.url, null, 'gh did not answer: the number without a link');
  assert.equal(panel.rows[2].pr, null);
  assert.deepEqual(resultsPanel({ kind: 'task' }), { available: false, rows: [] });
});

test('only an https link to the PR on the allowed host and only this Console\'s evidence address are passed on', () => {
  for (const url of ['javascript:alert(1)', 'http://github.com/o/r/pull/1', 'https://user:pw@github.com/o/r/pull/1', 'data:text/html,x',
    'https://', null, 'https://evil.example/o/r/pull/1', 'https://github.com.evil.example/o/r/pull/1', 'https://github.com:444/o/r/pull/1',
    'https://github.com/o/r/pull/1?x=1', 'https://github.com/o/r/issues/1', 'https://github.com/login']) {
    assert.equal(safePrUrl(url, 'github.com', 1), null, String(url));
  }
  assert.equal(safePrUrl('https://github.com/o/r/pull/1', 'github.com', 1), 'https://github.com/o/r/pull/1');
  assert.equal(safePrUrl('https://github.com/o/r/pull/2', 'github.com', 1), null, 'another PR number');
  assert.equal(safePrUrl('https://git.corp.example/o/r/pull/1', 'git.corp.example', 1), 'https://git.corp.example/o/r/pull/1');
  assert.equal(safePrUrl('https://git.corp.example/o/r/pull/1', 'Not a host!', 1), null, 'a malformed host falls back to github.com');
  assert.equal(evidenceSrc('SPEC-a1', SHA), `/api/v1/evidence/SPEC-a1/${SHA}`);
  for (const [bead, sha] of [['../x', SHA], ['SPEC-a1', '../../etc/passwd'], ['SPEC-a1', SHA.toUpperCase()], ['-x', SHA]]) {
    assert.equal(evidenceSrc(bead, sha), null, `${bead} ${sha}`);
  }
  const panel = resultsPanel({ results: { beads: [{ bead_id: 'SPEC-a1', pr: { number: 3, url: 'javascript:x', state: 'odd', ci: 'weird' },
    screenshots: [{ sha256: SHA, type: 'image/svg+xml', size: 10 }, { sha256: 'zz', type: 'image/png', size: 1 }] }] } });
  assert.deepEqual(panel.rows[0].screenshots, [], 'an SVG or a malformed hash is never shown');
  assert.deepEqual(panel.rows[0].pr, prLine({ number: 3, url: null, state: null, ci: 'unknown' }));
  assert.equal(sizeLabel(48213), '47 KiB');
});

test('the view links the PR safely, shows the summary as text and the screenshots as images', () => {
  const markup = '<img src=x onerror="alert(1)"> **bold**';
  const ticket = { kind: 'ticket', results: { beads: [{ bead_id: 'SPEC-a1', summary: markup,
    pr: { number: 9, url: 'https://github.com/o/r/pull/9', state: 'open', ci: 'failing' },
    screenshots: [{ sha256: SHA, type: 'image/png', size: 2048 }] }] } };
  const nodes = all(resultsSection(ticket));
  const link = nodes.find((n) => n.tag === 'a' && n.attrs.class === 'result-pr');
  assert.equal(link.attrs.href, 'https://github.com/o/r/pull/9');
  assert.equal(link.attrs.rel, 'noopener noreferrer');
  const summary = nodes.find((n) => n.tag === 'pre');
  assert.deepEqual(summary.children.map((c) => [c.tag, c.text]), [['#text', markup]], 'markup stays one text node');
  const images = nodes.filter((n) => n.tag === 'img');
  assert.deepEqual(images.map((n) => n.attrs.src), [`/api/v1/evidence/SPEC-a1/${SHA}`]);
  assert.ok(nodes.some((n) => n.text === 'CI failing'));
  assert.equal(resultsSection({ kind: 'task' }), null, 'no section without a results answer');
});

test('the ticket shows proven, stale and missing with the reasons of the API', () => {
  const beads = example.results.beads;
  const rows = resultsPanel(example).rows;
  const stages = rows.map((row) => row.checks.stages.find((stage) => stage.stage === 'commit'));
  assert.deepEqual(stages.map((stage) => [stage.status, stage.tone]), [['proven', 'passing'], ['stale', 'pending'], ['missing', 'none']]);
  beads.forEach((bead, index) => {
    const commit = bead.checks.technical.stages.find((stage) => stage.stage === 'commit');
    assert.equal(stages[index].reason, commit.reason, 'the reason is the API\'s, unchanged');
  });
  assert.deepEqual(stages[1].files, ['console/web/board.js']);
  assert.equal(rows[0].checks.handoff.label, 'Hand-off complete');
  assert.equal(rows[1].checks.handoff.reason, 'branch feat/board-filter-labels has uncommitted changes');
  assert.match(rows[2].checks.decision, /no verdict yet/);

  const nodes = all(resultsSection(example));
  const reasons = nodes.filter((n) => n.attrs.class === 'result-check-reason').map((n) => n.children[0].text);
  assert.ok(reasons.includes(beads[1].checks.technical.stages[1].reason));
  assert.ok(nodes.some((n) => n.text === 'stale'), 'the status is shown as text');
  assert.ok(nodes.some((n) => n.text === 'Hand-off incomplete'));
});

test('a check view that is missing or odd never breaks the row', () => {
  assert.equal(checksPanel(null), null);
  assert.equal(checksPanel({ technical: 'x' }), null);
  const odd = checksPanel({ technical: { stages: [{ stage: 'commit', status: 'green', reason: '<b>x</b>' }, { stage: 'rm -rf' }] } });
  assert.deepEqual(odd.stages.map((stage) => [stage.stage, stage.status, stage.reason]), [['commit', 'unknown', '<b>x</b>']]);
  assert.equal(odd.handoff.label, 'Hand-off incomplete');
  assert.equal(resultsPanel({ results: { beads: [{ bead_id: 'SPEC-a1' }] } }).rows[0].checks, null, 'an older nogg without checks');
});
