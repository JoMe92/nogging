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

# Exercise the actual template's run block against a base that advanced after
# the PR event. Base-only history merged into the PR must not be rechecked.
workflow="$root/templates/ci/nogging-openspec.yml"
python3 - "$workflow" "$snapshot/workflow-run" <<'PY'
import re, sys
from pathlib import Path
text = Path(sys.argv[1]).read_text()
assert re.search(r'^\s+BASE_REF: \$\{\{ github\.base_ref \}\}\s*$', text, re.M)
assert 'github.event.pull_request.base.sha' not in text
match = re.search(r'^        run: \|\n((?:          .*\n)+)', text, re.M)
assert match, 'workflow run block missing'
Path(sys.argv[2]).write_text('set -euo pipefail\n' + ''.join(line[10:] for line in match.group(1).splitlines(keepends=True)))
PY
repo="$snapshot/workflow-repo"
git init -q -b main "$repo"
git -C "$repo" config user.name Test
git -C "$repo" config user.email test@example.com
mkdir -p "$repo/scripts" "$repo/openspec"
cp "$root/scripts/check-openspec-writes" "$repo/scripts/"
cp -R "$root/scripts/lib" "$repo/scripts/"
git -C "$repo" add .
git -C "$repo" commit -qm initial
stale="$(git -C "$repo" rev-parse HEAD)"
git -C "$repo" checkout -qb feature
printf 'feature\n' > "$repo/feature"
git -C "$repo" add feature
git -C "$repo" commit -qm feature
git -C "$repo" checkout -q main
printf 'base change\n' > "$repo/openspec/base.md"
git -C "$repo" add openspec/base.md
git -C "$repo" commit -qm 'base change without trailer'
git -C "$repo" checkout -q feature
git -C "$repo" merge -q --no-ff main -m 'merge updated base'
git -C "$repo" remote add origin "$repo"
if (cd "$repo" && scripts/check-openspec-writes "$stale" > /dev/null 2>&1); then
  fail 'stale base did not include the base-only OpenSpec commit'
fi
(cd "$repo" && BASE_REF=main bash "$snapshot/workflow-run") || fail 'workflow rejected an updated base'
printf 'unauthorized\n' > "$repo/openspec/feature.md"
git -C "$repo" add openspec/feature.md
git -C "$repo" commit -qm 'unauthorized feature change'
if (cd "$repo" && BASE_REF=main bash "$snapshot/workflow-run" > /dev/null 2>&1); then
  fail 'workflow accepted an unauthorized feature commit'
fi

node <<'NODE'
const pkg = require('./package.json');
const broad = new Set(['bin', 'docs', 'scripts', 'templates', '.agents']);
for (const entry of pkg.files) {
  if (broad.has(entry) || entry.startsWith('!')) {
    throw new Error(`package files must be an explicit allowlist, found ${entry}`);
  }
}
NODE

npm_config_cache="$snapshot/.npm-cache" npm pack --dry-run --json >"$pack_json"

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

// Every agent guide of the package ships under docs/nogging, so a new guide cannot be left out.
const guides = fs.readdirSync('docs').filter(name => /^using-with-.+\.md$/.test(name));
if (!guides.length) throw new Error('no docs/using-with-*.md page found to compare');
for (const name of guides) {
  const shipped = manifest.docs.find(item => item.from === `docs/${name}`);
  if (!shipped) throw new Error(`docs/${name} has no reference-docs entry in bin/lib/manifest.js`);
  if (shipped.to !== `docs/nogging/${name}`) throw new Error(`docs/${name} is installed as ${shipped.to}`);
}

// The retired dashboard shim remains only to refuse old commands and clean old exposure.
const dashboardUnits = manifest.systemd.filter(item => /dashboard/.test(item.from) || /dashboard/.test(item.to));
if (dashboardUnits.length) {
  throw new Error(`manifest.systemd must not render a dashboard unit: ${dashboardUnits.map(i => i.to).join(', ')}`);
}
for (const [module, what] of [['scripts/lib/ceremony_cli.py', 'the ceremony commands'],
                               ['scripts/lib/testing_cli.py', 'the test and run-quiet commands'],
                               ['scripts/lib/worktree_cli.py', 'the worktree and pr commands'],
                               ['scripts/lib/doctor_cli.py', 'the doctor command'],
                               ['scripts/lib/recover_cli.py', 'the recover command'],
                               ['scripts/lib/console_sources_cli.py', 'the Console readers'],
                               ['scripts/lib/evidence_roadmap_cli.py', 'the evidence and roadmap commands'],
                               ['scripts/lib/console_send_cli.py', 'the ticket chat-send verb and the image copies'],
                               ['scripts/lib/console_watch_transport.py', 'the live watch transport'],
                               ['scripts/lib/console_watch_diff.py', 'the live watch comparison'],
                               ['scripts/lib/console_watch_sources.py', 'the live watch input reads'],
                               ['scripts/lib/spec_ids.py', 'the shared OpenSpec identifier rules'],
                               ['scripts/lib/console_ids.py', 'the Console API identifiers'],
                               ['scripts/lib/bead_id.py', 'the CLI Bead id rule'],
                               ['scripts/lib/pull_request.py', 'the pull request grammar, lookup and cache'],
                               ['scripts/lib/acceptance_report.py', 'the acceptance report name and signature state'],
                               ['scripts/lib/task_mapping.py', 'the task-mapping check at a base'],
                               ['scripts/lib/discoveries_cli.py', 'the discoveries command and the acknowledgement ledger'],
                               ['scripts/lib/console_planner_cli.py', 'the Planner host builders and login probes'],
                               ['scripts/lib/orchestrator_cli.py', 'the orchestrator CLI helpers'],
                               ['scripts/lib/token_usage_cli.py', 'the token usage CLI helpers'],
                               ['scripts/lib/bead_cli.py', 'the bead context, progress and discovery wiring'],
                               ['scripts/lib/console_chat_time.py', 'the chat source-time rule'],
                               ['scripts/lib/console_chat_unread.py', 'the chat unread reader'],
                               ['scripts/lib/console_chat_source.py', 'the chat transcript lookup'],
                               ['scripts/lib/console_chat_paging.py', 'the chat backward reading rules'],
                               ['scripts/lib/console_chat_snapshot.py', 'the chat snapshot and resume rules'],
                               ['scripts/lib/console_chat_display.py', 'the chat display sanitization'],
                               ['scripts/lib/console_chat_sender.py', 'the chat sender and paste rule'],
                               ['scripts/lib/console_chat_images.py', 'the chat inline-image removal'],
                               ['scripts/lib/console_chat_image_copy.py', 'the worktree image copy for Planners and Leads'],
                               ['scripts/lib/console_chat_lines.py', 'the chat transcript line processing'],
                               ['scripts/lib/console_chat_adapters.py', 'the chat runtime row adapters'],
                               ['scripts/lib/console_attention_sessions.py', 'the attention session reader']]) {
  if (!manifest.verbatim.includes(module) || !packed.has(module)) {
    throw new Error(`${module} (${what} and their help) must ship with init and update`);
  }
}
// t3-remove-console (TASK-T3R-006): no Console file ships, and `update` retires the 3.x tree.
if (manifest.verbatimDirs.some(item => item.from === 'console' || item.to === 'console') ||
    [...packed].some(file => file === 'console' || file.startsWith('console/')) ||
    !manifest.retired.some(item => item.path === 'console')) {
  throw new Error('the Console tree must not ship, and update must retire an installed one');
}
// lean-instruction-set (TASK-LIS-008): only the code reviewer is defined, in the repository and the
// packed package, and `update` retires an installed copy of the five removed definitions.
const REMOVED_SPECIALISTS = ['architect', 'backend-engineer', 'frontend-engineer', 'test-runner', 'ui-ux-designer'];
const agentsPacked = [...packed].filter(file => file.startsWith('.claude/agents/')).sort();
const agentsRepo = fs.readdirSync('.claude/agents').sort();
if (JSON.stringify(agentsPacked) !== JSON.stringify(['.claude/agents/code-reviewer.md']) ||
    JSON.stringify(agentsRepo) !== JSON.stringify(['code-reviewer.md'])) {
  throw new Error(`Only the code reviewer is defined: packed ${agentsPacked.join(', ')}; repository ${agentsRepo.join(', ')}`);
}
for (const type of REMOVED_SPECIALISTS) {
  if (!manifest.retired.some(item => item.path === `.claude/agents/${type}.md`)) {
    throw new Error(`update must retire an installed .claude/agents/${type}.md`);
  }
}
if (!manifest.verbatim.includes('scripts/lib/dashboard_retired.py')) {
  throw new Error('scripts/lib/dashboard_retired.py must ship with init and update');
}
if (manifest.verbatim.includes('scripts/lib/dashboard_service.py') ||
    manifest.verbatimDirs.some(item => item.from === 'scripts/dashboard')) {
  throw new Error('retired dashboard implementation and shell must not ship');
}
// t3-remove-console (TASK-T3R-005): the installer carries the service retirement and renders no
// Console unit stub; the stub is a retired rendered unit.
if (!packed.has('bin/lib/retire.js')) throw new Error('bin/lib/retire.js (the service retirement) must ship');
if (packed.has('templates/systemd/nogg-console.service.tmpl') ||
    manifest.systemd.some(item => item.to.includes('nogg-console-')) ||
    !manifest.retiredUnits.some(item => item.path === 'systemd/nogg-console-{slug}.service')) {
  throw new Error('the Console unit stub must not ship or render, and update must retire a rendered one');
}
if (!manifest.retired.some(item => item.path === 'scripts/dashboard') ||
    !manifest.retired.some(item => item.path === 'scripts/lib/dashboard_service.py')) {
  throw new Error('update must retire the old dashboard shell and service module');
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

# The history check and example workflow are installed without activating CI.
consumer="$snapshot/.consumer"
mkdir -p "$consumer/.github/workflows"
git -C "$consumer" init -q
printf 'existing workflow\n' > "$consumer/.github/workflows/existing.yml"
(cd "$consumer" && node "$snapshot/bin/cli.js" init --no-beads --no-hooks --no-systemd >/dev/null)
for prompt in ready-work progress-report issue-triage security-review; do
  file="$consumer/.nogging/templates/t3/schedules/$prompt.md"
  test -f "$file" || fail "missing T3 schedule $prompt"
  grep -qi 'never merge' "$file" || fail "$prompt permits merging"
  grep -qi 'never write `openspec/`' "$file" || fail "$prompt permits OpenSpec writes"
done
# TASK-TCO-003: the T3 orchestrator role is installed beside the schedules, within 60 lines.
role="$consumer/.nogging/templates/t3/roles/orchestrator.md"
test -f "$role" || fail 'missing the T3 orchestrator role'
test "$(wc -l <"$role")" -le 60 || fail 'the installed T3 orchestrator role is over 60 lines'
cmp "$snapshot/templates/t3/roles/orchestrator.md" "$role" || fail 'the installed T3 orchestrator role differs from the package'
test -x "$consumer/scripts/check-openspec-writes" || fail 'history check is not installed executable'
cmp "$snapshot/templates/ci/nogging-openspec.yml" "$consumer/.nogging/templates/ci/nogging-openspec.yml" || fail 'CI template was not installed'
test "$(find "$consumer/.github" -type f | wc -l)" -eq 1 || fail 'init wrote a workflow'
test "$(<"$consumer/.github/workflows/existing.yml")" = 'existing workflow' || fail 'init modified an existing workflow'

# TASK-AJH-001: the installed reader runs the unread path from the packed files alone.
installed="$snapshot/.installed"
node -e 'for (const f of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[0].files) console.log(f.path)' "$pack_json" |
  grep '^scripts/lib/.*\.py$' | while read -r file; do
    mkdir -p "$installed/$(dirname "$file")"; cp "$file" "$installed/$file"
  done
PYTHONPATH="$installed/scripts/lib" PYTHONDONTWRITEBYTECODE=1 python3 - "$installed" <<'PY' || fail 'the installed chat reader cannot answer an unread read'
import json, sys
from pathlib import Path
import console_api_chat as chat
home = Path(sys.argv[1]) / "home"
ident = "123e4567-e89b-42d3-a456-426614174000"
path = home / ".claude" / "projects" / "-tmp-project" / f"{ident}.jsonl"
path.parent.mkdir(parents=True)
head = "".join(json.dumps({"type": "user", "message": {"role": "user", "content": "q" * 1000}}) + "\n"
               for _ in range(2000))
reply = json.dumps({"type": "assistant", "message": {"role": "assistant", "content": "reply"}}) + "\n"
path.write_text(head + reply)
record = {"name": "sf-lead-1", "role": "lead", "agent": "claude", "working_dir": "/tmp/project",
          "claude_session_id": ident}
answer = chat.unread_data([record], home=home, codex_home=home / ".codex",
                          redact=lambda v: v, scrub_secrets=lambda v: v)
assert answer["conversations"][0]["newest"] == len(head) + len(reply) and not answer["conversations"][0]["unknown"], answer
assert answer["conversations"][0]["identity"]["conversation"] == ident, answer
# TASK-AJZ-001: the installed reader resolves the transcript through the shipped console_chat_source.
import console_chat_source as csrc
assert csrc.__file__.startswith(sys.argv[1]), csrc.__file__
assert chat._source(record, home=home, codex_home=home / ".codex")[0] == path
# TASK-AJW-001: the installed reader pages backwards through console_chat_paging.
import os
fd = os.open(path, os.O_RDONLY)
try:
    page, older = chat._page_before(fd, len(head), chat.claude_message, len(head) + len(reply))
finally:
    os.close(fd)
assert len(page) == chat.MAX_PAGE_MESSAGES and older is not None and page[-1]["cursor"] <= len(head), (len(page), older)
# TASK-AKA-001: the installed reader answers a snapshot through the shipped console_chat_snapshot.
import console_chat_snapshot as csnap
assert csnap.__file__.startswith(sys.argv[1]), csnap.__file__
snap = chat.chat_data([record], "sf-lead-1", home=home, codex_home=home / ".codex",
                      redact=lambda v: v, scrub_secrets=lambda v: v)
assert snap["messages"][-1]["text"] == "reply" and snap["older"] is not None, snap.get("older")
PY

printf 'clean package manifest: ok\n'
