#!/usr/bin/env bash
# Small, in-process: the AGENTS.md merge of init and update (lean-instruction-set TASK-LIS-002)
# gets the read guard the CLAUDE.md merge got in PR #1404. A symlinked, non-UTF-8, unreadable or
# directory AGENTS.md is left alone with a warning; markers that do not pair up are left alone;
# several blocks become one; CRLF stays CRLF; an old lean block is replaced, text outside kept.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
node - "$root" <<'NODE'
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = process.argv[2];
const merge = require(path.join(root, 'bin/lib/merge'));
const { ChangeLog } = require(path.join(root, 'bin/lib/fsops'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nogg-agents-md-'));
const B = '<!-- nogging:begin -->';
const E = '<!-- nogging:end -->';
const BODY = '## Nogging\n\nNew rules.\n';
const NEW = `${B}\n## Nogging\n\nNew rules.\n${E}\n`;
const LEAN = `${B}\n<!-- nogging:instructions lean -->\n## Nogging\n\nLean rules.\n${E}\n`;
let n = 0;
function repo(files = {}) {
  const targetRoot = path.join(work, String(++n));
  fs.mkdirSync(targetRoot, { recursive: true });
  for (const [rel, body] of Object.entries(files)) fs.writeFileSync(path.join(targetRoot, rel), body);
  return { targetRoot, pkgRoot: root, dryRun: false, log: new ChangeLog(), warnings: [], notes: [] };
}
const at = (ctx, rel) => path.join(ctx.targetRoot, rel);
const text = (ctx) => fs.readFileSync(at(ctx, 'AGENTS.md'), 'utf8');
const run = (ctx) => merge.mergeAgentsBlock(ctx, BODY);
const warned = (ctx, what) => assert.ok(ctx.warnings.some((w) => w.startsWith('AGENTS.md') && w.includes(what)),
  `no warning naming AGENTS.md and "${what}": ${JSON.stringify(ctx.warnings)}`);
let ok = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); ok++; console.log(`ok   - ${name}`); } catch (e) {
    failed++; console.log(`FAIL - ${name}: ${String(e.message).split('\n')[0]}`);
  }
}
try {
  test('an absent AGENTS.md is created with the block', () => {
    const ctx = repo();
    run(ctx);
    assert.strictEqual(text(ctx), NEW);
  });
  test('an AGENTS.md without markers keeps its text and gets the block appended', () => {
    const ctx = repo({ 'AGENTS.md': '# Mine\n\nOwn.' });
    run(ctx);
    assert.strictEqual(text(ctx), `# Mine\n\nOwn.\n\n${NEW}`);
    run(ctx);
    assert.strictEqual(text(ctx), `# Mine\n\nOwn.\n\n${NEW}`, 'a rerun changes nothing');
  });
  test('An old lean block is replaced and the text outside the markers is unchanged', () => {
    const ctx = repo({ 'AGENTS.md': `# Mine\n\nTop.\n\n${LEAN}\nBottom.\n` });
    run(ctx);
    assert.strictEqual(text(ctx), `# Mine\n\nTop.\n\n${NEW}\nBottom.\n`);
    assert.ok(!text(ctx).includes('nogging:instructions lean'));
  });

  // The read guard of PR #1404, for AGENTS.md.
  test('a symlinked AGENTS.md is not written through, its target outside the repo unchanged', () => {
    const outside = path.join(work, 'outside.md');
    fs.writeFileSync(outside, `# Shared\n\n${LEAN}`);
    const ctx = repo();
    fs.symlinkSync(outside, at(ctx, 'AGENTS.md'));
    run(ctx);
    assert.ok(fs.lstatSync(at(ctx, 'AGENTS.md')).isSymbolicLink());
    assert.strictEqual(fs.readFileSync(outside, 'utf8'), `# Shared\n\n${LEAN}`);
    warned(ctx, 'symbolic link');
  });
  test('an AGENTS.md linked to a file inside the repo is not written through either', () => {
    const ctx = repo({ 'RULES.md': '# Rules\n' });
    fs.symlinkSync('RULES.md', at(ctx, 'AGENTS.md'));
    run(ctx);
    assert.strictEqual(fs.readFileSync(at(ctx, 'RULES.md'), 'utf8'), '# Rules\n');
    warned(ctx, 'symbolic link');
  });
  test('a non-UTF-8 AGENTS.md is left byte for byte and named', () => {
    const raw = Buffer.concat([Buffer.from('# Caf'), Buffer.from([0xe9]), Buffer.from(`\n\n${LEAN}`)]);
    const ctx = repo({ 'AGENTS.md': raw });
    run(ctx);
    assert.deepStrictEqual(fs.readFileSync(at(ctx, 'AGENTS.md')), raw);
    warned(ctx, 'not UTF-8');
  });
  test('a directory named AGENTS.md is a warning, not an abort', () => {
    const ctx = repo();
    fs.mkdirSync(at(ctx, 'AGENTS.md'));
    run(ctx);
    assert.ok(fs.statSync(at(ctx, 'AGENTS.md')).isDirectory());
    warned(ctx, 'not a regular file');
  });
  if (process.getuid && process.getuid() !== 0) {
    test('an unreadable AGENTS.md is a warning, not an abort', () => {
      const ctx = repo({ 'AGENTS.md': `# Mine\n\n${LEAN}` });
      fs.chmodSync(at(ctx, 'AGENTS.md'), 0o000);
      try {
        run(ctx);
        warned(ctx, 'cannot be read');
      } finally { fs.chmodSync(at(ctx, 'AGENTS.md'), 0o644); }
      assert.strictEqual(text(ctx), `# Mine\n\n${LEAN}`);
    });
  }

  // Markers: duplicate blocks become one, markers that do not pair up are left alone.
  test('two Nogging blocks become one block in place of the first', () => {
    const ctx = repo({ 'AGENTS.md': `# Mine\n\n${LEAN}\nMiddle.\n\n${LEAN}\nEnd.\n` });
    run(ctx);
    assert.strictEqual(text(ctx), `# Mine\n\n${NEW}\nMiddle.\n\nEnd.\n`);
  });
  for (const [name, body] of [
    ['reversed', `# Mine\n${E}\nx\n${B}\n`],
    ['nested', `# Mine\n${B}\n${B}\nx\n${E}\n${E}\n`],
    ['an unclosed begin', `# Mine\n${B}\nx\n`],
    ['a stray end', `# Mine\n${LEAN}${E}\n`],
  ]) {
    test(`markers that do not pair up (${name}) are left alone`, () => {
      const ctx = repo({ 'AGENTS.md': body });
      run(ctx);
      assert.strictEqual(text(ctx), body);
      warned(ctx, 'do not pair up');
    });
  }

  // CRLF: the block follows the file's line breaks, and a rerun is a no-op.
  test('a CRLF AGENTS.md gets a CRLF block and stays put on rerun', () => {
    const own = '# Mine\r\n\r\nLine.\r\n';
    const ctx = repo({ 'AGENTS.md': own });
    run(ctx);
    const once = text(ctx);
    assert.strictEqual(once, `${own}\r\n${NEW.replace(/\n/g, '\r\n')}`);
    run(ctx);
    assert.strictEqual(text(ctx), once);
  });
  test('an old CRLF block is replaced without a stray carriage return', () => {
    const ctx = repo({ 'AGENTS.md': `# Mine\r\n\r\n${LEAN.replace(/\n/g, '\r\n')}After.\r\n` });
    run(ctx);
    assert.strictEqual(text(ctx), `# Mine\r\n\r\n${NEW.replace(/\n/g, '\r\n')}After.\r\n`);
  });
  if (failed) { console.log(`${failed} AGENTS.md merge checks failed`); process.exitCode = 1; }
  else console.log(`all ${ok} AGENTS.md merge checks passed`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
NODE
