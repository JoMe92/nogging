'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const manifest = require('./manifest');
const fsops = require('./fsops');

// `text` as a unit file can carry it, as console/server/service.js unitValue() decides (a
// test keeps the two in step): a quote, a backslash, a dollar sign, a control character (a
// newline among them) or edge whitespace has no safe form and is refused; `%` is escaped.
function unitValue(text, what) {
  // eslint-disable-next-line no-control-regex
  if (/["\\$\x00-\x1f\x7f]/.test(text) || text !== text.trim()) {
    throw new Error(`refusing to render the systemd units: the ${what} ${JSON.stringify(text)} holds a character ` +
      'a unit file cannot carry safely; move the checkout to a plain path, or install with --no-systemd');
  }
  return text.replace(/%/g, '%%');
}

// The home directory of this user's passwd entry, which systemd's ProtectHome= and %h follow.
function passwdHome() {
  try {
    return os.userInfo().homedir || null;
  } catch {
    return null;
  }
}

// Why ReadWritePaths= on the checkout's parent would void the Console unit's confinement, or
// null: as console/server/service.js writableParentProblem(), which refuses to enable it (`/`,
// a directory that is or holds a home directory, or one that is, holds or lies in ~/.config,
// $XDG_CONFIG_HOME, ~/.local or ~/.ssh, for the environment's home and the passwd entry's).
function writableParentProblem(workdir, env = {}, passwd = passwdHome()) {
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  const within = (p, dir) => p === dir || p.startsWith(dir.endsWith('/') ? dir : `${dir}/`);
  const parent = real(path.dirname(path.resolve(workdir)));
  if (parent === '/') return `the checkout ${workdir} sits directly in /, so the unit would make the whole file system writable`;
  const homes = [...new Set([env.HOME, passwd].filter((home) => home && path.isAbsolute(home)).map(real))];
  for (const home of homes) {
    if (within(home, parent)) {
      return `the checkout ${workdir} sits directly in ${parent}, which holds your home directory, so the unit would make your home directory writable`;
    }
  }
  const sensitive = homes.flatMap((home) => ['.config', '.local', '.ssh'].map((name) => path.join(home, name)));
  if (env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)) sensitive.push(env.XDG_CONFIG_HOME);
  for (const dir of [...new Set(sensitive.map(real))]) {
    if (within(parent, dir) || within(dir, parent)) {
      return `the checkout ${workdir} sits in ${parent}, so the unit would make ${dir} writable`;
    }
  }
  return null;
}

function render(tmpl, ctx) {
  const workdir = unitValue(ctx.targetRoot, 'checkout path');
  return tmpl
    .replace(/\{\{WORKDIR\}\}/g, () => workdir)
    .replace(/\{\{WORKTREES\}\}/g, () => path.dirname(workdir))
    .replace(/\{\{SLUG\}\}/g, () => ctx.slug)
    .replace(/\{\{NAME\}\}/g, () => unitValue(ctx.repoName, 'repository name'));
}

// Render the systemd sync service + timer with the target repo's absolute path
// and a per-repo slug so units for different repos never collide.
function renderSystemd(ctx) {
  ctx.log.setClass('units');
  if (ctx.noSystemd) {
    ctx.log.add('skip', 'systemd/', '--no-systemd');
    return;
  }
  const written = [];
  for (const item of manifest.systemd) {
    const tmpl = fs.readFileSync(path.join(ctx.pkgRoot, item.from), 'utf8');
    const problem = tmpl.includes('{{WORKTREES}}') && writableParentProblem(ctx.targetRoot, process.env);
    if (problem) {
      ctx.warnings.push(`the Console unit cannot be confined: ${problem}; \`nogg console service enable\` refuses this checkout: move it one directory down, for example into ~/src/`);
    }
    const dest = item.to.replace('{slug}', ctx.slug);
    fsops.writeFile(dest, render(tmpl, ctx), ctx);
    written.push(dest);
  }
  // The next-steps block (nextsteps.js) names the units that can be enabled.
  for (const rel of written) {
    if (rel.endsWith('.timer')) ctx.units.push({ kind: 'timer', rel });
    else if (path.basename(rel).startsWith('nogg-orchestrator-')) ctx.units.push({ kind: 'orchestrator', rel });
  }
}

module.exports = { render, renderSystemd, unitValue, writableParentProblem };
