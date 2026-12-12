#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
snapshot="$(mktemp -d)"
pack_json="$(mktemp)"
trap 'rm -rf "$snapshot"; rm -f "$pack_json"' EXIT

# checkout-index produces a detached, clean tree from exactly the content that
# would be committed. CI exercises HEAD; maintainers can stage a proposed
# manifest and get the same clean-tree package inspection before committing.
git -C "$root" checkout-index --all --prefix="$snapshot/"
cd "$snapshot"

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

# The dashboard's fonts, licence and logo are copies: docs/assets is not packaged.
for asset in \
  fonts/OFL.txt fonts/poppins-latin-400-normal.woff2 fonts/poppins-latin-500-normal.woff2 \
  fonts/poppins-latin-600-normal.woff2 fonts/poppins-latin-700-normal.woff2 \
  images/apple-touch-icon.png images/favicon.svg images/nogging-mark.svg images/nogging-mark-dark.svg
do
  cmp "docs/assets/$asset" "scripts/dashboard/$asset" \
    || fail "scripts/dashboard/$asset drifted from docs/assets/$asset"
done

node <<'NODE'
const pkg = require('./package.json');
const broad = new Set(['bin', 'docs', 'scripts', 'templates', '.agents']);
for (const entry of pkg.files) {
  if (broad.has(entry) || entry.startsWith('!')) {
    throw new Error(`package files must be an explicit allowlist, found ${entry}`);
  }
}
NODE

npm pack --dry-run --json >"$pack_json"

node - "$pack_json" <<'NODE'
const fs = require('fs');
const manifest = require('./bin/lib/manifest');
const report = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))[0];
const packed = new Set(report.files.map(file => file.path));

const required = [
  'package.json', 'LICENSE', 'README.md', 'SECURITY.md',
  'THIRD_PARTY_NOTICES.md', 'AGENTS.md', 'bin/cli.js',
  'docs/installation.md', 'docs/security-model.md', 'docs/using-with-pi.md',
  'openspec/config.yaml', '.pi/extensions/nogging-beads.ts',
  // The Pi extensions every supervised Pi launch loads (session-launch).
  '.pi/extensions/nogging-guard.ts', '.pi/extensions/nogging-lifecycle.ts',
  '.pi/extensions/nogging-context.ts', '.pi/extensions/nogging-specialists.ts',
  '.pi/nogging/specialist-layer/hook', '.pi/nogging/specialist-layer/bin/git', '.pi/nogging/specialist-layer/bin/bd',
  '.pi/nogging/specialist-layer/bin/refuse',
  ...manifest.verbatim,
  ...manifest.scaffold.map(item => item.from),
  ...manifest.docs.map(item => item.from),
  ...manifest.systemd.map(item => item.from),
];

for (const dir of manifest.verbatimDirs) {
  const walk = path => {
    for (const entry of fs.readdirSync(path, {withFileTypes: true})) {
      const child = `${path}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else required.push(child);
    }
  };
  walk(dir.from);
}

// The installer writes no dashboard unit: `nogg dashboard service enable` is its only writer.
const dashboardUnits = manifest.systemd.filter(item => /dashboard/.test(item.from) || /dashboard/.test(item.to));
if (dashboardUnits.length) {
  throw new Error(`manifest.systemd must not render a dashboard unit: ${dashboardUnits.map(i => i.to).join(', ')}`);
}
if (!manifest.verbatim.includes('scripts/lib/dashboard_service.py')) {
  throw new Error('scripts/lib/dashboard_service.py must ship with init and update');
}

const missing = [...new Set(required)].filter(path => !packed.has(path));
if (missing.length) {
  console.error(missing.join('\n'));
  throw new Error('required runtime or user-documentation payload is absent');
}

const forbidden = [...packed].filter(path =>
  path.startsWith('docs/source/') ||
  path.startsWith('docs/acceptance/') ||
  path.startsWith('docs/product-identity/') ||
  path.startsWith('docs/security/') ||
  path.startsWith('systemd/') ||
  path.startsWith('.github/') ||
  path.startsWith('.beads/') ||
  path.startsWith('.nogging/state/') ||
  path.startsWith('openspec/changes/') ||
  path.includes('__pycache__/') ||
  /\.py[co]$/.test(path)
);
if (forbidden.length) {
  console.error(forbidden.join('\n'));
  throw new Error('package contains internal, generated, cached, or acceptance data');
}

// Every module of scripts/ that an installed script imports is installed too. `nogg` imports
// most modules inside a function, so a missing one only fails when its verb runs: v3.10.0 shipped
// without the modules behind the Cockpit, the Graph and the Board's actions.
const installed = new Set(manifest.verbatim);
const imported = new Set();
for (const script of installed) {
  if (!(script === 'scripts/nogg' || /^scripts\/.*\.py$/.test(script))) continue;
  const source = fs.readFileSync(script, 'utf8');
  const statements = /^[ \t]*(?:from[ \t]+([A-Za-z_]\w*)[ \t]+import\b|import[ \t]+([A-Za-z_][\w \t,]*))/gm;
  for (const [, from, list] of source.matchAll(statements)) {
    for (const name of (from ?? list).split(',').map(part => part.trim().split(/[ \t]/)[0])) {
      for (const candidate of [`scripts/lib/${name}.py`, `scripts/${name}.py`]) {
        if (fs.existsSync(candidate) && !installed.has(candidate)) imported.add(`${candidate} (imported by ${script})`);
      }
    }
  }
}
if (imported.size) {
  console.error([...imported].sort().join('\n'));
  throw new Error('an installed script imports a module that init and update do not install');
}
NODE

printf 'clean package manifest: ok\n'
