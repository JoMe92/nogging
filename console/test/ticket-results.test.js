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
  assert.match(rows[2].checks.decision, /no acceptance report for change/);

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

// TASK-CAX-005: the changes reader at #/ticket/<id>/changes/<bead>.
const { changesHref, diffModel, lineClass, shortCommit } = await import('../web/diff-reader.js');
const { changesNodes } = await import('../web/views/changes.js');
const diffExample = JSON.parse(readFileSync(join(REPO_DIR, 'schemas/console-api/v1/examples/diff.json'), 'utf8')).data;

test('each result row links to its changes', () => {
  const nodes = all(resultsSection(example));
  const links = nodes.filter((n) => n.tag === 'a' && 'data-changes-link' in n.attrs);
  assert.deepEqual(links.map((n) => n.attrs.href), example.results.beads.map((bead) => `#/ticket/SPEC-ab12/changes/${bead.bead_id}`));
  assert.equal(links[0].children[0].text, 'Änderungen ansehen');
  assert.equal(changesHref('SPEC-a1', '../x'), null);
  assert.equal(changesHref('a/b', 'SPEC-a1'), null);
});

test('the diff model classes each line, keeps markup as text and gives binary and hidden files no text', () => {
  const model = diffModel(diffExample);
  assert.equal(model.source, 'Branch feat/board-filters gegen develop, Stand 89abcde');
  const [code, secret, binary] = model.files;
  assert.equal(code.counts, '+2 −1');
  assert.equal(code.statusLabel, 'geändert');
  assert.deepEqual(code.lines.map((line) => line.cls), ['meta', 'meta', 'meta', 'hunk', 'ctx', 'del', 'add', 'add']);
  assert.deepEqual(Object.keys(code.lines[0]).sort(), ['cls', 'text']);
  assert.deepEqual([secret.lines, secret.counts, secret.note], [[], '+1 −0', 'Inhalt verborgen (sensibler Pfad)']);
  assert.deepEqual([binary.lines, binary.counts, binary.note], [[], 'binär', 'Binärdatei, Inhalt nicht gezeigt']);
  const hostile = diffModel({ bead: 'SPEC-x', source: { kind: 'commits', head: 'f'.repeat(40) },
    files: [{ path: 'a.html', status: 'added', added: 1, removed: 0, text: '+<img src=x onerror=alert(1)>\n', binary: false, hidden: true }] });
  assert.equal(hostile.source, 'Commits mit [SPEC-x] auf develop, Stand fffffff');
  assert.deepEqual(hostile.files[0].lines, [], 'a hidden file carries no text even when the answer has some');
  const shown = ({ bead: 'SPEC-x', files: [{ path: 'a.html', status: 'added', added: 1, removed: 0, text: '+<img src=x onerror=alert(1)>\n' }] });
  const nodes = changesNodes(shown, 'SPEC-t1').flatMap((node) => all(node));
  assert.ok(!nodes.some((n) => n.tag === 'img'));
  const line = nodes.find((n) => n.attrs?.class === 'diff-line diff-add');
  assert.equal(line.children[0].tag, '#text');
  assert.equal(line.children[0].text, '+<img src=x onerror=alert(1)>');
  assert.equal(lineClass('+++ b/x'), 'meta');
  assert.equal(lineClass('--- a/x'), 'meta');
  assert.equal(shortCommit('nope'), null);
});

test('the phone page lists the files and scrolls a diff inside its box at 360 × 800', () => {
  const nodes = changesNodes(diffExample, 'SPEC-ab12').flatMap((node) => all(node));
  const entries = nodes.filter((n) => n.attrs?.class === 'diff-file-link');
  assert.deepEqual(entries.map((n) => n.children[0].text), ['console/web/board.js', '.env.local', 'docs/logo.png']);
  assert.deepEqual(entries.map((n) => n.attrs['data-diff-target']), ['diff-file-0', 'diff-file-1', 'diff-file-2']);
  assert.ok(nodes.some((n) => n.text === '+2 −1'));
  const boxes = nodes.filter((n) => n.tag === 'pre');
  assert.equal(boxes.length, 1, 'only the shown file has a diff box');
  assert.equal(boxes[0].attrs.class, 'diff-box');
  assert.ok(nodes.some((n) => n.attrs?.['data-diff-head'] === '89abcde'), 'the page names the head commit');
  const css = readFileSync(join(REPO_DIR, 'console/web/views/changes.css'), 'utf8');
  const box = /\.diff-box\s*\{([^}]*)\}/.exec(css)[1];
  assert.match(box, /overflow:\s*auto/, 'the diff scrolls inside its box');
  assert.match(box, /max-height:/);
  assert.match(box, /max-width:\s*100%/);
  assert.match(box, /min-width:\s*0/);
  assert.match(box, /white-space:\s*pre;/);
  assert.match(css, /\.diff-reader\s*\{[^}]*overflow-wrap:\s*anywhere/, 'paths wrap');
  assert.ok(!/(?:^|[^-])(?:min-)?width:\s*(?:[4-9]\d{2}|\d{4,})px/.test(css), 'no width wider than a 360 px phone');
  const html = readFileSync(join(REPO_DIR, 'console/web/index.html'), 'utf8');
  assert.match(html, /href="\/views\/changes\.css"/);
});

test('the diff route checks the Bead id before any process and maps the error codes', async () => {
  const { default: diffRoute } = await import('../server/routes/diff.js');
  const calls = [];
  const nogg = { call: async (verb, args) => {
    calls.push([verb, ...args]);
    if (args[0] === 'SPEC-none') throw Object.assign(new Error('x'), { code: 'no_work' });
    if (args[0] === 'SPEC-boom') throw Object.assign(new Error('x'), { code: 'git_failed' });
    return { bead: args[0], files: [] };
  } };
  const answers = [];
  const run = async (path) => {
    const params = diffRoute.match(path);
    await diffRoute.handle({ params, deps: { nogg }, req: { method: 'GET' }, sendJson: (status, body) => answers.push({ status, body }) });
    return answers.at(-1);
  };
  const ok = await run('/api/v1/diffs/SPEC-ab12');
  assert.equal(ok.status, 200);
  assert.ok(ok.body.fetched_at);
  for (const bad of ['/api/v1/diffs/..%2Fx', '/api/v1/diffs/%E0', '/api/v1/diffs/-x', '/api/v1/diffs/a%2Fb']) {
    const answer = await run(bad);
    assert.deepEqual([answer.status, answer.body.error.code], [404, 'invalid_bead'], bad);
  }
  assert.deepEqual([(await run('/api/v1/diffs/SPEC-none')).body.error.code, answers.at(-1).status], ['no_work', 404]);
  assert.deepEqual([(await run('/api/v1/diffs/SPEC-boom')).body.error.code, answers.at(-1).status], ['source_error', 502]);
  assert.deepEqual(calls, [['diff', 'SPEC-ab12'], ['diff', 'SPEC-none'], ['diff', 'SPEC-boom']]);
  assert.equal(diffRoute.match('/api/v1/diffs/a/b'), null);
  assert.equal(diffRoute.auth, true);
  assert.deepEqual(diffRoute.methods, ['GET', 'HEAD']);
});

test('the diff model strips invisible format characters from file names and lines', () => {
  const hidden = '\u2060\u2061\u2062\u2063\u2064\ufeff\u180e\u00ad\ufff9\ufffa\ufffb';
  const model = diffModel({ bead: 'SPEC-x', files: [{ path: `a${hidden}.js`, status: 'modified', added: 1, removed: 0, text: `+x${hidden}y\n` }] });
  assert.equal(model.files[0].path, 'a.js');
  assert.equal(model.files[0].lines[0].text, '+xy');
});
