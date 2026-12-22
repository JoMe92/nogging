#!/usr/bin/env bash
# Golden snapshots of the `worktree` and `pr` commands (TASK-AIF-003, change
# architecture-improvements-4 Decision 3): the `--help` stdout, stderr and exit
# code of the top level, `worktree`, each `worktree` subcommand, `pr`, `pr open`
# and `pr ci`, and the refusals of the family in a temporary repository, with
# the state files and branches each refusal leaves behind. They run through the
# launcher with a cold and with a warm cache, from an empty directory. The
# goldens were recorded before the family moved to scripts/lib/worktree_cli.py;
# the move must match them unedited. UPDATE_GOLDEN=1 rewrites them. Offline: a
# throwaway repository and a local bare origin, a stub `bd`.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib/test-env.sh
source "$here/lib/test-env.sh"
nogg="$here/nogg"
golden="$here/fixtures/worktree-cli-golden"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
work=$(cd "$work" && pwd -P)
export XDG_CACHE_HOME="$work/cache" COLUMNS=100 TMPDIR="$work/tmp"
unset NOGG_SESSION_NAME NOGG_OPENSPEC_FENCED NOGG_TASK_DONE_SOCKET
export NOGG_SESSION_AUTHORITY=restricted
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
mkdir -p "$TMPDIR" "$work/bin"
unset PYTHONDONTWRITEBYTECODE
# Cold and warm through this suite's own private bytecode directory (nogg_launch.run_dir),
# never the Git directory of the checkout under test.
export NOGGING_BYTECODE_DIR="$XDG_CACHE_HOME/nogging/bytecode/restricted"
(umask 077 && mkdir -p "$NOGGING_BYTECODE_DIR")

fail=0
check() { local desc="$1"; shift; if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi; }

cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
[[ "${1:-}" == list ]] || exit 1
printf '%s\n' '[{"id":"SPEC-open","status":"open","labels":[]},{"id":"SPEC-held","status":"in_progress","labels":[]}]'
STUB
chmod +x "$work/bin/bd"

empty="$work/empty"; mkdir -p "$empty"
repo="$work/repo"; mkdir -p "$repo/.nogging/state/worktrees" "$repo/.nogging/state/sessions"
git -C "$repo" init -q -b develop
printf '{"name": "fixture", "beads_command": "%s"}\n' "$work/bin/bd" >"$repo/.nogging/config.json"
printf '.nogging/state/\n' >"$repo/.gitignore"
git -C "$repo" add -A && git -C "$repo" commit -qm init
git init -q --bare "$work/origin.git"
git -C "$repo" remote add origin "$work/origin.git"
git -C "$repo" push -q origin develop && git -C "$repo" fetch -q origin

# A used path, a dirty worktree, an unintegrated one, and one in use by a live session.
mkdir -p "$work/used" && echo x >"$work/used/file"
# The reservation lock an allocation attempt leaves is there from the start, so every case sees one state.
touch "$repo/.nogging/state/worktrees/implementation--spec-held.lock"
record() { # <name> <path> <branch>
  printf '{"kind": "implementation", "state": "allocated", "bead_id": "SPEC-%s", "path": "%s", "branch": "%s"}\n' \
    "$1" "$2" "$3" >"$repo/.nogging/state/worktrees/implementation--spec-$1.json"
}
record gone "$work/wt-gone" fix/gone   # a broken record: its worktree is missing
for name in dirty ahead live; do
  git -C "$repo" worktree add -q -b "fix/$name" "$work/wt-$name" develop
  record "$name" "$work/wt-$name" "fix/$name"
done
echo dirt >"$work/wt-dirty/dirt"
git -C "$work/wt-ahead" commit -q --allow-empty -m ahead
# A half-applied worktree: it holds, uncommitted, a file develop added after its branch point.
git -C "$repo" worktree add -q -b fix/half "$work/wt-half" develop
record half "$work/wt-half" fix/half
echo upstream >"$repo/up.txt" && git -C "$repo" add up.txt && git -C "$repo" commit -qm up
git -C "$repo" push -q origin develop && git -C "$repo" fetch -q origin
cp "$repo/up.txt" "$work/wt-half/up.txt"
printf '{"name": "sf-live", "state": "running", "working_dir": "%s"}\n' "$work/wt-live" \
  >"$repo/.nogging/state/sessions/sf-live.json"

# <case name>|<root>|<args split on spaces>
cases=(
  "help|empty|--help"
  "help-worktree|empty|worktree --help"
  "help-worktree-plan|empty|worktree plan --help"
  "help-worktree-implement|empty|worktree implement --help"
  "help-worktree-adopt|empty|worktree adopt --help"
  "help-worktree-cleanup|empty|worktree cleanup --help"
  "help-worktree-rebase|empty|worktree rebase -h"
  "help-worktree-repair|empty|worktree repair --help"
  "help-pr|empty|pr --help"
  "help-pr-open|empty|pr open --help"
  "help-pr-ci|empty|pr ci --help"
  "worktree-missing|repo|worktree"
  "pr-missing|repo|pr"
  "implement-unclaimed|repo|worktree implement SPEC-open fix/thing"
  "implement-bad-branch|repo|worktree implement SPEC-held Not_A_Branch"
  "implement-used-path|repo|worktree implement SPEC-held fix/thing --path $work/used"
  "cleanup-unknown|repo|worktree cleanup implementation--spec-none.json"
  "cleanup-not-json|repo|worktree cleanup notes.txt"
  "cleanup-dirty|repo|worktree cleanup implementation--spec-dirty.json"
  "cleanup-unintegrated|repo|worktree cleanup implementation--spec-ahead.json"
  "rebase-no-record|repo|worktree rebase implementation--spec-none.json"
  "rebase-bad-name|repo|worktree rebase ../x"
  "rebase-live-session|repo|worktree rebase implementation--spec-live.json"
  "rebase-dirty|repo|worktree rebase implementation--spec-dirty.json"
  "repair-dry-run|repo|worktree repair implementation--spec-ahead.json"
  "repair-half-dry-run|repo|worktree repair implementation--spec-half.json"
  "repair-bad-name|repo|worktree repair x"
  "pr-open-no-plan|repo|pr open"
  "pr-open-develop|repo|pr open --plan p"
  "pr-ci-develop|repo|pr ci"
)

# The state files and branches a case leaves behind, the work path elided.
leftovers() {
  (cd "$repo/.nogging/state" && find . -type f | LC_ALL=C sort)
  git -C "$repo" for-each-ref --format='%(refname)' refs/heads | LC_ALL=C sort
  ls "$work" | grep -v "^got\." | LC_ALL=C sort
}

run_case() { # <case> <out-prefix>
  local name root spec args=() word
  IFS='|' read -r name root spec <<<"$1"
  for word in $spec; do args+=("$word"); done
  (cd "$empty" && NOGGING_ROOT="$work/$root" PATH="$work/bin:$PATH" "$nogg" "${args[@]}") >"$2.out" 2>"$2.err"
  echo "$?" >"$2.rc"
  sed -i "s|$work|<work>|g" "$2.out" "$2.err"
  leftovers | sed "s|$work|<work>|g" >"$2.files"
}

# What `doctor` and `recover` say about the recorded worktrees, through the shared reader.
diagnostics() {
  local command
  for command in doctor recover; do
    (cd "$repo" && NOGGING_ROOT="$repo" PATH="$work/bin:$PATH" "$nogg" "$command" 2>&1) \
      | grep -E 'implementation--spec-|wt-(gone|dirty|ahead|live|half)' | sed "s|$work|<work>|g; s/^/$command: /"
  done
}

if [[ ${UPDATE_GOLDEN:-} == 1 ]]; then
  mkdir -p "$golden"
  for c in "${cases[@]}"; do run_case "$c" "$golden/${c%%|*}"; done
  diagnostics >"$golden/diagnostics.txt"
  echo "goldens rewritten in $golden"; exit 0
fi

for round in cold warm; do
  for c in "${cases[@]}"; do
    name=${c%%|*}
    run_case "$c" "$work/got"
    for part in out err rc files; do
      check "$round: $name $part matches the golden" cmp -s "$work/got.$part" "$golden/$name.$part" \
        || diff "$golden/$name.$part" "$work/got.$part" | head -5
    done
  done
done
diagnostics >"$work/diagnostics.txt"
check "doctor and recover report the golden lines for the recorded worktrees" \
  cmp -s "$work/diagnostics.txt" "$golden/diagnostics.txt" || diff "$golden/diagnostics.txt" "$work/diagnostics.txt"
check "the warm round was served from the help cache" \
  bash -c 'compgen -G "$0/nogging/bytecode/restricted/nogg-help-*" >/dev/null' "$XDG_CACHE_HOME"

[ "$fail" = 0 ] && echo "all worktree CLI golden checks passed"
exit "$fail"
