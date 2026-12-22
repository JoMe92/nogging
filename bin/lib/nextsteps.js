'use strict';

// The readiness verdict and the numbered next-steps block that end `init`,
// `update`, `remove` and the installer's `doctor` command. The verdict keeps
// its two first-line shapes (`Nogging is ready — …` and `Nogging is installed
// but not ready: <gap>; <gap>`); no later line repeats those prefixes.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { buildTable } = require('./preflight');

const TRACKER_GAP = 'uninitialized tracker (run `bd init`)';
// The very first commit of a fresh install holds the openspec/ scaffold; only the `install` writer
// passes the hooks for it, and only while HEAD has no openspec/ (docs/installation.md, no --no-verify).
const INSTALL_COMMIT_ITEM = 'Commit the scaffold through the hooks (first commit only, never `--no-verify`): ' +
  '`git add openspec && NOGGING_WRITER=install git commit -m "chore(install): scaffold openspec" ' +
  '-m "Nogging-Writer: install"`';
// The rest of the payload is no scaffold: after the install commit, `openspec/` exists, so the execution
// rule applies and the commit subject needs a real Bead token. One Bead covers the whole install.
const PAYLOAD_COMMIT_ITEM = 'Create one Bead for the install and commit the rest of the payload through the hooks, ' +
  'with its token in the subject (never `--no-verify`): `bd create "Install Nogging" -t task --silent` ' +
  'prints the Bead ID. Look at `git status` first and leave out files that are not from the install ' +
  '(your own, such as a `.env`): stage by path instead of `git add -A`. For a clean tree: ' +
  '`git add -A && git commit -m "chore(install): add the Nogging payload [<bead-id>]"`';
// T3 0.1.17 runs the t3.json setup script only after a person uses "Import from t3.json" in the
// project settings, once per project. Nogging never writes T3's data to do it, so until then the
// setup is run by hand in a new worktree (t3-foundation, Decision 8).
const T3_IMPORT_ITEM = 'In T3, use "Import from t3.json" in the project settings once, so T3 runs the ' +
  'Nogging worktree setup; until then run `./scripts/nogg t3 setup` by hand in each new worktree';
const PLAN_COMMAND = './scripts/nogg worktree plan <planning-id> <description>';
const DEFAULT_PROBE_TIMEOUT_MS = 3000;

function quickGuide(version) {
  return `https://github.com/JoMe92/nogging/blob/v${version}/README.md#quick-guide`;
}

// Runs the installed `scripts/nogg doctor` once and captures its output.
// Returns { present, error, status, stdout, stderr }.
function runDoctor(targetRoot) {
  if (!fs.existsSync(path.join(targetRoot, 'scripts', 'nogg'))) {
    return { present: false, error: null, status: null, stdout: '', stderr: '' };
  }
  const r = spawnSync('scripts/nogg', ['doctor'], { cwd: targetRoot, encoding: 'utf8' });
  return {
    present: true,
    error: r.error || null,
    status: r.status,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
  };
}

// Fix hints for the tools `doctor` checks by presence, taken from the
// preflight table so the two never drift apart.
function toolHints(version) {
  const byCmd = {};
  for (const row of buildTable(version).required) if (row.cmd) byCmd[row.cmd] = row.hint;
  return byCmd;
}

// A FAIL text, reduced to a gap and its fix line. Internal command lines
// (e.g. the `bd list …` probe) never reach the operator.
function normalizeFail(text, hints) {
  const raw = text.trim();
  if (/no beads database/i.test(raw)) return { gap: TRACKER_GAP, fix: 'run `bd init` in this repository' };
  if (/^[A-Za-z0-9._-]+$/.test(raw)) {
    const hint = hints[raw];
    return {
      gap: `${raw} not found`,
      fix: hint ? `install ${raw} — ${hint}` : `install ${raw}, then run ./scripts/nogg doctor`,
    };
  }
  let clause = raw.replace(/^(bd|git|dolt|openspec|python3?|scripts\/nogg)\s[^:]*:\s*/, '');
  clause = clause.replace(/^Error:\s*/i, '').split(/;| — /)[0].trim() || raw;
  return { gap: clause, fix: 'run ./scripts/nogg doctor for the details' };
}

// All gaps, deduplicated, each with its fix line. `doctor` is the captured
// result of runDoctor().
function collectGaps(ctx, doctor) {
  const hints = toolHints(ctx.version);
  const gaps = [];
  if (!fs.existsSync(path.join(ctx.targetRoot, '.beads'))) {
    gaps.push({ gap: TRACKER_GAP, fix: 'run `bd init` in this repository' });
  }
  if (!doctor.present) {
    gaps.push({ gap: 'scripts/nogg missing', fix: 're-run `init` to restore the tool scripts' });
  } else if (doctor.error) {
    gaps.push({ gap: 'scripts/nogg doctor could not run', fix: 'run ./scripts/nogg doctor yourself and read its error' });
  } else {
    let sawFail = false;
    for (const line of `${doctor.stdout}\n${doctor.stderr}`.split('\n')) {
      const m = line.match(/^FAIL\s+(.+)$/);
      if (!m) continue;
      sawFail = true;
      gaps.push(normalizeFail(m[1], hints));
    }
    if (!sawFail && doctor.status) {
      gaps.push({ gap: 'scripts/nogg doctor reported problems', fix: 'run ./scripts/nogg doctor for the details' });
    }
  }
  const seen = new Set();
  return gaps.filter((g) => (seen.has(g.gap) ? false : (seen.add(g.gap), true)));
}

// The verdict block: one verdict line, then one `fix:` line per gap.
function verdictLines(gaps) {
  if (gaps.length === 0) {
    return [`Nogging is ready — start your first plan with /plan or ${PLAN_COMMAND}.`];
  }
  return [
    `Nogging is installed but not ready: ${gaps.map((g) => g.gap).join('; ')}`,
    ...gaps.map((g) => `  fix: ${g.fix}`),
  ];
}

function probeTimeout(env) {
  const n = parseInt(env.NOGG_PREFLIGHT_TIMEOUT_MS, 10);
  return n > 0 ? n : DEFAULT_PROBE_TIMEOUT_MS;
}

// Best effort `systemctl --user is-enabled <unit>`: 'enabled', 'disabled' or
// 'unknown' (no systemctl, a timeout, no user bus, any other answer).
function unitState(name, env = process.env) {
  const r = spawnSync('systemctl', ['--user', 'is-enabled', name], {
    encoding: 'utf8',
    timeout: probeTimeout(env),
    env,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (r.error) return 'unknown';
  const out = (r.stdout || '').trim();
  if (r.status === 0 && (out === 'enabled' || out === 'enabled-runtime')) return 'enabled';
  if (out === 'disabled') return 'disabled';
  return 'unknown';
}

function unitActive(name, env = process.env) {
  const r = spawnSync('systemctl', ['--user', 'is-active', name], {
    encoding: 'utf8',
    timeout: probeTimeout(env),
    env,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return !r.error && r.status === 0 && (r.stdout || '').trim() === 'active';
}

// Timers whose service must be linked first, by the unit's name prefix.
const PAIRED_TIMERS = { 'nogg-loops-': 'loop scheduler', 'nogg-nightly-': 'nightly test' };
const pairedLabel = (unit) => {
  const prefix = Object.keys(PAIRED_TIMERS).find((name) => path.basename(unit.rel).startsWith(name));
  return prefix && PAIRED_TIMERS[prefix];
};
const pairedService = (unit) => unit.rel.replace(/\.timer$/, '.service');

function enableHint(unit, state) {
  const suffix = state === 'unknown' ? ' if not already enabled' : '';
  if (unit.kind === 'timer') {
    const label = pairedLabel(unit);
    if (label) {
      // Enabling a timer by path links only the timer; it refuses to start
      // until its service is on the unit search path too.
      return `Enable the ${label} timer${suffix}: ` +
        `\`systemctl --user link "$PWD/${pairedService(unit)}" && ` +
        `systemctl --user enable --now "$PWD/${unit.rel}"\``;
    }
    return `Enable the sync timer${suffix}: \`systemctl --user enable --now "$PWD/${unit.rel}"\``;
  }
  return `Enable the always-on Orchestration Agent${suffix}: ` +
    `\`systemctl --user enable --now "$PWD/${unit.rel}"\` and ` +
    `\`loginctl enable-linger ${process.env.USER || '<user>'}\` so it starts at boot without a login`;
}

// Returns the next-steps items as [{ text, optional }], required ones first.
// `command` is init | update | remove; `gaps` the verdict gaps (init/update).
function nextStepItems(ctx, command, gaps = [], env = process.env) {
  const required = [];
  const optional = [];
  const trackerGap = gaps.some((g) => g.gap === TRACKER_GAP);
  const dashboard = `nogg-dashboard-${ctx.slug}.service`;
  const dashboardEnabled = () => Boolean(ctx.slug) &&
    (unitState(dashboard, env) === 'enabled' || unitActive(dashboard, env));
  const resolve = () => {
    if (gaps.length === 0) return;
    required.push(`Resolve each gap above, following its fix line${trackerGap ? ' (`bd init` for the tracker)' : ''}.`);
  };
  const doctorItem = 'Check the installation: `./scripts/nogg doctor`';

  if (command === 'init') {
    resolve();
    required.push(doctorItem);
    required.push(INSTALL_COMMIT_ITEM);
    required.push(PAYLOAD_COMMIT_ITEM);
    if (ctx.targetRoot && fs.existsSync(path.join(ctx.targetRoot, 't3.json'))) required.push(T3_IMPORT_ITEM);
    required.push(
      `Start your first plan: \`/plan\` in Claude Code, or \`${PLAN_COMMAND}\`. ` +
        `Quick Guide: ${quickGuide(ctx.version)}`,
    );
    for (const unit of ctx.units) optional.push(enableHint(unit, 'disabled'));
  } else if (command === 'update') {
    if (dashboardEnabled()) {
      required.push(`Run \`./scripts/nogg dashboard service disable\` first to end the old dashboard exposure (${dashboard}).`);
    }
    const preserved = new Set((ctx.review || []).filter((r) => r.kind === 'preserve').map((r) => r.path));
    if (preserved.size > 0) {
      required.push(`Review each .nogging-new file (${preserved.size}), merge what you want, then delete it.`);
    }
    resolve();
    required.push(doctorItem);
    for (const unit of ctx.units) {
      const state = unitState(path.basename(unit.rel), env);
      if (state !== 'enabled') optional.push(enableHint(unit, state));
    }
  } else {
    // `service enable` writes this unit outside the manifest; only its own command
    // removes it together with the consent, so `remove` names that command.
    if (dashboardEnabled()) {
      required.push(`Run \`./scripts/nogg dashboard service disable\` first before removing: ${dashboard} is enabled.`);
    }
    for (const unit of ctx.units) {
      const linked = pairedLabel(unit) ? ` ${path.basename(pairedService(unit))}` : '';
      required.push(`Disable ${path.basename(unit.rel)} before the checkout is moved or deleted: ` +
        `\`systemctl --user disable --now ${path.basename(unit.rel)}${linked}\``);
    }
    if (ctx.nightlyWorktree) {
      required.push(`Remove the nightly test worktree: \`git worktree remove --force ${ctx.nightlyWorktree}\``);
    }
    required.push('Review the shared .gitignore entries and the Git hooks left behind; ownership cannot be inferred safely.');
    required.push('Commit the removal.');
  }
  return [
    ...required.map((text) => ({ text, optional: false })),
    ...optional.map((text) => ({ text, optional: true })),
  ];
}

function nextStepsLines(items) {
  if (items.length === 0) return [];
  return ['Next steps', ...items.map((it, i) => `  ${i + 1}. ${it.text}${it.optional ? ' (optional)' : ''}`)];
}

module.exports = {
  TRACKER_GAP,
  runDoctor,
  collectGaps,
  verdictLines,
  nextStepItems,
  nextStepsLines,
  normalizeFail,
};
