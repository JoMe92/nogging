#!/usr/bin/env bash
# Real linked checkouts and a local bare remote. Nothing reads a host tracker or Git account.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/lib/test-env.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME=$tmp GIT_CONFIG_NOSYSTEM=1 XDG_CACHE_HOME=$tmp/cache
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
repo="$tmp/main"
origin="$tmp/origin.git"
git init -q -b develop "$repo"
git init -q --bare -b develop "$origin"
cd "$repo"
export NOGGING_ROOT=$repo
sweep() { "$here/nogg" worktree sweep "$@"; }
state=.nogging/state
mkdir -p "$state/worktrees" "$state/sessions" .nogging/locks
cat > "$tmp/bd" <<'STUB'
#!/usr/bin/env bash
if [[ "$1" == show ]]; then
  printf '[{"id":"%s","status":"closed"}]\n' "$2"
  exit 0
fi
[[ "$1" == list ]] || exit 1
printf '[{"id":"S-open","status":"in_progress"}'
for name in done dirty held lock t3 ignored ahead active partial mismatch; do
  printf ',{"id":"S-%s","status":"closed"}' "$name"
done
printf ']\n'
STUB
chmod +x "$tmp/bd"
printf '{"beads_command":"%s/bd","sync_protected_branches":["fix/stable"]}\n' "$tmp" > .nogging/config.json
printf '.nogging/state/\n.nogging/locks/\n.env\n' > .gitignore
git add . && git commit -qm base
git remote add origin "$origin"
git push -q origin develop
for name in done open dirty held lock t3 ignored ahead active partial mismatch; do
  dir="$tmp/$name tree"
  git worktree add -q -b "fix/$name" "$dir"
  kind=git
  if [[ $name == t3 ]]; then kind=t3; fi
  printf '{"branch":"fix/%s","kind":"implementation","bead_id":"S-%s","state":"allocated","path":"%s","origin":"%s"}\n' \
    "$name" "$name" "$dir" "$kind" > "$state/worktrees/implementation--s-$name.json"
done
git -C "$tmp/done tree" commit --allow-empty -qm integrated
git merge -q --ff-only fix/done
git push -q origin develop fix/done fix/t3
git -C "$tmp/ahead tree" commit --allow-empty -qm unmerged
git -C "$tmp/mismatch tree" switch -q -c fix/other
echo keep > "$tmp/dirty tree/user-work"
echo private > "$tmp/ignored tree/.env"
git worktree lock "$tmp/lock tree"
printf '{"name":"test","state":"running","working_dir":"%s/active tree"}' "$tmp" > "$state/sessions/test.json"
printf '{"checkout":"%s/held tree"}' "$tmp" > .nogging/locks/planning.lock
git worktree add -q -b plan/old/task "$tmp/old plan"
git -C "$tmp/old plan" commit -q --allow-empty -m 'docs: plan' -m 'Nogging-Writer: planning'
git merge -q --ff-only plan/old/task
git push -q origin develop
printf '{"branch":"plan/old/task","kind":"planning","planning_id":"old","description":"task","state":"allocated","base_ref":"origin/develop","path":"%s/old plan"}' \
  "$tmp" > "$state/worktrees/plan--old--task.json"
git branch fix/legacy
git branch fix/alias
git branch fix/rebasing
git worktree add -q -b plan/new/task "$tmp/plan"
printf '{"branch":"plan/new/task","kind":"planning","planning_id":"new","description":"task","state":"allocated","base_ref":"origin/develop","path":"%s/plan"}' \
  "$tmp" > "$state/worktrees/plan--new--task.json"
printf '{"branch":"fix/renamed","kind":"implementation","bead_id":"S-rename","state":"allocated","push_branch":"fix/alias","path":"%s/renamed"}' \
  "$tmp" > "$state/worktrees/implementation--s-rename.json"
git worktree add -q --detach "$tmp/rebase"
meta=$(git -C "$tmp/rebase" rev-parse --absolute-git-dir)
mkdir -p "$meta/rebase-merge"
echo refs/heads/fix/rebasing > "$meta/rebase-merge/head-name"
git push -q origin fix/alias
git branch fix/stable
git branch fix/different
git branch fix/unrelated
git branch fix/stale
git push -q origin fix/legacy fix/stable fix/stale fix/ahead:fix/different develop:fix/remote-only
git branch -q -d fix/stale
git push -q origin --delete fix/stale
git branch fix/stale
git worktree add -q "$tmp/unrecorded" fix/unrelated
local_ref() { git show-ref --verify --quiet "refs/heads/$1"; }
remote_ref() { git --git-dir="$origin" show-ref --verify --quiet "refs/heads/$1"; }
missing() { if "$@"; then echo "unexpected: $*" >&2; exit 1; fi; }
has() { grep -Fq "$1" <<<"$out" || { echo "missing $1 in $out" >&2; exit 1; }; }
before=$(git show-ref)
out=$(sweep --remote --include-unrecorded)
has 'would retire fix/done'
has 'would retire fix/remote-only'
has 'keep fix/stable'
has 'keep fix/different'
has 'keep fix/unrelated'
[[ $before == "$(git show-ref)" && -e "$tmp/done tree/.git" ]]
remote_ref fix/done
missing sweep --apply
missing env NOGG_OPENSPEC_FENCED=1 "$here/nogg" worktree sweep --apply --all
out=$(sweep --branch fix/done --apply --remote)
has 'retired fix/done'
has 'Applied: 1 of 1 selected, local branches: 1, origin branches: 1, worktrees: 1'
missing local_ref fix/done
missing remote_ref fix/done
[[ ! -e "$tmp/done tree" && ! -e "$state/worktrees/implementation--s-done.json" ]]
local_ref fix/legacy
remote_ref fix/legacy
out=$(sweep --branch fix/done --apply --remote)
has 'nothing'
out=$(sweep --all --apply --remote --include-unrecorded)
missing local_ref fix/partial
has 'retired fix/legacy'
has 'keep fix/dirty'
has 'keep fix/active'
has 'keep fix/ignored'
has 'keep fix/open'
has 'keep fix/alias'
has 'keep fix/rebasing'
has 'keep plan/new/task'
has 'retired plan/old/task'
missing local_ref plan/old/task
[[ ! -e "$tmp/old plan" ]]
local_ref fix/alias
remote_ref fix/alias
local_ref fix/rebasing
local_ref plan/new/task
has 'keep fix/lock'
has 'keep fix/held'
has 'keep fix/ahead'
has 'keep fix/mismatch'
has 'T3'
missing local_ref fix/legacy
missing remote_ref fix/legacy
missing remote_ref fix/remote-only
missing local_ref fix/stale
for ref in fix/stable fix/different develop; do local_ref "$ref"; remote_ref "$ref"; done
for name in dirty ignored open held lock t3 active ahead mismatch; do
  [[ -e "$tmp/$name tree/.git" && -e "$state/worktrees/implementation--s-$name.json" ]]
  local_ref "fix/$name"
done
[[ -e "$tmp/unrecorded/.git" && -e "$tmp/ignored tree/.env" && -e "$tmp/dirty tree/user-work" ]]
# Once T3 itself has removed the checkout, a repeat can finish its record and local ref.
git worktree remove "$tmp/t3 tree"
sweep --branch fix/t3 --apply --remote
missing local_ref fix/t3
missing remote_ref fix/t3
[[ ! -e "$state/worktrees/implementation--s-t3.json" ]]
# Simulate a change on the server after inspection, just before the push.
git branch fix/race
git push -q origin fix/race
mkdir "$tmp/bin"
export REAL_GIT=$(command -v git) REMOTE=$origin
cat > "$tmp/bin/git" <<'STUB'
#!/usr/bin/env bash
if [[ $1 == push ]]; then
  "$REAL_GIT" --git-dir="$REMOTE" update-ref refs/heads/fix/race "$("$REAL_GIT" rev-parse fix/ahead)"
fi
exec "$REAL_GIT" "$@"
STUB
chmod +x "$tmp/bin/git"
missing env PATH="$tmp/bin:$PATH" "$here/nogg" worktree sweep --branch fix/race --apply --remote --include-unrecorded
[[ "$(git --git-dir="$origin" rev-parse refs/heads/fix/race)" == "$(git rev-parse fix/ahead)" ]]
local_ref fix/race
# After a slow push the checkout can acquire an ignored file, invisible to Git's remove.
git worktree add -q -b fix/partial "$tmp/partial tree"
printf '{"branch":"fix/partial","kind":"implementation","bead_id":"S-partial","state":"allocated","path":"%s/partial tree"}' \
  "$tmp" > "$state/worktrees/implementation--s-partial.json"
git push -q origin fix/partial
cat > "$tmp/bin/git" <<'STUB'
#!/usr/bin/env bash
if [[ $1 == push ]]; then echo private > "$HOME/partial tree/.env"; fi
exec "$REAL_GIT" "$@"
STUB
missing env PATH="$tmp/bin:$PATH" "$here/nogg" worktree sweep --branch fix/partial --apply --remote
missing remote_ref fix/partial
local_ref fix/partial
[[ -e "$tmp/partial tree/.env" && -e "$state/worktrees/implementation--s-partial.json" ]]
echo 'ok - merged worktree sweep and guarded origin deletion'
