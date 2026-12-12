#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

source_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
scratch=$(mktemp -d)
trap 'git -C "$repo" worktree remove --force "$plan_tree" 2>/dev/null || true; git -C "$repo" worktree remove --force "$impl_tree" 2>/dev/null || true; rm -rf "$scratch"' EXIT
repo="$scratch/repo"; remote="$scratch/origin.git"
plan_tree="$scratch/plan"; impl_tree="$scratch/implementation"
mkdir -p "$repo/.nogging/locks" "$repo/.nogging/state" "$repo/openspec/changes/demo" "$scratch/bin"
copy_host_config "$source_root/.nogging/config.json" "$repo/.nogging/config.json"
mkdir -p "$repo/scripts"
cp "$source_root/scripts/check-branch-name" "$repo/scripts/"
cp "$source_root/scripts/session-launch" "$source_root/scripts/session-log-writer" "$source_root/scripts/openspec-sandbox" "$repo/scripts/"
cp "$source_root/scripts/nogg" "$repo/nogg"
# This fixture installs the CLI at the repo root, so its libraries are siblings.
mkdir -p "$repo/lib"
cp "$source_root"/scripts/lib/*.py "$repo/lib/"
chmod +x "$repo/nogg"
printf '%s\n' '# Tasks' '' '- [ ] TASK-DEMO-001 Implement demo' '- [ ] TASK-DEMO-002 Second demo' '- [ ] TASK-DEMO-0030 Longer number' >"$repo/openspec/changes/demo/tasks.md"
# TASK-CCW-003: task branches resolve against repository task rows only.
mkdir -p "$repo/openspec/changes/archive/2026-01-01-old"
printf '%s\n' '- [x] TASK-OLD-001 Archived task' >"$repo/openspec/changes/archive/2026-01-01-old/tasks.md"
printf '%s\n' '.nogging/locks/' '.nogging/state/' >"$repo/.gitignore"
git -C "$repo" init -q
git -C "$repo" config user.email agent@nogging.bot
git -C "$repo" config user.name 'Workflow Test'
git -C "$repo" add -A
git -C "$repo" commit -q -m 'chore: seed workflow [SPEC-seed]'
git -C "$repo" branch -M develop
git init -q --bare "$remote"
git -C "$repo" remote add origin "$remote"
git -C "$repo" push -q -u origin develop

cat >"$scratch/bin/bd" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == list ]]; then
  extra=""
  [[ -e "${SCRATCH_DUP:-/nonexistent}" ]] && extra=',{"id":"SPEC-dup","status":"in_progress","labels":["openspec:task:TASK-DUP-001"]}'
  printf '%s\n' '[{"id":"SPEC-e2e","status":"in_progress","labels":["openspec:change:demo","openspec:task:TASK-DEMO-001"]},{"id":"SPEC-two","status":"in_progress","labels":["openspec:change:demo","openspec:task:TASK-DEMO-002"]},{"id":"SPEC-old","status":"in_progress","labels":["openspec:change:old","openspec:task:TASK-OLD-001"]}'"$extra"']'
  exit 0
fi
exit 1
STUB
cat >"$scratch/bin/gh" <<'STUB'
#!/usr/bin/env bash
if [[ "$*" == 'pr list'* ]]; then printf '%s\n' '[]'; exit 0; fi
if [[ "$*" == 'pr create'* ]]; then printf '%s\n' 'https://example.invalid/pr/1'; exit 0; fi
if [[ "$*" == *'pr checks'*'--required'* ]]; then printf '%s\n' '[]'; exit 1; fi
if [[ "$*" == 'pr checks'* ]]; then printf '%s\n' '[{"name":"tests","state":"COMPLETED","bucket":"pass"}]'; exit 0; fi
exit 1
STUB
cat >"$scratch/bin/dolt" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
chmod +x "$scratch/bin/bd" "$scratch/bin/gh" "$scratch/bin/dolt"
export PATH="$scratch/bin:$PATH" NOGGING_ROOT="$repo" SCRATCH_DUP="$scratch/dup-enabled"

"$repo/nogg" worktree plan demo auth-flow --path "$plan_tree" >/dev/null
git -C "$plan_tree" config user.email agent@nogging.bot
git -C "$plan_tree" config user.name 'Workflow Test'
printf '%s\n' 'planned' >"$plan_tree/plan-evidence.txt"
git -C "$plan_tree" add plan-evidence.txt
git -C "$plan_tree" commit -q -m 'docs: validated plan' -m 'Nogging-Writer: planning'
export NOGGING_ROOT="$plan_tree"
"$plan_tree/nogg" validate >/dev/null
export NOGGING_ROOT="$repo"
git -C "$repo" merge -q --ff-only plan/demo/auth-flow
git -C "$repo" push -q origin develop
"$repo/nogg" worktree cleanup plan--demo--auth-flow.json >/dev/null

"$repo/nogg" worktree implement SPEC-e2e feat/demo --path "$impl_tree" >/dev/null
git -C "$impl_tree" config user.email agent@nogging.bot
git -C "$impl_tree" config user.name 'Workflow Test'
printf '%s\n' 'implemented' >"$impl_tree/implementation.txt"
git -C "$impl_tree" add implementation.txt
git -C "$impl_tree" commit -q -m 'feat: implement demo [SPEC-e2e]'
export NOGGING_ROOT="$impl_tree"
mkdir -p "$impl_tree/.nogging/state"
"$impl_tree/nogg" pr open --plan demo --task TASK-DEMO-001 --validation scripts/test >/dev/null
sed -i 's/"initial_check_after": "[^"]*"/"initial_check_after": "2000-01-01T00:00:00+00:00"/' \
  "$impl_tree/.nogging/state/pull-requests/feat-demo.json"
"$impl_tree/nogg" pr ci | grep -q 'ready_for_user_review (all checks)'

export NOGGING_ROOT="$repo"
# SPEC-kb6l: the Lead renamed its branch after allocation; cleanup retires the live name.
git -C "$impl_tree" branch -m feat/demo fix/demo
git -C "$repo" merge -q --ff-only fix/demo
"$repo/nogg" worktree cleanup implementation--spec-e2e.json >/dev/null
[[ ! -e "$plan_tree" && ! -e "$impl_tree" ]]
[[ -z "$(git -C "$repo" branch --list 'feat/demo' 'fix/demo')" ]]

# TASK-CCW-003: allocation requires the supplied Bead to map to the task the branch names.
refused() { # <description> <expected text> <args...>
  local desc="$1" want="$2" out; shift 2
  if out=$("$repo/nogg" worktree implement "$@" --path "$scratch/refused" 2>&1); then
    echo "FAIL - $desc was allocated" >&2; exit 1
  fi
  [[ "$out" == *"$want"* ]] || { echo "FAIL - $desc: $out" >&2; exit 1; }
  [[ ! -e "$repo/.nogging/state/worktrees/implementation--$(tr A-Z a-z <<<"$1").json" ]]
  [[ ! -e "$scratch/refused" && -z "$(git -C "$repo" branch --list 'feat/task-*' 'fix/task-*')" ]] \
    || { echo "FAIL - $desc left an allocation" >&2; exit 1; }
}
refused "a task mapped to another Bead" "maps to TASK-DEMO-002" SPEC-two feat/task-demo-001-slug
refused "an archived task for a new allocation" "is archived" SPEC-old fix/task-old-001
# A duplicate cannot pass `validate`, so it appears only after planning; the stub maps SPEC-dup to it.
mkdir -p "$repo/openspec/changes/dup-a" "$repo/openspec/changes/dup-b"
printf '%s\n' '- [ ] TASK-DUP-001 One of two' >"$repo/openspec/changes/dup-a/tasks.md"
printf '%s\n' '- [ ] TASK-DUP-001 The other of two' >"$repo/openspec/changes/dup-b/tasks.md"
touch "$scratch/dup-enabled"
refused "a duplicated task ID" "2 rows" SPEC-dup feat/task-dup-001
refused "an absent task ID" "no task row" SPEC-two feat/task-demo-009
refused "a prefix of an existing number" "no task row" SPEC-two feat/task-demo-003
git -C "$repo" push -q origin develop
"$repo/nogg" worktree implement SPEC-two feat/task-demo-002-parallel --path "$scratch/two" >/dev/null
[[ "$(git -C "$scratch/two" branch --show-current)" == feat/task-demo-002-parallel ]]
"$repo/nogg" worktree cleanup implementation--spec-two.json >/dev/null
echo 'worktree workflow end-to-end: ok'
