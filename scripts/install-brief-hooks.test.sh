#!/usr/bin/env bash
# The installer wires the Bead brief hooks (SPEC-f8nu): small, in process. `init` and
# `update` merge the `SessionStart` entries that run `nogg bead context --hook claude`
# and `--hook codex` (agent-work-context TASK-AWC-003) into a target's
# `.claude/settings.json` and `.codex/hooks.json` exactly once, next to the entries
# `bd` and the operator wrote, and `remove` takes only them away again. The shipped
# entries are this repository's own, which scripts/bead-context-hooks.test.sh runs.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
if ! command -v node >/dev/null 2>&1; then
  echo 'ok   - skipped (node not installed)'
  exit 0
fi

node - "$root" <<'NODE'
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = process.argv[2];
const install = require(path.join(root, 'bin/lib/install'));
const merge = require(path.join(root, 'bin/lib/merge'));
const { removeInstallation } = require(path.join(root, 'bin/lib/remove'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nogging-brief-hooks-'));
let count = 0;
let fails = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`ok   - ${name}`);
  } catch (err) {
    fails++;
    console.log(`FAIL - ${name}: ${err.message}`);
  }
}

const CLAUDE = '.claude/settings.json';
const CODEX = '.codex/hooks.json';
const CODEX_BRIEF = merge.CODEX_HOOKS.SessionStart[0].entry;
const BD_PRIME = { matcher: '', hooks: [{ type: 'command', command: 'bd prime --hook-json' }] };
const BD_CODEX = {
  hooks: {
    SessionStart: [{ matcher: 'startup|resume|clear', hooks: [{ type: 'command', command: 'bd codex-hook SessionStart' }] }],
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'bd codex-hook UserPromptSubmit' }] }],
  },
};

function repo(files = {}) {
  const dir = path.join(work, String(++count));
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  for (const [rel, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n');
  }
  return dir;
}

const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const json = (dir, rel) => JSON.parse(read(dir, rel));
const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));

function merged(dir, opts = {}) {
  const ctx = install.makeContext({ targetRoot: dir, ...opts });
  merge.mergeClaudeSettings(ctx);
  merge.mergeCodex(ctx);
  return ctx;
}

// How many hooks of `event` in `data` run the brief hook of `runtime`.
function briefHooks(data, event, runtime) {
  return ((data.hooks && data.hooks[event]) || [])
    .flatMap((entry) => entry.hooks || [])
    .filter((hook) => merge.namesBriefHook(hook.command || '', runtime)).length;
}

function ownEntry(rel, runtime) {
  const own = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')).hooks.SessionStart;
  return own.find((entry) => entry.hooks.some((hook) => merge.namesBriefHook(hook.command, runtime)));
}

try {
  check('The shipped entries are this repository\'s own brief hooks', () => {
    assert.deepStrictEqual(merge.CLAUDE_BRIEF_ENTRY, ownEntry(CLAUDE, 'claude'));
    assert.deepStrictEqual(CODEX_BRIEF, ownEntry(CODEX, 'codex'));
  });

  check('A fresh repository gets the guard and both brief hooks', () => {
    const dir = repo();
    merged(dir);
    const claude = json(dir, CLAUDE);
    assert.deepStrictEqual(claude.hooks.SessionStart, [merge.CLAUDE_BRIEF_ENTRY]);
    assert.deepStrictEqual(claude.hooks.PreToolUse, [merge.GUARD_ENTRY]);
    assert.deepStrictEqual(json(dir, CODEX), { hooks: { SessionStart: [CODEX_BRIEF] } });
  });

  check('The bd-written entries stay, in order, and the brief hooks are appended once', () => {
    const dir = repo({ [CLAUDE]: { model: 'sonnet', hooks: { SessionStart: [BD_PRIME] } }, [CODEX]: BD_CODEX });
    merged(dir);
    const claude = json(dir, CLAUDE);
    assert.strictEqual(claude.model, 'sonnet');
    assert.deepStrictEqual(claude.hooks.SessionStart, [BD_PRIME, merge.CLAUDE_BRIEF_ENTRY]);
    const codex = json(dir, CODEX);
    assert.deepStrictEqual(codex.hooks.SessionStart, [...BD_CODEX.hooks.SessionStart, CODEX_BRIEF]);
    assert.deepStrictEqual(codex.hooks.UserPromptSubmit, BD_CODEX.hooks.UserPromptSubmit);
  });

  check('A second merge changes nothing', () => {
    const dir = repo({ [CLAUDE]: { hooks: { SessionStart: [BD_PRIME] } }, [CODEX]: BD_CODEX });
    merged(dir);
    const before = [read(dir, CLAUDE), read(dir, CODEX)];
    const ctx = merged(dir);
    assert.deepStrictEqual([read(dir, CLAUDE), read(dir, CODEX)], before);
    for (const rel of [CLAUDE, CODEX]) {
      assert.deepStrictEqual(ctx.log.entries.filter((e) => e.path === rel).map((e) => e.action), ['unchanged']);
    }
  });

  check('An operator\'s own variant of a brief hook is kept and not doubled', () => {
    const mine = (command) => ({ matcher: 'startup', hooks: [{ type: 'command', command, timeout: 90 }] });
    const dir = repo({
      [CLAUDE]: { hooks: { SessionStart: [mine('./scripts/nogg bead context --hook claude')] } },
      [CODEX]: { hooks: { SessionStart: [mine('"$PWD"/scripts/nogg bead context --hook codex')] } },
    });
    merged(dir);
    assert.deepStrictEqual(json(dir, CLAUDE).hooks.SessionStart, [mine('./scripts/nogg bead context --hook claude')]);
    assert.deepStrictEqual(json(dir, CODEX).hooks.SessionStart, [mine('"$PWD"/scripts/nogg bead context --hook codex')]);
  });

  check('One runtime\'s brief hook does not stand in for the other\'s', () => {
    const codexHook = { matcher: '', hooks: [{ type: 'command', command: './scripts/nogg bead context --hook codex' }] };
    const dir = repo({ [CLAUDE]: { hooks: { SessionStart: [codexHook] } } });
    merged(dir);
    assert.deepStrictEqual(json(dir, CLAUDE).hooks.SessionStart, [codexHook, merge.CLAUDE_BRIEF_ENTRY]);
  });

  check('A .codex/hooks.json that is not a JSON object is left untouched with a warning', () => {
    for (const raw of ['{ not json\n', '[]\n']) {
      const dir = repo({ [CODEX]: raw });
      const ctx = merged(dir);
      assert.strictEqual(read(dir, CODEX), raw);
      assert.ok(ctx.warnings.some((w) => w.includes(CODEX)), ctx.warnings.join('\n'));
    }
  });

  check('A dry run writes neither file', () => {
    const dir = repo({ [CLAUDE]: { hooks: { SessionStart: [BD_PRIME] } } });
    const before = read(dir, CLAUDE);
    const ctx = merged(dir, { dryRun: true });
    assert.strictEqual(read(dir, CLAUDE), before);
    assert.ok(!exists(dir, CODEX));
    assert.deepStrictEqual(ctx.log.entries.filter((e) => e.path === CODEX).map((e) => e.action), ['create']);
  });

  check('remove takes only the brief hooks away', () => {
    const shared = { matcher: 'startup', hooks: [{ type: 'command', command: 'echo mine' }] };
    const dir = repo({ [CLAUDE]: { hooks: { SessionStart: [BD_PRIME] } }, [CODEX]: BD_CODEX });
    merged(dir);
    // An operator who put their own hook into Nogging's Codex entry keeps it.
    const codex = json(dir, CODEX);
    codex.hooks.SessionStart[1].hooks.push(shared.hooks[0]);
    fs.writeFileSync(path.join(dir, CODEX), JSON.stringify(codex, null, 2) + '\n');
    const ctx = install.makeContext({ targetRoot: dir });
    removeInstallation(ctx);
    assert.deepStrictEqual(json(dir, CLAUDE).hooks.SessionStart, [BD_PRIME]);
    assert.deepStrictEqual(json(dir, CLAUDE).hooks.PreToolUse, []);
    assert.deepStrictEqual(json(dir, CODEX).hooks.SessionStart,
      [BD_CODEX.hooks.SessionStart[0], { ...CODEX_BRIEF, hooks: [shared.hooks[0]] }]);
    assert.deepStrictEqual(json(dir, CODEX).hooks.UserPromptSubmit, BD_CODEX.hooks.UserPromptSubmit);
    assert.strictEqual(briefHooks(json(dir, CLAUDE), 'SessionStart', 'claude'), 0);
    assert.strictEqual(briefHooks(json(dir, CODEX), 'SessionStart', 'codex'), 0);
    const removed = ctx.log.entries.filter((e) => e.action === 'remove').map((e) => e.path);
    for (const what of ['Nogging Claude guard', 'Nogging Claude brief hook', 'Nogging Codex brief hook']) {
      assert.ok(removed.includes(what), what);
    }
  });

  check('remove in a dry run leaves both files as they are', () => {
    const dir = repo();
    merged(dir);
    const before = [read(dir, CLAUDE), read(dir, CODEX)];
    removeInstallation(install.makeContext({ targetRoot: dir, dryRun: true }));
    assert.deepStrictEqual([read(dir, CLAUDE), read(dir, CODEX)], before);
  });
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
if (fails) {
  console.error(`Nogging: ${fails} brief-hook install check(s) failed`);
  process.exit(1);
}
console.log('Nogging: all brief-hook install checks passed');
NODE
