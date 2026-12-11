#!/usr/bin/env bash
# The fast-lane escalation (TASK-CER-003, change adaptive-ceremony, design Decision 4):
# a fast-lane Bead whose branch outgrows 2 production files or the line limit is
# stopped with `needs-spec` by the commit hook, `nogg test commit|bead` and
# `task-done`. Offline: a throwaway repository with a develop branch and a bare
# origin, and a stub `bd` that serves fixture Beads. (The counts and the refusal
# text are lib/ceremony_test.py.)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
# shellcheck source=scripts/lib/test-fixture-config.sh
source "$here/lib/test-fixture-config.sh"
nogg="$here/nogg"
hook="$here/hooks/commit-msg"
repo_root="$(dirname "$here")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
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

# The stub serves `show <id>` from a fixture file; a Bead without a file is unreadable.
mkdir -p "$work/bin"
cat > "$work/bin/bd" <<STUB
#!/usr/bin/env bash
if [[ \${1:-} == show && -f "$work/show-\$2.json" ]]; then cat "$work/show-\$2.json"; exit 0; fi
exit 1
STUB
chmod +x "$work/bin/bd"
export PATH="$work/bin:$PATH"
bead() { # <id> <status> <labels JSON array>
  printf '[{"id": "%s", "title": "Fix it", "status": "%s", "labels": %s}]\n' "$1" "$2" "$3" > "$work/show-$1.json"
}
bead SPEC-fast1 in_progress '["ceremony:fast"]'
bead SPEC-plain1 in_progress '["discovery"]'

repo="$work/repo"
mkdir -p "$repo/scripts" "$repo/src"
write_config() { # <ceremony JSON or empty for no block>
  copy_host_config "$repo_root/.nogging/config.json" "$repo/.nogging/config.json"
  python3 - "$repo/.nogging/config.json" "$1" <<'PY'
import json, pathlib, sys
path = pathlib.Path(sys.argv[1])
config = json.loads(path.read_text())
config.update(beads_command="bd", multi_machine=False)
config["testing"] = {"stages": {"commit": ["true"], "bead": ["true"]}}
config.pop("ceremony", None)
if sys.argv[2]:
    config["ceremony"] = json.loads(sys.argv[2])
path.write_text(json.dumps(config, indent=2) + "\n")
PY
}
write_config ""
ln -s "$nogg" "$repo/scripts/nogg"
printf '%s\n' '.nogging/' > "$repo/.gitignore"
git -C "$repo" init -q
git -C "$repo" config user.name Fixture
git -C "$repo" config user.email fixture
git -C "$repo" add -A
git -C "$repo" commit -q -m "chore: seed [SPEC-seed]"
git -C "$repo" branch -M develop
git init -q --bare "$work/origin.git"
git -C "$repo" remote add origin "$work/origin.git"
git -C "$repo" push -q -u origin develop
git -C "$repo" checkout -q -b fix/fast-spec-fast1

export NOGGING_ROOT="$repo"
msg="$work/msg"
lines() { seq 1 "$1" | sed 's/^/line /'; }
commit_files() { # <subject> <file>...: stage and commit through git, no hook
  local subject="$1"; shift
  git -C "$repo" add -- "$@"
  git -C "$repo" commit -q --no-verify -m "$subject"
}
hook_rc() { # <subject>: run the commit-msg hook as git does, from the repository
  printf '%s\n' "$1" > "$msg"
  (cd "$repo" && "$hook" "$msg" 2>&1) && echo "rc=0" || echo "rc=$?"
}
tracked_fast="fix: counter [SPEC-fast1]"

# --- Under always-full nothing changes ----------------------------------------------
for f in a b c; do echo "$f" > "$repo/src/$f.py"; done
git -C "$repo" add src
out=$(hook_rc "$tracked_fast")
check "always-full: three production files are allowed" is "$out" "rc=0"
git -C "$repo" reset -q

# --- A third production file is refused ---------------------------------------------
write_config '{"mode": "adaptive"}'
echo a > "$repo/src/a.py"; echo b > "$repo/src/b.py"
commit_files "fix: first two files [SPEC-fast1]" src/a.py src/b.py
echo c > "$repo/src/c.py"; git -C "$repo" add src/c.py
out=$(hook_rc "$tracked_fast")
check "adaptive: a third production file is refused" has "$out" "rc=1"
check "the refusal says needs-spec" has "$out" "needs-spec: fast-lane Bead SPEC-fast1"
check "the refusal names the three files and the limit" has "$out" "3 production files (src/a.py, src/b.py, src/c.py), limit 2"
check "the refusal names the labels, the blocked status and the signal" has "$out" 'bd update SPEC-fast1 --add-label needs-spec --add-label discovery'
check "the refusal names the blocked signal" has "$out" 'session signal blocked "needs-spec"'
out=$(hook_rc "fix: counter [SPEC-plain1]")
check "a Bead without ceremony:fast is not measured" is "$out" "rc=0"
out=$(hook_rc "docs: openspec revision
Nogging-Writer: planning")
check "a planning commit has no Bead and is not measured" is "$out" "rc=0"
git -C "$repo" reset -q
out=$(hook_rc "$tracked_fast")
check "a commit that stages nothing is not measured" is "$out" "rc=0"

# --- Tests do not count ---------------------------------------------------------------
git -C "$repo" reset -q --hard HEAD~1
rm -f "$repo/src/c.py"
mkdir -p "$repo/tests"
echo a > "$repo/src/a.py"; echo t1 > "$repo/tests/a_test.py"; echo t2 > "$repo/tests/b_test.py"
git -C "$repo" add src tests
out=$(hook_rc "$tracked_fast")
check "one production file and two test files are allowed" is "$out" "rc=0"
commit_files "fix: one file and its tests [SPEC-fast1]" src tests

# --- The line limit counts changed production lines, from the merge point -------------
lines 150 > "$repo/src/big.py"; git -C "$repo" add src/big.py
out=$(hook_rc "$tracked_fast")
check "a branch at 151 production lines is within 200" is "$out" "rc=0"
commit_files "fix: a larger file [SPEC-fast1]" src/big.py
lines 260 > "$repo/src/big.py"; git -C "$repo" add src/big.py
out=$(hook_rc "$tracked_fast")
check "changed lines are counted from the merge point, not per commit" has "$out" "rc=1"
check "the refusal names the line count and limit" has "$out" "changed production lines, limit 200"
check "the file limit is not named when only lines are over" lacks "$out" "production files ("
git -C "$repo" reset -q; git -C "$repo" checkout -q -- src/big.py

# --- No bd, no block in the hook -----------------------------------------------------
echo c > "$repo/src/c.py"; echo d > "$repo/src/d.py"; git -C "$repo" add src
out=$(hook_rc "fix: unreadable [SPEC-gone1]")
check "an unreadable Bead is allowed" has "$out" "rc=0"
check "the hook warns that the limits were not checked" has "$out" "the fast-lane limits were not checked"
out=$(PATH="/usr/bin:/bin" hook_rc "fix: no tracker [SPEC-fast1]")
check "a missing bd is allowed with a warning" has "$out" "rc=0"
git -C "$repo" reset -q; rm -f "$repo/src/c.py" "$repo/src/d.py"

# --- A merge in progress is not measured ---------------------------------------------
git -C "$repo" rev-parse HEAD > "$repo/.git/MERGE_HEAD"
echo c > "$repo/src/c.py"; echo d > "$repo/src/d.py"; git -C "$repo" add src
out=$(hook_rc "$tracked_fast")
check "a merge commit is not measured" is "$out" "rc=0"
rm "$repo/.git/MERGE_HEAD"; git -C "$repo" reset -q; rm -f "$repo/src/c.py" "$repo/src/d.py"

# --- Through git, with the hook installed ----------------------------------------------
mkdir -p "$repo/.hooks"; cp "$hook" "$repo/.hooks/commit-msg"
git -C "$repo" config core.hooksPath .hooks
echo c > "$repo/src/c.py"; echo d > "$repo/src/d.py"; git -C "$repo" add src
rc=0; out=$(git -C "$repo" commit -m "$tracked_fast" 2>&1) || rc=$?
check "git commit is stopped by the installed hook" is "$rc" 1
check "git commit prints needs-spec" has "$out" "needs-spec"
git -C "$repo" reset -q; rm -f "$repo/src/c.py" "$repo/src/d.py"
git -C "$repo" config --unset core.hooksPath

# --- The staged test commands print the finding ------------------------------------------
echo c > "$repo/src/c.py"; git -C "$repo" add src/c.py
for stage in commit bead; do
  rc=0; out=$("$nogg" test "$stage" --bead SPEC-fast1 2>&1) || rc=$?
  check "test $stage prints needs-spec for an over-limit fast-lane Bead" has "$out" "needs-spec: fast-lane Bead SPEC-fast1"
  check "test $stage does not fail on it" is "$rc" 0
done
rc=0; out=$("$nogg" test commit --bead SPEC-plain1 2>&1) || rc=$?
check "test commit is silent for a Bead without ceremony:fast" lacks "$out" "needs-spec"
write_config ""
rc=0; out=$("$nogg" test commit --bead SPEC-fast1 2>&1) || rc=$?
check "test commit is silent under always-full" lacks "$out" "needs-spec"
write_config '{"mode": "adaptive"}'
git -C "$repo" reset -q; rm -f "$repo/src/c.py"

# --- task-done is the backstop -------------------------------------------------------------
bead SPEC-fast1 closed '["ceremony:fast"]'
rc=0; out=$("$nogg" task-done SPEC-fast1 2>&1) || rc=$?
check "task-done finishes a fast-lane Bead within its limits" has "$out" "there is no task to tick"
lines 120 > "$repo/src/big3.py"
commit_files "fix: past the line limit [SPEC-fast1]" src/big3.py
rc=0; out=$("$nogg" task-done SPEC-fast1 2>&1) || rc=$?
check "task-done refuses a branch over the line limit" is "$rc" 1
check "task-done names needs-spec" has "$out" "needs-spec: fast-lane Bead SPEC-fast1"
check "task-done names the count and the limit" has "$out" "changed production lines, limit 200"
check "task-done does not claim success" lacks "$out" "there is no task to tick"

if [[ $fail -ne 0 ]]; then echo "ceremony-escalation checks failed" >&2; exit 1; fi
echo "all ceremony-escalation checks passed"
