'use strict';

// The Nogging skills (lean-instruction-set TASK-LIS-002, design Decision 3): one source,
// `templates/skills/`, installed under every skill root in every `ceremony.mode`. The mode
// governs triage and lanes only; it no longer chooses instruction text or skills.

const fs = require('fs');
const path = require('path');

const manifest = require('./manifest');
const fsops = require('./fsops');

// Every skill file of the one source, as { src, rels }: one destination per skill root.
function skillFiles(pkgRoot) {
  const out = [];
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const childAbs = path.join(abs, entry.name);
      const childRel = path.posix.join(rel, entry.name);
      if (entry.isDirectory()) walk(childAbs, childRel);
      else if (entry.isFile()) {
        out.push({ src: childAbs, rels: manifest.skills.roots.map((root) => path.posix.join(root, childRel)) });
      }
    }
  };
  walk(path.join(pkgRoot, manifest.skills.from), '');
  return out;
}

// Install every skill under every root. A local edit is kept as a verbatim file is
// (`<file>.nogging-new` beside it), so an operator's change survives an update.
function installSkills(ctx) {
  ctx.log.setClass('agents');
  for (const file of skillFiles(ctx.pkgRoot)) {
    for (const rel of file.rels) fsops.copyFile(file.src, rel, ctx);
  }
}

module.exports = { skillFiles, installSkills };
