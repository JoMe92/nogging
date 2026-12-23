'use strict';

const fs = require('fs');
const path = require('path');

const manifest = require('./manifest');
const {
  GUARD_MARKER, CLAUDE_DENY_RULES, CODEX_HOOKS, namesBriefHook, CLAUDE_FILES, eolOf, markerBlocks, spliceBlocks, readOwnText, leftAlone, UNPAIRED,
} = require('./merge');
const { skillFiles } = require('./skills');
const fsops = require('./fsops');
const { MANIFEST_REL_PATH, readManifest } = require('./manifest-store');

const ARTIFACT_SUFFIXES = ['.nogging-new', '.orig'];
const FIX = 'Take the Nogging entries out of it yourself.';

// May `rel` be read and rewritten? Not when it resolves outside the repository, is dangling, loops
// or cannot be resolved: the run then warns and leaves it. A link inside the repository is followed.
const mayRewrite = (ctx, rel) => fsops.allowed(rel, ctx, { fix: FIX });

function sourceFiles(root, rel, prefix = rel) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) return [];
  const out = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    const child = path.join(rel, entry.name);
    const target = path.join(prefix, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(root, child, target));
    else out.push(target);
  }
  return out;
}

// Removing a link removes only the link, so the last component is not followed; every parent
// directory is, and one that leads outside the repository leaves the file alone.
function removeFile(ctx, rel) {
  const full = path.join(ctx.targetRoot, rel);
  try { fs.lstatSync(full); } catch (_) { return; }
  if (!fsops.allowed(rel, ctx, { asLink: true, fix: FIX })) return;
  if (ctx.dryRun) {
    ctx.log.add('remove', rel, 'dry-run');
    return;
  }
  fs.rmSync(full, { force: true });
  ctx.log.add('remove', rel);
}

// A managed file is removed together with the `.nogging-new` / `.orig`
// artifacts the installer may have left beside it.
function removeManagedFile(ctx, rel) {
  removeFile(ctx, rel);
  for (const suffix of ARTIFACT_SUFFIXES) removeFile(ctx, rel + suffix);
}

// Take the Nogging blocks out of a file. Only the blank lines where a block stood shrink; with
// `deleteEmptied` a file left with nothing else is deleted. A file a rewrite could harm (a link,
// not UTF-8, unreadable) or whose markers do not pair up is left unchanged and named.
function removeMarkerBlock(ctx, rel, { deleteEmptied = false } = {}) {
  const file = readOwnText(ctx, rel);
  if (file == null) return;
  if (file.skip) {
    leftAlone(ctx, rel, file.skip, 'Take the Nogging block out of it yourself.', file.quiet);
    return;
  }
  const blocks = markerBlocks(file.text);
  if (blocks == null) {
    leftAlone(ctx, rel, UNPAIRED, 'Take the Nogging block out of it yourself.');
    return;
  }
  if (!blocks.length) return;
  const next = spliceBlocks(file.text, blocks, eolOf(file.text));
  if (deleteEmptied && next.trim() === '') {
    removeFile(ctx, rel);
    return;
  }
  if (!ctx.dryRun) fs.writeFileSync(path.join(ctx.targetRoot, rel), next);
  ctx.log.add('remove', `${rel} managed block`, ctx.dryRun ? 'dry-run' : undefined);
}

// Drop from the `hooks.<event>` array `entries` every hook whose command satisfies
// `test`; an entry left with no hook goes too. Returns the kept entries, or null when
// nothing matched.
function dropHooks(entries, test) {
  let changed = false;
  const kept = [];
  for (const entry of entries) {
    const hooks = entry?.hooks;
    const left = Array.isArray(hooks)
      ? hooks.filter((hook) => !(typeof hook?.command === 'string' && test(hook.command)))
      : hooks;
    if (!Array.isArray(hooks) || left.length === hooks.length) {
      kept.push(entry);
      continue;
    }
    changed = true;
    if (left.length) kept.push({ ...entry, hooks: left });
  }
  return changed ? kept : null;
}

function readJson(full) {
  if (!fs.existsSync(full)) return null;
  try { return JSON.parse(fs.readFileSync(full, 'utf8')); } catch (_) { return null; }
}

function removeClaudeGuard(ctx) {
  const rel = '.claude/settings.json';
  const full = path.join(ctx.targetRoot, rel);
  if (!mayRewrite(ctx, rel)) return;
  const data = readJson(full);
  if (!data || typeof data !== 'object') return;
  const removed = [];
  // Only the deny rules the installer recorded as its own go; the target's own rules, even one
  // spelled like Nogging's, and every other permission stay. Without a record none can be told apart.
  const deny = data.permissions?.deny;
  const mine = ctx.recordedClaudeDenies;
  if (Array.isArray(deny) && !mine && deny.some((rule) => CLAUDE_DENY_RULES.includes(rule))) {
    ctx.notes.push('Kept the deny rules in .claude/settings.json: the install manifest does not record which ' +
      'of them Nogging added, so none is taken out. Remove the ones you do not want by hand.');
  }
  if (Array.isArray(deny) && mine && deny.some((rule) => mine.includes(rule))) {
    const left = deny.filter((rule) => !mine.includes(rule));
    if (left.length) data.permissions.deny = left;
    else delete data.permissions.deny;
    if (!Object.keys(data.permissions).length) delete data.permissions;
    removed.push('Nogging Claude deny rules');
  }
  const pre = data.hooks && typeof data.hooks === 'object' ? data.hooks.PreToolUse : undefined;
  if (Array.isArray(pre)) {
    const kept = pre.filter((entry) => !(
      Array.isArray(entry?.hooks) && entry.hooks.some((hook) =>
        typeof hook?.command === 'string' && hook.command.includes(GUARD_MARKER)
      )
    ));
    if (kept.length !== pre.length) {
      data.hooks.PreToolUse = kept;
      removed.push('Nogging Claude guard');
    }
  }
  // The brief hook runs the scripts/nogg this removal deletes, so it goes with it.
  const start = data.hooks && typeof data.hooks === 'object' ? data.hooks.SessionStart : undefined;
  const kept = Array.isArray(start) ? dropHooks(start, (command) => namesBriefHook(command, 'claude')) : null;
  if (kept) {
    data.hooks.SessionStart = kept;
    removed.push('Nogging Claude brief hook');
  }
  if (!removed.length) return;
  if (!ctx.dryRun) fs.writeFileSync(full, JSON.stringify(data, null, 2) + '\n');
  for (const what of removed) ctx.log.add('remove', what, ctx.dryRun ? 'dry-run' : undefined);
}

// Drop the CODEX_HOOKS entries from `.codex/hooks.json`, keeping every `bd`-written and
// user entry.
function removeCodexHooks(ctx) {
  const rel = '.codex/hooks.json';
  const full = path.join(ctx.targetRoot, rel);
  if (!mayRewrite(ctx, rel)) return;
  const data = readJson(full);
  if (!data?.hooks || typeof data.hooks !== 'object') return;
  let changed = false;
  for (const [event, wanted] of Object.entries(CODEX_HOOKS)) {
    if (!Array.isArray(data.hooks[event])) continue;
    const kept = dropHooks(data.hooks[event], (command) =>
      wanted.some(({ runtime }) => namesBriefHook(command, runtime)));
    if (!kept) continue;
    data.hooks[event] = kept;
    changed = true;
  }
  if (!changed) return;
  if (!ctx.dryRun) fs.writeFileSync(full, JSON.stringify(data, null, 2) + '\n');
  ctx.log.add('remove', 'Nogging Codex brief hook', ctx.dryRun ? 'dry-run' : undefined);
}

function removeAntigravityHooks(ctx) {
  const rel = '.agents/hooks.json';
  const full = path.join(ctx.targetRoot, rel);
  if (!mayRewrite(ctx, rel)) return;
  if (!fs.existsSync(full)) return;
  const data = JSON.parse(fs.readFileSync(full, 'utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`${rel} must contain a JSON object; refusing to replace user hooks`);
  }
  const owned = JSON.parse(fs.readFileSync(path.join(ctx.pkgRoot, 'templates/antigravity/hooks.json'), 'utf8'));
  let changed = false;
  for (const name of Object.keys(owned)) {
    if (Object.hasOwn(data, name)) {
      delete data[name];
      changed = true;
    }
  }
  if (!changed) return;
  if (!ctx.dryRun) fs.writeFileSync(full, JSON.stringify(data, null, 2) + '\n');
  ctx.log.add('remove', 'Nogging Antigravity hooks', ctx.dryRun ? 'dry-run' : undefined);
}

function removeT3(ctx) {
  const rel = 't3.json';
  const full = path.join(ctx.targetRoot, rel);
  if (!mayRewrite(ctx, rel)) return;
  const data = readJson(full);
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.scripts)) return;
  const scripts = data.scripts.filter(script => script?.name !== 'Nogging worktree setup');
  if (scripts.length === data.scripts.length) return;
  if (scripts.length) data.scripts = scripts;
  else delete data.scripts;
  if (!Object.keys(data).length) {
    removeFile(ctx, rel);
  } else {
    if (!ctx.dryRun) fs.writeFileSync(full, JSON.stringify(data, null, 2) + '\n');
    ctx.log.add('remove', 't3.json Nogging worktree setup', ctx.dryRun ? 'dry-run' : undefined);
  }
}

function removeInstallation(ctx) {
  // The manifest goes before the settings are cleaned: read what it recorded first.
  const recorded = fsops.allowed(MANIFEST_REL_PATH, ctx, { fix: FIX }) ? readManifest(ctx.targetRoot) : null;
  ctx.recordedClaudeDenies = recorded && recorded.claude_deny_rules ? recorded.claude_deny_rules : null;
  ctx.log.setClass('tools');
  for (const rel of manifest.verbatim) removeManagedFile(ctx, rel);
  ctx.log.setClass('agents');
  for (const dir of manifest.verbatimDirs) {
    for (const rel of sourceFiles(ctx.pkgRoot, dir.from, dir.to)) removeManagedFile(ctx, rel);
  }
  for (const file of skillFiles(ctx.pkgRoot)) {
    for (const rel of file.rels) removeManagedFile(ctx, rel);
  }
  ctx.log.setClass('docs');
  for (const doc of manifest.docs) removeManagedFile(ctx, doc.to);
  ctx.log.setClass('merge');
  removeFile(ctx, MANIFEST_REL_PATH);
  ctx.log.setClass('units');
  for (const unit of manifest.systemd) {
    const rel = unit.to.replace('{slug}', ctx.slug);
    // Enable-able units, named by the next steps so they can be disabled first.
    if (fs.existsSync(path.join(ctx.targetRoot, rel)) && fsops.allowed(rel, ctx, { asLink: true, fix: FIX })) {
      if (rel.endsWith('.timer')) ctx.units.push({ kind: 'timer', rel });
      else if (path.basename(rel).startsWith('nogg-orchestrator-')) ctx.units.push({ kind: 'orchestrator', rel });
    }
    removeFile(ctx, rel);
  }
  // A unit an earlier release rendered, such as the Console's stub, goes with the others.
  // A service that could not be retired may run from a link to it, so then it stays.
  if (!(ctx.retirement && ctx.retirement.failures.length)) {
    for (const unit of manifest.retiredUnits) removeFile(ctx, unit.path.replace('{slug}', ctx.slug));
  }
  // The nightly run's retained worktree is Git's to remove; the next steps name it.
  const nightlyWorktree = `${ctx.targetRoot}-nightly`;
  if (fs.existsSync(nightlyWorktree)) ctx.nightlyWorktree = nightlyWorktree;
  ctx.log.setClass('merge');
  for (const { rel } of CLAUDE_FILES) removeMarkerBlock(ctx, rel, { deleteEmptied: true });
  removeMarkerBlock(ctx, 'AGENTS.md');
  removeClaudeGuard(ctx);
  removeT3(ctx);
  removeCodexHooks(ctx);
  removeAntigravityHooks(ctx);
  ctx.notes.push('Target-owned OpenSpec, Beads, .nogging configuration/state, and unrelated settings were preserved.');
}

module.exports = { removeInstallation, removeT3, removeMarkerBlock };
