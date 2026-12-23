#!/usr/bin/env bash
# Focused checks for the installer CLI (bin/cli.js).
#
# Node is required to exercise the CLI. The repository test runner is otherwise
# offline and bash-only, so when node is absent this test skips with a PASS
# rather than failing the suite.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cli="$root/bin/cli.js"
# The nested consumers below must skip the shipped self-tests by default.
unset NOGG_SELFTEST

if ! command -v node >/dev/null 2>&1; then
  echo "ok   - skipped (node not installed)"
  echo "all installer CLI checks passed"
  exit 0
fi

fail=0
check() { # <description> <test-expr...>
  local desc="$1"; shift
  if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi
}

expected_version=$(node -p "require('$root/package.json').version")
check "version subcommand matches package" \
  test "$(node "$cli" version)" = "$expected_version"
check "--version matches package" \
  test "$(node "$cli" --version)" = "$expected_version"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# update and remove retire a Console or dashboard unit they find in the user unit directory: every
# run here looks in an empty one of its own, never the host's (t3-remove-console, Decision 3).
export XDG_CONFIG_HOME="$work/xdg-config"

# --- init into a fresh repo -------------------------------------------------
repo="$work/fresh"
mkdir -p "$repo"
git -C "$repo" init -q

( cd "$repo" && node "$cli" init --no-beads --dry-run >/dev/null )
check "dry-run writes nothing" [ -z "$(find "$repo" -type f -not -path '*/.git/*')" ]

( cd "$repo" && node "$cli" init --no-beads >/dev/null )
check "tool bridge installed"      test -f "$repo/scripts/nogg"
check "install-hooks installed"    test -f "$repo/scripts/install-hooks"
check "boundary hook installed"    test -f "$repo/scripts/hooks/pre-tool-use-openspec-guard"
check "retired lead-launch guard hook is not installed" test ! -e "$repo/scripts/hooks/pre-tool-use-lead-launch-guard"
check "bridge is executable"       test -x "$repo/scripts/nogg"
check "skills copied"              test -f "$repo/.agents/skills/planning-interview/SKILL.md"
check "retired skills are not installed" bash -c 'for d in openspec-propose openspec-explore beads planner-handoff; do test ! -e "$1/.agents/skills/$d" && test ! -e "$1/.claude/skills/$d" || exit 1; done; test ! -e "$1/.agents/skills/.openspec-target"' _ "$repo"
check "all Claude agents installed" diff -qr "$root/.claude/agents" "$repo/.claude/agents"
check "all Claude commands installed" diff -qr "$root/.claude/commands" "$repo/.claude/commands"
check "orchestrator permissions example template shipped" test -f "$repo/templates/claude/orchestrator-permissions.example.json"
check "init never injects orchestrator permissions template into settings" bash -c "! grep -q 'git push --force' '$repo/.claude/settings.json'"
check "launch profiles shipped"    test -f "$repo/.nogging/launch-profiles/restricted.json"
check "launch profiles ship trusted" test -f "$repo/.nogging/launch-profiles/trusted.json"
check "launch profiles ship codex fragments" test -f "$repo/.nogging/launch-profiles/restricted.codex.toml"
check "launch profiles ship trusted codex fragment" test -f "$repo/.nogging/launch-profiles/trusted.codex.toml"
check "launch profiles ship pi fragments" test -f "$repo/.nogging/launch-profiles/restricted.pi.toml"
check "launch profiles ship trusted pi fragment" test -f "$repo/.nogging/launch-profiles/trusted.pi.toml"
check "pi guard extension installed" test -f "$repo/.pi/extensions/nogging-guard.ts"
check "pi prompt plan.md installed"    test -f "$repo/.pi/prompts/plan.md"
check "pi prompt discovery-review.md installed" test -f "$repo/.pi/prompts/discovery-review.md"
check "pi prompt sync-now.md installed" test -f "$repo/.pi/prompts/sync-now.md"
check "pi glm-usage extension installed" test -f "$repo/.pi/nogging/extensions/glm-usage/index.ts"
check "pi extension home README installed" test -f "$repo/.pi/nogging/README.md"
check "init scaffolds pi_extensions empty and enables nothing" \
  node -e "const c=require('$repo/.nogging/config.json'); process.exit(Array.isArray(c.pi_extensions) && c.pi_extensions.length===0 ? 0 : 1)"
check "launch prompts shipped"     test -f "$repo/.nogging/launch-prompts/autonomous.md"
check "planning prompt shipped" test -f "$repo/.nogging/launch-prompts/planning.md"
check "reference docs under docs/nogging" test -f "$repo/docs/nogging/architecture.md"
check "codex guide under docs/nogging" test -f "$repo/docs/nogging/using-with-codex.md"
check "pi guide under docs/nogging" test -f "$repo/docs/nogging/using-with-pi.md"
check "t3 guide under docs/nogging equals the package page" \
  cmp -s "$root/docs/using-with-t3.md" "$repo/docs/nogging/using-with-t3.md"
check "every agent guide of the package is installed under docs/nogging" \
  bash -c 'for g in "$1"/docs/using-with-*.md; do cmp -s "$g" "$2/docs/nogging/$(basename "$g")" || exit 1; done' _ "$root" "$repo"
check "security guide under docs/nogging" test -f "$repo/docs/nogging/security-model.md"
check "compatibility guide under docs/nogging" test -f "$repo/docs/nogging/compatibility.md"
check "codex execpolicy floor installed" test -f "$repo/.codex/rules/nogging.rules"
check "codex floor keeps the always-on classes" \
  grep -Eq 'pattern=\["sudo"\]' "$repo/.codex/rules/nogging.rules"
check "codex floor keeps mkfs + variants" \
  grep -q 'mkfs.ext4' "$repo/.codex/rules/nogging.rules"
check "codex floor keeps the network-fetch classes" \
  grep -Eq 'pattern=\["curl"\]' "$repo/.codex/rules/nogging.rules"
check "codex floor no longer carries a git push rule (restricted-profile / sandbox concern)" \
  bash -c "! grep -Eq '^[[:space:]]*(prefix|regex)_rule.*push' '$repo/.codex/rules/nogging.rules'"
check "codex prompt plan.md installed"    test -f "$repo/.codex/prompts/plan.md"
check "codex prompt discovery-review.md installed" test -f "$repo/.codex/prompts/discovery-review.md"
check "codex prompt sync-now.md installed" test -f "$repo/.codex/prompts/sync-now.md"
check "AGENTS.md carries a Tool notes section" grep -q 'Tool notes' "$repo/AGENTS.md"
check "AGENTS.md Tool notes labels Claude Code"  grep -q 'Claude Code' "$repo/AGENTS.md"
check "AGENTS.md Tool notes labels Codex"        grep -q 'Codex' "$repo/AGENTS.md"
check "AGENTS.md Tool notes labels Pi"  grep -q '.pi/extensions/nogging-guard.ts' "$repo/AGENTS.md"
check "openspec scaffold written"  test -f "$repo/openspec/config.yaml"
check "project.md scaffold written" test -f "$repo/openspec/project.md"
check "config.json written"        test -f "$repo/.nogging/config.json"

# A consumer's scripts/test runs its own tests, not the shipped self-tests the
# installed manifest records (NOGG_SELFTEST=1 opts in; see selftest-scope.test.sh).
shipped_tests=$(node -e '
  const m = require(process.argv[1]);
  console.log(m.verbatim.filter((p) => p.endsWith(".test.sh")).sort().join("\n"));
' "$root/bin/lib/manifest.js")
shipped_count=$(grep -c . <<<"$shipped_tests")
recorded_tests=$(grep -o '"[^"]*\.test\.sh"' "$repo/.nogging/installed-manifest.json" | tr -d '"' | sort)
check "init records every shipped self-test in the installed manifest" \
  [ "$shipped_count" -gt 0 -a "$recorded_tests" = "$shipped_tests" ]
consumer_runner_checks() { # <repo>
  local out
  printf '#!/usr/bin/env bash\necho own-ran\n' > "$1/scripts/own.test.sh"
  local rc=0
  out=$("$1/scripts/test" 2>&1) || rc=$?
  check "consumer scripts/test exits 0" [ "$rc" -eq 0 ]
  check "consumer scripts/test runs the project's own test" grep -q "^PASS - scripts/own.test.sh" <<<"$out"
  check "consumer scripts/test skips every shipped self-test" \
    grep -qF "skipped $shipped_count shipped Nogging self-test(s)" <<<"$out"
  check "nogg.test.sh does not run in a consumer" bash -c '! grep -q "=== scripts/nogg.test.sh" <<<"$0"' "$out"
  rm "$1/scripts/own.test.sh"
}
consumer_runner_checks "$repo"

name=$(node -e "process.stdout.write(require('$repo/.nogging/config.json').name)")
check "config name is repo basename" [ "$name" = "fresh" ]
ver=$(node -e "process.stdout.write(String(require('$repo/.nogging/config.json').nogging_version||''))")
check "config records a version" [ -n "$ver" ]

# --- bd init bootstrap (only where bd is installed) ----------------------
if command -v bd >/dev/null 2>&1; then
  bdrepo="$work/bdinit"
  mkdir -p "$bdrepo"
  git -C "$bdrepo" init -q
  ( cd "$bdrepo" && node "$cli" init --no-systemd >/dev/null 2>&1 ) || true
  check "init creates the beads tracker" test -d "$bdrepo/.beads"
  before=$(find "$bdrepo/.beads" -type f | sort | md5sum)
  ( cd "$bdrepo" && node "$cli" init --no-systemd >/dev/null 2>&1 ) || true
  after=$(find "$bdrepo/.beads" -type f | sort | md5sum)
  check "second init leaves .beads file set unchanged" [ "$before" = "$after" ]

  nobd="$work/nobd"
  mkdir -p "$nobd"; git -C "$nobd" init -q
  nobd_out=$( cd "$nobd" && node "$cli" init --no-beads --no-systemd 2>&1 ) || true
  check "--no-beads skips the tracker" [ ! -d "$nobd/.beads" ]
  check "verdict names the tracker gap after --no-beads" \
    bash -c "grep -q 'not ready' <<< \"\$0\" && grep -qi 'tracker' <<< \"\$0\"" "$nobd_out"

  # ready verdict only where the full toolchain is present and doctor passes
  if command -v dolt >/dev/null 2>&1 \
     && ( cd "$bdrepo" && bd list --json >/dev/null 2>&1 ); then
    ready_out=$( cd "$bdrepo" && node "$cli" init --no-systemd 2>&1 ) || true
    check "verdict says ready in a provisioned repo" \
      bash -c "grep -q 'Nogging is ready' <<< \"\$0\"" "$ready_out"
  else
    echo "ok   - ready-verdict check skipped (toolchain incomplete)"
  fi
else
  echo "ok   - bd init bootstrap skipped (bd not installed)"
fi

# --- readiness verdict without any toolchain --------------------------------
verd="$work/verdict"
mkdir -p "$verd"; git -C "$verd" init -q
verd_out=$( cd "$verd" && node "$cli" init --no-beads --no-systemd 2>&1 ) || true
check "init always prints a readiness verdict" \
  bash -c "grep -q 'Nogging is \(ready\|installed but not ready\)' <<< \"\$0\"" "$verd_out"

# --- idempotent merges ----------------------------------------------------
merged="$work/merged"
mkdir -p "$merged/.claude"
git -C "$merged" init -q
cat > "$merged/.claude/settings.json" <<'JSON'
{
  "model": "sonnet",
  "hooks": {
    "SessionStart": [
      { "matcher": "", "hooks": [ { "type": "command", "command": "bd prime --hook-json" } ] }
    ]
  }
}
JSON
printf 'node_modules/\n' > "$merged/.gitignore"
printf '# My project\n\nExisting notes.\n' > "$merged/CLAUDE.md"

( cd "$merged" && node "$cli" init --no-beads >/dev/null )
( cd "$merged" && node "$cli" init --no-beads >/dev/null )

guard_count=$(node -e "
  const s = require('$merged/.claude/settings.json');
  const pre = (s.hooks && s.hooks.PreToolUse) || [];
  let n = 0;
  for (const e of pre) for (const h of (e.hooks||[])) if ((h.command||'').includes('pre-tool-use-openspec-guard')) n++;
  process.stdout.write(String(n));
")
check "guard hook added exactly once" [ "$guard_count" = "1" ]

# --- the retired Bash-matcher Lead-launch guard is never wired (TASK-HRF-003) ---
launch_guard_count=$(node -e "
  const s = require('$merged/.claude/settings.json');
  const pre = (s.hooks && s.hooks.PreToolUse) || [];
  let n = 0;
  for (const e of pre) for (const h of (e.hooks||[])) if ((h.command||'').includes('pre-tool-use-lead-launch-guard')) n++;
  process.stdout.write(String(n));
")
check "lead-launch guard hook is not wired" [ "$launch_guard_count" = "0" ]

openspec_guard_matcher=$(node -e "
  const s = require('$merged/.claude/settings.json');
  const pre = (s.hooks && s.hooks.PreToolUse) || [];
  const entry = pre.find(e => (e.hooks||[]).some(h => (h.command||'').includes('pre-tool-use-openspec-guard')));
  process.stdout.write((entry && entry.matcher) || '');
")
check "openspec guard entry still matches Edit|Write (untouched)" [ "$openspec_guard_matcher" = "Edit|Write" ]

pre_tool_use_count=$(node -e "
  const s = require('$merged/.claude/settings.json');
  process.stdout.write(String(((s.hooks && s.hooks.PreToolUse) || []).length));
")
check "exactly one PreToolUse entry after a second run" [ "$pre_tool_use_count" = "1" ]

# How many hooks of <event> in the JSON file <file> run a command containing <text>.
hook_count() { # <file> <event> <text>
  node -e "
    const s = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'));
    let n = 0;
    for (const e of (s.hooks && s.hooks[process.argv[2]]) || []) for (const h of (e.hooks||[])) if ((h.command||'').includes(process.argv[3])) n++;
    process.stdout.write(String(n));
  " "$@"
}
sess_kept=$(node -e "
  const s = require('$merged/.claude/settings.json');
  const ss = (s.hooks && s.hooks.SessionStart) || [];
  process.stdout.write(String(ss.length));
")
check "existing SessionStart hook preserved, brief hook added beside it" [ "$sess_kept" = "2" ]
check "the bd prime SessionStart hook is kept exactly once" \
  [ "$(hook_count "$merged/.claude/settings.json" SessionStart 'bd prime --hook-json')" = "1" ]
check "the Claude brief hook is added exactly once" \
  [ "$(hook_count "$merged/.claude/settings.json" SessionStart 'bead context --hook claude')" = "1" ]
check "unrelated setting preserved" node -e "process.exit(require('$merged/.claude/settings.json').model === 'sonnet' ? 0 : 1)"

# --- the Claude denies in a target's settings (t3-chat-orchestration TASK-TCO-001) -------
# A target with its own deny rules, one of them also in Nogging's list: init and update add
# Nogging's rules exactly once beside them, every other setting stays, and remove takes out only
# the rules Nogging added (the manifest records them).
denied="$work/denied"
mkdir -p "$denied/.claude"
git -C "$denied" init -q
cat > "$denied/.claude/settings.json" <<'JSON'
{
  "model": "sonnet",
  "permissions": { "allow": ["Bash(npm test:*)"], "deny": ["Bash(npm publish:*)", "Bash(sudo:*)"] }
}
JSON
( cd "$denied" && node "$cli" init --no-beads >/dev/null )
( cd "$denied" && node "$cli" update --no-beads >/dev/null 2>&1 ) || true
deny_report() { # <file>: own=<n> nogging-total=<n> distinct=<n> rm=<n> mkfs=<n> secrets=<n> worktrees=<n>
  node -e "
    const s = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'));
    const d = (s.permissions && s.permissions.deny) || [];
    const own = d.filter((r) => r === 'Bash(npm publish:*)').length;
    const w = d.filter((r) => /^(Read|Edit)\\(/.test(r) && /\\.t3\\/userdata|bytecode\\.key|state\\/console/.test(r)).length;
    const t3 = d.filter((r) => r.includes('.t3/worktrees')).length;
    process.stdout.write('own=' + own + ' sudo=' + d.filter((r) => r === 'Bash(sudo:*)').length + ' distinct=' + (new Set(d).size === d.length) + ' rm=' + d.includes('Bash(rm -rf:*)') +
      ' mkfs=' + d.includes('Bash(mkfs.*)') + ' secrets=' + w + ' worktrees=' + t3 + ' model=' + s.model +
      ' allow=' + JSON.stringify(s.permissions && s.permissions.allow));
  " "$1"
}
check "init and update add the Claude denies once beside the target's own rule" \
  [ "$(deny_report "$denied/.claude/settings.json")" = 'own=1 sudo=1 distinct=true rm=true mkfs=true secrets=8 worktrees=0 model=sonnet allow=["Bash(npm test:*)"]' ]
( cd "$denied" && node "$cli" remove >/dev/null 2>&1 ) || true
check "remove takes out Nogging's deny rules and keeps the target's own" \
  [ "$(deny_report "$denied/.claude/settings.json")" = 'own=1 sudo=1 distinct=true rm=false mkfs=false secrets=0 worktrees=0 model=sonnet allow=["Bash(npm test:*)"]' ]
check "remove leaves exactly the target's own deny rules, one it shares with Nogging's list included" \
  node -e "const d = require('$denied/.claude/settings.json').permissions.deny; process.exit(JSON.stringify(d) === JSON.stringify(['Bash(npm publish:*)', 'Bash(sudo:*)']) ? 0 : 1)"

# A settings file that does not parse (a comment) is left byte for byte and named in a warning
# that the guard and the denies are not installed.
commented="$work/commented"
mkdir -p "$commented/.claude"
git -C "$commented" init -q
printf '{\n  // mine\n  "model": "sonnet"\n}\n' > "$commented/.claude/settings.json"
cp "$commented/.claude/settings.json" "$work/commented.orig"
commented_out=$( cd "$commented" && node "$cli" init --no-beads 2>&1 ) || true
check "a settings file with a comment is left unchanged" cmp -s "$commented/.claude/settings.json" "$work/commented.orig"
check "init warns that the guard and denies are not installed in it" \
  bash -c "grep -q 'settings.json.*NOT installed' <<< \"\$0\"" "$commented_out"

check "gitignore keeps original line" grep -qx 'node_modules/' "$merged/.gitignore"
check "gitignore adds locks line once" [ "$(grep -cx '.nogging/locks/' "$merged/.gitignore")" = "1" ]

check "CLAUDE.md keeps existing content" grep -q "Existing notes." "$merged/CLAUDE.md"
check "CLAUDE.md has one begin marker" [ "$(grep -c 'nogging:begin' "$merged/CLAUDE.md")" = "1" ]
check "CLAUDE.md has one end marker" [ "$(grep -c 'nogging:end' "$merged/CLAUDE.md")" = "1" ]
check "CLAUDE.md block only imports AGENTS.md" [ "$(sed -n '/nogging:begin/,/nogging:end/p' "$merged/CLAUDE.md" | sed '1d;$d')" = "@AGENTS.md" ]
check "AGENTS.md created with block" grep -q "nogging:begin" "$merged/AGENTS.md"

# --- mergeCodex preserves a bd-written .codex/hooks.json ------------------
codexrepo="$work/codexmerge"
mkdir -p "$codexrepo/.codex"
git -C "$codexrepo" init -q
cat > "$codexrepo/.codex/hooks.json" <<'JSON'
{
  "hooks": {
    "SessionStart": [
      { "matcher": "startup|resume|clear",
        "hooks": [ { "type": "command", "command": "bd codex-hook SessionStart" } ] }
    ]
  }
}
JSON
printf '[features]\nhooks = true\n' > "$codexrepo/.codex/config.toml"
toml_before=$(md5sum < "$codexrepo/.codex/config.toml")

( cd "$codexrepo" && node "$cli" init --no-beads --no-systemd >/dev/null )
hooks_before=$(md5sum < "$codexrepo/.codex/hooks.json")
( cd "$codexrepo" && node "$cli" init --no-beads --no-systemd >/dev/null )

bd_entries=$(node -e "
  const h = require('$codexrepo/.codex/hooks.json');
  const ss = (h.hooks && h.hooks.SessionStart) || [];
  let n = 0;
  for (const e of ss) for (const x of (e.hooks||[])) if ((x.command||'') === 'bd codex-hook SessionStart') n++;
  process.stdout.write(String(n));
")
check "mergeCodex keeps the bd SessionStart entry exactly once" [ "$bd_entries" = "1" ]
check "mergeCodex keeps the bd entry first and its matcher as written" \
  node -e "const e = require('$codexrepo/.codex/hooks.json').hooks.SessionStart[0];
    process.exit(e.matcher === 'startup|resume|clear' && e.hooks[0].command === 'bd codex-hook SessionStart' ? 0 : 1)"
check "mergeCodex adds the Codex brief hook exactly once" \
  [ "$(hook_count "$codexrepo/.codex/hooks.json" SessionStart 'bead context --hook codex')" = "1" ]
check "mergeCodex does not rewrite .codex/hooks.json a second time" \
  [ "$hooks_before" = "$(md5sum < "$codexrepo/.codex/hooks.json")" ]
check "mergeCodex never touches .codex/config.toml" \
  [ "$toml_before" = "$(md5sum < "$codexrepo/.codex/config.toml")" ]
check "mergeCodex still installs the rules floor alongside" \
  test -f "$codexrepo/.codex/rules/nogging.rules"

# --- strict idempotency: commit, re-run, expect no tracked diff ----------
idem="$work/idempotent"
mkdir -p "$idem"
git -C "$idem" init -q
git -C "$idem" config user.email t@example.com
git -C "$idem" config user.name test
( cd "$idem" && node "$cli" init --no-beads >/dev/null )
git -C "$idem" add -A
git -C "$idem" -c core.hooksPath=/dev/null commit -q -m "install nogg"
( cd "$idem" && node "$cli" init --no-beads >/dev/null )
( cd "$idem" && node "$cli" update >/dev/null )
check "re-init + update produce no tracked diff" git -C "$idem" diff --quiet
check "re-init + update preserve Claude agents byte-for-byte" diff -qr "$root/.claude/agents" "$idem/.claude/agents"
check "re-init + update preserve Claude commands byte-for-byte" diff -qr "$root/.claude/commands" "$idem/.claude/commands"

# --- scaffold files are preserved -----------------------------------------
repo2="$work/existing"
mkdir -p "$repo2/openspec"
git -C "$repo2" init -q
printf '# Kept project doc\n' > "$repo2/openspec/project.md"
( cd "$repo2" && node "$cli" init --no-beads >/dev/null )
check "existing project.md untouched" grep -q "Kept project doc" "$repo2/openspec/project.md"

# --- rendered systemd units: one check per unit, plus systemd-analyze -------
units="$repo/systemd"
nsvc="$units/nogg-nightly-fresh.service"
ntim="$units/nogg-nightly-fresh.timer"
check "sync service runs the repo's sync" grep -qx "ExecStart=$repo/scripts/nogg sync" "$units/nogg-sync-fresh.service"
check "sync timer binds the slugged service" grep -qx "Unit=nogg-sync-fresh.service" "$units/nogg-sync-fresh.timer"
check "loop service leaves its sessions running" grep -qx "KillMode=process" "$units/nogg-loops-fresh.service"
check "loop timer binds the slugged service" grep -qx "Unit=nogg-loops-fresh.service" "$units/nogg-loops-fresh.timer"
check "nightly service runs nogg test nightly" grep -qx "ExecStart=$(cd "$repo" && pwd)/scripts/nogg test nightly" "$nsvc"
check "nightly timer binds the slugged service" grep -qx "Unit=nogg-nightly-fresh.service" "$ntim"
check "orchestrator service calls orchestrator run" \
  grep -qx "ExecStart=$repo/scripts/nogg orchestrator run" "$units/nogg-orchestrator-fresh.service"
if command -v systemd-analyze >/dev/null 2>&1; then
  # Parses the files where they lie; it installs and enables nothing.
  verify_out=$(systemd-analyze --user verify "$nsvc" "$ntim" 2>&1) || true
  check "the rendered nightly units pass systemd-analyze" test -z "$verify_out"
  [[ -z "$verify_out" ]] || echo "$verify_out"
fi

# The Console's stub unit is no longer rendered (t3-remove-console): `update` retires an old one.
check "the console unit stub is not rendered" test ! -e "$repo/systemd/nogg-console-fresh.service"
console_out=$( cd "$work" && mkdir -p unitsteps && cd unitsteps && git init -q && node "$cli" init --no-beads 2>&1 ) || true
check "init names the units it suggests" grep -q "nogg-sync-unitsteps.timer" <<<"$console_out"
check "init suggests nothing for the console unit" bash -c '! grep -qi "console" <<<"$1"' _ "$console_out"
check "init installs the Console" test -f "$repo/console/bin/nogg-console.js"
check "init installs the Console shell" test -f "$repo/console/web/index.html"
check "init installs the Console guide" test -f "$repo/docs/nogging/console.md"

# A repository named after a unit keeps its units' next steps apart.
named="$work/orchestrator"
mkdir -p "$named"; git -C "$named" init -q
named_out=$( cd "$named" && node "$cli" init --no-beads 2>&1 ) || true
check "a repo named orchestrator gets one orchestrator step" \
  test "$(grep -c 'Enable the always-on Orchestration Agent' <<<"$named_out")" -eq 1

# --- --no-systemd -----------------------------------------------------
nos="$work/nosystemd"
mkdir -p "$nos"; git -C "$nos" init -q
( cd "$nos" && node "$cli" init --no-beads --no-systemd >/dev/null )
check "--no-systemd skips the unit" [ ! -d "$nos/systemd" ]
check "--no-systemd writes no nightly unit" [ -z "$(find "$nos" -name 'nogg-nightly-*' -print -quit)" ]
check "--no-systemd still installs the loop prompt" test -f "$nos/.nogging/launch-prompts/loop.md"
check "--no-systemd still installs the loop modules" test -f "$nos/scripts/lib/loop_runner.py"
check "--no-systemd still installs the loop guide" test -f "$nos/docs/nogging/scheduled-loops.md"

# --- core.hooksPath: .beads/hooks composes, a custom path warns -------
hp="$work/hookspath"
mkdir -p "$hp/.beads/hooks"; git -C "$hp" init -q
git -C "$hp" config core.hooksPath .beads/hooks
out=$( cd "$hp" && node "$cli" init --no-beads 2>&1 )
check ".beads/hooks: init installs the Nogging pre-commit there" grep -q 'BEGIN NOGGING HOOK' "$hp/.beads/hooks/pre-commit"
check ".beads/hooks: init installs the Nogging pre-push there" test -x "$hp/.beads/hooks/pre-push"
check ".beads/hooks: core.hooksPath unchanged" test "$(git -C "$hp" config --get core.hooksPath)" = .beads/hooks
check ".beads/hooks: no diverted-hooks warning" bash -c "! grep -q 'hooks are not active' <<< \"\$0\"" "$out"
chp="$work/customhookspath"
mkdir -p "$chp/myhooks"; git -C "$chp" init -q
git -C "$chp" config core.hooksPath myhooks
out=$( cd "$chp" && node "$cli" init --no-beads 2>&1 )
check "custom core.hooksPath: warns hooks are not active" bash -c "grep -q 'hooks are not active' <<< \"\$0\"" "$out"
check "custom core.hooksPath: config unchanged" test "$(git -C "$chp" config --get core.hooksPath)" = myhooks
check "custom core.hooksPath: nothing written there" test -z "$(ls -A "$chp/myhooks")"

# --- update preserves target-owned state -------------------------------
upd="$work/update"
mkdir -p "$upd"; git -C "$upd" init -q
( cd "$upd" && node "$cli" init --no-beads --no-systemd >/dev/null )
printf 'stale agent\n' > "$upd/.claude/agents/architect.md"
printf 'stale command\n' > "$upd/.claude/commands/plan.md"
printf 'stale extension\n' > "$upd/.pi/nogging/extensions/glm-usage/index.ts"
# Record the simulated old release baseline so update exercises clean refreshes.
node - "$upd" "$root" <<'NODE'
const path = require('path');
const target = process.argv[2];
const store = require(path.join(process.argv[3], 'bin/lib/manifest-store'));
const installed = store.readManifest(target);
for (const rel of ['.claude/agents/architect.md', '.claude/commands/plan.md',
                   '.pi/nogging/extensions/glm-usage/index.ts']) {
  installed.files[rel] = store.hashFile(path.join(target, rel));
}
store.writeManifest(target, installed);
NODE
mkdir -p "$upd/openspec/changes/my-change"
printf '# Tasks\n\n- [ ] TASK-X-001 do a thing\n' > "$upd/openspec/changes/my-change/tasks.md"
printf '# My project\n\nCustom purpose.\n' > "$upd/openspec/project.md"
node -e "
  const f='$upd/.nogging/config.json'; const d=require(f);
  d.nogging_version='0.0.1'; d.name='my-custom-name'; d.pi_extensions=['glm-usage'];
  require('fs').writeFileSync(f, JSON.stringify(d,null,2)+'\n');
"
changes_before=$(cd "$upd" && git -C "$upd" hash-object openspec/changes/my-change/tasks.md 2>/dev/null || md5sum "$upd/openspec/changes/my-change/tasks.md")

mkdir -p "$upd/.nogging/loops"
printf '{"schema_version":1,"timezone":"UTC","loops":{}}\n' > "$upd/.nogging/loops.json"
printf 'Keep this prompt.\n' > "$upd/.nogging/loops/night-work.md"
loops_before=$(cat "$upd/.nogging/loops.json" "$upd/.nogging/loops/night-work.md" | sha256sum)

rc=0
( cd "$upd" && node "$cli" update --no-systemd >/dev/null ) || rc=$?
check "update exits 0" [ "$rc" -eq 0 ]
loops_after=$(cat "$upd/.nogging/loops.json" "$upd/.nogging/loops/night-work.md" | sha256sum)
check "update leaves the loop definitions and prompts unchanged" [ "$loops_before" = "$loops_after" ]

changes_after=$(cd "$upd" && git -C "$upd" hash-object openspec/changes/my-change/tasks.md 2>/dev/null || md5sum "$upd/openspec/changes/my-change/tasks.md")
check "update leaves openspec/changes untouched" [ "$changes_before" = "$changes_after" ]
check "update leaves openspec/project.md untouched" grep -q "Custom purpose." "$upd/openspec/project.md"
check "update refreshes a stale Claude agent" cmp -s "$root/.claude/agents/architect.md" "$upd/.claude/agents/architect.md"
check "update refreshes a stale Claude command" cmp -s "$root/.claude/commands/plan.md" "$upd/.claude/commands/plan.md"
check "update refreshes a stale Pi extension" cmp -s "$root/.pi/nogging/extensions/glm-usage/index.ts" "$upd/.pi/nogging/extensions/glm-usage/index.ts"
check "update keeps an enabled pi_extensions list" \
  node -e "process.exit(JSON.stringify(require('$upd/.nogging/config.json').pi_extensions)==='[\"glm-usage\"]' ? 0 : 1)"

new_name=$(node -e "process.stdout.write(require('$upd/.nogging/config.json').name)")
check "update keeps config name" [ "$new_name" = "my-custom-name" ]
new_ver=$(node -e "process.stdout.write(require('$upd/.nogging/config.json').nogging_version)")
check "update bumps recorded version" [ "$new_ver" != "0.0.1" ]

# update before init is refused
bare="$work/bare"; mkdir -p "$bare"; git -C "$bare" init -q
rc=0
( cd "$bare" && node "$cli" update >/dev/null 2>&1 ) || rc=$?
check "update before init is refused" [ "$rc" -ne 0 ]

# re-running init over an install is idempotent, not an error
rc=0
( cd "$upd" && node "$cli" init --no-beads --no-systemd >/dev/null 2>&1 ) || rc=$?
check "init over an existing install succeeds (idempotent)" [ "$rc" -eq 0 ]
check "re-init keeps custom config name" [ "$(node -e "process.stdout.write(require('$upd/.nogging/config.json').name)")" = "my-custom-name" ]

# --- not a git repo ------------------------------------------------------
plain="$work/plain"
mkdir -p "$plain"
rc=0
( cd "$plain" && node "$cli" init --no-beads >/dev/null 2>&1 ) || rc=$?
check "refuses outside a git repo" [ "$rc" -ne 0 ]

# --- install from a files-filtered package (what `npx github:` actually ships) --
# A local `node bin/cli.js init` copies straight from the checkout, so a manifest
# path missing from package.json "files" still works locally but breaks the real
# npx install. Pack the package and install from the extracted copy.
if command -v npm >/dev/null 2>&1; then
  pack="$work/pack"; mkdir -p "$pack"
  if ( cd "$root" && npm_config_cache="$work/npm-cache" npm pack --pack-destination "$pack" >/dev/null 2>&1 ); then
    tgz=$(find "$pack" -name '*.tgz' | head -1)
    tar -xzf "$tgz" -C "$pack"
    pkg="$pack/package"
    check "npm pack ships the operator-terminal security module" \
      test -f "$pkg/scripts/lib/operator_terminal.py"
    check "packed dashboard retirement module imports" \
      env PYTHONPATH="$pkg/scripts/lib" python3 -c "import dashboard_retired"
    # TASK-AJC-001: a packed chat reader still carries a row's recorded source time.
    check "packed chat reader keeps a row's source time" \
      env PYTHONPATH="$pkg/scripts/lib" python3 -c "import console_api_chat as c; m = c.claude_message({'type': 'user', 'timestamp': '2026-12-14T21:01:02+01:00', 'message': {'role': 'user', 'content': 'hi'}}); assert m and m['time'] == '2026-12-14T20:01:02.000Z', m"
    # TASK-AJD-001: a packed chat reader still drops inline image data from a large line.
    check "packed chat reader reads an image chat line" \
      env PYTHONPATH="$pkg/scripts/lib" python3 -c "import json, console_api_chat as c; line = json.dumps({'type': 'user', 'message': {'role': 'user', 'content': [{'type': 'text', 'text': 'look'}, {'type': 'image', 'source': {'type': 'base64', 'data': 'A' * 400000}}]}}).encode() + b'\\n'; m = c._lines(line, 0, c.claude_message); assert [(x['text'], x['images']) for x in m] == [('look', 1)], m"
    # TASK-AJE-001: a packed chat reader still classifies senders through the extracted module.
    check "packed chat reader keeps the sender and paste rule" \
      env PYTHONPATH="$pkg/scripts/lib" python3 -c "import console_api_chat as c, console_chat_sender as s; u = lambda t: {'type': 'user', 'message': {'role': 'user', 'content': t}}; assert c.user_sender is s.user_sender; got = [c.claude_message(u(t))['sender'] for t in ('hi', '[nogg x] y', '<pasted_content id=\"p\">[nogg x]</pasted_content id=\"p\">', '<pasted_content broken')]; assert got == ['owner', 'system', 'system', 'system'], got"
    # TASK-AJG-001: a packed chat reader still reads a packed transcript through the extracted adapters.
    check "packed chat reader reads every runtime through the adapter module" \
      env PYTHONPATH="$pkg/scripts/lib" python3 -c "import json, console_api_chat as c, console_chat_adapters as a; assert c.claude_message is a.claude_message; rows = [({'type': 'user', 'message': {'role': 'user', 'content': 'hi'}}, c.claude_message), ({'type': 'response_item', 'payload': {'type': 'message', 'role': 'assistant', 'content': [{'type': 'output_text', 'text': 'yo'}]}}, c.codex_message), ({'type': 'message', 'message': {'role': 'user', 'content': [{'type': 'text', 'text': 'pi'}]}}, c.pi_message)]; got = [(m['sender'], m['text']) for r, f in rows for m in c._lines(json.dumps(r).encode() + b'\\n', 0, f)]; assert got == [('owner', 'hi'), ('agent', 'yo'), ('owner', 'pi')], got"
    # One packed install on a PATH without Pi; personal runtime state is never touched.
    np="$work/no-pi"; mkdir -p "$np/repo" "$np/bin" "$np/home/.pi/nested" "$np/home/.codex/nested" "$np/home/.claude/nested"
    git -C "$np/repo" init -q
    for runtime in pi codex claude; do printf 'personal %s\n' "$runtime" >"$np/home/.$runtime/nested/settings"; done
    personal_hash() { ( cd "$np/home" && find .pi .codex .claude -type f -print0 | sort -z | xargs -0 sha256sum ); }
    personal_before=$(personal_hash)
    ln -s "$(command -v node)" "$np/bin/node"
    for tool in bd dolt; do printf '#!/usr/bin/env bash\nexit 0\n' >"$np/bin/$tool"; chmod +x "$np/bin/$tool"; done
    np_path="$np/bin:/usr/bin:/bin"
    check "packed no-Pi PATH really lacks pi" env PATH="$np_path" bash -c '! command -v pi >/dev/null'
    rc=0; ( cd "$np/repo" && HOME="$np/home" PATH="$np_path" node "$pkg/bin/cli.js" init --no-beads --no-systemd >"$np/init.out" 2>&1 ) || rc=$?
    check "packed no-Pi init succeeds" [ "$rc" -eq 0 ]
    check "packed no-Pi init leaves routing absent" test ! -e "$np/repo/.nogging/agent-routing.json"
    check "packed no-Pi init leaves personal config unchanged" [ "$personal_before" = "$(personal_hash)" ]
    # TASK-DRO-006: an init without systemd stays inert, and the Claude/native orchestrator reads
    # its status with no `happier` (and no systemd) on PATH.
    check "packed no-systemd init writes no unit and no orchestrator state" \
      bash -c '[ -z "$(find "$1" -name "*.service" -not -path "*/.git/*" -not -path "*/node_modules/*" | head -1)" ] && [ ! -e "$1/.nogging/state/orchestrator.json" ]' _ "$np/repo"
    check "packed Claude/native status runs without happier on PATH" \
      env HOME="$np/home" PATH="$np_path" bash -c '! command -v happier >/dev/null && cd "$1" && ./scripts/nogg orchestrator status --json | python3 -c "import json,sys; d=json.load(sys.stdin); assert d[\"selection\"][\"control\"] == \"native\" and d[\"selection\"][\"agent\"] == \"claude\" and d[\"schema_version\"] == 1, d"' _ "$np/repo"
    rc=0; ( cd "$np/repo" && HOME="$np/home" PATH="$np_path" node "$pkg/bin/cli.js" update --no-beads --no-systemd >"$np/update.out" 2>&1 ) || rc=$?
    check "packed no-Pi update succeeds" [ "$rc" -eq 0 ]
    check "packed no-Pi update leaves routing absent" test ! -e "$np/repo/.nogging/agent-routing.json"
    check "packed no-Pi update leaves personal config unchanged" [ "$personal_before" = "$(personal_hash)" ]
    rc=0; ( cd "$np/repo" && env -u NOGG_SESSION -u NOGG_SESSION_NAME -u NOGG_OPENSPEC_FENCED HOME="$np/home" PATH="$np_path" ./scripts/nogg doctor >"$np/doctor.out" 2>&1 ) || rc=$?
    check "packed no-Pi doctor passes" [ "$rc" -eq 0 ]
    if [ "$rc" -ne 0 ]; then tail -40 "$np/doctor.out"; fi
    rc=0; ( cd "$np/repo" && env -u NOGG_SESSION -u NOGG_SESSION_NAME -u NOGG_OPENSPEC_FENCED HOME="$np/home" PATH="$np_path" ./scripts/nogg route preset pi-first --write >"$np/preset.out" 2>&1 ) || rc=$?
    check "packed preset installs" [ "$rc" -eq 0 ]
    check "packed preset leaves personal config unchanged" [ "$personal_before" = "$(personal_hash)" ]

    packrepo="$work/packinstall"; mkdir -p "$packrepo"; git -C "$packrepo" init -q
    mkdir -p "$packrepo/.claude" "$packrepo/.agents/skills/user-skill" "$packrepo/scripts/hooks"
    cat > "$packrepo/.claude/settings.json" <<'JSON'
{"userSetting": "keep", "hooks": {
  "PreToolUse": [{"matcher": "Read", "hooks": [{"type": "command", "command": "echo user-hook"}]}],
  "Notification": [{"hooks": [{"type": "command", "command": "echo user-notification"}]}]}}
JSON
    printf '{"user-first": {"Stop": []}, "nogging-guard": {"enabled": false}, "user-last": {"PreToolUse": []}}\n' \
      > "$packrepo/.agents/hooks.json"
    printf '# user skill\n' > "$packrepo/.agents/skills/user-skill/SKILL.md"
    printf '# user hook\n' > "$packrepo/scripts/hooks/user-hook"
    user_content_kept() { # <expected .agents/hooks.json keys>
      [ "$(cat "$packrepo/.agents/skills/user-skill/SKILL.md")" = "# user skill" ] || return 1
      [ "$(cat "$packrepo/scripts/hooks/user-hook")" = "# user hook" ] || return 1
      python3 - "$packrepo" "$1" <<'PY'
import json, pathlib, sys
root, keys = pathlib.Path(sys.argv[1]), sys.argv[2].split()
hooks = json.loads((root / ".agents/hooks.json").read_text())
assert list(hooks) == keys, list(hooks)
assert hooks["user-first"] == {"Stop": []} and hooks["user-last"] == {"PreToolUse": []}
settings = json.loads((root / ".claude/settings.json").read_text())
assert settings["userSetting"] == "keep"
for event, command in (("PreToolUse", "echo user-hook"), ("Notification", "echo user-notification")):
    assert any(h.get("command") == command for e in settings["hooks"][event] for h in e["hooks"]), event
PY
    }
    rc=0
    ( cd "$packrepo" && node "$pkg/bin/cli.js" init --no-beads --no-systemd >/dev/null 2>&1 ) || rc=$?
    check "packed install succeeds"                 [ "$rc" -eq 0 ]
    check "packed install keeps user hooks and skills" \
      user_content_kept "user-first nogging-guard user-last nogging-observability"
    # SPEC-f8nu: the Bead brief reaches a packed install's Claude Code and Codex sessions,
    # through this repository's own SessionStart entries, which bead-context-hooks.test.sh runs.
    brief_entries_installed() { # <expected count of each brief hook>
      python3 - "$packrepo" "$root" "$1" <<'PY'
import json, pathlib, sys
target, source, want = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), int(sys.argv[3])
for rel, runtime in ((".claude/settings.json", "claude"), (".codex/hooks.json", "codex")):
    marker = f"bead context --hook {runtime}"
    own = [e for e in json.loads((source / rel).read_text())["hooks"]["SessionStart"]
           if any(marker in h["command"] for h in e["hooks"])]
    got = [e for e in json.loads((target / rel).read_text())["hooks"].get("SessionStart", [])
           if any(marker in h.get("command", "") for h in e.get("hooks", []))]
    assert len(own) == 1 and got == own * want, (rel, got)
PY
    }
    check "packed install wires the Claude and Codex brief hooks once each" brief_entries_installed 1

    # --- configurable agent routing in the packed install (TASK-RTG-006) ----
    # Design Decision 11: init scaffolds `agent_routing_file` and writes no routing file,
    # the package ships the routing module, an install without a routing file launches,
    # records and lists as before for every agent, and with one it routes, pins and previews.
    routing_rel=.nogging/agent-routing.json
    check "packed init scaffolds agent_routing_file" \
      node -e "process.exit(require('$packrepo/.nogging/config.json').agent_routing_file==='$routing_rel' ? 0 : 1)"
    check "packed init writes no routing file" test ! -e "$packrepo/$routing_rel"
    check "packed install ships the routing module" \
      cmp -s "$root/scripts/lib/agent_routing.py" "$packrepo/scripts/lib/agent_routing.py"
    if command -v python3 >/dev/null 2>&1; then
      rt="$work/routing"; mkdir -p "$rt/bin" "$rt/home/.gemini/antigravity-cli" "$rt/tmux"
      printf '{"toolPermission":"request-review"}\n' > "$rt/home/.gemini/antigravity-cli/settings.json"
      cat > "$rt/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${BD_STUB_LOG:?}"
case "${1:-}" in
  show) printf '[{"id":"%s","title":"stub"}]\n' "${2:-}" ;;
  dep) echo '[]' ;;
  *) echo "stub bd: refusing $*" >&2; exit 1 ;;
esac
STUB
      cat > "$rt/bin/tmux" <<'STUB'
#!/usr/bin/env bash
[[ "${1:-}" == "-L" ]] && shift 2
cmd="${1:-}"; shift || true
printf '%s %s\n' "$cmd" "$*" >>"${TMUX_STUB_DIR:?}/calls.log"
case "$cmd" in
  new-session) a=("$@"); for i in "${!a[@]}"; do [[ "${a[i]}" == -s ]] && : >"$TMUX_STUB_DIR/live-${a[i+1]}"; done ;;
  has-session) [[ -e "$TMUX_STUB_DIR/live-${2:-}" ]] || exit 1 ;;
esac
exit 0
STUB
      for stub in claude codex agy; do printf '#!/usr/bin/env bash\nexit 0\n' > "$rt/bin/$stub"; done
      # Pi 1.4.0 or newer lists --session-id, which every supervised Pi launch needs.
      printf '#!/usr/bin/env bash\n[ "${1:-}" = --help ] && echo "  --session-id <id>"\nexit 0\n' > "$rt/bin/pi"
      chmod +x "$rt"/bin/*
      rt_nogg() { # <args...>: the installed CLI with stubbed bd, tmux and agent binaries
        ( cd "$packrepo" && env -u NOGG_SESSION -u NOGG_SESSION_NAME -u NOGG_OPENSPEC_FENCED -u TMUX -u TMUX_PANE \
            HOME="$rt/home" PATH="$rt/bin:$(dirname "$(command -v python3)"):/usr/bin:/bin" NOGGING_ROOT="$packrepo" \
            BD_STUB_LOG="$rt/bd.log" TMUX_STUB_DIR="$rt/tmux" NOGG_LAUNCH_SETTLE_SECONDS=0 \
            XDG_CACHE_HOME="$rt/cache" CODEX_HOME="$rt/codex" ./scripts/nogg "$@" )
      }
      rt_launch() { # <args...>: a Lead launch; output in $rt/out, exit code in $rt_rc
        rt_rc=0; rt_nogg session launch --role lead --bead SPEC-route --cwd "$packrepo" --full-access "$@" \
          >"$rt/out" 2>&1 || rt_rc=$?
      }
      rt_record() { # <dotted.path>: a field of the newest launch record, "missing" when absent
        python3 - "$packrepo/.nogging/state/sessions" "$1" <<'PY'
import glob, json, sys
paths = [p for p in glob.glob(sys.argv[1] + "/*.json") if not p.endswith(".settings.json")]
value = max((json.load(open(p)) for p in paths), key=lambda r: r["usage_started_at"])
for part in sys.argv[2].split("."):
    if isinstance(value, list) and part.isdigit() and int(part) < len(value):
        value = value[int(part)]
    elif isinstance(value, dict) and part in value:
        value = value[part]
    else:
        print("missing"); sys.exit()
print(json.dumps(value))
PY
      }
      for agent in claude codex pi antigravity; do
        rt_launch --agent "$agent"
        check "packed launch without a routing file: $agent launches" [ "$rt_rc" -eq 0 ]
        check "packed launch without a routing file: $agent prints no routing line" \
          bash -c '! grep -q "routing=" "$0"' "$rt/out"
        check "packed launch without a routing file: $agent records no routing" \
          [ "$(rt_record agent)" = "\"$agent\"" -a "$(rt_record routing)" = missing ]
      done
      check "packed session list without a routing file shows no route" \
        bash -c '! grep -qF "route=" <<<"$0"' "$(rt_nogg session list 2>&1)"
      check "packed route check without a routing file reports it absent" \
        grep -qF "absent (no routing)" <<<"$(rt_nogg route check 2>&1)"

      cat > "$packrepo/$routing_rel" <<'JSON'
{"schema_version": 1, "roles": {"lead": [
  {"agent": "pi", "backend": "tmux"}, {"agent": "codex", "backend": "tmux"}, {"agent": "claude", "backend": "tmux"}]}}
JSON
      routing_before=$(sha256sum < "$packrepo/$routing_rel")
      check "packed route check accepts the routing file" grep -qF "is valid" <<<"$(rt_nogg route check 2>&1)"
      rm "$rt/bin/pi"
      rt_launch
      check "packed routed launch takes the first entry whose binary is present" \
        [ "$rt_rc" -eq 0 -a "$(rt_record agent)" = '"codex"' -a "$(rt_record routing.mode)" = '"routed"' \
          -a "$(rt_record routing.chosen.index)" = 2 ]
      check "packed routed launch prints its routing line" \
        grep -qF "routing=lead#2 codex/tmux; skipped #1 pi/tmux: binary-missing" "$rt/out"
      check "packed routed launch records the skipped entry and why" \
        [ "$(rt_record routing.skipped.0.agent)" = '"pi"' -a "$(rt_record routing.skipped.0.reason)" = '"binary-missing"' ]
      check "packed session list shows the route and the skipped cell" \
        grep -qF "route=#2 skipped=#1:binary-missing" <<<"$(rt_nogg session list 2>&1)"
      preview=$(rt_nogg route --role lead --bead SPEC-route 2>&1 || true)
      check "packed route preview agrees with the launch" \
        bash -c 'grep -q "route preview for lead: routed" <<<"$0" && grep -q "chosen: #2 codex/tmux" <<<"$0"' "$preview"
      rt_launch --agent claude
      check "packed pinned launch records the pin" \
        [ "$rt_rc" -eq 0 -a "$(rt_record agent)" = '"claude"' -a "$(rt_record routing.mode)" = '"pinned"' \
          -a "$(rt_record routing.chosen.index)" = 3 ]
      check "packed routing file is left unchanged by routing" \
        [ "$routing_before" = "$(sha256sum < "$packrepo/$routing_rel")" ]
      rm -rf "$packrepo/.nogging/state/sessions"

      # --- the Claude/native orchestrator, start to stop, with no `happier` (TASK-DRO-007) ---
      # One packed install of its own: with the workspace trusted by the operator, `start` records the
      # selection and starts the unit, the supervisor launches the owned session, `status` reads it and
      # `stop` ends it, all on a PATH without `happier` and without touching user-global files. Only an
      # execution role of the same install is fenced; the orchestrator carries the exception it always had.
      orc="$work/orc-packed"; mkdir -p "$orc/repo" "$orc/bin" "$orc/sysd" "$orc/tmux" "$orc/home"
      git -C "$orc/repo" init -q
      cp "$rt/bin/bd" "$rt/bin/claude" "$rt/bin/codex" "$orc/bin/"
      ln -s "$(command -v node)" "$orc/bin/node"   # node may live outside the restricted PATH
      cat > "$orc/bin/systemctl" <<'STUB'
#!/usr/bin/env bash
d="${SYSTEMCTL_STATE_DIR:?}"; printf '%s\n' "$*" >>"$d/calls.log"; [ "${1:-}" = --user ] && shift
case "${1:-}" in
  is-enabled) cat "$d/enabled" 2>/dev/null || { echo not-found; exit 1; } ;;
  is-active) cat "$d/active" 2>/dev/null || { echo inactive; exit 3; } ;;
  stop|disable) echo disabled >"$d/enabled"; echo inactive >"$d/active" ;;
  enable) echo enabled >"$d/enabled" ;;
  start|restart) echo enabled >"$d/enabled"; echo active >"$d/active" ;;
esac
STUB
      printf '#!/usr/bin/env bash\necho Linger=no\n' > "$orc/bin/loginctl"
      # A live session ends when it is killed or interrupted, as a real pane does.
      cat > "$orc/bin/tmux" <<'STUB'
#!/usr/bin/env bash
[[ "${1:-}" == "-L" ]] && shift 2
cmd="${1:-}"; shift || true
printf '%s %s\n' "$cmd" "$*" >>"${TMUX_STUB_DIR:?}/calls.log"
name=""; a=("$@"); for i in "${!a[@]}"; do [[ "${a[i]}" == -s || "${a[i]}" == -t ]] && name="${a[i+1]}"; done
case "$cmd" in
  new-session) : >"$TMUX_STUB_DIR/live-$name" ;;
  list-sessions) for f in "$TMUX_STUB_DIR"/live-*; do [[ -e "$f" ]] && echo "${f##*/live-}"; done ;;
  has-session) [[ -e "$TMUX_STUB_DIR/live-$name" ]] || { echo "can't find session: $name" >&2; exit 1; } ;;
  kill-session|send-keys) rm -f "$TMUX_STUB_DIR/live-$name" ;;
esac
exit 0
STUB
      find "$orc/bin" -type f -exec chmod +x {} +
      orc_path="$orc/bin:$(dirname "$(command -v python3)"):/usr/bin:/bin"
      check "packed orchestrator flow runs on a PATH without happier" env PATH="$orc_path" bash -c '! command -v happier >/dev/null'
      rc=0; ( cd "$orc/repo" && HOME="$orc/home" PATH="$orc_path" node "$pkg/bin/cli.js" init --no-beads --no-systemd >"$orc/init.out" 2>&1 ) || rc=$?
      check "packed orchestrator install succeeds" [ "$rc" -eq 0 ]
      orc_root=$(cd "$orc/repo" && pwd -P)
      printf '{"projects": {"%s": {"hasTrustDialogAccepted": true}}}\n' "$orc_root" > "$orc/home/.claude.json"
      mkdir -p "$orc/repo/systemd"
      printf '[Service]\nExecStart=%s/scripts/nogg orchestrator run\n' "$orc_root" > "$orc/repo/systemd/nogg-orchestrator-repo.service"
      orc_nogg() { ( cd "$orc/repo" && env -u NOGG_SESSION -u NOGG_SESSION_NAME -u NOGG_OPENSPEC_FENCED -u TMUX -u TMUX_PANE \
          HOME="$orc/home" PATH="$orc_path" NOGGING_ROOT="$orc_root" BD_STUB_LOG="$orc/bd.log" TMUX_STUB_DIR="$orc/tmux" \
          SYSTEMCTL_STATE_DIR="$orc/sysd" NOGG_LAUNCH_SETTLE_SECONDS=0 XDG_CACHE_HOME="$orc/cache" ./scripts/nogg "$@" ); }
      orc_user_files() { ( cd "$orc/home" && find . -type f -print0 | sort -z | xargs -0 sha256sum ); }
      orc_field() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' \
          "$orc/repo/.nogging/state/sessions/$1.json" "$2"; }
      orc_user_before=$(orc_user_files)
      rc=0; orc_nogg orchestrator start >"$orc/start.out" 2>&1 || rc=$?
      check "packed Claude/native start records the selection and starts the unit" \
        bash -c '[ "$1" -eq 0 ] && grep -qF "started claude/native" "$2" && grep -qx -- "--user start nogg-orchestrator-repo.service" "$3/calls.log"' _ "$rc" "$orc/start.out" "$orc/sysd"
      ( orc_nogg orchestrator run >"$orc/run.out" 2>&1 & echo $! >"$orc/run.pid" )
      for _ in $(seq 1 100); do [ -e "$orc/tmux/live-nogg-orchestrator-repo" ] && break; sleep 0.1; done
      check "packed supervisor launches the owned tmux session" test -e "$orc/tmux/live-nogg-orchestrator-repo"
      orc_status=$(orc_nogg orchestrator status 2>&1 || true)
      check "packed Claude/native status shows the live selection, its trust and its authority" \
        bash -c 'grep -qF "selection: claude/native" <<<"$0" && grep -qF "trusted (" <<<"$0" && grep -qF "authority: FULL-ACCESS, floor lifted" <<<"$0"' "$orc_status"
      check "packed orchestrator record is unfenced" \
        [ "$(orc_field nogg-orchestrator-repo openspec_readonly)" = False -a "$(orc_field nogg-orchestrator-repo role)" = orchestrator ]
      rc=0; orc_nogg orchestrator stop >"$orc/stop.out" 2>&1 || rc=$?
      check "packed Claude/native stop ends the session and the unit" \
        bash -c '[ "$1" -eq 0 ] && [ ! -e "$2/live-nogg-orchestrator-repo" ] && grep -qx -- "--user stop nogg-orchestrator-repo.service" "$3/calls.log"' _ "$rc" "$orc/tmux" "$orc/sysd"
      for _ in $(seq 1 50); do kill -0 "$(cat "$orc/run.pid")" 2>/dev/null || break; sleep 0.1; done
      rc=0; orc_nogg session launch --role lead --bead SPEC-route --cwd "$orc_root" --agent claude --full-access >"$orc/lead.out" 2>&1 || rc=$?
      lead_rec=$(sed -n 's/^.*\(sf-lead-[A-Za-z0-9-]*\).*$/\1/p' "$orc/lead.out" | head -1)
      check "packed execution role of the same install is fenced" \
        bash -c '[ "$1" -eq 0 ] && [ -n "$2" ] && [ "$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))[\"openspec_readonly\"])" "$3/$2.json")" = True ]' _ "$rc" "$lead_rec" "$orc/repo/.nogging/state/sessions"
      check "packed orchestrator flow leaves user-global files unchanged" [ "$orc_user_before" = "$(orc_user_files)" ]
    fi

    # Every executable in the package installs executable (#263).
    not_exec=$(cd "$pkg" && node - "$packrepo" <<'NODE'
const fs = require('fs');
const path = require('path');
const target = process.argv[2];
const manifest = require(path.resolve('bin/lib/manifest'));
const isExec = (file) => (fs.statSync(file).mode & 0o111) !== 0;
const bad = new Set();
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    const dest = path.join(target, rel);
    if (e.isDirectory()) walk(rel);
    else if (e.isFile() && isExec(rel) && fs.existsSync(dest) && !isExec(dest)) bad.add(rel);
  }
};
for (const rel of manifest.verbatim) if (isExec(rel) && !isExec(path.join(target, rel))) bad.add(rel);
for (const dir of manifest.verbatimDirs) walk(dir.from);
for (const rel of manifest.executable) if (!isExec(path.join(target, rel))) bad.add(rel);
process.stdout.write([...bad].join('\n'));
NODE
)
    check "every executable packaged file installs executable${not_exec:+ (not: $not_exec)}" [ -z "$not_exec" ]

    # A legacy v1.x install (.specforge/ state root, no recorder, no installed
    # manifest) migrates in place and gets an executable recorder.
    legacy="$work/legacy"; mkdir -p "$legacy/.specforge/launch-profiles" "$legacy/.specforge/state"
    git -C "$legacy" init -q
    printf 'legacy launch profile\n' > "$legacy/.specforge/launch-profiles/trusted.json"
    printf 'legacy state\n' > "$legacy/.specforge/state/owner"
    printf '{"name": "legacy", "specforge_version": "1.6.0"}\n' > "$legacy/.specforge/config.json"
    rc=0
    ( cd "$legacy" && node "$pkg/bin/cli.js" update --no-beads --no-hooks --no-systemd >/dev/null 2>&1 ) || rc=$?
    check "legacy update exits 0" [ "$rc" -eq 0 ]
    check "legacy update removes .specforge/" test ! -e "$legacy/.specforge"
    check "migrated config records the running version under the new key" \
      node -e "const c=require('$legacy/.nogging/config.json'); process.exit(c.nogging_version==='$expected_version' && !('specforge_version' in c) ? 0 : 1)"
    check "migration keeps launch profiles and state" \
      test -f "$legacy/.nogging/launch-profiles/trusted.json" -a -f "$legacy/.nogging/state/owner"
    check "legacy update creates the recorder executable" test -x "$legacy/scripts/session-pty-recorder"

    # --- package "files" list validation (design Decision 6) ---------------
    # Every module the installer requires must be inside the tarball, else the
    # real npx install dies at load time even though the checkout works.
    missing=$(node - "$root" "$pkg" <<'NODE'
const fs = require('fs');
const path = require('path');
const [root, pkg] = process.argv.slice(2);
const missing = [];
const dirs = ['bin', 'bin/lib'];
for (const d of dirs) {
  for (const f of fs.readdirSync(path.join(root, d))) {
    if (!f.endsWith('.js')) continue;
    const rel = `${d}/${f}`;
    if (!fs.existsSync(path.join(pkg, rel))) missing.push(rel);
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const m of src.matchAll(/require\('(\.[^']+)'\)/g)) {
      const base = path.join(path.dirname(path.join(pkg, rel)), m[1]);
      if (![base, `${base}.js`, `${base}.json`].some((p) => fs.existsSync(p) && fs.statSync(p).isFile())) {
        missing.push(`${rel} -> ${m[1]}`);
      }
    }
  }
}
process.stdout.write(missing.join('\n'));
NODE
)
    check "packed bin/ modules and their relative requires are all shipped${missing:+ (missing: $missing)}" \
      [ -z "$missing" ]
    for helper in bin/lib/manifest-store.js bin/lib/baselines.js bin/lib/fsops.js bin/lib/install.js bin/lib/remove.js; do
      check "packed package ships $helper" test -f "$pkg/$helper"
    done
    check "package.json files lists the manifest helpers" \
      node -e "const f=require('$root/package.json').files; process.exit(['bin/lib/manifest-store.js','bin/lib/baselines.js'].every(p=>f.includes(p))?0:1)"
    # Every scripts/lib Python module that the installed nogg or an installed module imports is
    # installed too: a missing one breaks its `nogg api` verb only in a target repository.
    missing=$(python3 - "$root/scripts/lib" "$packrepo/scripts" <<'PY'
import pathlib, re, sys
src, installed = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
ours = {p.stem for p in src.glob("*.py") if "test" not in p.stem}
missing = set()
for path in [installed / "nogg", *(installed / "lib").glob("*.py")]:
    for name in re.findall(r"^\s*(?:from|import)\s+([a-z_]+)", path.read_text(errors="replace"), re.M):
        if name in ours and not (installed / "lib" / f"{name}.py").is_file():
            missing.add(name)
print(" ".join(sorted(missing)), end="")
PY
)
    check "packed install has every scripts/lib module its nogg imports${missing:+ (missing: $missing)}" \
      [ -z "$missing" ]

    # --- manifest + preservation workflow from the packed install ----------
    manifest="$packrepo/.nogging/installed-manifest.json"
    check "packed install writes the installed manifest" test -f "$manifest"
    check "packed manifest declares schema 1 and the package version" \
      node -e "const m=require('$manifest'); process.exit(m.manifest_version===1 && m.nogging_version===require('$root/package.json').version ? 0 : 1)"
    check "packed manifest records the codex rules floor" \
      node -e "process.exit(require('$manifest').files['.codex/rules/nogging.rules'] ? 0 : 1)"
    # The installed Console (folded in from the retired packed-console suite, design
    # Decision 12): it names the version of the install record, and `nogg console` serves
    # its login page on loopback and refuses data without a login.
    if command -v python3 >/dev/null 2>&1 && [ -f "$packrepo/console/bin/nogg-console.js" ]; then
      con_env=(env -u NOGG_SESSION -u TMUX -u TMUX_PANE HOME="$work/home" TMUX_TMPDIR="$work/tmux" NOGGING_ROOT="$packrepo")
      mkdir -p "$work/home" "$work/tmux"
      version_doc=$(cd "$packrepo" && "${con_env[@]}" ./scripts/nogg api version 2>&1) || version_doc=
      check "the installed Console names the version of the install record" \
        python3 -c "import json,sys; d=json.loads(sys.argv[1])['data']; sys.exit(0 if d['nogging_version']=='$expected_version' else 1)" "$version_doc"
      # The Graph's read (console-flow-and-graph TASK-CFG-006): the packed `nogg api graph` answers
      # from a stub `bd` that logs every call, with the graph, its layout and no person in it.
      mkdir -p "$work/packbd"
      cat >"$work/packbd/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$PACK_BD_LOG"
args=("$@")
[[ "${args[0]}" == "--readonly" ]] && args=("${args[@]:2}")
[[ "${args[0]}" == "list" ]] || exit 3
cat <<'JSON'
[{"id":"SPEC-pk01","title":"First step","status":"closed","owner":"someone@example.org","created_at":"2026-12-01T08:00:00Z","closed_at":"2026-12-02T08:00:00Z","labels":["openspec:change:packed-graph","openspec:task:TASK-PKG-001"]},
 {"id":"SPEC-pk02","title":"Second step","status":"open","created_at":"2026-12-03T08:00:00Z","labels":["openspec:change:packed-graph","openspec:task:TASK-PKG-002"],"dependencies":[{"issue_id":"SPEC-pk02","depends_on_id":"SPEC-pk01","type":"blocks"}]}]
JSON
STUB
      chmod +x "$work/packbd/bd"
      con_env+=(PATH="$work/packbd:$PATH" PACK_BD_LOG="$work/packbd.log")
      graph_doc=$(cd "$packrepo" && "${con_env[@]}" ./scripts/nogg api graph 2>&1) || graph_doc=
      check "the installed nogg api graph answers the graph and its layout with no person" \
        python3 -c "
import json, sys
doc = json.loads(sys.argv[1]); data = doc['data']
assert sorted(n['id'] for n in data['nodes']) == ['SPEC-pk01', 'SPEC-pk02'], data['nodes']
assert data['edges'] == [{'from': 'SPEC-pk01', 'to': 'SPEC-pk02', 'type': 'blocks'}], data['edges']
assert [c['id'] for c in data['clusters']] == ['change:packed-graph'], data['clusters']
assert 'someone@example.org' not in sys.argv[1] and 'owner' not in sys.argv[1]" "$graph_doc"
      check "the installed nogg api graph reads bd read-only" \
        bash -c '[ -s "$1" ] && ! grep -qv -e "^--readonly --sandbox list " "$1"' _ "$work/packbd.log"
      mkfifo "$work/console.out"
      (cd "$packrepo" && exec "${con_env[@]}" ./scripts/nogg console --port 0 >"$work/console.out" 2>"$work/console.err" </dev/null) &
      console_pid=$!
      exec 3<"$work/console.out"
      listening=; read -r -t 30 -u 3 listening || true
      check "the installed Console listens on loopback" \
        grep -Eq '^Nogging Console listening on http://127\.0\.0\.1:[0-9]+/$' <<<"$listening"
      con_url=${listening##* on }
      check "the installed Console serves its login page and refuses data without a login" \
        node -e "
          (async () => {
            const base = process.argv[1];
            const page = await fetch(base);
            if (page.status !== 200 || !(await page.text()).includes('<title>Nogging Console</title>')) process.exit(1);
            const data = await fetch(new URL('/api/v1/sessions', base));
            process.exit(data.status === 401 ? 0 : 1);
          })().catch(() => process.exit(1));" "$con_url"
      # The Chat-first Console: the packed install includes the complete web tree, `/` and `#/chat`
      # select Chat, Cockpit routes remain addressable, and every read still needs a login.
      check "the installed Console serves Chat and Cockpit and refuses their data without a login" \
        node --input-type=module - "$con_url" "file://$packrepo/console/web" "$root" "$packrepo/console/web" <<'NODE'
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
const base = process.argv[2];
const get = (path) => fetch(new URL(path, base));
const html = await (await get('/')).text();
const loaded = [...html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
// TASK-CERCHAT-002: a stamped page loads its scripts and styles under its build's /b/<id>/ prefix.
const prefix = html.match(/<meta name="nogging-console-build" content="([0-9a-f]{12})">/)?.[1];
if (!prefix || !loaded.every((url) => url.startsWith(`/b/${prefix}/`))) throw new Error('the page does not load its build-scoped assets');
const assets = loaded.map((url) => url.slice(`/b/${prefix}`.length));
if (!assets.includes('/views/cockpit.js')) throw new Error('the shell does not load the Cockpit view');
const requiredAssets = ['/app.js', '/shell.js', '/router.js', '/views/chat.js', '/views/planner.js', '/css/shell.css'];
if (!requiredAssets.every((asset) => assets.includes(asset))) throw new Error('the packed shell omits a Chat/Devices asset');
for (const asset of [...loaded, ...assets]) {
  const answer = await get(asset);
  if (answer.status !== 200) throw new Error(`GET ${asset} answered ${answer.status}`);
}
// router.js imports navigation.js, so it is loaded from the packed copy's files, not from a data: URL.
const answered = await get('/router.js');
if (answered.status !== 200) throw new Error(`GET /router.js answered ${answered.status}`);
const { parseRoute, sectionOf, SECTIONS, BOTTOM_BAR } = await import(`${process.argv[3]}/router.js`);
const { bottomCurrent } = await import(`${process.argv[3]}/shell.js`);
const rootRoute = parseRoute('#/');
if (rootRoute.view !== 'chat' || rootRoute.params.default !== '1') throw new Error(`#/ opens ${JSON.stringify(rootRoute)}`);
if (parseRoute('').view !== 'chat') throw new Error('an empty hash no longer opens Chat');
// TASK-AIZ-001: chat.js imports its row presentation from chat-rows.js; the packed copy serves and loads it.
if ((await get('/chat-rows.js')).status !== 200) throw new Error('the packed Console omits chat-rows.js');
const rows = await import(`${process.argv[3]}/chat-rows.js`);
if (typeof rows.messageNode !== 'function' || (await import(`${process.argv[3]}/chat.js`)).safeChatText !== rows.safeChatText) throw new Error('chat.js does not use the packed chat-rows.js');
// TASK-AJA-001: chat.js re-exports its status presentation from chat-status.js; the packed copy serves and loads it.
if ((await get('/chat-status.js')).status !== 200) throw new Error('the packed Console omits chat-status.js');
const status = await import(`${process.argv[3]}/chat-status.js`);
if (typeof status.createWorkingLine !== 'function' || (await import(`${process.argv[3]}/chat.js`)).questionLine !== status.questionLine) throw new Error('chat.js does not use the packed chat-status.js');
if (sectionOf(rootRoute) !== 'chat' || bottomCurrent(rootRoute) !== 'chat') throw new Error('root does not select Chat');
const chatRoute = parseRoute('#/chat');
if (chatRoute.view !== 'chat' || chatRoute.params.default !== '1') throw new Error(`#/chat opens ${JSON.stringify(chatRoute)}`);
if (sectionOf(chatRoute) !== 'chat' || bottomCurrent(chatRoute) !== 'chat') throw new Error('#/chat does not select Chat');
if (parseRoute('#/chat/%2e%2e').view !== 'not-found') throw new Error('unsafe chat name accepted');
const namedChat = parseRoute('#/chat/nogg-orchestrator-codex');
if (namedChat.view !== 'chat' || namedChat.params.name !== 'nogg-orchestrator-codex') throw new Error('named chat route changed');
// console-chat-first-stage-1: four destinations at every width; Design keeps its address but no entry.
const navigation = SECTIONS.map(({ label, href }) => [label, href]);
const expectedNavigation = [['Chat', '#/'], ['Wartet auf dich', '#/cockpit'], ['Arbeit', '#/board'], ['Mehr', '#/more']];
if (JSON.stringify(navigation) !== JSON.stringify(expectedNavigation)) throw new Error('navigation changed');
if (BOTTOM_BAR.map(({ label }) => label).join() !== 'Chat,Wartet,Arbeit,Mehr') throw new Error('phone bar changed');
if (parseRoute('#/more').view !== 'more' || (await get('/views/more.js')).status !== 200) throw new Error('the packed Console omits the Mehr page');
const parentCases = [
  ['#/chat/nogg-orchestrator-codex', 'chat', 'chat'], ['#/session/sf-lead-1', 'work', 'work'],
  ['#/ticket/SPEC-ab12', 'work', 'work'], ['#/planner/0123456789abcdef0123456789abcdef', 'work', 'work'], ['#/planner/new?q=x', 'work', 'work'],
  ['#/devices', 'more', 'more'], ['#/design', null, null], ['#/more/delivery', 'more', 'more'], ['#/more/discoveries', 'more', 'more'],
];
for (const [hash, parent, phone] of parentCases) {
  const route = parseRoute(hash);
  if (sectionOf(route) !== parent || bottomCurrent(route) !== phone) throw new Error(`${hash} has the wrong navigation parent`);
}
// TASK-CFS-002: the Cockpit has no sub-pages; Lieferung & Verbrauch has four tabs, old addresses redirect.
if (parseRoute('#/cockpit').view !== 'cockpit') throw new Error('#/cockpit does not open Wartet auf dich');
for (const page of ['delivery', 'usage', 'release', 'health']) {
  const route = parseRoute(`#/more/${page}`);
  if (route.view !== 'delivery' || route.params.page !== page) throw new Error(`#/more/${page} opens ${JSON.stringify(route)}`);
}
if ((await get('/views/delivery.js')).status !== 200) throw new Error('the packed Console omits Lieferung & Verbrauch');
const redirects = { '#/cockpit/delivery': '#/more/delivery', '#/cockpit/discoveries': '#/more/discoveries', '#/cockpit/usage': '#/more/usage',
  '#/cockpit/release': '#/more/release', '#/dashboard?range=90d&group=week': '#/more/delivery?range=90d&group=week', '#/dashboard/usage': '#/more/usage' };
for (const [hash, to] of Object.entries(redirects)) {
  const route = parseRoute(hash);
  if (route.view !== 'redirect' || route.params.to !== to) throw new Error(`${hash} opens ${JSON.stringify(route)}`);
}
if (parseRoute('#/cockpit/unknown').view !== 'not-found') throw new Error('#/cockpit/unknown is not "not found"');
const cockpitRoute = parseRoute('#/cockpit');
if (sectionOf(cockpitRoute) !== 'attention' || bottomCurrent(cockpitRoute) !== 'attention') throw new Error('Cockpit selection changed');
const sourceRoot = process.argv[4];
const packedWeb = process.argv[5];
const require = createRequire(join(sourceRoot, 'package.json'));
const manifest = require(join(sourceRoot, 'bin/lib/manifest.js'));
const { collectPackageFiles } = require(join(sourceRoot, 'bin/lib/manifest-store.js'));
const packageFiles = require(join(sourceRoot, 'package.json')).files;
if (!manifest.verbatimDirs.some(({ from, to }) => from === 'console' && to === 'console')) {
  throw new Error('the install manifest does not copy the Console directory');
}
if (!packageFiles.includes('console')) throw new Error('package.json does not pack the Console directory');
function filesUnder(directory, prefix = '') {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('.')) return [];
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? filesUnder(join(directory, entry.name), relative) : entry.isFile() ? [relative] : [];
  });
}
const sourceWeb = join(sourceRoot, 'console/web');
const packageFileMap = collectPackageFiles(sourceRoot, manifest);
const webFiles = filesUnder(sourceWeb);
for (const relative of webFiles) {
  if (!packageFileMap[`console/web/${relative}`]) throw new Error(`install manifest omits console/web/${relative}`);
}
const installedManifest = JSON.parse(readFileSync(join(packedWeb, '../../.nogging/installed-manifest.json'), 'utf8'));
const manifestWebFiles = Object.keys(installedManifest.files).filter((path) => path.startsWith('console/web/'));
if (manifestWebFiles.length !== webFiles.length) throw new Error('installed manifest does not list the complete Console web tree');
for (const relative of webFiles) {
  const source = join(sourceWeb, relative);
  const installed = join(packedWeb, relative);
  if (!existsSync(installed)) {
    throw new Error(`packed Console web file is missing or differs: ${relative}`);
  }
  const contents = readFileSync(installed);
  if (!readFileSync(source).equals(contents)) throw new Error(`packed Console web file differs: ${relative}`);
  const recordedDigest = installedManifest.files[`console/web/${relative}`];
  const actualDigest = createHash('sha256').update(contents).digest('hex');
  if (recordedDigest !== actualDigest) throw new Error(`installed manifest does not record ${relative}`);
  if (['.html', '.js', '.css', '.svg', '.png', '.woff2', '.txt', '.webmanifest'].includes(extname(relative))) {
    const response = await get('/' + relative.split('/').map(encodeURIComponent).join('/'));
    if (response.status !== 200) throw new Error(`packed Console does not serve ${relative}: ${response.status}`);
    const served = Buffer.from(await response.arrayBuffer());
    // The server stamps the build into index.html and sw.js (its build id and shell list) at startup.
    if (relative === 'sw.js' && (served.includes('__NOGGING_') || !served.includes('const BUILD = '))) throw new Error('served worker is not stamped');
    if (relative !== 'index.html' && relative !== 'sw.js' && !contents.equals(served)) throw new Error(`served Console asset differs: ${relative}`);
  }
}
for (const verb of ['attention', 'health', 'usage', 'delivery', 'discoveries', 'release', 'roadmap']) {
  const answer = await get(`/api/v1/${verb}`);
  if (answer.status !== 401) throw new Error(`GET /api/v1/${verb} without a cookie answered ${answer.status}`);
}
const chatData = await get('/api/v1/chat/nogg-orchestrator-codex');
if (chatData.status !== 401) throw new Error(`GET /api/v1/chat without a cookie answered ${chatData.status}`);
const chatEvents = await get('/api/v1/chat/nogg-orchestrator-codex/events?cursor=0');
if (chatEvents.status !== 401) throw new Error(`GET /api/v1/chat/events without a cookie answered ${chatEvents.status}`);
if (chatData.headers.has('set-cookie') || chatEvents.headers.has('set-cookie')) throw new Error('an unauthenticated chat read set a cookie');
const refusal = await chatData.json();
if (!refusal.error) throw new Error('unauthenticated chat refusal has no error response');
if (Object.hasOwn(refusal, 'data')) throw new Error('unauthenticated chat response disclosed data');
NODE
      # #/agents and #/graph: the packed shell serves both views and the Graph's model, its router
      # maps both addresses (and the old #/overview) to them, and the graph's data needs a login.
      check "the installed Console serves #/agents and #/graph" \
        node --input-type=module -e "
          const [base, web] = process.argv.slice(1);
          const { parseRoute, SECTIONS } = await import(web + '/router.js');
          for (const asset of ['/views/agents.js', '/views/graph.js', '/graph-model.js', '/router.js']) {
            const res = await fetch(new URL(asset, base));
            if (res.status !== 200) throw new Error(asset + ' ' + res.status);
          }
          const views = ['#/agents', '#/overview', '#/graph'].map((hash) => parseRoute(hash).view);
          if (views.join() !== 'agents,agents,graph') throw new Error(views.join());
          if (!['Arbeit', 'Mehr'].every((label) => SECTIONS.some((entry) => entry.label === label))) throw new Error('nav');
          const graph = await fetch(new URL('/api/v1/graph', base));
          if (graph.status !== 401) throw new Error('graph ' + graph.status);" \
        "$con_url" "file://$packrepo/console/web"
      kill -TERM "$console_pid" 2>/dev/null || true
      wait "$console_pid" 2>/dev/null || true
      exec 3<&-

      # The Cockpit's reads (TASK-CKP-008): each `nogg api` verb behind a Cockpit page answers with
      # one document that satisfies the packed copy's own schema. `bd` is a stub that answers only
      # read-only calls, `gh`, `pi`, `agy` and `curl` record a call and fail, and `git` refuses a
      # fetch: no provider is probed, nothing is fetched and nothing in the install changes.
      ck="$work/cockpit"; mkdir -p "$ck/bin" "$ck/cache" "$ck/codex"
      cat >"$ck/bin/bd" <<'STUB'
#!/usr/bin/env bash
printf '%s|%s\n' "${BEADS_DOLT_AUTO_START-unset}" "$*" >>"$CK_LOG.bd"
[[ "$1" == "--readonly" && "$2" == "--sandbox" ]] || { echo "unexpected: $*" >&2; exit 3; }
case "$3" in list|ready) echo '[]' ;; *) echo "unexpected: $*" >&2; exit 3 ;; esac
STUB
      for tool in gh pi agy curl; do
        printf '#!/bin/sh\necho "$*" >>"$CK_LOG.%s"\nexit 9\n' "$tool" >"$ck/bin/$tool"
      done
      printf '#!/usr/bin/env bash\ncase "$*" in *fetch*|*pull*|*push*|*clone*) echo "$*" >>"$CK_LOG.git"; exit 9 ;; esac\nexec %q "$@"\n' \
        "$(command -v git)" >"$ck/bin/git"
      chmod +x "$ck"/bin/*
      install_files() { (cd "$packrepo" && find . -path ./.git -prune -o -type f -exec sha256sum {} + | sort); }
      install_before=$(install_files)
      for verb in attention health usage delivery discoveries release roadmap; do
        verb_doc=$(cd "$packrepo" && "${con_env[@]}" PATH="$ck/bin:$PATH" CK_LOG="$ck/log" XDG_CACHE_HOME="$ck/cache" \
          CODEX_HOME="$ck/codex" ./scripts/nogg api "$verb" 2>&1 </dev/null) || true
        check "the installed nogg api $verb answers within its packed schema" \
          python3 - "$root" "$pkg" "$verb" "$verb_doc" <<'PY'
import importlib.util, json, sys
from pathlib import Path
root, pkg, verb, raw = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], sys.argv[4]
doc = json.loads(raw)
assert "error" not in doc, raw
# The subset validator is a test helper of this checkout; the schema is the packed copy's.
spec = importlib.util.spec_from_file_location("console_api_test", root / "scripts/lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((pkg / f"schemas/console-api/v1/{verb}.schema.json").read_text())
assert helpers.validate_subset(doc, schema, schema), raw
PY
      done
      for verb in insights work-record; do
        verb_args=()
        [ "$verb" = work-record ] && verb_args=(SPEC-pk01)
        verb_doc=$(cd "$packrepo" && "${con_env[@]}" PATH="$ck/bin:$PATH" CK_LOG="$ck/log" XDG_CACHE_HOME="$ck/cache" \
          CODEX_HOME="$ck/codex" ./scripts/nogg api "$verb" "${verb_args[@]}" 2>&1 </dev/null) || true
        check "the installed nogg api $verb answers within its packed schema" \
          python3 - "$root" "$pkg" "$verb" "$verb_doc" <<'PY'
import importlib.util, json, sys
from pathlib import Path
root, pkg, verb, raw = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], sys.argv[4]
doc = json.loads(raw)
assert "error" not in doc, raw
spec = importlib.util.spec_from_file_location("console_api_test", root / "scripts/lib/console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
schema = json.loads((pkg / f"schemas/console-api/v1/{verb}.schema.json").read_text())
assert helpers.validate_subset(doc, schema, schema), raw
for private in ("owner", "assignee", "author", "someone@example.org"):
    assert private not in raw, (private, raw)
PY
      done
      dashboard_out=$(cd "$packrepo" && "${con_env[@]}" ./scripts/nogg dashboard 2>&1) && dashboard_rc=0 || dashboard_rc=$?
      check "the installed nogg dashboard refuses with exit 2 and points to the Console" \
        bash -c '[ "$1" -eq 2 ] && grep -q "#/dashboard" <<<"$2"' _ "$dashboard_rc" "$dashboard_out"
      check "the Cockpit reads call bd read-only with Dolt auto-start off" \
        bash -c '[ -s "$1" ] && ! grep -v "^0|--readonly --sandbox " "$1"' _ "$ck/log.bd"
      check "the Cockpit reads probe no provider and fetch nothing" \
        test ! -e "$ck/log.pi" -a ! -e "$ck/log.agy" -a ! -e "$ck/log.curl" -a ! -e "$ck/log.git"
      check "the Cockpit reads change nothing in the install" [ "$install_before" = "$(install_files)" ]
    fi

    manifest_before=$(cat "$manifest")
    ( cd "$packrepo" && node "$pkg/bin/cli.js" update --no-systemd >/dev/null 2>&1 ) || rc=$?
    check "packed update with no changes leaves the manifest identical" [ "$manifest_before" = "$(cat "$manifest")" ]
    check "packed update with no changes writes no .nogging-new" \
      [ -z "$(find "$packrepo" -name '*.nogging-new' -not -path '*/.git/*' | head -1)" ]
    check "packed update keeps the brief hooks at one each" brief_entries_installed 1

    # A previous release's standalone dashboard is retired by the packed update.
    # One unchanged file is removed, a consumer edit is retained and reported, and
    # an enabled old unit of this checkout is stopped, disabled and deleted (TASK-T3R-005).
    mkdir -p "$packrepo/scripts/dashboard/views" "$work/dashboard-update-bin" "$work/dashboard-home/config/systemd/user"
    printf 'old dashboard shell\n' > "$packrepo/scripts/dashboard/index.html"
    printf 'consumer dashboard edit\n' > "$packrepo/scripts/dashboard/views/custom.js"
    node - "$manifest" "$packrepo" "$root" <<'NODE'
const fs = require('fs');
const path = require('path');
const store = require(path.join(process.argv[4], 'bin/lib/manifest-store'));
const [manifestPath, target] = process.argv.slice(2, 4);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
manifest.files['scripts/dashboard/index.html'] = store.hashFile(path.join(target, 'scripts/dashboard/index.html'));
manifest.files['scripts/dashboard/views/custom.js'] = store.sha256('upstream dashboard view\n');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
NODE
    dashboard_unit="nogg-dashboard-$(basename "$packrepo" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9]/-/g; s/--*/-/g; s/^-//; s/-$//').service"
    printf '[Service]\nWorkingDirectory=%s\n' "$packrepo" >"$work/dashboard-home/config/systemd/user/$dashboard_unit"
    cat > "$work/dashboard-update-bin/systemctl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${SYSTEMCTL_LOG:?}"
[[ "${2:-}" == is-enabled ]] && { echo disabled; exit 1; }
# After `disable --now` the unit no longer runs: the real systemctl answers so, exit 3.
[[ "${2:-}" == is-active ]] && { echo inactive; exit 3; }
exit 0
STUB
    chmod +x "$work/dashboard-update-bin/systemctl"
    rc=0
    upd_out=$(cd "$packrepo" && PATH="$work/dashboard-update-bin:$PATH" XDG_CONFIG_HOME="$work/dashboard-home/config" \
      SYSTEMCTL_LOG="$work/dashboard-update.log" node "$pkg/bin/cli.js" update --no-systemd 2>&1) || rc=$?
    check "packed dashboard retirement update exits successfully" [ "$rc" -eq 0 ]
    check "packed update removes an unmodified old dashboard file" \
      test ! -e "$packrepo/scripts/dashboard/index.html"
    check "packed update keeps and reports a modified old dashboard file" \
      bash -c 'grep -qF "consumer dashboard edit" "$1/scripts/dashboard/views/custom.js" && grep -qF "scripts/dashboard/views/custom.js — retired upstream; kept" <<< "$2"' _ "$packrepo" "$upd_out"
    check "packed update keeps the modified dashboard baseline" \
      node -e "process.exit(require('$manifest').files['scripts/dashboard/views/custom.js'] ? 0 : 1)"
    check "packed update stops, disables and deletes an old dashboard unit of this checkout" \
      bash -c 'grep -qx -- "--user disable --now $1" "$2" && test ! -e "$3/$1"' _ "$dashboard_unit" \
      "$work/dashboard-update.log" "$work/dashboard-home/config/systemd/user"
    check "packed update no longer asks for dashboard disable" \
      bash -c '! grep -q "dashboard service disable" <<< "$1"' _ "$upd_out"

    # TASK-DRO-006, "Upgrade preserves a stopped Codex selection": the package ships the Codex
    # orchestrator payload, and update and remove keep a saved Codex/happier selection, its
    # checkpoint and a stopped record byte for byte and start nothing.
    for shipped in .codex/prompts/orchestrate.md .nogging/launch-profiles/orchestrator.codex.toml \
                   .nogging/launch-prompts/orchestrator.md scripts/lib/orchestrator_status.py \
                   schemas/orchestrator-status/v1/status.schema.json; do
      check "packed install ships $shipped" test -f "$packrepo/$shipped"
    done
    python3 - "$packrepo" <<'PY'
import sys
from pathlib import Path
root = Path(sys.argv[1])
sys.path.insert(0, str(root / "scripts/lib"))
import orchestrator_recovery as r, orchestrator_selection as s
sel = s.Selection("codex", "happier")
state = s.with_selection(None, sel, "2026-12-12T10:00:00Z", "operator")
cp = r.make_checkpoint(sel, "00000000-0000-4000-8000-0000000000e1", True, "nogg-orchestrator-x",
                       str(root), "2026-12-12T10:00:01Z", remote_session_id="remote-e1")
s.write_state(root / ".nogging/state/orchestrator.json", r.with_checkpoint(state, sel, cp))
PY
    mkdir -p "$packrepo/.nogging/state/sessions"
    printf '%s\n' '{"name":"nogg-orchestrator-x","role":"orchestrator","agent":"codex","control":"happier","state":"stopped","exit_reason":"stopped by operator","codex_thread_id":"00000000-0000-4000-8000-0000000000e1"}' \
      >"$packrepo/.nogging/state/sessions/nogg-orchestrator-x.json"
    selection_hash() { ( cd "$packrepo/.nogging/state" && sha256sum orchestrator.json sessions/nogg-orchestrator-x.json ); }
    selection_before=$(selection_hash)
    # Nothing the update runs may start a service or a runtime: stubs on PATH record every call.
    # Reading state (`is-enabled`, `list-sessions`, `show-user`), Codex's own bounded trust and
    # sandbox probes and doctor's `claude --version` (TASK-LIS-006) are not starts; any other call is.
    started() { grep -vE '^(systemctl --user (is-enabled|is-active)|loginctl show-user|tmux( -L [A-Za-z0-9_-]+| -N)* (list-sessions|has-session)|codex (app-server|sandbox --help)|claude --version$)' "$stubs/calls.log" || true; }
    stubs="$work/dro-stubs"; mkdir -p "$stubs"; : >"$stubs/calls.log"
    for tool in systemctl loginctl tmux claude codex happier; do
      printf '#!/usr/bin/env bash\necho "%s $*" >>"%s/calls.log"\nexit 1\n' "$tool" "$stubs" >"$stubs/$tool"
      chmod +x "$stubs/$tool"
    done

    # A "next release": same package with changed upstream content.
    pkg2="$pack/package-next"; cp -r "$pkg" "$pkg2"
    printf '\n# upstream next release\n' >> "$pkg2/.codex/rules/nogging.rules"
    printf '\n# upstream next release\n' >> "$pkg2/.nogging/launch-prompts/orchestrator.md"
    printf '\n# local customisation\n' >> "$packrepo/.codex/rules/nogging.rules"
    rules_local=$(cat "$packrepo/.codex/rules/nogging.rules")
    # An install from before routing has no agent_routing_file key. The next release changes
    # the routing module, and update must still keep that config and the routing file as they are.
    node -e "
      const f='$packrepo/.nogging/config.json'; const d=require(f); delete d.agent_routing_file;
      require('fs').writeFileSync(f, JSON.stringify(d,null,2)+'\n');"
    config_before=$(sha256sum < "$packrepo/.nogging/config.json")
    printf '\n# upstream next release\n' >> "$pkg2/scripts/lib/agent_routing.py"
    rc=0
    printf '\n# local customisation\n' >> "$packrepo/.codex/prompts/orchestrate.md"
    printf '\n# upstream next release\n' >> "$pkg2/.codex/prompts/orchestrate.md"
    upd_out=$( cd "$packrepo" && PATH="$stubs:$PATH" node "$pkg2/bin/cli.js" update --no-systemd 2>&1 ) || rc=$?
    check "packed update over a modified file exits 0" [ "$rc" -eq 0 ]
    check "a stopped Codex selection, its checkpoint and its record survive the update" \
      [ "$selection_before" = "$(selection_hash)" ]
    check "the update started no service and no runtime" test -z "$(started)"
    check "a locally modified Codex entry point is kept, upstream beside it" \
      bash -c 'grep -qF "local customisation" "$1/.codex/prompts/orchestrate.md" && [ -f "$1/.codex/prompts/orchestrate.md.nogging-new" ]' _ "$packrepo"
    check "packed update keeps a config without agent_routing_file unchanged" \
      [ "$config_before" = "$(sha256sum < "$packrepo/.nogging/config.json")" ]
    check "packed update leaves the routing file unchanged" \
      [ "$routing_before" = "$(sha256sum < "$packrepo/$routing_rel")" ]
    check "packed update ships the routing module" \
      cmp -s "$pkg2/scripts/lib/agent_routing.py" "$packrepo/scripts/lib/agent_routing.py"
    check "packed route check still reads the default routing file after update" \
      grep -qF "is valid" <<<"$(rt_nogg route check 2>&1)"
    check "locally modified file is left unchanged" \
      [ "$rules_local" = "$(cat "$packrepo/.codex/rules/nogging.rules")" ]
    check "upstream content is written to .nogging-new" \
      cmp -s "$pkg2/.codex/rules/nogging.rules" "$packrepo/.codex/rules/nogging.rules.nogging-new"
    check "update reports the preserved file for review" \
      bash -c "grep -q 'nogging.rules.nogging-new' <<< \"\$0\"" "$upd_out"
    check "unmodified file is refreshed cleanly" \
      cmp -s "$pkg2/.nogging/launch-prompts/orchestrator.md" "$packrepo/.nogging/launch-prompts/orchestrator.md"
    check "refreshed file gets no .nogging-new" \
      test ! -e "$packrepo/.nogging/launch-prompts/orchestrator.md.nogging-new"
    check "manifest baseline still points at the old upstream for the preserved file" \
      node -e "
        const s=require('$root/bin/lib/manifest-store');
        const m=require('$manifest');
        process.exit(m.files['.codex/rules/nogging.rules']===s.hashFile('$pkg/.codex/rules/nogging.rules') ? 0 : 1)"

    # doctor surfaces the pending update without failing on it alone.
    doc_out=$( cd "$packrepo" && ./scripts/nogg doctor 2>&1 ) || true
    check "doctor warns about the pending .nogging-new" \
      bash -c "grep -q 'WARN.*nogging.rules.nogging-new' <<< \"\$0\"" "$doc_out"

    # --force backs the local file up and takes upstream.
    rc=0
    ( cd "$packrepo" && node "$pkg2/bin/cli.js" update --force --no-systemd >/dev/null 2>&1 ) || rc=$?
    check "packed update --force exits 0" [ "$rc" -eq 0 ]
    check "--force backs the local file up to .orig" \
      [ "$rules_local" = "$(cat "$packrepo/.codex/rules/nogging.rules.orig")" ]
    check "--force installs upstream content" \
      cmp -s "$pkg2/.codex/rules/nogging.rules" "$packrepo/.codex/rules/nogging.rules"

    # remove cleans up the manifest and the leftover artifacts.
    mkdir -p "$packrepo/.pi/skills/mine"
    printf 'keep me\n' > "$packrepo/.pi/skills/mine/SKILL.md"
    printf 'keep me too\n' > "$packrepo/.pi/settings.json"
    printf 'x\n' > "$packrepo/.codex/rules/nogging.rules.nogging-new"
    rc=0
    ( cd "$packrepo" && node "$pkg2/bin/cli.js" remove >/dev/null 2>&1 ) || rc=$?
    check "packed remove exits 0" [ "$rc" -eq 0 ]
    check "remove keeps the selection, the checkpoint and the stopped record" \
      [ "$selection_before" = "$(selection_hash)" ]
    check "remove started no service and no runtime" test -z "$(started)"
    check "remove deletes the installed manifest" test ! -e "$manifest"
    check "remove keeps user hooks and skills" user_content_kept "user-first user-last"
    check "remove takes the brief hooks away" brief_entries_installed 0
    check "remove deletes the installed nogging skills" test ! -e "$packrepo/.agents/skills/nogging-plan/SKILL.md"
    # remove deletes files, as for every verbatim tree; empty directories may remain.
    check "remove deletes the Pi extension home" \
      [ -z "$(find "$packrepo/.pi/nogging" -type f 2>/dev/null | head -1)" ]
    check "remove leaves other .pi content" \
      test "$(cat "$packrepo/.pi/skills/mine/SKILL.md" "$packrepo/.pi/settings.json")" = "$(printf 'keep me\nkeep me too')"
    check "remove deletes .nogging-new and .orig leftovers" \
      [ -z "$(find "$packrepo" \( -name '*.nogging-new' -o -name '*.orig' \) -not -path '*/.git/*' | head -1)" ]
  else
    check "npm pack succeeds" false
  fi
else
  echo "ok   - packed-install check skipped (npm not installed)"
fi

if [[ $fail -ne 0 ]]; then
  echo "installer CLI checks failed" >&2
  exit 1
fi
echo "all installer CLI checks passed"
