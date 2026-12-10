#!/usr/bin/env bash
# Regression checks for the planning-writer commit identity
# (openspec/changes/agent-commit-identity): `worktree plan` sets the planner
# identity inside the new worktree and leaves the shared checkout alone.
# The roster, lead, sync, doctor and Tier 2 variants were cut by test-slimming;
# the orchestrator identity is covered in scripts/orchestrator.test.sh.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
nogg="$here/nogg"
repo_root="$(cd "$here/.." && pwd)"
work=$(mktemp -d)
out=$(mktemp)
trap 'rm -f "$out"; rm -rf "$work"' EXIT

fail=0
check()  { if grep -qF -- "$2" "$out"; then echo "ok   - $1"; else echo "FAIL - $1 (missing: $2)"; cat "$out"; fail=1; fi; }
refute() { if grep -qF -- "$2" "$out"; then echo "FAIL - $1 (present: $2)"; cat "$out"; fail=1; else echo "ok   - $1"; fi; }

mkdir -p "$work/bin"
cat >"$work/bin/bd" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
case "${1:-}" in
  list) cat "${BD_FIXTURE:?}" ;;
  *) echo "unexpected bd call: $*" >&2; exit 1 ;;
esac
STUB
cat >"$work/bin/dolt" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH"

# make_root <dir> — a minimal Nogging checkout with one change and a git repo.
make_root() {
  local r="$1"
  mkdir -p "$r/.nogging/state" "$r/.nogging/locks" "$r/openspec/changes/demo"
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  printf '%s\n' '# Tasks' '' '- [ ] TASK-DEMO-001 Do the demo thing' >"$r/openspec/changes/demo/tasks.md"
  printf '# Execution log\n' >"$r/openspec/changes/demo/execution-log.md"
  git -C "$r" init -q
  git -C "$r" config user.email operator@example.invalid
  git -C "$r" config user.name 'Operator'
  git -C "$r" add -A && git -C "$r" commit -q -m "chore: scratch root [SPEC-000]"
  git -C "$r" checkout -q -b work
}

# ===========================================================================
# Scenario: worktree plan sets the planner identity inside the new worktree
# ===========================================================================
root="$work/wt-plan"; make_root "$root"
remote="$work/wt-plan-origin.git"; git init -q --bare "$remote"
git -C "$root" branch develop
git -C "$root" remote add origin "$remote"
git -C "$root" push -q origin develop
export NOGGING_ROOT="$root"
destination="$work/wt-plan-destination"
"$nogg" worktree plan agent-identity commit-identity --path "$destination" >"$out" 2>&1 \
  || { echo "FAIL - wt-plan: allocation errored"; cat "$out"; fail=1; }
[[ "$(git -C "$destination" config --worktree --get user.name)" == "Nogging Planner" ]] \
  && echo "ok   - wt-plan: worktree-scoped user.name is Nogging Planner" \
  || { echo "FAIL - wt-plan: user.name is $(git -C "$destination" config --get user.name 2>/dev/null || echo unset)"; fail=1; }
[[ "$(git -C "$destination" config --worktree --get user.email)" == "planner@nogging.bot" ]] \
  && echo "ok   - wt-plan: worktree-scoped user.email is planner@nogging.bot" \
  || { echo "FAIL - wt-plan: user.email is $(git -C "$destination" config --get user.email 2>/dev/null || echo unset)"; fail=1; }
[[ "$(git -C "$root" config --get extensions.worktreeConfig)" == "true" ]] \
  && echo "ok   - wt-plan: extensions.worktreeConfig enabled on the shared repo" \
  || { echo "FAIL - wt-plan: extensions.worktreeConfig not enabled"; fail=1; }
[[ "$(git -C "$root" config --get user.name)" == "Operator" ]] \
  && echo "ok   - wt-plan: the shared checkout's own identity is untouched" \
  || { echo "FAIL - wt-plan: shared checkout identity changed to $(git -C "$root" config --get user.name)"; fail=1; }
printf 'planned\n' >"$destination/plan-evidence.txt"
git -C "$destination" add plan-evidence.txt
git -C "$destination" commit -q -m 'docs: validated plan' -m 'Nogging-Writer: planning'
[[ "$(git -C "$destination" log -1 --format='%an <%ae>')" == "Nogging Planner <planner@nogging.bot>" ]] \
  && echo "ok   - wt-plan: a commit made with no author flag carries the planner identity" \
  || { echo "FAIL - wt-plan: commit author is $(git -C "$destination" log -1 --format='%an <%ae>')"; fail=1; }
git -C "$root" worktree remove --force "$destination"
unset NOGGING_ROOT


if [[ $fail -ne 0 ]]; then echo "commit-identity checks failed" >&2; exit 1; fi
echo "commit identity: ok"
