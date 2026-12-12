#!/usr/bin/env bash
# SPEC-nr7j: a failed or interrupted implementation allocation retires only a
# reservation that provably holds nothing, and never touches work.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

source_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
scratch=$(mktemp -d)
trap 'chmod -R u+rwx "$scratch" 2>/dev/null || true; git -C "$repo" worktree remove --force "$scratch/ok" 2>/dev/null || true; rm -rf "$scratch"' EXIT
repo="$scratch/repo"; remote="$scratch/origin.git"
mkdir -p "$repo/.nogging/locks" "$repo/.nogging/state" "$repo/lib" "$repo/scripts" "$scratch/bin"
copy_host_config "$source_root/.nogging/config.json" "$repo/.nogging/config.json"
cp "$source_root/scripts/session-launch" "$source_root/scripts/session-log-writer" "$source_root/scripts/openspec-sandbox" "$repo/scripts/"
cp "$source_root/scripts/nogg" "$repo/nogg"
cp "$source_root"/scripts/lib/*.py "$repo/lib/"
chmod +x "$repo/nogg"
printf '%s\n' '.nogging/locks/' '.nogging/state/' >"$repo/.gitignore"
git -C "$repo" init -q
git -C "$repo" config user.email agent@nogging.bot
git -C "$repo" config user.name 'Reservation Test'
git -C "$repo" add -A
git -C "$repo" commit -q -m 'chore: seed [SPEC-seed]'
git -C "$repo" branch -M develop
git init -q --bare "$remote"
git -C "$repo" remote add origin "$remote"
git -C "$repo" push -q -u origin develop

cat >"$scratch/bin/bd" <<'STUB'
#!/usr/bin/env bash
if [[ "${1:-}" == list ]]; then
  printf '%s\n' '[{"id":"SPEC-e2e","status":"in_progress","labels":[]}]'; exit 0
fi
exit 1
STUB
cat >"$scratch/bin/dolt" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
# A `git` shim: SHIM_MODE=fail makes `worktree add` fail having created nothing;
# SHIM_MODE=branch makes it fail after creating the branch, as a partial add would.
real_git=$(command -v git)
cat >"$scratch/bin/git" <<STUB
#!/usr/bin/env bash
if [[ "\${SHIM_MODE:-}" && "\$*" == *"worktree add"* ]]; then
  if [[ "\$SHIM_MODE" == branch ]]; then "$real_git" branch "\$4" HEAD; fi
  echo 'fatal: simulated failure' >&2; exit 128
fi
exec "$real_git" "\$@"
STUB
chmod +x "$scratch/bin/bd" "$scratch/bin/dolt" "$scratch/bin/git"
export PATH="$scratch/bin:$PATH" NOGGING_ROOT="$repo"
rec="$repo/.nogging/state/worktrees/implementation--spec-e2e.json"
impl() { "$repo/nogg" worktree implement SPEC-e2e "$@"; }
fails() { local out; if out=$("$@" 2>&1); then echo "expected failure: $*" >&2; exit 1; fi; printf '%s' "$out"; }

# Failed Git add: the attempt's own reservation is retired, then the Bead retries elsewhere.
out=$(SHIM_MODE=fail fails "$repo/nogg" worktree implement SPEC-e2e feat/one --path "$scratch/one")
grep -q 'reservation was retired' <<<"$out"; grep -q -- '--path' <<<"$out"
[[ ! -e "$rec" && ! -e "$scratch/one" ]]
[[ -z "$(git -C "$repo" branch --list feat/one)" ]]

# A user-supplied empty directory survives the failure untouched.
mkdir "$scratch/empty"
SHIM_MODE=fail fails "$repo/nogg" worktree implement SPEC-e2e feat/one --path "$scratch/empty" >/dev/null
[[ ! -e "$rec" && -d "$scratch/empty" && -z "$(ls -A "$scratch/empty")" ]]

# A partial add (the branch survived) keeps the reservation and names the inspection.
out=$(SHIM_MODE=branch fails "$repo/nogg" worktree implement SPEC-e2e feat/one --path "$scratch/one")
grep -q 'reservation implementation--spec-e2e.json was kept' <<<"$out"; grep -q 'git branch --list' <<<"$out"
[[ -f "$rec" && -n "$(git -C "$repo" branch --list feat/one)" ]]
# Cleanup refuses: the branch exists. Everything is preserved.
out=$(fails "$repo/nogg" worktree cleanup implementation--spec-e2e.json)
grep -q 'branch feat/one exists' <<<"$out"; [[ -f "$rec" ]]
git -C "$repo" branch -q -D feat/one

# An interrupted, abandoned reservation (no worktree, branch or owner) is retired; the empty directory stays.
"$repo/nogg" worktree cleanup implementation--spec-e2e.json | grep -q 'reservation retired'
[[ ! -e "$rec" && -d "$scratch/empty" ]]
mkdir -p "$(dirname "$rec")"
seed() { printf '{"attempt":"x","bead_id":"SPEC-e2e","branch":"feat/orphan","kind":"implementation","path":"%s","state":"allocating","base_ref":"b"}\n' "$1" >"$rec"; }
seed "$scratch/orphan"
# A populated path refuses.
mkdir "$scratch/orphan"; touch "$scratch/orphan/work"
out=$(fails "$repo/nogg" worktree cleanup implementation--spec-e2e.json)
grep -q 'is not empty' <<<"$out"; [[ -f "$rec" && -f "$scratch/orphan/work" ]]
rm "$scratch/orphan/work"; rmdir "$scratch/orphan"
# A symlinked path refuses.
ln -s "$scratch/empty" "$scratch/link"; seed "$scratch/link"
fails "$repo/nogg" worktree cleanup implementation--spec-e2e.json | grep -q 'not a plain absolute path'; [[ -f "$rec" ]]
# A competing process holding the reservation refuses.
seed "$scratch/orphan"
python3 - "${rec%.json}.lock" <<'PY' &
import fcntl, sys, time
f = open(sys.argv[1], "a"); fcntl.flock(f, fcntl.LOCK_EX); time.sleep(8)
PY
holder=$!
sleep 1
fails "$repo/nogg" worktree cleanup implementation--spec-e2e.json | grep -q 'another process holds the reservation'
[[ -f "$rec" ]]; kill "$holder" 2>/dev/null || true; wait "$holder" 2>/dev/null || true
# A live owner refuses (the real owner scan is replaced by one that finds a live Lead).
python3 - "$repo/nogg" <<'PY'
import importlib.machinery, sys
m = importlib.machinery.SourceFileLoader("nogg_res", sys.argv[1]).load_module()
m.bead_owners = lambda strict=False: {"SPEC-e2e": ("owned by session lead-x: do not adopt it", True)}
try:
    m.cleanup_worktree("implementation--spec-e2e.json")
except RuntimeError as exc:
    assert "owned by session lead-x" in str(exc), exc
else:
    raise SystemExit("cleanup retired a reservation with a live owner")
PY
[[ -f "$rec" ]]
# Recover explains the supported action.
"$repo/nogg" recover >"$scratch/recover.out" 2>&1 || true; grep -q "worktree cleanup implementation--spec-e2e.json" "$scratch/recover.out"
# Unowned and provably empty: retired.
"$repo/nogg" worktree cleanup implementation--spec-e2e.json | grep -q 'reservation retired'
[[ ! -e "$rec" ]]

# An unwritable destination is refused early with a --path hint and reserves nothing.
if [[ $(id -u) != 0 ]]; then
  mkdir "$scratch/ro"; chmod 555 "$scratch/ro"
  out=$(fails "$repo/nogg" worktree implement SPEC-e2e feat/one --path "$scratch/ro/wt")
  grep -q -- "--path <writable directory>" <<<"$out"; [[ ! -e "$rec" ]]
fi

# Parallel allocation: one wins, the loser fails cleanly and never touches the winner's record.
( rc=0; impl feat/one --path "$scratch/ok" >"$scratch/a.out" 2>&1 || rc=$?; echo $rc >"$scratch/a.rc" ) &
( rc=0; impl feat/two --path "$scratch/ok2" >"$scratch/b.out" 2>&1 || rc=$?; echo $rc >"$scratch/b.rc" ) &
wait
[[ $(cat "$scratch/a.rc" "$scratch/b.rc" | sort | tr -d '\n') == 01 ]]
grep -q '"state": "allocated"' "$rec"
[[ -d "$scratch/ok" || -d "$scratch/ok2" ]]
for w in ok ok2; do git -C "$repo" worktree remove --force "$scratch/$w" 2>/dev/null || true; done
echo 'worktree reservation: ok'
