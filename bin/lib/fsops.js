'use strict';

const fs = require('fs');
const path = require('path');
const manifestStore = require('./manifest-store');

// A running log of what an install run did (or would do, under --dry-run).
class ChangeLog {
  constructor() {
    this.entries = [];
    this.cls = null;
  }

  // Tag the entries added from here on with the file class of the manifest
  // entry that produces them (see report.js CLASSES).
  setClass(cls) {
    this.cls = cls;
  }

  add(action, relPath, note) {
    this.entries.push({ action, path: relPath, note, cls: this.cls });
  }

  // action counts, ignoring 'unchanged'
  touched() {
    return this.entries.filter((e) => e.action !== 'unchanged');
  }

  render() {
    if (this.entries.length === 0) return '  (nothing to do)';
    return this.entries
      .map((e) => {
        const tag = e.action.padEnd(9);
        return `  ${tag} ${e.path}${e.note ? `  (${e.note})` : ''}`;
      })
      .join('\n');
  }
}

// Decide whether `rel` (relative to the repository) may be read or written: it must resolve
// inside the real root of the repository. The path is walked one component at a time. A link,
// whether the last component or a parent directory, is followed only while its real target
// stays inside the root; a link that leaves, a dangling link, a link loop or any other path
// that cannot be resolved is refused. The first component that does not exist ends the walk
// (what lies below it is created by the write itself, under an ancestor already checked), so
// a first install is unchanged. A `rel` that is absolute or has a `..` part is not a path
// inside the repository and is refused outright. With `asLink` the last component is the
// path itself, not what it points to (removing a link removes only the link), so only its
// parents are followed. Returns null when the path is safe, else the reason.
function linkRefusal(ctx, rel, { asLink = false } = {}) {
  const parts = rel.split(/[\\/]/).filter((p) => p && p !== '.');
  if (path.isAbsolute(rel) || parts.includes('..')) return 'is not a path inside the repository';
  let repo;
  try {
    repo = fs.realpathSync(ctx.targetRoot);
  } catch (err) {
    return `cannot be resolved (${err.code})`;
  }
  const inside = (real) => real === repo || real.startsWith(repo + path.sep);
  let cur = ctx.targetRoot;
  for (const [i, part] of parts.entries()) {
    cur = path.join(cur, part);
    if (asLink && i === parts.length - 1) return null;
    let stat;
    try {
      stat = fs.lstatSync(cur);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
      return `cannot be resolved (${err.code})`;
    }
    if (!stat.isSymbolicLink()) continue;
    let real;
    try {
      real = fs.realpathSync(cur);
    } catch (err) {
      return err.code === 'ENOENT' ? 'is a dangling link' : err.code === 'ELOOP' ? 'is a link loop'
        : `cannot be resolved (${err.code})`;
    }
    if (!inside(real)) return 'resolves outside the repository';
  }
  return null;
}

// True when `rel` may be touched. A refusal is a warning and a `keep` entry, never an error
// and never a manifest entry, so the run goes on with the same exit status.
// `fix` replaces the advice for a caller that is not an install; `asLink` is for removing a path.
function allowed(rel, ctx, { asLink = false, fix } = {}) {
  const why = linkRefusal(ctx, rel, { asLink });
  if (why == null) return true;
  const warning = `${rel} ${why}; Nogging left it unchanged. ` + (fix ||
    'Replace the link with a regular file or a link that stays inside the repository, then run `nogg update`.');
  if (!ctx.warnings.includes(warning)) {
    ctx.warnings.push(warning);
    ctx.log.add('keep', rel, why);
  }
  return false;
}

function ensureDir(absDir, ctx) {
  if (!allowed(path.relative(ctx.targetRoot, absDir), ctx)) return false;
  if (fs.existsSync(absDir)) return true;
  if (!ctx.dryRun) fs.mkdirSync(absDir, { recursive: true });
  return true;
}

// Copy managed content using its last accepted upstream digest as the baseline.
function copyFile(srcAbs, destRel, ctx, { mode } = {}) {
  const destAbs = path.join(ctx.targetRoot, destRel);
  if (!allowed(destRel, ctx)) return 'keep';
  const next = fs.readFileSync(srcAbs);
  const nextDigest = manifestStore.sha256(next);
  const curDigest = fs.existsSync(destAbs)
    ? manifestStore.sha256(fs.readFileSync(destAbs)) : null;
  // Without a recorded digest (legacy install, no manifest), fall back to the
  // bundled release baselines: a file matching one is an unmodified old release.
  const recordedDigest = manifestStore.getRecordedDigest(ctx.installedManifest, destRel)
    || (curDigest ? manifestStore.resolveRecordedDigest({
      manifestObj: ctx.installedManifest || { files: {} },
      relPath: destRel,
      recordedVersion: ctx.recordedVersion,
      curDigest,
    }) : null);
  const state = manifestStore.evaluateFileState({ curDigest, nextDigest, recordedDigest });
  // An explicit mode wins; otherwise a packaged executable installs as 0755.
  const wantMode = mode != null ? mode
    : (fs.statSync(srcAbs).mode & 0o111) ? 0o755 : null;
  // Content already matches but the executable bit was lost (e.g. by an earlier
  // update): repair it, which is safe because the file equals the package.
  const repair = state === 'unchanged' && wantMode != null && (wantMode & 0o111) !== 0
    && (fs.statSync(destAbs).mode & 0o111) === 0;
  const action = repair ? 'update' : state === 'preserve' && ctx.force ? 'force-overwrite' : state;
  const outputAbs = action === 'preserve' ? `${destAbs}.nogging-new` : destAbs;
  // The by-products are destinations too: a `.nogging-new` or `.orig` that is itself a link
  // out of the repository is refused, and so is the whole copy.
  if (action === 'preserve' && !allowed(`${destRel}.nogging-new`, ctx)) return 'keep';
  if (action === 'force-overwrite' && !allowed(`${destRel}.orig`, ctx)) return 'keep';
  if (repair) {
    if (!ctx.dryRun) fs.chmodSync(destAbs, fs.statSync(destAbs).mode & 0o7777 | 0o111);
  } else if (action !== 'unchanged' && !ctx.dryRun) {
    ensureDir(path.dirname(outputAbs), ctx);
    if (action === 'force-overwrite') fs.copyFileSync(destAbs, `${destAbs}.orig`);
    fs.writeFileSync(outputAbs, next);
    if (wantMode != null) fs.chmodSync(outputAbs, wantMode);
  }
  if (ctx.nextInstalledManifest && action !== 'preserve') {
    ctx.nextInstalledManifest.files[destRel] = nextDigest;
  }
  if (action === 'preserve' || action === 'force-overwrite') {
    (ctx.review ||= []).push({ kind: action === 'preserve' ? 'preserve' : 'force', path: destRel });
  }
  const note = repair ? `mode ${(wantMode & 0o777).toString(8).padStart(4, '0')}`
    : action === 'preserve' ? `upstream: ${destRel}.nogging-new`
    : action === 'force-overwrite' ? `backup: ${destRel}.orig` : undefined;
  ctx.log.add(action, destRel, note);
  return action;
}

// Recursively copy a directory tree, file by file.
function copyDir(srcAbs, destRel, ctx) {
  for (const entry of fs.readdirSync(srcAbs, { withFileTypes: true })) {
    const childSrc = path.join(srcAbs, entry.name);
    const childDestRel = path.posix.join(destRel, entry.name);
    if (entry.isDirectory()) {
      copyDir(childSrc, childDestRel, ctx);
    } else if (entry.isFile()) {
      copyFile(childSrc, childDestRel, ctx);
    }
  }
}

// Write literal content only when the destination is absent.
function writeIfAbsent(destRel, content, ctx) {
  const destAbs = path.join(ctx.targetRoot, destRel);
  if (!allowed(destRel, ctx)) return false;
  if (fs.existsSync(destAbs)) {
    ctx.log.add('keep', destRel, 'exists');
    return false;
  }
  if (!ctx.dryRun) {
    ensureDir(path.dirname(destAbs), ctx);
    fs.writeFileSync(destAbs, content);
  }
  ctx.log.add('create', destRel);
  return true;
}

// Write content, recording create/overwrite/unchanged.
function writeFile(destRel, content, ctx, { mode } = {}) {
  const destAbs = path.join(ctx.targetRoot, destRel);
  if (!allowed(destRel, ctx)) return 'keep';
  let action = 'create';
  if (fs.existsSync(destAbs)) {
    action = fs.readFileSync(destAbs, 'utf8') === content ? 'unchanged' : 'overwrite';
  }
  if (action !== 'unchanged' && !ctx.dryRun) {
    ensureDir(path.dirname(destAbs), ctx);
    fs.writeFileSync(destAbs, content);
  }
  if (mode != null && !ctx.dryRun && fs.existsSync(destAbs)) {
    fs.chmodSync(destAbs, mode);
  }
  ctx.log.add(action, destRel);
  return action;
}

function readTarget(destRel, ctx) {
  const destAbs = path.join(ctx.targetRoot, destRel);
  if (!allowed(destRel, ctx)) return null;
  return fs.existsSync(destAbs) ? fs.readFileSync(destAbs, 'utf8') : null;
}

module.exports = {
  ChangeLog,
  allowed,
  ensureDir,
  copyFile,
  copyDir,
  writeIfAbsent,
  writeFile,
  readTarget,
};
