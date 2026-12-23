#!/usr/bin/env bash
# Small, in-process: the CLAUDE.md merge and removal of lean-instruction-set TASK-LIS-006 on
# the edge cases of the PR #1404 review. A symlinked, non-UTF-8, unreadable or directory
# CLAUDE.md is left alone with a warning; markers that do not pair up are left alone; several
# blocks become one; CRLF stays CRLF; removal keeps the user's own blank lines.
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
const remove = require(path.join(root, 'bin/lib/remove'));
const { ChangeLog } = require(path.join(root, 'bin/lib/fsops'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nogg-claude-md-'));
const B = '<!-- nogging:begin -->';
const E = '<!-- nogging:end -->';
const OLD = `${B}\n## Nogging\n\nOld instructions.\n${E}\n`;
let n = 0;
function repo(files = {}) {
  const targetRoot = path.join(work, String(++n));
  fs.mkdirSync(path.join(targetRoot, '.claude'), { recursive: true });
  for (const [rel, body] of Object.entries(files)) fs.writeFileSync(path.join(targetRoot, rel), body);
  return { targetRoot, pkgRoot: root, dryRun: false, log: new ChangeLog(), warnings: [], notes: [], units: [] };
}
const at = (ctx, rel) => path.join(ctx.targetRoot, rel);
const bytes = (file) => fs.readFileSync(file);
const text = (ctx, rel) => fs.readFileSync(at(ctx, rel), 'utf8');
const warned = (ctx, rel, what) => assert.ok(ctx.warnings.some((w) => w.startsWith(rel) && w.includes(what)),
  `no warning naming ${rel} and "${what}": ${JSON.stringify(ctx.warnings)}`);
let ok = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); ok++; console.log(`ok   - ${name}`); } catch (e) {
    failed++; console.log(`FAIL - ${name}: ${String(e.message).split('\n')[0]}`);
  }
}
try {
  // (1) A symlinked CLAUDE.md: neither the link nor its target is written, on merge or remove.
  test('a symlinked CLAUDE.md is not written through, its target outside the repo unchanged', () => {
    const outside = path.join(work, 'outside.md');
    fs.writeFileSync(outside, `# Shared\n\n${OLD}`);
    const ctx = repo();
    fs.symlinkSync(outside, at(ctx, 'CLAUDE.md'));
    const before = bytes(outside);
    merge.mergeClaudeInstructions(ctx);
    assert.ok(fs.lstatSync(at(ctx, 'CLAUDE.md')).isSymbolicLink());
    assert.deepStrictEqual(bytes(outside), before);
    warned(ctx, 'CLAUDE.md', 'symbolic link');
    const rctx = { ...ctx, warnings: [] };
    remove.removeMarkerBlock(rctx, 'CLAUDE.md', { deleteEmptied: true });
    assert.ok(fs.lstatSync(at(ctx, 'CLAUDE.md')).isSymbolicLink());
    assert.deepStrictEqual(bytes(outside), before);
    warned(rctx, 'CLAUDE.md', 'symbolic link');
  });
  test('a CLAUDE.md linked to the repository\'s AGENTS.md is left alone without a warning', () => {
    const ctx = repo({ 'AGENTS.md': '# Agents\n' });
    fs.symlinkSync('AGENTS.md', at(ctx, 'CLAUDE.md'));
    merge.mergeClaudeInstructions(ctx);
    remove.removeMarkerBlock(ctx, 'CLAUDE.md', { deleteEmptied: true });
    assert.strictEqual(text(ctx, 'AGENTS.md'), '# Agents\n');
    assert.ok(fs.lstatSync(at(ctx, 'CLAUDE.md')).isSymbolicLink());
    assert.deepStrictEqual(ctx.warnings, []);
  });
  test('a CLAUDE.md under a symlinked .claude pointing out of the repo is not written', () => {
    const elsewhere = path.join(work, 'elsewhere');
    fs.mkdirSync(elsewhere);
    fs.writeFileSync(path.join(elsewhere, 'CLAUDE.md'), '# Elsewhere\n');
    const ctx = repo();
    fs.rmdirSync(at(ctx, '.claude'));
    fs.symlinkSync(elsewhere, at(ctx, '.claude'));
    merge.mergeClaudeInstructions(ctx);
    assert.strictEqual(fs.readFileSync(path.join(elsewhere, 'CLAUDE.md'), 'utf8'), '# Elsewhere\n');
    warned(ctx, '.claude/CLAUDE.md', 'outside the repository');
  });

  // (2) A CLAUDE.md that is not UTF-8 is left byte for byte.
  test('a non-UTF-8 CLAUDE.md is left unchanged and named', () => {
    const raw = Buffer.concat([Buffer.from('# Caf'), Buffer.from([0xe9]), Buffer.from(`\n\n${OLD}`)]);
    const ctx = repo({ 'CLAUDE.md': raw });
    merge.mergeClaudeInstructions(ctx);
    assert.deepStrictEqual(bytes(at(ctx, 'CLAUDE.md')), raw);
    warned(ctx, 'CLAUDE.md', 'not UTF-8');
    remove.removeMarkerBlock(ctx, 'CLAUDE.md', { deleteEmptied: true });
    assert.deepStrictEqual(bytes(at(ctx, 'CLAUDE.md')), raw);
  });

  // (3) A directory of that name, or an unreadable file, is a warning and the run goes on.
  test('a directory named CLAUDE.md is a warning, not an abort', () => {
    const ctx = repo();
    fs.mkdirSync(at(ctx, 'CLAUDE.md'));
    fs.writeFileSync(at(ctx, '.claude/CLAUDE.md'), '# Mine\n');
    merge.mergeClaudeInstructions(ctx);
    warned(ctx, 'CLAUDE.md', 'not a regular file');
    assert.ok(text(ctx, '.claude/CLAUDE.md').includes('@../AGENTS.md'), 'the next file is still merged');
    remove.removeMarkerBlock(ctx, 'CLAUDE.md', { deleteEmptied: true });
    assert.ok(fs.statSync(at(ctx, 'CLAUDE.md')).isDirectory());
    merge.dropBdClaudeMd(ctx, false);
    assert.ok(fs.statSync(at(ctx, 'CLAUDE.md')).isDirectory());
  });
  if (process.getuid && process.getuid() !== 0) {
    test('an unreadable CLAUDE.md is a warning, not an abort', () => {
      const ctx = repo({ 'CLAUDE.md': `# Mine\n\n${OLD}` });
      fs.chmodSync(at(ctx, 'CLAUDE.md'), 0o000);
      try {
        merge.mergeClaudeInstructions(ctx);
        warned(ctx, 'CLAUDE.md', 'cannot be read');
        remove.removeMarkerBlock(ctx, 'CLAUDE.md', { deleteEmptied: true });
      } finally { fs.chmodSync(at(ctx, 'CLAUDE.md'), 0o644); }
      assert.strictEqual(text(ctx, 'CLAUDE.md'), `# Mine\n\n${OLD}`);
    });
  }

  // (4) remove keeps the user's own blank lines; only the junction of the block is tidied.
  test('remove keeps the blank lines the user wrote', () => {
    const own = '# Mine\n\n\n\nFirst.\n\n\nSecond.\n';
    const ctx = repo({ 'CLAUDE.md': `${own}\n${B}\n@AGENTS.md\n${E}\n`, 'AGENTS.md': `${own}\n${OLD}` });
    remove.removeMarkerBlock(ctx, 'CLAUDE.md', { deleteEmptied: true });
    remove.removeMarkerBlock(ctx, 'AGENTS.md');
    assert.strictEqual(text(ctx, 'CLAUDE.md'), own);
    assert.strictEqual(text(ctx, 'AGENTS.md'), own);
  });
  test('remove of a block in the middle leaves one blank line there and the rest as it was', () => {
    const ctx = repo({ 'CLAUDE.md': `# Mine\n\n\n\nTop.\n\n${OLD}\nBottom.\n\n\nEnd.\n` });
    remove.removeMarkerBlock(ctx, 'CLAUDE.md', { deleteEmptied: true });
    assert.strictEqual(text(ctx, 'CLAUDE.md'), '# Mine\n\n\n\nTop.\n\nBottom.\n\n\nEnd.\n');
  });

  // Markers: several blocks become one, markers that do not pair up are left alone.
  test('two Nogging blocks become one import block in place of the first', () => {
    const ctx = repo({ 'CLAUDE.md': `# Mine\n\n${OLD}\nMiddle.\n\n${OLD}\nEnd.\n` });
    merge.mergeClaudeInstructions(ctx);
    assert.strictEqual(text(ctx, 'CLAUDE.md'), `# Mine\n\n${B}\n@AGENTS.md\n${E}\n\nMiddle.\n\nEnd.\n`);
  });
  test('two Nogging-only blocks leave an empty file, which is deleted', () => {
    const ctx = repo({ 'CLAUDE.md': `${OLD}\n${OLD}` });
    merge.mergeClaudeInstructions(ctx);
    assert.ok(!fs.existsSync(at(ctx, 'CLAUDE.md')));
  });
  for (const [name, body] of [
    ['reversed', `# Mine\n${E}\nx\n${B}\n`],
    ['nested', `# Mine\n${B}\n${B}\nx\n${E}\n${E}\n`],
    ['an unclosed begin', `# Mine\n${B}\nx\n`],
    ['a stray end', `# Mine\n${OLD}${E}\n`],
  ]) {
    test(`markers that do not pair up (${name}) are left alone on merge and remove`, () => {
      const ctx = repo({ 'CLAUDE.md': body });
      merge.mergeClaudeInstructions(ctx);
      assert.strictEqual(text(ctx, 'CLAUDE.md'), body);
      warned(ctx, 'CLAUDE.md', 'do not pair up');
      remove.removeMarkerBlock(ctx, 'CLAUDE.md', { deleteEmptied: true });
      assert.strictEqual(text(ctx, 'CLAUDE.md'), body);
    });
  }

  // CRLF: the block follows the file's line breaks, a rerun is a no-op, remove restores it.
  test('a CRLF CLAUDE.md gets a CRLF block, stays put on rerun and is restored by remove', () => {
    const own = '# Mine\r\n\r\nLine.\r\n';
    const ctx = repo({ 'CLAUDE.md': own });
    merge.mergeClaudeInstructions(ctx);
    const once = text(ctx, 'CLAUDE.md');
    assert.strictEqual(once, `${own}\r\n${B}\r\n@AGENTS.md\r\n${E}\r\n`);
    merge.mergeClaudeInstructions(ctx);
    assert.strictEqual(text(ctx, 'CLAUDE.md'), once);
    remove.removeMarkerBlock(ctx, 'CLAUDE.md', { deleteEmptied: true });
    assert.strictEqual(text(ctx, 'CLAUDE.md'), own);
  });
  test('an old CRLF block is replaced without a stray carriage return', () => {
    const ctx = repo({ 'CLAUDE.md': `# Mine\r\n\r\n${OLD.replace(/\n/g, '\r\n')}After.\r\n` });
    merge.mergeClaudeInstructions(ctx);
    assert.strictEqual(text(ctx, 'CLAUDE.md'), `# Mine\r\n\r\n${B}\r\n@AGENTS.md\r\n${E}\r\nAfter.\r\n`);
  });
  if (failed) { console.log(`${failed} CLAUDE.md merge checks failed`); process.exitCode = 1; }
  else console.log(`all ${ok} CLAUDE.md merge checks passed`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
NODE
