#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
check_script="$root/scripts/check-openspec-writes"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
git init -q -b main "$work/repo"
cd "$work/repo"
git config user.name test
git config user.email test@example.com
mkdir -p openspec/changes/a
printf '%s\n' '- [ ] TASK-one first' '- [ ] TASK-two second' > openspec/changes/a/tasks.md
printf 'original\n' > openspec/changes/a/spec.md
git add .; git commit -qm base
git branch base
reset_case() { git checkout -q -f -B work base; git clean -qfd; }
commit_all() { git add -A; git commit -qm "$@"; }
pass() { if ! "$check_script" base >"$work/out" 2>&1; then printf 'FAIL: %s\n' "$1"; /bin/cat "$work/out"; exit 1; fi; echo "ok - $1"; }
reject() { if "$check_script" base >"$work/out" 2>&1; then echo "FAIL: $1"; exit 1; fi; echo "ok - $1"; }
tick() { python3 -c 'from pathlib import Path; p=Path("openspec/changes/a/tasks.md"); p.write_text(p.read_text().replace("- [ ] TASK-one", "- [x] TASK-one"))'; }

# Shell writes are checked even if they did not pass through a file-tool guard.
printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'fix: shell edit [SPEC-abc]'
sha=$(git rev-parse HEAD)
reject 'untrailed shell edit fails'
grep -Fq "$sha" "$work/out"; grep -Fq 'openspec/changes/a/spec.md' "$work/out"
reset_case
printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'docs: plan' -m 'Nogging-Writer: planning'
pass 'planning trailer passes'
reset_case
printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'docs: sync' -m 'Nogging-Writer: sync'
pass 'sync trailer passes'
reset_case
printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'docs: fake trailer' -m $'Nogging-Writer: planning\n\nnot a trailer'
reject 'writer text outside trailer block fails'
reset_case
tick; commit_all 'feat: done [SPEC-abc]'; pass 'one unchanged task row tick passes'
reset_case
tick; printf 'extra\n' >> openspec/changes/a/tasks.md
commit_all 'feat: done [SPEC-abc]'; reject 'tick plus added row fails'
reset_case
tick; python3 -c 'from pathlib import Path; p=Path("openspec/changes/a/tasks.md"); p.write_text(p.read_text().replace("first", "changed"))'
commit_all 'feat: done [SPEC-abc]'; reject 'tick plus changed text fails'
reset_case
tick; printf 'changed\n' > openspec/changes/a/spec.md
commit_all 'feat: done [SPEC-abc]'; reject 'tick plus another OpenSpec file fails'
reset_case
tick; commit_all 'feat: done'; reject 'tick without bead token fails'
reset_case
tick; python3 -c 'from pathlib import Path; p=Path("openspec/changes/a/tasks.md"); p.write_text(p.read_text().replace("- [ ] TASK-two", "- [x] TASK-two"))'
commit_all 'feat: done [SPEC-abc]'; reject 'two ticks fail'
reset_case
printf 'unicode\n' > 'openspec/changes/a/é.md'
commit_all 'fix: unicode [SPEC-abc]'; reject 'non-ASCII path is seen'
grep -Fq 'openspec/changes/a/é.md' "$work/out"
reset_case
# Merge-only OpenSpec changes are intentionally not checked; both parents are clean.
git checkout -qb side
printf 'side\n' > unrelated; commit_all 'side'
git checkout -q work
printf 'main\n' > another; commit_all 'main'
git merge -q --no-ff --no-commit side
printf 'merge edit\n' > openspec/changes/a/spec.md
git add openspec/changes/a/spec.md; git commit -qm 'merge side'
pass 'merge commit is skipped'
if "$check_script" missing-ref >"$work/out" 2>&1; then echo 'FAIL: invalid base'; exit 1; else code=$?; fi
[[ $code -eq 2 ]]; echo 'ok - invalid base is an error'
