'use strict';

const fs = require('fs');
const path = require('path');

const manifest = require('./manifest');
const fsops = require('./fsops');

// `text` as a unit file can carry it: a quote, a backslash, a dollar sign, a control character (a
// newline among them) or edge whitespace has no safe form and is refused; `%` is escaped.
function unitValue(text, what) {
  // eslint-disable-next-line no-control-regex
  if (/["\\$\x00-\x1f\x7f]/.test(text) || text !== text.trim()) {
    throw new Error(`refusing to render the systemd units: the ${what} ${JSON.stringify(text)} holds a character ` +
      'a unit file cannot carry safely; move the checkout to a plain path, or install with --no-systemd');
  }
  return text.replace(/%/g, '%%');
}

// A rendered unit's text with this checkout's values put back as the template's placeholders,
// the inverse of render(), or null when the checkout has no unit-safe form (then no unit was
// ever rendered for it). A retired rendered unit is unmodified when this equals a shipped
// template, which the installed manifest cannot say: rendered units are not recorded there.
function unrender(text, ctx) {
  let workdir;
  let name;
  try {
    workdir = unitValue(ctx.targetRoot, 'checkout path');
    name = unitValue(ctx.repoName, 'repository name');
  } catch {
    return null;
  }
  return text
    .split(workdir).join('{{WORKDIR}}')
    .split(`"${path.dirname(workdir)}"`).join('"{{WORKTREES}}"')
    .split(`(${name})`).join('({{NAME}})');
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

module.exports = { render, renderSystemd, unitValue, unrender };
