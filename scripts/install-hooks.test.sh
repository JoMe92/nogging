#!/usr/bin/env bash
# Checks for scripts/install-hooks composing with Beads' core.hooksPath
# (TASK-AIM-001). Real Git: temporary repositories, real commits and pushes.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
check() { # check <description> <command...>
  local desc=$1; shift
  if "$@" >/dev/null 2>&1; then ok "$desc"; else bad "$desc"; fi
}

export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=agent@nogging.bot
export GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=agent@nogging.bot
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
unset NOGGING_WRITER

# beads_hook <file> <name>: a Beads-managed hook stub in the real marker format
# that logs one line and refuses when BEADS_FAIL names this hook.
beads_hook() {
  cat >"$1" <<EOF
#!/usr/bin/env sh
# --- BEGIN BEADS INTEGRATION v1.2.2 ---
# This section is managed by beads. Do not remove these markers.
echo "beads $2" >>"\$HOOK_LOG"
if [ "\${BEADS_FAIL:-}" = "$2" ]; then echo >&2 "beads refused"; exit 7; fi
# --- END BEADS INTEGRATION v1.2.2 ---
EOF
  chmod 0755 "$1"
}

# new_repo <name>: a repository with Nogging's scripts, core.hooksPath set to
# .beads/hooks, Beads pre-commit and pre-push hooks, and an origin remote.
new_repo() {
  local r="$tmp/$1"
  git init -q --bare -b main "$tmp/$1-origin.git"
  git init -q -b main "$r"
  mkdir -p "$r/scripts" "$r/.beads/hooks"
  cp -r "$root/scripts/hooks" "$root/scripts/install-hooks" "$root/scripts/check-branch-name" "$r/scripts/"
  # A logging wrapper around Nogging's real hooks records the order.
  for n in pre-commit commit-msg pre-push pre-rebase; do
    mv "$r/scripts/hooks/$n" "$r/scripts/hooks/$n.real"
    printf '#!/usr/bin/env bash\necho "nogging %s" >>"$HOOK_LOG"\nexec "$(dirname "$0")/%s.real" "$@"\n' "$n" "$n" >"$r/scripts/hooks/$n"
    chmod 0755 "$r/scripts/hooks/$n"
  done
  beads_hook "$r/.beads/hooks/pre-commit" pre-commit
  beads_hook "$r/.beads/hooks/pre-push" pre-push
  git -C "$r" config core.hooksPath .beads/hooks
  git -C "$r" remote add origin "$tmp/$1-origin.git"
  echo "$r"
}

snapshot() { # snapshot <repo>: hook contents, modes and hook config
  (cd "$1" && for f in .beads/hooks/*; do stat -c '%a %n' "$f"; cat "$f"; done; git config --get core.hooksPath)
}

# --- composition, order and refusal ------------------------------------
r=$(new_repo compose)
export HOOK_LOG="$tmp/compose.log"
check "installs into .beads/hooks" bash -c "cd '$r' && scripts/install-hooks"
check "core.hooksPath unchanged" test "$(git -C "$r" config --get core.hooksPath)" = .beads/hooks
for n in pre-commit commit-msg pre-push pre-rebase; do
  check "$n is executable in the active directory" test -x "$r/.beads/hooks/$n"
done
check "Beads block preserved" grep -q 'echo "beads pre-commit"' "$r/.beads/hooks/pre-commit"
check ".git/hooks untouched" test ! -e "$r/.git/hooks/pre-commit"

echo a >"$r/a.txt"; git -C "$r" add a.txt
: >"$HOOK_LOG"
check "conforming commit passes" git -C "$r" commit -qm "feat: add a [SPEC-abc]"
check "commit runs Beads once, then Nogging pre-commit, then commit-msg" \
  test "$(cat "$HOOK_LOG")" = $'beads pre-commit\nnogging pre-commit\nnogging commit-msg'

echo b >"$r/b.txt"; git -C "$r" add b.txt
check "Bead-less, non-conforming commit is refused" bash -c "! git -C '$r' commit -qm 'add b'"
: >"$HOOK_LOG"
check "Beads pre-commit refusal blocks the commit" \
  bash -c "! BEADS_FAIL=pre-commit git -C '$r' commit -qm 'feat: add b [SPEC-abc]'"
check "Nogging does not run after a Beads refusal" test "$(cat "$HOOK_LOG")" = 'beads pre-commit'

mkdir -p "$r/openspec"; echo spec >"$r/openspec/x.md"; git -C "$r" add openspec
: >"$HOOK_LOG"
check "execution commit staging openspec/ is refused" \
  bash -c "! git -C '$r' commit -qm 'feat: spec [SPEC-abc]'"
check "Beads pre-commit ran once before the writer refusal" \
  test "$(cat "$HOOK_LOG")" = $'beads pre-commit\nnogging pre-commit'
git -C "$r" reset -q

: >"$HOOK_LOG"
check "conforming branch pushes" git -C "$r" push -q origin HEAD:refs/heads/main
check "push runs Beads pre-push once, then Nogging" \
  test "$(cat "$HOOK_LOG")" = $'beads pre-push\nnogging pre-push'
git -C "$r" checkout -q -b Bad_Branch
: >"$HOOK_LOG"
check "bad branch name blocks the push" bash -c "! git -C '$r' push -q origin Bad_Branch"
check "Beads pre-push ran once before the Nogging refusal" \
  test "$(cat "$HOOK_LOG")" = $'beads pre-push\nnogging pre-push'
git -C "$r" checkout -q main
: >"$HOOK_LOG"
check "Beads pre-push refusal blocks the push" \
  bash -c "! BEADS_FAIL=pre-push git -C '$r' push -q origin HEAD:refs/heads/feat/x"
check "Nogging pre-push does not run after a Beads refusal" test "$(cat "$HOOK_LOG")" = 'beads pre-push'

# --- idempotence --------------------------------------------------------
before=$(snapshot "$r")
check "reinstall succeeds" bash -c "cd '$r' && scripts/install-hooks"
check "reinstall changes nothing" test "$(snapshot "$r")" = "$before"
check "one Nogging block per hook" test "$(grep -c 'BEGIN NOGGING HOOK' "$r/.beads/hooks/pre-commit")" -eq 1
check "one Beads block per hook" test "$(grep -c 'BEGIN BEADS INTEGRATION' "$r/.beads/hooks/pre-commit")" -eq 1
echo c >"$r/c.txt"; git -C "$r" add c.txt
: >"$HOOK_LOG"
git -C "$r" commit -qm "feat: add c [SPEC-abc]" >/dev/null 2>&1 || true
check "after reinstall each hook still runs once" \
  test "$(cat "$HOOK_LOG")" = $'beads pre-commit\nnogging pre-commit\nnogging commit-msg'

# --- ambiguous hook refuses without mutation ----------------------------
a=$(new_repo ambiguous)
printf '#!/bin/sh\necho custom\n' >"$a/.beads/hooks/commit-msg"
before=$(snapshot "$a")
out=$(cd "$a" && scripts/install-hooks 2>&1) && rc=0 || rc=$?
check "ambiguous hook refuses" test "$rc" -ne 0
check "refusal names the hook path" grep -q '.beads/hooks/commit-msg' <<<"$out"
check "refusal gives a recovery hint" grep -q 'rerun scripts/install-hooks' <<<"$out"
check "refusal changes no hook or config" test "$(snapshot "$a")" = "$before"
printf '#!/bin/sh\n# --- BEGIN BEADS INTEGRATION v1.2.2 ---\n# --- END BEADS INTEGRATION v1.2.2 ---\necho extra\n' \
  >"$a/.beads/hooks/commit-msg"
before=$(snapshot "$a")
check "extra code after a Beads block refuses" bash -c "! (cd '$a' && scripts/install-hooks) 2>/dev/null"
check "that refusal changes nothing" test "$(snapshot "$a")" = "$before"

printf '#!/bin/sh\n# --- BEGIN BEADS INTEGRATION v1.2.2 ---\n# --- BEGIN NOGGING HOOK v1 ---\n# --- END BEADS INTEGRATION v1.2.2 ---\n' \
  >"$a/.beads/hooks/commit-msg"
check "a nested marker inside the Beads block refuses" bash -c "! (cd '$a' && scripts/install-hooks) 2>/dev/null"
printf '#!/usr/bin/env python3\n' >"$a/.beads/hooks/commit-msg"
check "an unknown shebang refuses" bash -c "! (cd '$a' && scripts/install-hooks) 2>/dev/null"
rm "$a/.beads/hooks/commit-msg"; ln -s /dev/null "$a/.beads/hooks/commit-msg"
check "a symlinked hook refuses" bash -c "! (cd '$a' && scripts/install-hooks) 2>/dev/null"
check "a symlinked hook is left in place" test -L "$a/.beads/hooks/commit-msg"

# --- a symlinked .beads/hooks directory refuses --------------------------
s=$(new_repo symdir)
mv "$s/.beads/hooks" "$tmp/symdir-target"; ln -s "$tmp/symdir-target" "$s/.beads/hooks"
before=$(cd "$tmp/symdir-target" && cat ./*)
out=$(cd "$s" && scripts/install-hooks 2>&1) && rc=0 || rc=$?
check "symlinked hooks dir: refuses" test "$rc" -ne 0
check "symlinked hooks dir: refusal names it" grep -q 'symlink' <<<"$out"
check "symlinked hooks dir: target unchanged" test "$(cd "$tmp/symdir-target" && cat ./*)" = "$before"

# --- a failed write leaves no temporary file ------------------------------
m=$(new_repo tmpclean)
mkdir -p "$tmp/failbin"; printf '#!/bin/sh\nexit 1\n' >"$tmp/failbin/mv"; chmod 0755 "$tmp/failbin/mv"
check "failed mv: install fails" bash -c "! (cd '$m' && PATH='$tmp/failbin':\"\$PATH\" scripts/install-hooks) 2>/dev/null"
check "failed mv: no .nogg-tmp left" test -z "$(find "$m/.beads/hooks" -name '*.nogg-tmp')"

# --- a planted symlink at the temp path is not followed -------------------
p=$(new_repo tmplink)
: >"$tmp/tmplink-target"
ln -s "$tmp/tmplink-target" "$p/.beads/hooks/pre-commit.nogg-tmp"
check "temp symlink: install succeeds" bash -c "cd '$p' && scripts/install-hooks"
check "temp symlink: target unchanged" test ! -s "$tmp/tmplink-target"

# --- an exit 0 inside the Beads block cannot skip Nogging ------------------
x=$(new_repo exitzero)
sed -i 's/^echo "beads pre-commit".*/&\nexit 0/' "$x/.beads/hooks/pre-commit"
check "exit-0 Beads block: install succeeds" bash -c "cd '$x' && scripts/install-hooks"
echo a >"$x/a.txt"; git -C "$x" add a.txt
export HOOK_LOG="$tmp/exitzero.log"; : >"$HOOK_LOG"
check "exit-0 Beads block: a non-conforming commit is still refused" bash -c "! git -C '$x' commit -qm 'add a'"
check "exit-0 Beads block: Nogging ran after Beads" test "$(head -2 "$HOOK_LOG")" = $'beads pre-commit\nnogging pre-commit'

# --- custom hook path is left alone --------------------------------------
c=$(new_repo custom)
mkdir -p "$c/myhooks"; printf '#!/bin/sh\nexit 0\n' >"$c/myhooks/pre-commit"
git -C "$c" config core.hooksPath myhooks
out=$(cd "$c" && scripts/install-hooks 2>&1) && rc=0 || rc=$?
check "custom path: installer warns, exits 0" test "$rc" -eq 0
check "custom path: warning names the path" grep -q 'myhooks' <<<"$out"
check "custom path: warning says hooks are not active" grep -q 'not run' <<<"$out"
check "custom path: config unchanged" test "$(git -C "$c" config --get core.hooksPath)" = myhooks
check "custom path: files unchanged" test "$(cat "$c/myhooks/pre-commit")" = $'#!/bin/sh\nexit 0'
check "custom path: nothing added" test "$(ls "$c/myhooks")" = pre-commit

# --- default .git/hooks ---------------------------------------------------
g=$(new_repo default)
git -C "$g" config --unset core.hooksPath
check "default path installs" bash -c "cd '$g' && scripts/install-hooks"
check "default path copies the hooks" cmp "$g/scripts/hooks/commit-msg" "$g/.git/hooks/commit-msg"
check "default path leaves .beads/hooks alone" bash -c "! grep -q NOGGING '$g/.beads/hooks/pre-commit'"

exit "$fail"
