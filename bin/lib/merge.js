'use strict';

const fs = require('fs');
const path = require('path');

const manifest = require('./manifest');
const fsops = require('./fsops');
const skills = require('./skills');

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

// The deny rules every Claude chat carries, T3's included (t3-chat-orchestration TASK-TCO-001):
// the Claude spelling of the command floor (`FLOOR_COMMANDS` in scripts/nogg, which
// scripts/floor-parity.test.sh checks against this list and the tracked `.claude/settings.json`)
// and reads and edits of T3's and Nogging's secret files. `Edit(...)` covers every file-writing
// tool, so no `Write(...)` or `MultiEdit(...)` rule is added: Claude Code reports those as never
// matching. `mkfs.*` takes no `:*` because Claude Code reads the `*` of `mkfs.*:*` literally.
// Nothing here covers `~/.t3/worktrees/`, where T3's chats work.
const SECRET_PATHS = [
  '~/.t3/userdata/**',
  '~/.local/state/nogging/bytecode.key',
  '**/.nogging/state/console/**',
  '//**/.nogging/state/console/**',
];
const CLAUDE_DENY_RULES = [
  'Bash(rm -rf:*)', 'Bash(rm -fr:*)', 'Bash(rm -Rf:*)', 'Bash(rm -fR:*)', 'Bash(rm -r -f:*)',
  'Bash(rm -f -r:*)', 'Bash(rm --recursive --force:*)', 'Bash(sudo:*)', 'Bash(dd:*)',
  'Bash(mkfs:*)', 'Bash(mkfs.*)', 'Bash(shutdown:*)', 'Bash(reboot:*)',
  ...['Read', 'Edit'].flatMap((tool) => SECRET_PATHS.map((p) => `${tool}(${p})`)),
];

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
// brief hook and carries every CLAUDE_DENY_RULES entry exactly once each, and drops the entry
// of every retired hook whose file is gone, leaving every other setting and hook untouched.
// The deny rules it adds are recorded in the install manifest, for `remove`. A file it cannot
// read, parse or extend safely is left unchanged and named in a warning (no guard, no denies).
function mergeClaudeSettings(ctx) {
  const rel = '.claude/settings.json';
  const own = readOwnText(ctx, rel);
  const left = (why) => leftAlone(ctx, rel, why,
    'The OpenSpec guard hook, the Bead brief hook and the Claude deny rules are NOT installed until it is a regular ' +
    'JSON object file in the repository (no comments); then run `nogg update`.');
  let data = {};
  if (own && own.skip) return left(own.skip);
  if (own) {
    try {
      data = own.text.trim() === '' ? {} : JSON.parse(own.text);
    } catch (_) {
      return left('is not valid JSON');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return left('is not a JSON object');
    const perms = data.permissions;
    if (perms !== undefined && (!perms || typeof perms !== 'object' || Array.isArray(perms))) {
      return left('has a "permissions" value that is not an object');
    }
    if (perms && perms.deny !== undefined && !Array.isArray(perms.deny)) {
      return left('has a "permissions.deny" value that is not a list');
    }
  }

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
  const deny = data.permissions && Array.isArray(data.permissions.deny) ? data.permissions.deny : [];
  const missing = CLAUDE_DENY_RULES.filter((rule) => !deny.includes(rule));
  if (missing.length) {
    data.permissions = data.permissions || {};
    data.permissions.deny = [...deny, ...missing];
    changed = true;
  }
  // Record the rules this installer put there: a rule the target had before stays the target's.
  const next = ctx.nextInstalledManifest;
  if (next) {
    const kept = (next.claude_deny_rules || []).filter((rule) => CLAUDE_DENY_RULES.includes(rule));
    const record = [...new Set([...kept, ...missing])];
    next.claude_deny_rules = record;
  }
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

// A file's line break: CRLF when it holds one, LF otherwise.
function eolOf(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

// The Nogging blocks of a text as [start, end) ranges, each with the line break after its end
// marker; null when the markers do not pair up in order (a stray, nested or reversed marker).
function markerBlocks(text) {
  const marks = [];
  for (const [kind, mark] of [['begin', manifest.markerBegin], ['end', manifest.markerEnd]]) {
    for (let i = text.indexOf(mark); i !== -1; i = text.indexOf(mark, i + mark.length)) {
      marks.push({ at: i, kind, len: mark.length });
    }
  }
  marks.sort((a, b) => a.at - b.at);
  const blocks = [];
  for (let k = 0; k < marks.length; k += 2) {
    const [b, e] = [marks[k], marks[k + 1]];
    if (b.kind !== 'begin' || !e || e.kind !== 'end') return null;
    let stop = e.at + e.len;
    const br = /^\r?\n/.exec(text.slice(stop));
    if (br) stop += br[0].length;
    blocks.push([b.at, stop]);
  }
  return blocks;
}

// Join the text around a removed block. Only the blank lines that meet there shrink, to one
// between two parts and to none at the end of the file; the rest keeps the user's own spacing.
function joinAround(before, after, eol, atEnd) {
  const trail = /(?:\r?\n)*$/.exec(before)[0];
  if (atEnd && after === '') return trail ? before.slice(0, before.length - trail.length) + eol : before;
  const lead = /^(?:\r?\n)*/.exec(after)[0];
  if (before === '') return after.slice(lead.length);
  const breaks = (trail + lead).split('\n').length - 1;
  return before.slice(0, before.length - trail.length) + eol.repeat(Math.min(breaks, 2)) + after.slice(lead.length);
}

// The text with the given blocks taken out; with `first`, the first block is replaced by it.
function spliceBlocks(text, blocks, eol, first = null) {
  let out = text.slice(0, blocks[0][0]);
  if (first != null) out += first;
  blocks.forEach(([, stop], i) => {
    const next = i + 1 < blocks.length ? blocks[i + 1][0] : text.length;
    const part = text.slice(stop, next);
    const atEnd = i + 1 === blocks.length;
    if (first != null && i === 0) out += part;
    else if (part !== '' || atEnd) out = joinAround(out, part, eol, atEnd);
  });
  return out;
}

// Read a file Nogging may rewrite: null when absent, { skip } when it must be left alone (a
// symbolic link, a file reached through a link out of the repository, not a regular file,
// unreadable, or not UTF-8 text, which a rewrite would corrupt), else { text }.
function readOwnText(ctx, rel) {
  const abs = path.join(ctx.targetRoot, rel);
  let stat;
  try {
    stat = fs.lstatSync(abs);
  } catch (err) {
    return err.code === 'ENOENT' || err.code === 'ENOTDIR' ? null : { skip: `cannot be read (${err.code})` };
  }
  if (stat.isSymbolicLink()) {
    // A link to the repository's own AGENTS.md already makes Claude Code read it.
    let toAgents = false;
    if (rel !== 'AGENTS.md') {
      try { toAgents = fs.realpathSync(abs) === fs.realpathSync(path.join(ctx.targetRoot, 'AGENTS.md')); } catch (_) { /* dangling */ }
    }
    return toAgents ? { skip: 'links to AGENTS.md', quiet: true } : { skip: 'is a symbolic link' };
  }
  if (!stat.isFile()) return { skip: 'is not a regular file' };
  let buf;
  try {
    const repo = fs.realpathSync(ctx.targetRoot);
    if (!fs.realpathSync(abs).startsWith(repo + path.sep)) return { skip: 'lies outside the repository' };
    buf = fs.readFileSync(abs);
  } catch (err) {
    return { skip: `cannot be read (${err.code})` };
  }
  const text = buf.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(buf)) return { skip: 'is not UTF-8 text' };
  return { text };
}

// The warning for a file `readOwnText` or the markers made Nogging leave alone.
function leftAlone(ctx, rel, why, fix, quiet = false) {
  if (!quiet) ctx.warnings.push(`${rel} ${why}; Nogging left it unchanged. ${fix}`);
  ctx.log.add('keep', rel, why);
}
const UNPAIRED = 'has Nogging markers that do not pair up';

// Claude Code reads AGENTS.md by itself, but only while no CLAUDE.md hides it (design
// Decisions 11 and 12). The check of Decision 11 showed that Claude Code ignores the
// "Project instructions" setting in the project `.claude/settings.json`, so a CLAUDE.md the
// target keeps gets a Nogging block holding only an import of AGENTS.md, relative to that
// file. Nogging never creates a CLAUDE.md and never writes `CLAUDE.local.md`.
const CLAUDE_FILES = [
  { rel: 'CLAUDE.md', importLine: '@AGENTS.md' },
  { rel: '.claude/CLAUDE.md', importLine: '@../AGENTS.md' },
];

// An earlier release's Nogging block is replaced by the import, in place of the first block
// (any further block goes); a file that held nothing else is deleted, and the report names it.
function mergeClaudeInstructions(ctx) {
  for (const { rel, importLine } of CLAUDE_FILES) {
    const file = readOwnText(ctx, rel);
    if (file == null) continue;
    const fix = `Add an \`${importLine}\` line to it yourself so that Claude Code reads AGENTS.md.`;
    if (file.skip) {
      leftAlone(ctx, rel, file.skip, file.skip === 'is a symbolic link'
        ? 'Unless it points to AGENTS.md, add an `@AGENTS.md` line to the file it points to; `nogg doctor` checks.'
        : fix, file.quiet);
      continue;
    }
    const { text } = file;
    const blocks = markerBlocks(text);
    if (blocks == null) {
      leftAlone(ctx, rel, UNPAIRED, 'Fix or delete the markers, then run `update` again.');
      continue;
    }
    if (blocks.length && spliceBlocks(text, blocks, eolOf(text)).trim() === '') {
      if (!ctx.dryRun) fs.rmSync(path.join(ctx.targetRoot, rel), { force: true });
      ctx.log.add('remove', rel, 'held only the Nogging block; Claude Code reads AGENTS.md itself');
      ctx.notes.push(`Removed ${rel}: it held only the Nogging block, and Claude Code reads AGENTS.md itself.`);
      continue;
    }
    const eol = eolOf(text);
    const block = `${manifest.markerBegin}${eol}${importLine}${eol}${manifest.markerEnd}${eol}`;
    const next = blocks.length
      ? spliceBlocks(text, blocks, eol, block)
      : text + (text === '' || /\n$/.test(text) ? '' : eol) + (text === '' ? '' : eol) + block;
    fsops.writeFile(rel, next, ctx);
  }
}

// Insert or replace the Nogging block of AGENTS.md (lean-instruction-set TASK-LIS-002): the one
// block from `templates/agents-block.md`, in every `ceremony.mode`, in place of an earlier full
// or lean block; any further block goes. Text outside the markers is never touched. The file is
// read with the guard of the CLAUDE.md merge: a link, a non-UTF-8 file, a directory or markers
// that do not pair up are left alone with a warning, and the block keeps the file's line breaks.
function mergeAgentsBlock(ctx, body) {
  const rel = 'AGENTS.md';
  const file = readOwnText(ctx, rel);
  const blockFor = (eol) =>
    `${manifest.markerBegin}${eol}${body.trimEnd().split('\n').join(eol)}${eol}${manifest.markerEnd}${eol}`;
  if (file == null) {
    fsops.writeFile(rel, blockFor('\n'), ctx);
    return;
  }
  if (file.skip) {
    leftAlone(ctx, rel, file.skip, file.skip === 'is a symbolic link'
      ? 'Replace the link with a file, or copy the Nogging block into the file it points to yourself.'
      : 'Fix the file, then run `update` again.');
    return;
  }
  const { text } = file;
  const blocks = markerBlocks(text);
  if (blocks == null) {
    leftAlone(ctx, rel, UNPAIRED, 'Fix or delete the markers, then run `update` again.');
    return;
  }
  const eol = eolOf(text);
  const block = blockFor(eol);
  const next = blocks.length
    ? spliceBlocks(text, blocks, eol, block)
    : text + (text === '' || /\n$/.test(text) ? '' : eol) + (text === '' ? '' : eol) + block;
  if (next === text) ctx.log.add('unchanged', rel);
  else fsops.writeFile(rel, next, ctx);
}

// `bd init` writes a CLAUDE.md with its managed Beads block (Decision 13). When the target had
// none before and the file holds nothing else, it goes again, so that AGENTS.md stays visible.
function dropBdClaudeMd(ctx, hadBefore) {
  const rel = 'CLAUDE.md';
  if (hadBefore) return;
  const file = readOwnText(ctx, rel);
  if (file == null || file.skip) return;
  const cur = file.text;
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
  mergeClaudeInstructions(ctx);
  mergeAgentsBlock(ctx, readTemplate(ctx, manifest.agentsBlock));
  skills.installSkills(ctx);
}

module.exports = {
  mergeT3,
  mergeAntigravity,
  GUARD_MARKER,
  GUARD_ENTRY,
  CLAUDE_BRIEF_ENTRY,
  CLAUDE_DENY_RULES,
  CODEX_HOOKS,
  namesBriefHook,
  hasHook,
  mergeClaudeSettings,
  mergeCodex,
  mergeGitignore,
  mergeAgentsBlock,
  eolOf,
  markerBlocks,
  spliceBlocks,
  readOwnText,
  leftAlone,
  UNPAIRED,
  CLAUDE_FILES,
  mergeClaudeInstructions,
  dropBdClaudeMd,
  applyMerges,
};
