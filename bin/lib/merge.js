'use strict';

const fs = require('fs');
const path = require('path');

const manifest = require('./manifest');
const fsops = require('./fsops');
const ceremony = require('./ceremony');

const GUARD_MARKER = 'pre-tool-use-openspec-guard';
const GUARD_ENTRY = {
  matcher: 'Edit|Write',
  hooks: [
    {
      type: 'command',
      command: '"$CLAUDE_PROJECT_DIR"/scripts/hooks/pre-tool-use-openspec-guard',
    },
  ],
};

// The `SessionStart` entry that hands a supervised Claude Code session its Bead brief
// (`nogg bead context --hook claude`, agent-work-context design Decision 5) at start,
// resume and compaction. It is this repository's own entry, shipped as is.
const CLAUDE_BRIEF_ENTRY = {
  matcher: 'startup|resume|compact',
  hooks: [
    {
      type: 'command',
      command: '"$CLAUDE_PROJECT_DIR"/scripts/nogg bead context --hook claude',
      timeout: 30,
    },
  ],
};

// True when `command` runs the brief hook of `runtime`, however its path is spelled, so
// an operator's own variant of the entry (another timeout, another path) is kept and
// never doubled.
function namesBriefHook(command, runtime) {
  return new RegExp(`\\bbead context --hook ${runtime}(?=$|[\\s"'])`).test(command);
}

// True when an entry of the `hooks.<event>` array `entries` holds a hook whose command
// satisfies `test`.
function hasHook(entries, test) {
  return entries.some((entry) =>
    Array.isArray(entry && entry.hooks) &&
    entry.hooks.some((h) => h && typeof h.command === 'string' && test(h.command)),
  );
}

function parseJsonOr(raw, fallback) {
  if (raw == null || raw.trim() === '') return fallback;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

// True when `command` runs the hook script `marker` itself: the name ends the path, so a
// user's own `<marker>-custom` is not mistaken for it.
function namesHook(command, marker) {
  return new RegExp(`/scripts/hooks/${marker}(?=$|[\\s"'])`).test(command);
}

// Markers of retired hooks whose file `update` removed or found already gone. A kept,
// modified hook keeps its entry: the operator still uses it.
function retiredHookMarkers(ctx) {
  const gone = ctx.retiredGone || new Set();
  return manifest.retired.filter((r) => r.hookMarker && gone.has(r.path)).map((r) => r.hookMarker);
}

// Ensure .claude/settings.json wires the PreToolUse OpenSpec guard and the SessionStart
// brief hook exactly once each and drops the entry of every retired hook whose file is
// gone, leaving every other setting and hook untouched.
function mergeClaudeSettings(ctx) {
  const rel = '.claude/settings.json';
  const cur = fsops.readTarget(rel, ctx);
  const data = parseJsonOr(cur, {});

  data.hooks = data.hooks && typeof data.hooks === 'object' ? data.hooks : {};
  const pre = Array.isArray(data.hooks.PreToolUse) ? data.hooks.PreToolUse : [];
  const start = Array.isArray(data.hooks.SessionStart) ? data.hooks.SessionStart : [];

  const hasMarker = (marker) =>
    pre.some((entry) =>
      Array.isArray(entry && entry.hooks) &&
      entry.hooks.some((h) => h && typeof h.command === 'string' && h.command.includes(marker)),
    );
  const hasRetired = (marker) =>
    pre.some((entry) =>
      Array.isArray(entry && entry.hooks) &&
      entry.hooks.some((h) => h && typeof h.command === 'string' && namesHook(h.command, marker)),
    );

  let changed = false;
  if (!hasMarker(GUARD_MARKER)) {
    pre.push(JSON.parse(JSON.stringify(GUARD_ENTRY)));
    changed = true;
  }
  if (!hasHook(start, (command) => namesBriefHook(command, 'claude'))) {
    start.push(JSON.parse(JSON.stringify(CLAUDE_BRIEF_ENTRY)));
    data.hooks.SessionStart = start;
    changed = true;
  }
  for (const marker of retiredHookMarkers(ctx)) {
    if (!hasRetired(marker)) continue;
    // Remove only the hook that names the marker; an entry left with no hook goes too.
    for (let i = pre.length - 1; i >= 0; i--) {
      const hooks = pre[i] && pre[i].hooks;
      if (!Array.isArray(hooks)) continue;
      const kept = hooks.filter((h) => !(h && typeof h.command === 'string' && namesHook(h.command, marker)));
      if (kept.length === hooks.length) continue;
      if (kept.length === 0) pre.splice(i, 1);
      else pre[i] = { ...pre[i], hooks: kept };
      changed = true;
    }
  }

  if (!changed) {
    ctx.log.add('unchanged', rel);
    return;
  }

  data.hooks.PreToolUse = pre;
  fsops.writeFile(rel, JSON.stringify(data, null, 2) + '\n', ctx);
}

// Codex hook entries Nogging wires into `.codex/hooks.json`, keyed by event, each with
// the runtime whose brief hook it is: an entry is present when a hook of its event runs
// that brief hook. `bd init` writes its own `bd codex-hook` entries, which prime Beads
// context; Nogging adds the `SessionStart` entry that hands a supervised Codex session
// its Bead brief (`nogg bead context --hook codex`, agent-work-context design
// Decision 5), this repository's own entry. The merge only ever appends: it never
// rewrites the file wholesale and never drops a `bd`-written entry.
const CODEX_HOOKS = {
  SessionStart: [
    {
      runtime: 'codex',
      entry: {
        matcher: 'startup|resume|compact',
        hooks: [
          {
            type: 'command',
            command: './scripts/nogg bead context --hook codex',
            statusMessage: 'Loading the task brief',
            timeout: 30,
          },
        ],
      },
    },
  ],
};

// The `.codex/` payload the installer ships (verbatimDirs copies it before
// applyMerges runs). mergeCodex asserts it landed and logs each file.
const CODEX_PAYLOAD = [
  '.codex/rules/nogging.rules',
  '.codex/prompts/plan.md',
  '.codex/prompts/discovery-review.md',
  '.codex/prompts/sync-now.md',
];

// Extend `.codex/hooks.json` with the CODEX_HOOKS entries without ever clobbering it
// or dropping a Beads entry, creating it when `bd init` has not, and assert the
// shipped `.codex/` payload is in place. A user's `.codex/AGENTS.md` or
// `.codex/config.toml` is never touched.
function mergeCodex(ctx) {
  for (const rel of CODEX_PAYLOAD) {
    if (fsops.readTarget(rel, ctx) != null) {
      ctx.log.add('unchanged', rel);
    } else if (!ctx.dryRun) {
      ctx.warnings.push(`Codex payload missing after copy: ${rel}`);
    }
  }

  const rel = '.codex/hooks.json';
  const cur = fsops.readTarget(rel, ctx);
  // `bd init` may not have run (`--no-beads`, no `bd`): the brief hook still goes in.
  const data = cur == null ? {} : parseJsonOr(cur, null);
  if (data == null || typeof data !== 'object' || Array.isArray(data)) {
    ctx.warnings.push(`${rel} is not valid JSON — leaving it untouched`);
    return;
  }

  data.hooks = data.hooks && typeof data.hooks === 'object' ? data.hooks : {};
  let changed = false;
  for (const event of Object.keys(CODEX_HOOKS)) {
    const arr = Array.isArray(data.hooks[event]) ? data.hooks[event] : [];
    for (const { runtime, entry } of CODEX_HOOKS[event]) {
      if (!hasHook(arr, (command) => namesBriefHook(command, runtime))) {
        arr.push(JSON.parse(JSON.stringify(entry)));
        changed = true;
      }
    }
    data.hooks[event] = arr;
  }

  if (changed) {
    fsops.writeFile(rel, JSON.stringify(data, null, 2) + '\n', ctx);
  } else {
    ctx.log.add('unchanged', rel);
  }
}

// Named hook groups are the Antigravity ownership boundary. Replacing an
// owned value retains its position; unrelated groups retain content and order.
function mergeAntigravity(ctx) {
  const rel = '.agents/hooks.json';
  const cur = fsops.readTarget(rel, ctx);
  let data = cur == null ? {} : JSON.parse(cur);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`${rel} must contain a JSON object; refusing to replace user hooks`);
  }
  const owned = JSON.parse(readTemplate(ctx, 'templates/antigravity/hooks.json'));
  let changed = false;
  for (const [name, entry] of Object.entries(owned)) {
    if (JSON.stringify(data[name]) !== JSON.stringify(entry)) {
      data[name] = entry;
      changed = true;
    }
  }
  if (changed) fsops.writeFile(rel, JSON.stringify(data, null, 2) + '\n', ctx);
  else ctx.log.add('unchanged', rel);
}

// Ensure the Nogging ignore lines are present, once, under a comment header.
function mergeGitignore(ctx) {
  const rel = '.gitignore';
  const cur = fsops.readTarget(rel, ctx) || '';
  const lines = cur.split('\n');
  const missing = manifest.gitignore.filter((want) => !lines.some((l) => l.trim() === want));

  if (missing.length === 0) {
    if (cur !== '') ctx.log.add('unchanged', rel);
    return;
  }

  let next = cur;
  if (next !== '' && !next.endsWith('\n')) next += '\n';
  if (next !== '' && !next.endsWith('\n\n')) next += '\n';
  next += '# Nogging\n' + missing.join('\n') + '\n';
  fsops.writeFile(rel, next, ctx);
}

// Insert or replace the Nogging block delimited by the manifest markers.
// Content outside the markers is never touched.
function mergeMarkerBlock(ctx, rel, body) {
  const begin = manifest.markerBegin;
  const end = manifest.markerEnd;
  const block = `${begin}\n${body.trimEnd()}\n${end}\n`;
  const cur = fsops.readTarget(rel, ctx);

  if (cur == null) {
    fsops.writeFile(rel, block, ctx);
    return;
  }

  const bIdx = cur.indexOf(begin);
  const eIdx = cur.indexOf(end);
  if (bIdx !== -1 && eIdx !== -1 && eIdx > bIdx) {
    const before = cur.slice(0, bIdx);
    const after = cur.slice(eIdx + end.length).replace(/^\n/, '');
    const next = before + block + after;
    if (next === cur) ctx.log.add('unchanged', rel);
    else fsops.writeFile(rel, next, ctx);
    return;
  }

  let next = cur;
  if (!next.endsWith('\n')) next += '\n';
  next += '\n' + block;
  fsops.writeFile(rel, next, ctx);
}

// The text with the Nogging block taken out, or null when it holds none.
function withoutMarkerBlock(cur) {
  const bIdx = cur.indexOf(manifest.markerBegin);
  const eIdx = bIdx < 0 ? -1 : cur.indexOf(manifest.markerEnd, bIdx);
  if (eIdx < 0) return null;
  const after = cur.slice(eIdx + manifest.markerEnd.length).replace(/^\n/, '');
  return (cur.slice(0, bIdx) + after).replace(/\n{3,}/g, '\n\n');
}

// Claude Code reads AGENTS.md by itself, but only while no CLAUDE.md hides it (design
// Decisions 11 and 12). The check of Decision 11 showed that Claude Code ignores the
// "Project instructions" setting in the project `.claude/settings.json`, so a CLAUDE.md the
// target keeps gets a Nogging block holding only an import of AGENTS.md, relative to that
// file. Nogging never creates a CLAUDE.md and never writes `CLAUDE.local.md`.
const CLAUDE_FILES = [
  { rel: 'CLAUDE.md', importLine: '@AGENTS.md' },
  { rel: '.claude/CLAUDE.md', importLine: '@../AGENTS.md' },
];

// An earlier release's Nogging block is replaced by the import; a file that held nothing
// else is deleted, and the report names it.
function mergeClaudeInstructions(ctx) {
  for (const { rel, importLine } of CLAUDE_FILES) {
    const cur = fsops.readTarget(rel, ctx);
    if (cur == null) continue;
    const rest = withoutMarkerBlock(cur);
    if (rest != null && rest.trim() === '') {
      if (!ctx.dryRun) fs.rmSync(path.join(ctx.targetRoot, rel), { force: true });
      ctx.log.add('remove', rel, 'held only the Nogging block; Claude Code reads AGENTS.md itself');
      ctx.notes.push(`Removed ${rel}: it held only the Nogging block, and Claude Code reads AGENTS.md itself.`);
      continue;
    }
    mergeMarkerBlock(ctx, rel, importLine);
  }
}

// `bd init` writes a CLAUDE.md with its managed Beads block (Decision 13). When the target had
// none before and the file holds nothing else, it goes again, so that AGENTS.md stays visible.
function dropBdClaudeMd(ctx, hadBefore) {
  const rel = 'CLAUDE.md';
  if (hadBefore) return;
  const cur = fsops.readTarget(rel, ctx);
  if (cur == null) return;
  const rest = cur.replace(/<!-- BEGIN BEADS INTEGRATION[^]*?<!-- END BEADS INTEGRATION -->/g, '');
  if (rest === cur || rest.trim() !== '') return;
  if (!ctx.dryRun) fs.rmSync(path.join(ctx.targetRoot, rel), { force: true });
  ctx.log.add('remove', rel, 'written by bd init; it would hide AGENTS.md from Claude Code');
  ctx.notes.push(`Removed the ${rel} that bd init wrote: it held only bd's Beads block and would hide AGENTS.md from Claude Code.`);
}

function readTemplate(ctx, rel) {
  return fs.readFileSync(path.join(ctx.pkgRoot, rel), 'utf8');
}

function mergeT3(ctx) {
  const rel = 't3.json';
  const template = readTemplate(ctx, 'templates/t3/t3.json');
  const raw = fsops.readTarget(rel, ctx);
  if (raw == null) {
    fsops.writeFile(rel, template, ctx);
    return;
  }
  let data;
  try { data = JSON.parse(raw); } catch (_) {
    ctx.warnings.push('t3.json is invalid JSON; fix it and run `nogg update` to install the setup script.');
    return;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      (data.scripts !== undefined && !Array.isArray(data.scripts))) {
    ctx.warnings.push('t3.json must be an object with a scripts array; fix it and run `nogg update`.');
    return;
  }
  const entry = JSON.parse(template).scripts[0];
  const scripts = data.scripts || [];
  const first = scripts.findIndex(script => script?.name === entry.name);
  const next = scripts.filter(script => script?.name !== entry.name);
  next.splice(first < 0 ? next.length : first, 0, entry);
  if (JSON.stringify(scripts) === JSON.stringify(next)) return;
  data.scripts = next;
  fsops.writeFile(rel, JSON.stringify(data, null, 2) + '\n', ctx);
}

function applyMerges(ctx) {
  ctx.log.setClass('merge');
  mergeT3(ctx);
  mergeClaudeSettings(ctx);
  mergeCodex(ctx);
  mergeAntigravity(ctx);
  mergeGitignore(ctx);
  // The scaffold is written before the merges, so the target's mode is readable.
  const blocks = ceremony.blockTemplates(ctx);
  mergeClaudeInstructions(ctx);
  mergeMarkerBlock(ctx, 'AGENTS.md', readTemplate(ctx, blocks['AGENTS.md']));
  ceremony.syncSkills(ctx);
}

module.exports = {
  mergeT3,
  mergeAntigravity,
  GUARD_MARKER,
  GUARD_ENTRY,
  CLAUDE_BRIEF_ENTRY,
  CODEX_HOOKS,
  namesBriefHook,
  hasHook,
  mergeClaudeSettings,
  mergeCodex,
  mergeGitignore,
  mergeMarkerBlock,
  withoutMarkerBlock,
  CLAUDE_FILES,
  mergeClaudeInstructions,
  dropBdClaudeMd,
  applyMerges,
};
