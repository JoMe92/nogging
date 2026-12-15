#!/usr/bin/env bash
# Medium checks for the nogg CLI bootstrap (scripts/lib/nogg_launch.py and the
# help-only path of scripts/nogg): help prints the same usage with no project
# state, the bytecode and help caches never change output or exit codes, and
# commands that need project state behave as before. No wall-clock threshold.
set -uo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
tmp=$(mktemp -d); trap 'chmod -R u+w "$tmp"; rm -r "$tmp"' EXIT
tmp=$(cd "$tmp" && pwd -P)
empty="$tmp/empty"; mkdir -p "$empty"
# A stand-in user cache: no caller reads or writes it any more (architecture-improvements-6 Decision 1).
export XDG_CACHE_HOME="$tmp/cache" COLUMNS=100
# This suite writes into and counts the Git directory of its own repository copies, never the
# run directory scripts/test sets, and every caller uses the cache whatever its trust level.
unset PYTHONDONTWRITEBYTECODE NOGGING_ROOT NOGGING_BYTECODE_DIR NOGG_SESSION_AUTHORITY CODEX_SANDBOX
mkrepo() { # <dir>: a repository holding a copy of scripts/nogg, scripts/lib and the hooks
  mkdir -p "$1/scripts"; git -C "$1" init -q
  cp "$root/scripts/nogg" "$1/scripts/nogg"; cp -r "$root/scripts/lib" "$root/scripts/hooks" "$1/scripts/"
  find "$1/scripts" -name __pycache__ -prune -exec rm -r {} +
}
mkrepo "$tmp/repo"
nogg="$tmp/repo/scripts/nogg"
cache="$tmp/repo/.git/nogging/bytecode"

fail=0
check() { local desc="$1"; shift; if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi; }
same() { [ "$1" = "$2" ] && cmp -s "$3" "$4"; } # <rc> <want-rc> <file> <want-file>

groups=("--help" "session --help" "worktree -h" "bead --help")
# Reference output: the plain interpreter, no launcher and no cache.
for args in "${groups[@]}"; do
  name=${args// /_}
  # shellcheck disable=SC2086
  NOGGING_ROOT="$empty" python3 "$nogg" $args >"$tmp/ref$name" 2>&1
  check "reference '$args' exits 0 from an empty project root" test $? = 0
done
check "top-level usage lists the command groups" grep -q 'worktree' "$tmp/ref--help"

for round in cold warm; do
  for args in "${groups[@]}"; do
    name=${args// /_}
    # shellcheck disable=SC2086
    (cd "$empty" && NOGGING_ROOT="$empty" "$nogg" $args) >"$tmp/out" 2>&1; rc=$?
    check "$round: '$args' exits 0 with the reference usage" same "$rc" 0 "$tmp/out" "$tmp/ref$name"
  done
done
check "help and bytecode caches live in the Git common directory" \
  bash -c 'compgen -G "$0/nogg-help-*" >/dev/null && compgen -G "$0/*.marshal" >/dev/null' "$cache"
check "the cache directory is private" test "$(stat -c %a "$cache")" = 700

# Errors keep exit code 2 and are never cached as help.
for round in 1 2; do
  NOGGING_ROOT="$empty" "$nogg" no-such-command --help >"$tmp/err" 2>&1; rc=$?
  check "unknown command with --help exits 2 (run $round)" test "$rc" = 2
  check "unknown command reports invalid choice (run $round)" grep -q 'invalid choice' "$tmp/err"
done

# A command that needs project state still reads it.
NOGGING_ROOT="$empty" "$nogg" task-sizing >"$tmp/state" 2>&1; rc=$?
check "task-sizing in an empty root still fails on the missing config" test "$rc" != 0
check "task-sizing names the missing config" grep -q 'config.json' "$tmp/state"
NOGGING_ROOT="$root" "$nogg" task-sizing >"$tmp/a" 2>&1; ra=$?
NOGGING_ROOT="$root" python3 "$nogg" task-sizing >"$tmp/b" 2>&1; rb=$?
check "task-sizing via the launcher matches the plain interpreter" same "$ra" "$rb" "$tmp/a" "$tmp/b"

# A corrupt bytecode cache falls back to compiling; caching can be disabled.
for f in "$cache"/*.marshal; do printf 'junk' >"$f"; done
NOGGING_ROOT="$root" "$nogg" task-sizing >"$tmp/c" 2>&1; rc=$?
check "a corrupt bytecode cache falls back to a fresh compile" same "$rc" "$ra" "$tmp/c" "$tmp/a"
mkrepo "$tmp/off"
PYTHONDONTWRITEBYTECODE=1 NOGGING_ROOT="$empty" "$tmp/off/scripts/nogg" --help >"$tmp/off.out" 2>&1; rc=$?
check "PYTHONDONTWRITEBYTECODE still prints help" same "$rc" 0 "$tmp/off.out" "$tmp/ref--help"
check "PYTHONDONTWRITEBYTECODE writes no cache" test ! -e "$tmp/off/.git/nogging"
# A read-only Git directory: normal output, nothing written.
mkrepo "$tmp/ro"; chmod -R a-w "$tmp/ro/.git"
NOGGING_ROOT="$empty" "$tmp/ro/scripts/nogg" --help >"$tmp/ro.out" 2>&1; rc=$?
check "a read-only Git directory prints the normal help" same "$rc" 0 "$tmp/ro.out" "$tmp/ref--help"
check "a read-only Git directory gets no cache" test ! -e "$tmp/ro/.git/nogging"

# A copy of scripts/nogg without the launcher still runs (shell fallback). The
# command-family modules it registers help from (scripts/lib/*_cli.py) come along.
mkdir -p "$tmp/bare/scripts/lib"; cp "$nogg" "$tmp/bare/scripts/nogg"
cp "$root"/scripts/lib/*.py "$tmp/bare/scripts/lib/"; rm "$tmp/bare/scripts/lib/nogg_launch.py"
NOGGING_ROOT="$empty" "$tmp/bare/scripts/nogg" --help >"$tmp/bare.out" 2>&1; rc=$?
check "scripts/nogg without the launcher falls back to python3" same "$rc" 0 "$tmp/bare.out" "$tmp/ref--help"

# A lone scripts/nogg with no scripts/lib still runs; only the module-defined families are absent.
mkdir -p "$tmp/lone/scripts"; cp "$nogg" "$tmp/lone/scripts/nogg"
NOGGING_ROOT="$empty" "$tmp/lone/scripts/nogg" bead --help >"$tmp/lone.out" 2>&1; rc=$?
check "a lone scripts/nogg prints help without scripts/lib" same "$rc" 0 "$tmp/lone.out" "$tmp/refbead_--help"
NOGGING_ROOT="$empty" "$tmp/lone/scripts/nogg" --help >"$tmp/lone-top.out" 2>&1; rc=$?
check "a lone scripts/nogg lists no test or run-quiet command" \
  bash -c '[ "$0" = 0 ] && ! grep -qE "^ +(test|run-quiet) " "$1"' "$rc" "$tmp/lone-top.out"
NOGGING_ROOT="$empty" "$tmp/lone/scripts/nogg" test --help >/dev/null 2>&1; rc=$?
check "a lone scripts/nogg refuses test as an unknown command" test "$rc" = 2
check "a lone scripts/nogg lists no worktree or pr command" \
  bash -c '! grep -qE "^ +(worktree|pr) " "$0"' "$tmp/lone-top.out"
NOGGING_ROOT="$empty" "$tmp/lone/scripts/nogg" worktree --help >/dev/null 2>&1; rc=$?
check "a lone scripts/nogg refuses worktree as an unknown command" test "$rc" = 2
check "a lone scripts/nogg writes no __pycache__" test ! -e "$tmp/lone/scripts/lib/__pycache__"

# The help cache is keyed on every help-defining module: an edit to one is never
# answered with the help rendered before it.
mkrepo "$tmp/copy"
NOGGING_ROOT="$empty" "$tmp/copy/scripts/nogg" triage --help >"$tmp/h1" 2>&1
sed -i 's/pick a lane (full, lite, fast)/PICK A LANE/; s/the task is highly ambiguous/HIGHLY AMBIGUOUS/' "$tmp/copy/scripts/lib/ceremony_cli.py"
NOGGING_ROOT="$empty" "$tmp/copy/scripts/nogg" triage --help >"$tmp/h2" 2>&1; rc=$?
check "an edited help-defining module is not served stale help" bash -c '[ "$0" = 0 ] && grep -q "HIGHLY AMBIGUOUS" "$1" && ! cmp -s "$1" "$2"' "$rc" "$tmp/h2" "$tmp/h1"

NOGGING_ROOT="$empty" "$tmp/copy/scripts/nogg" run-quiet --help >"$tmp/r1" 2>&1
sed -i 's/run one long command blocking/RUN ONE LONG COMMAND/; s/log lines printed on failure/LOG LINES ON FAILURE/' "$tmp/copy/scripts/lib/testing_cli.py"
NOGGING_ROOT="$empty" "$tmp/copy/scripts/nogg" run-quiet --help >"$tmp/r2" 2>&1; rc=$?
check "an edited testing_cli.py is not served stale help" bash -c '[ "$0" = 0 ] && grep -q "LOG LINES ON FAILURE" "$1" && ! cmp -s "$1" "$2"' "$rc" "$tmp/r2" "$tmp/r1"

# Copies of one scripts/nogg share one compile (architecture-improvements-4 Decision 2): 30 checkouts
# of one repository in turn leave one compiled entry; the bound itself is a small test. Concurrent
# calls answer normally.
bound="$tmp/bound"; mkdir -p "$bound"; git -C "$bound" init -q
for n in $(seq 1 30); do
  mkdir -p "$bound/c$n/scripts"; cp "$nogg" "$bound/c$n/scripts/nogg"; ln -s "$root/scripts/lib" "$bound/c$n/scripts/lib"
  NOGGING_ROOT="$empty" "$bound/c$n/scripts/nogg" task-sizing >/dev/null 2>&1
done
count=$(find "$bound/.git/nogging/bytecode" -name 'nogg-*.marshal' | wc -l)
check "30 checkouts share one compiled scripts/nogg entry (got $count)" test "$count" = 1
latest=$(python3 -c 'import sys; sys.path.insert(0, sys.argv[1]); import nogg_launch as l; print(l.code_digest(sys.argv[2], open(sys.argv[2], "rb").read())[1])' "$root/scripts/lib" "$bound/c30/scripts/nogg")
check "the shared entry is the one for that source" bash -c 'compgen -G "$0" >/dev/null' "$bound/.git/nogging/bytecode/nogg-*-$latest.marshal"
rm -r "$bound"; mkdir -p "$bound"; git -C "$bound" init -q
for n in 1 2 3 4; do
  mkdir -p "$bound/p$n/scripts"; cp "$nogg" "$bound/p$n/scripts/nogg"; ln -s "$root/scripts/lib" "$bound/p$n/scripts/lib"
done
for n in 1 2 3 4; do (NOGGING_ROOT="$root" "$bound/p$n/scripts/nogg" task-sizing >"$tmp/par$n" 2>&1; echo $? >"$tmp/par$n.rc") & done; wait
for n in 1 2 3 4; do check "concurrent pruning call $n answers normally" same "$(cat "$tmp/par$n.rc")" "$ra" "$tmp/par$n" "$tmp/a"; done

# Library modules load from the cache too: a second `api health` compiles no module and prints the
# same document; no call leaves a __pycache__ under scripts/.
mkrepo "$tmp/librepo"; nogg="$tmp/librepo/scripts/nogg"; cache="$tmp/librepo/.git/nogging/bytecode"
# An entry written again gets a new inode (store replaces it); a hit only marks it used.
lib_entries() { find "$cache" -name 'lib-*.marshal' -printf '%f %i\n' 2>/dev/null | sort; }
# The time, the live host load and the host-wide test slots are the only fields that may differ.
strip_time() { python3 -c 'import json, sys; d = json.load(sys.stdin); d.pop("generated_at", None); d["data"]["sections"].pop("host", None); d["data"]["sections"].pop("tests", None); print(json.dumps(d, sort_keys=True))'; }
: >"$tmp/mark1"
# A fixture root, so no live session or test slot changes the document between the two calls.
hroot="$tmp/health-root"; mkdir -p "$hroot/.nogging" "$hroot/bin"; git -C "$hroot" init -q
# shellcheck source=scripts/lib/test-fixture-config.sh
source "$root/scripts/lib/test-fixture-config.sh"
copy_host_config "$root/.nogging/config.json" "$hroot/.nogging/config.json" tmux
printf '#!/bin/sh\nexit 2\n' >"$hroot/bin/bd"; chmod +x "$hroot/bin/bd"
health() { (cd "$hroot" && PATH="$hroot/bin:$PATH" NOGGING_ROOT="$hroot" "$nogg" api health </dev/null); }
# A first call without bytecode fills the other caches under XDG_CACHE_HOME, so only the bytecode starts cold.
PYTHONDONTWRITEBYTECODE=1 health >/dev/null
health | strip_time >"$tmp/health1"
lib_entries >"$tmp/lib1"
check "a cold api health stores its library modules" test -s "$tmp/lib1"
health | strip_time >"$tmp/health2"
check "a warm api health compiles no library module" bash -c 'lib_entries() { find "$0" -name "lib-*.marshal" -printf "%f %i\\n" | sort; }; lib_entries | cmp -s - "$1"' "$cache" "$tmp/lib1"
cmp -s "$tmp/health1" "$tmp/health2" || diff <(tr , "\n" <"$tmp/health1") <(tr , "\n" <"$tmp/health2") >&2
check "a warm api health prints the same document" cmp -s "$tmp/health1" "$tmp/health2"
check "no call leaves a __pycache__ under scripts/" test -z "$(find "$tmp"/*/scripts -name __pycache__ 2>/dev/null)"

# Every caller shares the Git common directory (architecture-improvements-6 Decision 1): an operator
# call in the main checkout writes the entry and a linked worktree's first call loads it unchanged;
# operator, trusted and restricted calls leave the stand-in user cache untouched.
wt_main="$tmp/wt-main"; mkrepo "$wt_main"
git -C "$wt_main" add -A && git -C "$wt_main" -c user.name=t -c user.email=t@example.invalid commit -qm init
git -C "$wt_main" worktree add -q "$tmp/wt-linked"
wt_cache="$wt_main/.git/nogging/bytecode"
NOGGING_ROOT="$empty" "$wt_main/scripts/nogg" task-sizing >/dev/null 2>&1
before=$(find "$wt_cache" -name 'nogg-*.marshal' -printf '%f %i\n')
NOGGING_ROOT="$empty" "$tmp/wt-linked/scripts/nogg" task-sizing >/dev/null 2>&1
after=$(find "$wt_cache" -name 'nogg-*.marshal' -printf '%f %i\n')
check "an operator call writes one entry in the common directory" test "$(printf '%s\n' "$before" | grep -c .)" = 1
check "the linked worktree's first call loads that entry" test "$before" = "$after"
check "the linked worktree's own Git directory gets no cache" test ! -e "$wt_main/.git/worktrees/wt-linked/nogging"
for level in "" trusted restricted; do
  NOGG_SESSION_AUTHORITY=$level NOGGING_ROOT="$empty" "$tmp/wt-linked/scripts/nogg" --help >/dev/null 2>&1
done
check "operator, trusted and restricted calls leave the user cache untouched" test ! -e "$XDG_CACHE_HOME/nogging"

# A copy outside any repository prints its normal output and compiles from source.
mkdir -p "$tmp/outside/scripts"; cp -r "$root/scripts/lib" "$tmp/outside/scripts/"; cp "$root/scripts/nogg" "$tmp/outside/scripts/nogg"
NOGGING_ROOT="$empty" "$tmp/outside/scripts/nogg" --help >"$tmp/outside.out" 2>&1; rc=$?
check "a copy outside any repository prints the normal help" same "$rc" 0 "$tmp/outside.out" "$tmp/ref--help"

# Compiled files in the working tree are never run, and boundary callers never run a Git-directory
# entry (Decision 2). Plant marker code under the running source's digest and as __pycache__ files
# that Python's own loader would accept for scripts/nogg and every scripts/lib module.
mkrepo "$tmp/plant"
mkdir -p "$tmp/plant/.nogging"; printf '{}\n' >"$tmp/plant/.nogging/config.json"
pnogg="$tmp/plant/scripts/nogg"; pcache="$tmp/plant/.git/nogging/bytecode"
mkdir -p "$pcache"; chmod 700 "$tmp/plant/.git/nogging" "$pcache"
python3 - "$tmp/plant/scripts" "$pcache" <<'PY'
import importlib._bootstrap_external as ext, importlib.util, glob, marshal, os, sys
scripts, cache = sys.argv[1:3]
sys.path.insert(0, os.path.join(scripts, "lib"))
sys.dont_write_bytecode = True
import nogg_launch as launch
marker = compile("print('PLANTED')\n", "planted", "exec")
tag, digest = launch.code_digest(os.path.join(scripts, "nogg"), open(os.path.join(scripts, "nogg"), "rb").read())
with open(os.path.join(cache, f"nogg-{tag}-{digest}.marshal"), "wb") as handle:
    handle.write(marshal.dumps(marker))
os.chmod(os.path.join(cache, f"nogg-{tag}-{digest}.marshal"), 0o600)
for source in [os.path.join(scripts, "nogg")] + glob.glob(os.path.join(scripts, "lib", "*.py")):
    info = os.stat(source)
    target = importlib.util.cache_from_source(source)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "wb") as handle:
        handle.write(ext._code_to_timestamp_pyc(marker, info.st_mtime, info.st_size))
PY
pyc_sums() { find "$tmp/plant/scripts" -name '*.pyc' -exec md5sum {} + | sort; }
pyc_sums >"$tmp/pyc-before"
out=$(cd "$tmp/plant" && NOGGING_ROOT="$tmp/plant" "$pnogg" task-tick-check 2>&1)
check "task-tick-check never runs a planted Git-directory entry" bash -c '[[ $0 != *PLANTED* ]]' "$out"
check "the planted entry is valid: an ordinary call runs it (the control)" \
  bash -c '[[ $("$0" --help 2>&1) == *PLANTED* ]]' "$pnogg"
rm "$pcache"/nogg-*.marshal
out=$(cd "$tmp/plant" && NOGGING_ROOT="$tmp/plant" "$pnogg" api version 2>&1)
check "nogg never runs a compiled file from scripts/__pycache__ or scripts/lib/__pycache__" \
  bash -c '[[ $0 != *PLANTED* && $0 == *api_version* ]]' "$out"
out=$(cd "$tmp/plant" && printf '{"tool_input":{"file_path":"%s/README.md"}}' "$tmp/plant" \
  | CLAUDE_PROJECT_DIR="$tmp/plant" "$tmp/plant/scripts/hooks/pre-tool-use-openspec-guard" 2>&1); rc=$?
check "the Claude guard never runs a __pycache__ file and allows a plain write" bash -c '[ "$0" = 0 ] && [[ $1 != *PLANTED* ]]' "$rc" "$out"
check "the Claude guard loads scripts/nogg from the Git directory" bash -c 'compgen -G "$0/nogg-*.marshal" >/dev/null' "$pcache"
out=$(printf '{"toolCall":{"name":"view_file","args":{"AbsolutePath":"%s/README.md"}}}' "$tmp/plant" \
  | NOGG_SESSION_WORKING_DIR="$tmp/plant" python3 "$tmp/plant/scripts/hooks/agy-guard" 2>&1)
check "the Antigravity guard never runs a planted file and decides" bash -c '[[ $0 != *PLANTED* && $0 == *decision* ]]' "$out"
# The boundary callers compile from source: plant the Git-directory entry again and check that
# the Antigravity guard still decides as without it.
python3 -c '
import marshal, sys
sys.path.insert(0, sys.argv[1]); sys.dont_write_bytecode = True
import nogg_launch as launch
tag, digest = launch.code_digest(sys.argv[2], open(sys.argv[2], "rb").read())
open(f"{sys.argv[3]}/nogg-{tag}-{digest}.marshal", "wb").write(marshal.dumps(compile("print(\"PLANTED\")\n", "planted", "exec")))
' "$root/scripts/lib" "$pnogg" "$pcache"
chmod 600 "$pcache"/nogg-*.marshal
out=$(printf '{"toolCall":{"name":"view_file","args":{"AbsolutePath":"%s/README.md"}}}' "$tmp/plant" \
  | NOGG_SESSION_WORKING_DIR="$tmp/plant" python3 "$tmp/plant/scripts/hooks/agy-guard" 2>&1)
check "the Antigravity guard never runs a planted Git-directory entry" bash -c '[[ $0 != *PLANTED* && $0 == *decision* ]]' "$out"
pyc_sums >"$tmp/pyc-after"
check "no caller rewrote or added a __pycache__ file" cmp -s "$tmp/pyc-before" "$tmp/pyc-after"

[ "$fail" = 0 ] && echo "all nogg CLI bootstrap checks passed"
exit "$fail"
