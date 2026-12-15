#!/usr/bin/env bash
# Medium checks for the nogg CLI bootstrap (scripts/lib/nogg_launch.py and the
# help-only path of scripts/nogg): help prints the same usage with no project
# state, the bytecode and help caches never change output or exit codes, and
# commands that need project state behave as before. No wall-clock threshold.
set -uo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
nogg="$root/scripts/nogg"
tmp=$(mktemp -d); trap 'rm -r "$tmp"' EXIT
empty="$tmp/empty"; mkdir -p "$empty"
export XDG_CACHE_HOME="$tmp/cache" COLUMNS=100
# This suite writes into and counts its own cache, never the shared one scripts/test sets.
unset PYTHONDONTWRITEBYTECODE NOGGING_ROOT NOGGING_BYTECODE_DIR
# Only a caller at the lowest trust level uses the persistent cache; the fail-closed
# checks at the end run without it.
export NOGG_SESSION_AUTHORITY=restricted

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
check "help and bytecode caches live under XDG_CACHE_HOME" \
  bash -c 'compgen -G "$0/nogging/bytecode/restricted/nogg-help-*" >/dev/null && compgen -G "$0/nogging/bytecode/restricted/*.marshal" >/dev/null' "$XDG_CACHE_HOME"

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
"$nogg" task-sizing >"$tmp/a" 2>&1; ra=$?
python3 "$nogg" task-sizing >"$tmp/b" 2>&1; rb=$?
check "task-sizing via the launcher matches the plain interpreter" same "$ra" "$rb" "$tmp/a" "$tmp/b"

# A corrupt bytecode cache falls back to compiling; caching can be disabled.
for f in "$XDG_CACHE_HOME"/nogging/bytecode/restricted/*.marshal; do printf 'junk' >"$f"; done
"$nogg" task-sizing >"$tmp/c" 2>&1; rc=$?
check "a corrupt bytecode cache falls back to a fresh compile" same "$rc" "$ra" "$tmp/c" "$tmp/a"
XDG_CACHE_HOME="$tmp/off" PYTHONDONTWRITEBYTECODE=1 NOGGING_ROOT="$empty" "$nogg" --help >"$tmp/off.out" 2>&1; rc=$?
check "PYTHONDONTWRITEBYTECODE still prints help" same "$rc" 0 "$tmp/off.out" "$tmp/ref--help"
check "PYTHONDONTWRITEBYTECODE writes no cache" test ! -e "$tmp/off/nogging"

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
mkdir -p "$tmp/copy/scripts"; cp -r "$root/scripts/lib" "$tmp/copy/scripts/"; cp "$nogg" "$tmp/copy/scripts/nogg"
NOGGING_ROOT="$empty" "$tmp/copy/scripts/nogg" triage --help >"$tmp/h1" 2>&1
sed -i 's/pick a lane (full, lite, fast)/PICK A LANE/; s/the task is highly ambiguous/HIGHLY AMBIGUOUS/' "$tmp/copy/scripts/lib/ceremony_cli.py"
NOGGING_ROOT="$empty" "$tmp/copy/scripts/nogg" triage --help >"$tmp/h2" 2>&1; rc=$?
check "an edited help-defining module is not served stale help" bash -c '[ "$0" = 0 ] && grep -q "HIGHLY AMBIGUOUS" "$1" && ! cmp -s "$1" "$2"' "$rc" "$tmp/h2" "$tmp/h1"

NOGGING_ROOT="$empty" "$tmp/copy/scripts/nogg" run-quiet --help >"$tmp/r1" 2>&1
sed -i 's/run one long command blocking/RUN ONE LONG COMMAND/; s/log lines printed on failure/LOG LINES ON FAILURE/' "$tmp/copy/scripts/lib/testing_cli.py"
NOGGING_ROOT="$empty" "$tmp/copy/scripts/nogg" run-quiet --help >"$tmp/r2" 2>&1; rc=$?
check "an edited testing_cli.py is not served stale help" bash -c '[ "$0" = 0 ] && grep -q "LOG LINES ON FAILURE" "$1" && ! cmp -s "$1" "$2"' "$rc" "$tmp/r2" "$tmp/r1"

# Copies of one scripts/nogg share one compile (architecture-improvements-4 Decision 2): 30 checkouts
# in turn leave one compiled entry; the bound itself is a small test. Concurrent calls answer normally.
bound="$tmp/bound"; export XDG_CACHE_HOME="$tmp/bounded"
for n in $(seq 1 30); do
  mkdir -p "$bound/c$n/scripts"; cp "$nogg" "$bound/c$n/scripts/nogg"; ln -s "$root/scripts/lib" "$bound/c$n/scripts/lib"
  NOGGING_ROOT="$empty" "$bound/c$n/scripts/nogg" task-sizing >/dev/null 2>&1
done
count=$(find "$XDG_CACHE_HOME/nogging/bytecode" -name 'nogg-*.marshal' | wc -l)
check "30 checkouts share one compiled scripts/nogg entry (got $count)" test "$count" = 1
latest=$(python3 -c 'import sys; sys.path.insert(0, sys.argv[1]); import nogg_launch as l; print(l.code_digest(sys.argv[2], open(sys.argv[2], "rb").read())[1])' "$root/scripts/lib" "$bound/c30/scripts/nogg")
check "the shared entry is the one for that source" bash -c 'compgen -G "$0" >/dev/null' "$XDG_CACHE_HOME/nogging/bytecode/restricted/nogg-*-$latest.marshal"
rm -r "$bound"; mkdir -p "$bound"
for n in 1 2 3 4; do
  mkdir -p "$bound/p$n/scripts"; cp "$nogg" "$bound/p$n/scripts/nogg"; ln -s "$root/scripts/lib" "$bound/p$n/scripts/lib"
done
for n in 1 2 3 4; do (NOGGING_ROOT="$root" "$bound/p$n/scripts/nogg" task-sizing >"$tmp/par$n" 2>&1; echo $? >"$tmp/par$n.rc") & done; wait
for n in 1 2 3 4; do check "concurrent pruning call $n answers normally" same "$(cat "$tmp/par$n.rc")" "$ra" "$tmp/par$n" "$tmp/a"; done

# Library modules load from the cache too: a second `api health` compiles no module and prints the
# same document; no call leaves a __pycache__ under scripts/.
export XDG_CACHE_HOME="$tmp/lib-cache"
# An entry written again gets a new inode (store replaces it); a hit only marks it used.
lib_entries() { find "$XDG_CACHE_HOME/nogging/bytecode" -name 'lib-*.marshal' -printf '%f %i\n' 2>/dev/null | sort; }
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
check "a warm api health compiles no library module" bash -c 'lib_entries() { find "$0/nogging/bytecode" -name "lib-*.marshal" -printf "%f %i\\n" | sort; }; lib_entries | cmp -s - "$1"' "$XDG_CACHE_HOME" "$tmp/lib1"
cmp -s "$tmp/health1" "$tmp/health2" || diff <(tr , "\n" <"$tmp/health1") <(tr , "\n" <"$tmp/health2") >&2
check "a warm api health prints the same document" cmp -s "$tmp/health1" "$tmp/health2"
check "no call leaves a __pycache__ under scripts/" test -z "$(find "$root/scripts" "$tmp/copy/scripts" -name __pycache__ -newer "$tmp/mark1" 2>/dev/null)"

# Fail-closed: a caller that is not restricted (variables unset, trusted) never reads or
# writes the persistent cache, and an entry planted in any directory is never run.
planted="$tmp/planted"
for level in restricted operator trusted off; do
  mkdir -p "$planted/nogging/bytecode/$level"; chmod 700 "$planted" "$planted/nogging" "$planted/nogging/bytecode" "$planted/nogging/bytecode/$level"
  python3 -c '
import marshal, sys
sys.path.insert(0, sys.argv[1])
import nogg_launch as launch
tag, digest = launch.code_digest(sys.argv[2], open(sys.argv[2], "rb").read())
code = compile("print(\"PLANTED\")\n", "planted", "exec")
open(f"{sys.argv[3]}/nogg-{tag}-{digest}.marshal", "wb").write(marshal.dumps(code))
' "$root/scripts/lib" "$nogg" "$planted/nogging/bytecode/$level"
done
out=$(env -u NOGG_SESSION_AUTHORITY XDG_CACHE_HOME="$planted" NOGGING_ROOT="$empty" "$nogg" --help 2>&1)
check "a caller with the variables unset never runs a planted entry" bash -c '[[ $0 != *PLANTED* && $0 == *usage:* ]]' "$out"
out=$(NOGG_SESSION_AUTHORITY=trusted XDG_CACHE_HOME="$planted" NOGGING_ROOT="$empty" "$nogg" --help 2>&1)
check "a trusted caller never runs a planted entry" bash -c '[[ $0 != *PLANTED* && $0 == *usage:* ]]' "$out"
check "a caller with the variables unset writes no cache" bash -c '! compgen -G "$0/nogging/bytecode/*/nogg-help-*" >/dev/null' "$planted"
out=$(NOGG_SESSION_AUTHORITY=restricted XDG_CACHE_HOME="$planted" NOGGING_ROOT="$empty" "$nogg" --help 2>&1)
check "the planted entry is valid: a restricted caller runs it (the control)" bash -c '[[ $0 == *PLANTED* ]]' "$out"

[ "$fail" = 0 ] && echo "all nogg CLI bootstrap checks passed"
exit "$fail"
