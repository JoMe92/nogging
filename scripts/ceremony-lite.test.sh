#!/usr/bin/env bash
# Lite specs (TASK-CER-004, change adaptive-ceremony): `nogg lite <change>`
# scaffolds a lite change only under a mode other than `always-full`, only while
# the planning lock is held and only on an OpenSpec that can validate it;
# `nogg validate` refuses a lite change under `always-full` and one under the
# configured minimum score, `doctor` prints the same as a NOTE, and a full
# change is never scored. Offline: a throwaway repository, a stub `bd`, and a
# stub `openspec` for the version checks. The last part runs the real
# `openspec validate --strict` and skips with its reason when OpenSpec is not
# installed or too old.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
nogg="$here/nogg"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# doctor walks CODEX_HOME: never the operator's real one.
mkdir -p "$work/codex-home"
export CODEX_HOME="$work/codex-home"

fail=0
check() { # <description> <test-expr...>
  local desc="$1"; shift
  if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi
}
has() { grep -qF -- "$2" <<<"$1"; }
lacks() { ! grep -qF -- "$2" <<<"$1"; }
is() { [[ "$1" == "$2" ]]; }
isnt() { [[ "$1" != "$2" ]]; }

# The real OpenSpec, if any, before the stubs go on PATH.
real_openspec=$(command -v openspec || true)

# A stub `bd` (an empty tracker that records each create) and a stub `openspec`
# that prints the version in $OPENSPEC_STUB_VERSION and records each call.
bd_log="$work/bd.log"
openspec_log="$work/openspec.log"
mkdir -p "$work/bin"
cat > "$work/bin/bd" <<STUB
#!/usr/bin/env bash
case "\${1:-}" in
  list) echo "[]" ;;
  create) line="\$*"; printf '%s\\n' "\${line//\$'\\n'/\\\\n}" >> "$bd_log"
          echo "SPEC-lite\$(grep -c '^create ' "$bd_log")" ;;
esac
exit 0
STUB
cat > "$work/bin/openspec" <<STUB
#!/usr/bin/env bash
echo "\$*" >> "$openspec_log"
[[ \${1:-} == --version ]] && { echo "\${OPENSPEC_STUB_VERSION:-1.17.0}"; exit 0; }
exit 1
STUB
chmod +x "$work/bin/bd" "$work/bin/openspec"
export PATH="$work/bin:$PATH"

repo="$work/repo"
mkdir -p "$repo/.nogging" "$repo/openspec/changes"
git -C "$repo" init -q
write_config() { # <ceremony JSON or empty>
  local extra=""
  [[ -n "$1" ]] && extra=", \"ceremony\": $1"
  printf '{"name": "fixture", "beads_command": "bd", "planning_lock_ttl_seconds": 7200, "sync_lock_ttl_seconds": 120%s}\n' \
    "$extra" > "$repo/.nogging/config.json"
}
run() { NOGGING_ROOT="$repo" "$nogg" "$@" 2>&1; }
# validate / doctor: the output in $out, the exit code in $rc.
audit() { rc=0; out=$(run "$1") || rc=$?; }
change="$repo/openspec/changes/fix-page-counter"
fill() { # <section>... : give each named section a line of its own
  python3 - "$change/proposal.md" "$@" <<'PY'
import sys
path, names = sys.argv[1], {name.lower() for name in sys.argv[2:]}
out, current = [], None
for line in open(path).read().splitlines():
    if line.startswith("## "):
        current = line[3:].strip().lower()
    elif line.startswith("TODO(lite)") and current in names:
        line = f"The {current} of the page counter, written out by the planner in a full sentence."
    out.append(line)
open(path, "w").write("\n".join(out) + "\n")
PY
}

# --- the scaffold refuses under the default, without the lock, on an old OpenSpec
write_config ""
audit validate; base_validate_rc=$rc
audit doctor; base_doctor_rc=$rc
check "validate is quiet about lite specs without one" lacks "$out" "lite spec"
rc=0; out=$(run lite fix-page-counter) || rc=$?
check "the scaffold refuses under the default mode" is "$rc" 1
check "the refusal names ceremony.mode" has "$out" "ceremony.mode is always-full"

write_config '{"mode": "adaptive"}'
rc=0; out=$(run lite fix-page-counter) || rc=$?
check "the scaffold refuses without the planning lock" is "$rc" 1
check "the refusal names the planning session" has "$out" "no planning session holds the lock"
check "the refusal points to plan-begin" has "$out" "plan-begin"
check "a refused scaffold writes nothing" test ! -e "$change"

# A terminal owner plans in a linked worktree (t3-foundation Decision 1); the lock is the main checkout's.
git -C "$repo" -c user.name=F -c user.email=f@example.invalid commit -q --allow-empty -m seed
git -C "$repo" worktree add -q --detach "$work/planning"
mkdir -p "$work/planning/.nogging" && cp "$repo/.nogging/config.json" "$work/planning/.nogging/"
out=$(env -u T3CODE_THREAD_ID NOGGING_ROOT="$work/planning" "$nogg" plan-begin --owner fixture 2>&1)
check "the fixture's planning lock is acquired" has "$out" "planning session lock acquired"
rc=0; out=$(OPENSPEC_STUB_VERSION=1.11.2 run lite fix-page-counter) || rc=$?
check "the scaffold refuses an OpenSpec it cannot support" is "$rc" 1
check "the refusal names the version it needs" has "$out" "needs OpenSpec 1.17.0 or newer (installed: 1.11.2)"
check "a refused version writes nothing" test ! -e "$change"
write_config ""
rc=0; out=$(run lite fix-page-counter) || rc=$?
check "the lock does not lift the default mode's refusal" has "$out" "ceremony.mode is always-full"
write_config '{"mode": "adaptive"}'
rc=0; out=$(run lite Fix_Page) || rc=$?
check "a name that is not kebab-case is refused" has "$out" "is not a change name"
rc=0; out=$(run lite ../escape) || rc=$?
check "a path is not a change name" is "$rc" 1
check "a refused name writes nothing" test -z "$(ls "$repo/openspec/changes")"

# --- the scaffold writes the three files ----------------------------------------
rc=0; out=$(run lite fix-page-counter) || rc=$?
check "the scaffold succeeds under adaptive with the lock" is "$rc" 0
for file in proposal.md .openspec.yaml tasks.md; do
  check "the scaffold writes $file" test -f "$change/$file"
  check "the scaffold names $file" has "$out" "wrote openspec/changes/fix-page-counter/$file"
done
yaml=$(cat "$change/.openspec.yaml")
check "the change is marked lite" has "$yaml" "x-nogging-ceremony: lite"
check "the change skips spec deltas" has "$yaml" "skip_specs: true"
check "the change uses the spec-driven schema" has "$yaml" "schema: spec-driven"
proposal=$(cat "$change/proposal.md")
for heading in Why What Goal Non-goals "Acceptance criteria" "Edge cases" Constraints "Affected areas" Validation Risks; do
  check "the proposal holds ## $heading" grep -qxF "## $heading" "$change/proposal.md"
done
check "the tasks file holds one task line" is "$(grep -c '^- \[ \] TASK-FIX-PAGE-COUNTER-001 ' "$change/tasks.md")" 1
check "no template field is left unrendered" lacks "$proposal$yaml$(cat "$change/tasks.md")" "{{"
rc=0; out=$(run lite fix-page-counter) || rc=$?
check "an existing change is never overwritten" has "$out" "already exists"

# --- nogg validate scores the eight sections ------------------------------------
audit validate
check "an unfilled lite spec is refused" has "$out" "FAIL  lite spec fix-page-counter: 0 of 8 completeness points"
check "an unfilled ## Why is refused" has "$out" 'FAIL  lite spec fix-page-counter: proposal.md needs a `## Why` section'
check "validate exits non-zero on a refused lite spec" isnt "$rc" 0

fill why what goal non-goals "acceptance criteria" "edge cases" constraints
audit validate
check "five points are sent back" has "$out" \
  "FAIL  lite spec fix-page-counter: 5 of 8 completeness points, under the minimum of 6 (ceremony.lite.min_score)"
check "the refusal names the three missing sections" has "$out" "missing: affected areas, validation, risks"
check "a filled ## Why is accepted" lacks "$out" 'needs a `## Why`'
check "validate exits non-zero under the minimum" isnt "$rc" 0
audit doctor
check "doctor prints the refusal as a NOTE" has "$out" "NOTE  lite spec fix-page-counter: 5 of 8 completeness points"
check "doctor says validate refuses it" has "$out" "(validate refuses it)"
check "doctor never fails on a lite spec" lacks "$out" "FAIL  lite spec"
check "the NOTE does not change doctor's exit code" is "$rc" "$base_doctor_rc"

fill "affected areas"
audit validate
check "six points pass" has "$out" "NOTE  lite spec fix-page-counter: 6 of 8 completeness points (minimum 6)"
check "placeholders do not count: validation and risks are still missing" has "$out" "missing: validation, risks"
check "a passing lite spec is no failure" lacks "$out" "FAIL  lite spec"
check "validate's exit code is the one without a lite spec" is "$rc" "$base_validate_rc"
audit doctor
check "doctor prints the score as a NOTE" has "$out" "NOTE  lite spec fix-page-counter: 6 of 8 completeness points"

write_config '{"mode": "adaptive", "lite": {"min_score": 7}}'
audit validate
check "the configured minimum is the one applied" has "$out" "FAIL  lite spec fix-page-counter: 6 of 8 completeness points, under the minimum of 7"

write_config '{"mode": "adaptive"}'
rc=0; out=$(OPENSPEC_STUB_VERSION=1.11.2 run validate) || rc=$?
check "validate refuses a lite spec on an old OpenSpec" has "$out" \
  "FAIL  lite spec fix-page-counter: a lite change needs OpenSpec 1.17.0 or newer (installed: 1.11.2)"

# --- a lite change under the default is refused ---------------------------------
write_config ""
audit validate
check "a lite change under the default is refused" has "$out" \
  "FAIL  lite spec fix-page-counter: ceremony.mode is always-full"
check "validate exits non-zero for a lite change under the default" isnt "$rc" 0
check "a lite change under the default is not scored" lacks "$out" "completeness points"
audit doctor
check "doctor notes the lite change under the default" has "$out" \
  "NOTE  lite spec fix-page-counter: ceremony.mode is always-full"
check "doctor's exit code is unchanged under the default" is "$rc" "$base_doctor_rc"

# --- a full change is never scored, and OpenSpec is never asked without a lite one
mv "$change" "$work/parked"
mkdir -p "$repo/openspec/changes/full-demo"
printf 'schema: spec-driven\ncreated: 2026-01-02\n' > "$repo/openspec/changes/full-demo/.openspec.yaml"
printf '## Why\n\nA reason.\n\n## What Changes\n\n- A thing.\n' > "$repo/openspec/changes/full-demo/proposal.md"
for config in "" '{"mode": "adaptive"}'; do
  write_config "$config"
  rm -f "$openspec_log"
  audit validate
  check "a full change is not scored (ceremony ${config:-unset})" lacks "$out" "lite spec"
  check "validate keeps its exit code with a full change (ceremony ${config:-unset})" is "$rc" "$base_validate_rc"
  audit doctor
  check "doctor is quiet about a full change (ceremony ${config:-unset})" lacks "$out" "lite spec"
  check "OpenSpec is not asked without a lite change (ceremony ${config:-unset})" test ! -e "$openspec_log"
done
rm -rf "$repo/openspec/changes/full-demo"
mv "$work/parked" "$change"

# --- a scaffolded lite change validates with the real OpenSpec ------------------
write_config '{"mode": "adaptive"}'
skip=""
if [[ -z "$real_openspec" ]]; then
  skip="OpenSpec is not installed"
else
  version=$("$real_openspec" --version 2>/dev/null || true)
  if ! python3 - "$here/lib" "$version" <<'PY'
import sys
sys.path.insert(0, sys.argv[1])
from ceremony_lite import version_problem
sys.exit(1 if version_problem(sys.argv[2]) else 0)
PY
  then skip="OpenSpec ${version:-of an unknown version} cannot validate a lite change (1.17.0 or newer is needed)"
  fi
fi
if [[ -n "$skip" ]]; then
  echo "skip - a scaffolded lite change validates: $skip"
else
  # The real binary first on PATH from here on, the stub `bd` still found.
  mkdir -p "$work/real"
  ln -s "$real_openspec" "$work/real/openspec"
  export PATH="$work/real:$PATH"
  fill validation risks
  sed -i -e 's/TODO(lite): the behaviour this task delivers, as one sentence\./The page counter counts the last page./' \
         -e '/^  TODO(lite)/d' -e 's/TODO(lite): the scenarios to test, each with its size\./small the last page is counted./' \
         -e 's/TODO(lite): the test files or suites this task affects\./scripts\/pages.test.sh./' "$change/tasks.md"
  rc=0; out=$(cd "$repo" && openspec validate fix-page-counter --strict --no-interactive 2>&1) || rc=$?
  check "openspec validate --strict accepts the filled lite change" is "$rc" 0
  [[ "$rc" == 0 ]] || echo "$out"
  audit validate
  check "nogg validate accepts the filled lite change" has "$out" "NOTE  lite spec fix-page-counter: 8 of 8 completeness points (minimum 6)"
  check "nogg validate refuses nothing on the real OpenSpec" lacks "$out" "FAIL  lite spec"
  rc=0; out=$(run materialize fix-page-counter) || rc=$?
  check "materialize accepts the lite change" is "$rc" 0
  check "materialize names the task" has "$out" "materialized TASK-FIX-PAGE-COUNTER-001"
  check "materialize creates the lite change's one Bead" is "$(grep -c -- '--type task ' "$bd_log")" 1
  check "materialize creates the lite change's epic" is "$(grep -c -- '--type epic ' "$bd_log")" 1
  check "the Bead carries the change and task labels" has "$(cat "$bd_log")" \
    "--labels openspec:change:fix-page-counter,openspec:task:TASK-FIX-PAGE-COUNTER-001"
fi

# --- shipped surface -------------------------------------------------------------
repo_root="$(dirname "$here")"
if [[ -f "$repo_root/bin/lib/manifest.js" ]]; then
  for file in scripts/lib/ceremony_lite.py templates/lite/proposal.md templates/lite/openspec.yaml templates/lite/tasks.md; do
    check "manifest.js ships $file" grep -q "'$file'" "$repo_root/bin/lib/manifest.js"
    check "package files list ships $file" grep -q "\"$file\"" "$repo_root/package.json"
  done
else
  echo "ok   - shipped-surface checks skipped (installed consumer copy)"
fi

if [[ $fail -ne 0 ]]; then echo "ceremony-lite: FAILED"; exit 1; fi
echo "ceremony-lite: ok"
