'use strict';

const fs = require('fs');
const path = require('path');

const manifest = require('./manifest');
const fsops = require('./fsops');
const manifestStore = require('./manifest-store');
const nextsteps = require('./nextsteps');

const PKG_ROOT = path.resolve(__dirname, '..', '..');

function packageVersion() {
  try {
    return require(path.join(PKG_ROOT, 'package.json')).version || '0.0.0';
  } catch (_) {
    return '0.0.0';
  }
}

function slugify(name) {
  return (
    String(name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'repo'
  );
}

// Build the shared context for an install run. Throws if cwd is not a git root.
function makeContext(opts) {
  const targetRoot = opts.targetRoot || process.cwd();
  if (!fs.existsSync(path.join(targetRoot, '.git'))) {
    const err = new Error(
      'not a git repository root — run this from the top of the repo you want Nogging in',
    );
    err.userFacing = true;
    throw err;
  }
  const repoName = path.basename(targetRoot);
  return {
    pkgRoot: PKG_ROOT,
    targetRoot,
    repoName,
    slug: slugify(repoName),
    version: packageVersion(),
    dryRun: !!opts.dryRun,
    force: !!opts.force,
    noBeads: !!opts.noBeads,
    noHooks: !!opts.noHooks,
    noSystemd: !!opts.noSystemd,
    verbose: !!opts.verbose,
    log: new fsops.ChangeLog(),
    notes: [],
    units: [],
    warnings: [],
    review: [],
  };
}

function src(ctx, rel) {
  return path.join(ctx.pkgRoot, rel);
}

// --- phases -----------------------------------------------------------------

// The version recorded in the target's config, used to pick legacy baselines
// when no installed manifest exists. Null when absent or unreadable.
function readRecordedVersion(ctx) {
  try {
    const data = JSON.parse(fsops.readTarget('.nogging/config.json', ctx));
    return typeof data.nogging_version === 'string' ? data.nogging_version : null;
  } catch (_) {
    return null;
  }
}

function prepareInstalledManifest(ctx) {
  if (ctx.nextInstalledManifest) return;
  ctx.installedManifest = manifestStore.readManifest(ctx.targetRoot);
  ctx.recordedVersion = readRecordedVersion(ctx);
  ctx.nextInstalledManifest = {
    manifest_version: manifestStore.CURRENT_MANIFEST_VERSION,
    nogging_version: ctx.version,
    // Preserved files keep their previous baseline, never the local digest or
    // the unaccepted .nogging-new digest. Unknown baselines remain absent.
    files: { ...(ctx.installedManifest ? ctx.installedManifest.files : {}) },
  };
  // The Claude deny rules a run added stay recorded until `remove`.
  if (ctx.installedManifest && ctx.installedManifest.claude_deny_rules) {
    ctx.nextInstalledManifest.claude_deny_rules = [...ctx.installedManifest.claude_deny_rules];
  }
}

function recordInstalledManifest(ctx) {
  if (!ctx.nextInstalledManifest) return;
  const content = manifestStore.serializeManifest(ctx.nextInstalledManifest);
  fsops.writeFile(manifestStore.MANIFEST_REL_PATH, content, ctx);
}

function copyVerbatim(ctx) {
  prepareInstalledManifest(ctx);
  ctx.log.setClass('tools');
  for (const rel of manifest.verbatim) {
    const mode = manifest.executable.includes(rel) ? 0o755 : undefined;
    fsops.copyFile(src(ctx, rel), rel, ctx, { mode });
  }
  ctx.log.setClass('agents');
  for (const dir of manifest.verbatimDirs) {
    fsops.copyDir(src(ctx, dir.from), dir.to, ctx);
  }
}

// Remove the shipped files a release has retired. An unmodified one (it matches the
// digest recorded when it was installed) is deleted and leaves the manifest; a
// modified one is kept and reported once. `ctx.retiredGone` records the paths that
// are gone afterwards, which is what lets the settings merge drop a hook entry.
function retireFiles(ctx) {
  prepareInstalledManifest(ctx);
  ctx.log.setClass('tools');
  ctx.retiredGone = new Set();
  function removeEmptyTree(abs) {
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch (_) { return; }
    for (const entry of entries) if (entry.isDirectory()) removeEmptyTree(path.join(abs, entry.name));
    try { if (fs.readdirSync(abs).length === 0) fs.rmdirSync(abs); } catch (_) {}
  }
  for (const { path: rel } of manifest.retired) {
    const abs = path.join(ctx.targetRoot, rel);
    const directory = fs.existsSync(abs) && fs.lstatSync(abs).isDirectory();
    const prefix = `${rel.replace(/\/$/, '')}/`;
    const candidates = directory
      ? Object.keys(ctx.installedManifest.files).filter(file => file.startsWith(prefix))
      : [rel];
    for (const file of candidates) {
      const fileAbs = path.join(ctx.targetRoot, file);
      if (!fs.existsSync(fileAbs)) {
        delete ctx.nextInstalledManifest.files[file];
        ctx.retiredGone.add(file);
        continue;
      }
      const curDigest = manifestStore.hashFile(fileAbs);
      const recorded = manifestStore.getRecordedDigest(ctx.installedManifest, file);
      if (recorded && curDigest === recorded) {
        if (!ctx.dryRun) fs.unlinkSync(fileAbs);
        delete ctx.nextInstalledManifest.files[file];
        ctx.retiredGone.add(file);
        ctx.log.add('remove', file, 'retired');
        continue;
      }
      ctx.log.add('keep', file, 'retired, modified');
      (ctx.review ||= []).push({ kind: 'retired', path: file });
    }
    if (directory && !ctx.dryRun) removeEmptyTree(abs);
  }
  if (ctx.slug) retireRenderedUnits(ctx);
}

// The retired-file rule for rendered units (manifest.retiredUnits): one whose text, with this
// checkout's values put back as placeholders, is a template a release shipped is removed; any
// other is kept and reported.
function retireRenderedUnits(ctx) {
  const { unrender } = require('./systemd');
  ctx.log.setClass('units');
  // A service that could not be retired may run from a link to its rendered stub: keep it.
  const keep = Boolean(ctx.retirement && ctx.retirement.failures.length);
  for (const unit of manifest.retiredUnits) {
    const rel = unit.path.replace('{slug}', ctx.slug);
    const abs = path.join(ctx.targetRoot, rel);
    let stat;
    try { stat = fs.lstatSync(abs); } catch (_) { continue; }
    if (keep) {
      ctx.log.add('keep', rel, 'retired, kept while its service may still run');
      continue;
    }
    const canonical = stat.isFile() ? unrender(fs.readFileSync(abs, 'utf8'), ctx) : null;
    if (canonical != null && unit.templates.includes(manifestStore.sha256(canonical))) {
      if (!ctx.dryRun) fs.unlinkSync(abs);
      ctx.retiredGone.add(rel);
      ctx.log.add('remove', rel, 'retired');
      continue;
    }
    ctx.log.add('keep', rel, 'retired, modified');
    (ctx.review ||= []).push({ kind: 'retired', path: rel });
  }
}

function copyDocs(ctx) {
  prepareInstalledManifest(ctx);
  ctx.log.setClass('docs');
  for (const doc of manifest.docs) {
    fsops.copyFile(src(ctx, doc.from), doc.to, ctx);
  }
}

function renderScaffoldConfig(ctx, raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (_) {
    data = {};
  }
  data.name = ctx.repoName;
  data.nogging_version = ctx.version;
  return JSON.stringify(data, null, 2) + '\n';
}

function writeScaffold(ctx, { updating = false } = {}) {
  ctx.log.setClass('scaffold');
  for (const item of manifest.scaffold) {
    if (updating && !item.onUpdate) continue;
    let content = fs.readFileSync(src(ctx, item.from), 'utf8');
    if (item.transform === 'noggingConfig') {
      content = renderScaffoldConfig(ctx, content);
    }
    fsops.writeIfAbsent(item.to, content, ctx);
  }
}

// A v1.x install used `.specforge/` as its state root and
// `specforge_version` as the recorded-version key. If a target has that
// legacy root but no `.nogging/config.json` yet, `update` (and a re-run of
// `init`) would otherwise treat it as never installed and either refuse
// (update) or silently leave the old directory orphaned (init). Rename the
// whole directory once, carrying config, launch-profiles, launch-prompts,
// locks and state across, and rename the version key so recordVersion()
// naturally bumps it to the running Nogging version afterward.
function migrateLegacyStateRoot(ctx) {
  const legacyAbs = path.join(ctx.targetRoot, '.specforge');
  const currentAbs = path.join(ctx.targetRoot, '.nogging');
  if (fs.existsSync(currentAbs) || !fs.existsSync(legacyAbs)) return;
  ctx.log.setClass('scaffold');
  fs.renameSync(legacyAbs, currentAbs);
  const configAbs = path.join(currentAbs, 'config.json');
  if (fs.existsSync(configAbs)) {
    try {
      const data = JSON.parse(fs.readFileSync(configAbs, 'utf8'));
      if ('specforge_version' in data && !('nogging_version' in data)) {
        data.nogging_version = data.specforge_version;
        delete data.specforge_version;
      }
      fs.writeFileSync(configAbs, JSON.stringify(data, null, 2) + '\n');
    } catch (_) {
      // Malformed legacy config: leave it for recordVersion()/writeScaffold()
      // to sort out rather than aborting the migration over it.
    }
  }
  ctx.log.add('migrate', '.nogging', 'from legacy .specforge/ (v1.x state root)');
}

// Record accepted managed-file baselines and bump the configured package version.
function recordVersion(ctx) {
  ctx.log.setClass('merge');
  recordInstalledManifest(ctx);
  const rel = '.nogging/config.json';
  const cur = fsops.readTarget(rel, ctx);
  if (cur == null) return;
  let data;
  try {
    data = JSON.parse(cur);
  } catch (_) {
    return;
  }
  if (data.nogging_version === ctx.version) return;
  data.nogging_version = ctx.version;
  fsops.writeFile(rel, JSON.stringify(data, null, 2) + '\n', ctx);
}

// The one line `update` prints for a repository that never chose: a missing
// `session_dispatch.enabled` reads as on. Nothing is written, so an explicit value,
// `false` included, stays the repository's own, and it prints no line.
function dispatchDefaultNotice(ctx) {
  let data;
  try {
    data = JSON.parse(fsops.readTarget('.nogging/config.json', ctx));
  } catch (_) {
    return null;
  }
  const block = data ? data.session_dispatch : null;
  if (block && typeof block === 'object' && 'enabled' in block) return null;
  return 'Session dispatch is on: idle Leads get fixed nudges, CI is tracked and decisions wait in one digest ' +
    'for the orchestrator, with no model of its own; `session_dispatch.enabled: false` switches it off ' +
    '(docs/nogging/session-wake.md).';
}

// The one line `update` prints for a repository with no `testing` block. Nothing is
// written: the defaults apply, and a block of its own silences the line.
function testingDefaultNotice(ctx) {
  let data;
  try {
    data = JSON.parse(fsops.readTarget('.nogging/config.json', ctx));
  } catch (_) {
    return null;
  }
  if (data && 'testing' in data) return null;
  return '`nogg test` runs on its defaults here: set `testing.stages` in .nogging/config.json for your own ' +
    'test runners (docs/nogging/test-control.md).';
}

// Install the git hooks. scripts/install-hooks composes them with the Beads
// hooks when core.hooksPath is .beads/hooks; any other configured path is left
// unchanged and only warned about.
function installGitHooks(ctx) {
  ctx.log.setClass('tracker');
  if (ctx.noHooks) {
    ctx.log.add('skip', '.git/hooks', '--no-hooks');
    return;
  }
  const { spawnSync } = require('child_process');
  const hp = spawnSync('git', ['config', '--get', 'core.hooksPath'], {
    cwd: ctx.targetRoot,
    encoding: 'utf8',
  });
  const configured = (hp.stdout || '').trim();
  const gitPath = (args) => (spawnSync('git', ['rev-parse', '--path-format=absolute', ...args], {
    cwd: ctx.targetRoot, encoding: 'utf8' }).stdout || '').trim();
  const resolved = configured ? path.resolve(ctx.targetRoot, configured) : '';
  const commonHooks = path.join(gitPath(['--git-common-dir']), 'hooks');
  const supported = !configured || resolved === commonHooks ||
    resolved === path.join(ctx.targetRoot, '.beads', 'hooks');
  if (!supported) {
    ctx.warnings.push(
      `core.hooksPath is set to "${configured}", so Nogging's local Git hooks are not active;\n` +
        '  that path was left unchanged. Wire scripts/hooks/ into it yourself or clear\n' +
        '  core.hooksPath — see Nogging\'s docs/installation.md, "Caveat: core.hooksPath".',
    );
    return;
  }
  if (ctx.dryRun) {
    ctx.log.add('run', 'scripts/install-hooks', 'dry-run');
    return;
  }
  const r = spawnSync('scripts/install-hooks', [], { cwd: ctx.targetRoot, encoding: 'utf8' });
  ctx.log.add(r.status === 0 ? 'run' : 'warn', 'scripts/install-hooks', r.status === 0 ? undefined : 'failed');
  if (r.status !== 0) {
    const why = (r.stderr || '').trim();
    ctx.warnings.push(`scripts/install-hooks failed — install the git hooks manually.${why ? `\n  ${why}` : ''}`);
  }
}

// Run the installed `scripts/nogg doctor` checks plus a tracker check and
// print a single readiness verdict with a fix line per gap. The installer never
// installs system tools; this only tells the operator whether the repo is ready
// to plan. Returns the gaps (empty when ready); a dry run prints nothing.
function readinessVerdict(ctx, doctor = nextsteps.runDoctor(ctx.targetRoot)) {
  if (ctx.dryRun) return [];
  const gaps = nextsteps.collectGaps(ctx, doctor);
  process.stdout.write(`\n${nextsteps.verdictLines(gaps).join('\n')}\n`);
  return gaps;
}

// Initialize the Beads tracker in the target repo as the first install step.
// Idempotent, and never fatal: a missing `bd` or an unreachable backend is a
// warning that the readiness verdict will also surface.
function initBeads(ctx) {
  ctx.log.setClass('tracker');
  const rel = '.beads';
  if (ctx.noBeads) {
    ctx.log.add('skip', rel, '--no-beads');
    return;
  }
  if (fs.existsSync(path.join(ctx.targetRoot, rel))) {
    ctx.log.add('keep', rel, 'exists');
    return;
  }
  if (ctx.dryRun) {
    ctx.log.add('run', 'bd init', 'dry-run');
    return;
  }
  const { spawnSync } = require('child_process');
  const hadClaudeMd = fs.existsSync(path.join(ctx.targetRoot, 'CLAUDE.md'));
  const r = spawnSync('bd', ['init', '--init-if-missing', '--non-interactive'], {
    cwd: ctx.targetRoot,
    encoding: 'utf8',
  });
  if (r.error && r.error.code === 'ENOENT') {
    ctx.warnings.push('bd (Beads) is not installed — install it, then run `bd init` in this repo.');
    return;
  }
  if (r.status !== 0) {
    const first = ((r.stderr || r.stdout || '').trim().split('\n')[0]) || 'unknown error';
    ctx.warnings.push(`bd init failed (${first}) — run \`bd init\` once the backend is reachable.`);
    return;
  }
  ctx.log.add('run', 'bd init');
  require('./merge').dropBdClaudeMd(ctx, hadClaudeMd);
}

module.exports = {
  PKG_ROOT,
  packageVersion,
  slugify,
  makeContext,
  src,
  migrateLegacyStateRoot,
  readRecordedVersion,
  dispatchDefaultNotice,
  testingDefaultNotice,
  copyVerbatim,
  retireFiles,
  copyDocs,
  writeScaffold,
  prepareInstalledManifest,
  recordVersion,
  installGitHooks,
  initBeads,
  readinessVerdict,
};
