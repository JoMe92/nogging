#!/usr/bin/env bash
# scripts/test runs a consumer repository's own tests, not Nogging's shipped
# self-tests: the *.test.sh files .nogging/installed-manifest.json records are
# skipped unless NOGG_SELFTEST=1. The Nogging repository itself (no installed
# manifest) runs everything. scripts/cli.test.sh covers the same behaviour in a
# real init and update.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
# The opt-in under test; a standalone run must not inherit it.
unset NOGG_SELFTEST

fail=0
check() { # <description> <test-expr...>
  local desc="$1"; shift
  if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi
}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# A repository layout carrying the runner and marker tests that log their name.
make_repo() { # <dir>
  mkdir -p "$1/scripts/lib" "$1/scripts/hooks"
  cp "$root/scripts/test" "$1/scripts/test"
  cp "$root/scripts/lib/test-env.sh" "$1/scripts/lib/test-env.sh"
  local name
  for name in own.test.sh shipped.test.sh hooks/shipped-hook.test.sh; do
    printf '#!/usr/bin/env bash\necho %s >> "$(cd "$(dirname "$0")" && git rev-parse --show-toplevel)/ran.log"\n' \
      "$name" > "$1/scripts/$name"
  done
  git -C "$1" init -q
}
manifest() { # <dir> <shipped path...>
  local dir="$1"; shift
  mkdir -p "$dir/.nogging"
  {
    printf '{\n  "manifest_version": 1,\n  "nogging_version": "0.0.0",\n  "files": {\n'
    printf '    "scripts/test": "00",\n'
    local rel
    for rel in "$@"; do printf '    "%s": "00",\n' "$rel"; done
    printf '    "scripts/nogg": "00"\n  }\n}\n'
  } > "$dir/.nogging/installed-manifest.json"
}
ran() { sort "$1/ran.log" 2>/dev/null | tr '\n' ' '; }

# --- the Nogging repository: no installed manifest, every test runs ---------
src="$work/source"
make_repo "$src"
out=$("$src/scripts/test")
check "without an installed manifest every test runs" \
  test "$(ran "$src")" = "hooks/shipped-hook.test.sh own.test.sh shipped.test.sh "
check "without an installed manifest nothing is reported skipped" \
  bash -c '! grep -q skipped <<<"$1"' _ "$out"

# --- the Nogging repository also runs every *_test.py, once, with python3 -B ----
# A Python test file logs its name and imports a sibling module, which would write
# a __pycache__ without -B.
py_test() { # <dir> <relative path> [exit code]
  mkdir -p "$(dirname "$1/$2")"
  printf 'print("hello")\n' >"$(dirname "$1/$2")/helper_mod.py"
  printf 'import subprocess, sys, helper_mod\nroot = subprocess.check_output(["git", "rev-parse", "--show-toplevel"], text=True).strip()\nopen(root + "/ran.log", "a").write("%s\\n")\nsys.exit(%s)\n' \
    "${2#scripts/}" "${3:-0}" >"$1/$2"
}
nogging="$work/nogging"
make_repo "$nogging"
printf '{\n  "name": "nogg",\n  "version": "0.0.0"\n}\n' >"$nogging/package.json"
py_test "$nogging" scripts/lib/unnamed_test.py
# A suite that used to run it by name no longer does; the runner runs it once.
rc=0; out=$(cd "$nogging" && scripts/test --timings "$work/nogging.tsv" 2>&1) || rc=$?
check "the Nogging repository runs a *_test.py no suite names" \
  test "$(ran "$nogging")" = "hooks/shipped-hook.test.sh lib/unnamed_test.py own.test.sh shipped.test.sh "
check "and passes" test "$rc" -eq 0
check "its timings name the Python file as its own suite" \
  grep -Eq $'\tscripts/lib/unnamed_test\\.py\tpass$' "$work/nogging.tsv"
check "no __pycache__ appears under scripts/ after a full run" \
  test -z "$(find "$nogging/scripts" -name __pycache__)"
rm -f "$nogging/ran.log"
(cd "$nogging" && scripts/test --only scripts/lib/unnamed_test.py >/dev/null 2>&1)
check "--only runs it once" test "$(ran "$nogging")" = "lib/unnamed_test.py "
check "no __pycache__ appears under scripts/ after --only" \
  test -z "$(find "$nogging/scripts" -name __pycache__)"
py_test "$nogging" scripts/broken_test.py 1
rc=0; out=$(cd "$nogging" && scripts/test --timings "$work/nogging.tsv" 2>&1) || rc=$?
check "a failing *_test.py fails the run" test "$rc" -eq 1
check "and its timings name it" grep -Eq $'\tscripts/broken_test\\.py\tfail$' "$work/nogging.tsv"

# Any other repository collects only *.test.sh, with or without a manifest.
for case in manifest no-manifest other-package; do
  repo="$work/py-$case"
  make_repo "$repo"
  py_test "$repo" scripts/foo_test.py
  case $case in
    manifest) manifest "$repo" scripts/shipped.test.sh scripts/hooks/shipped-hook.test.sh
      want="own.test.sh " ;;
    other-package) printf '{\n  "name": "nogg-consumer"\n}\n' >"$repo/package.json"
      want="hooks/shipped-hook.test.sh own.test.sh shipped.test.sh " ;;
    *) want="hooks/shipped-hook.test.sh own.test.sh shipped.test.sh " ;;
  esac
  (cd "$repo" && scripts/test >/dev/null 2>&1) || true
  check "a repository ($case) does not run its own scripts/foo_test.py" test "$(ran "$repo")" = "$want"
done

# --- a consumer: recorded *.test.sh are skipped by default --------------------
consumer="$work/consumer"
make_repo "$consumer"
manifest "$consumer" scripts/shipped.test.sh scripts/hooks/shipped-hook.test.sh
out=$("$consumer/scripts/test")
check "a consumer runs only its own tests" test "$(ran "$consumer")" = "own.test.sh "
check "a consumer reports the skipped self-tests and the opt-in" \
  grep -q "skipped 2 shipped Nogging self-test(s); NOGG_SELFTEST=1 scripts/test runs them" <<<"$out"
check "a skipped self-test prints no === header" bash -c '! grep -q "=== scripts/shipped" <<<"$1"' _ "$out"

rm -f "$consumer/ran.log"
NOGG_SELFTEST=1 "$consumer/scripts/test" >/dev/null
check "NOGG_SELFTEST=1 also runs the shipped self-tests" \
  test "$(ran "$consumer")" = "hooks/shipped-hook.test.sh own.test.sh shipped.test.sh "

# A failing project test still fails the run.
printf '#!/usr/bin/env bash\nexit 1\n' > "$consumer/scripts/broken.test.sh"
rc=0; "$consumer/scripts/test" >/dev/null 2>&1 || rc=$?
check "a failing project test still fails the consumer run" test "$rc" -eq 1
rm "$consumer/scripts/broken.test.sh"

# Only shipped tests present: nothing to run is not an error.
rm "$consumer/scripts/own.test.sh" "$consumer/ran.log"
rc=0; out=$("$consumer/scripts/test" 2>&1) || rc=$?
check "a consumer with no project tests exits 0" test "$rc" -eq 0
check "a consumer with no project tests says so" grep -q "no project \*.test.sh" <<<"$out"
check "a consumer with no project tests runs no self-test" test ! -e "$consumer/ran.log"

# --- scripts/test --only and --timings ------------------------------------------
only="$work/only"
make_repo "$only"
printf 'import sys\nopen("ran.log", "a").write("own_test.py\\n")\nsys.exit(0)\n' >"$only/scripts/own_test.py"
printf '#!/usr/bin/env bash\nexit 5\n' >"$only/scripts/broken.test.sh"
in_only() { (cd "$only" && "$@"); }

rc=0; out=$(in_only scripts/test --only ./scripts/own.test.sh 2>&1) || rc=$?
check "--only runs just that test" test "$(ran "$only")" = "own.test.sh "
check "--only exits 0 on a pass" test "$rc" -eq 0
rm -f "$only/ran.log"
rc=0; in_only scripts/test --only scripts/own_test.py >/dev/null 2>&1 || rc=$?
check "--only runs a *_test.py with python3" test "$(ran "$only")" = "own_test.py "
rm -f "$only/ran.log"
rc=0; out=$(in_only scripts/test --only scripts/broken.test.sh --timings "$work/fail.tsv" 2>&1) || rc=$?
check "--only keeps a failure" test "$rc" -eq 1
check "--timings marks a failed suite" grep -Eq $'\tscripts/broken\\.test\\.sh\tfail$' "$work/fail.tsv"
rc=0; out=$(in_only scripts/test --only README.md scripts/absent.test.sh ../outside.test.sh 2>&1) || rc=$?
check "--only exits 0 with nothing runnable" test "$rc" -eq 0
check "--only reports a path of another kind" grep -q "not runnable: README.md" <<<"$out"
check "--only reports a missing test" grep -q "not runnable: scripts/absent.test.sh" <<<"$out"
check "--only reports a path outside the repository" grep -q "not runnable: ../outside.test.sh" <<<"$out"
check "and says nothing ran" grep -q "nothing runnable among the 3" <<<"$out"
rc=0; out=$(in_only scripts/test --only README.md scripts/own.test.sh 2>&1) || rc=$?
check "--only runs what it can beside a reported path" test "$(ran "$only")" = "own.test.sh "
rm -f "$only/ran.log"
printf '#!/usr/bin/env bash\necho dash >>ran.log\n' >"$only/-rf.test.sh"
in_only scripts/test --only ./-rf.test.sh >/dev/null 2>&1
check "--only runs a file named like an option" test "$(ran "$only")" = "dash "
rm -f "$only/ran.log" "$only/-rf.test.sh"
(cd "$only/scripts" && ./test --only own.test.sh >/dev/null 2>&1)
check "--only resolves a path from the calling directory" test "$(ran "$only")" = "own.test.sh "
rm -f "$only/ran.log"
# A Console test file runs alone through scripts/console.test.sh, the runner once per run;
# a helper, or the runner itself, runs the whole suite (no arguments).
mkdir -p "$only/console/test/helpers"
printf '#!/usr/bin/env bash\necho "console[$*]" >>ran.log\n' >"$only/scripts/console.test.sh"
touch "$only/console/test/a.test.js" "$only/console/test/b.test.js" "$only/console/test/helpers/h.js" "$only/web.test.js"
rc=0; out=$(in_only scripts/test --only console/test/a.test.js ./console/test/b.test.js console/test/a.test.js 2>&1) || rc=$?
check "--only sends just the named console files to their runner, each once" \
  test "$(ran "$only")" = "console[console/test/a.test.js console/test/b.test.js] "
check "--only exits 0 on a console pass" test "$rc" -eq 0
rm -f "$only/ran.log"
rc=0; out=$(in_only scripts/test --only console/test/a.test.js console/test/helpers/h.js 2>&1) || rc=$?
check "--only with a console helper runs the whole suite" test "$(ran "$only")" = "console[] "
rm -f "$only/ran.log"
rc=0; out=$(in_only scripts/test --only scripts/console.test.sh console/test/a.test.js 2>&1) || rc=$?
check "--only with the console runner runs the whole suite" test "$(ran "$only")" = "console[] "
rm -f "$only/ran.log"
rc=0; out=$(in_only scripts/test --only web.test.js console/test/absent.test.js 2>&1) || rc=$?
check "--only reports a .test.js outside console/test" grep -q "not runnable: web.test.js" <<<"$out"
check "--only reports a missing console test" grep -q "not runnable: console/test/absent.test.js" <<<"$out"
rm "$only/scripts/console.test.sh"
rc=0; out=$(in_only scripts/test --only console/test/a.test.js 2>&1) || rc=$?
check "--only without the console runner reports the file" grep -q "not runnable: console/test/a.test.js" <<<"$out"
rm -f "$only/ran.log"

# The real Console runner under a stub `node` that logs the files it was given.
cp "$root/scripts/console.test.sh" "$only/scripts/console.test.sh"
mkdir -p "$work/bin" "$work/nonode"
cat >"$work/bin/node" <<'STUB'
#!/usr/bin/env bash
if [[ $1 == -p ]]; then echo 22; exit 0; fi
shift
for f in "$@"; do echo "${f##*/}" >>ran.log; done
for f in "$@"; do [[ $f == *zfail.test.js ]] && exit 1; done
exit 0
STUB
chmod +x "$work/bin/node"
touch "$only/console/test/zfail.test.js"
in_node() { (cd "$only" && PATH="$work/bin:$PATH" "$@"); }
rc=0; out=$(in_node scripts/test --only console/test/a.test.js 2>&1) || rc=$?
check "the console runner runs only the named file" test "$(ran "$only")" = "a.test.js "
check "and passes" test "$rc" -eq 0
rm -f "$only/ran.log"
rc=0; out=$(in_node scripts/test --only console/test/helpers/h.js 2>&1) || rc=$?
check "a console helper runs every file once" test "$(ran "$only")" = "a.test.js b.test.js zfail.test.js "
rm -f "$only/ran.log"
rc=0; out=$(in_node scripts/test --only console/test/zfail.test.js --timings "$work/console.tsv" 2>&1) || rc=$?
check "a failing named console file fails the run" test "$rc" -eq 1
check "and its timing names the console runner" grep -Eq $'\tscripts/console\\.test\\.sh\tfail$' "$work/console.tsv"
rm -f "$only/ran.log"
# No node on PATH: only dirname, which the runner needs.
ln -s "$(command -v dirname)" "$work/nonode/dirname"
rc=0; out=$(cd "$only" && PATH="$work/nonode" "$BASH" scripts/console.test.sh console/test/a.test.js 2>&1) || rc=$?
check "without node the console runner prints its skip line" grep -q "console tests skipped (node not installed)" <<<"$out"
check "and exits 0" test "$rc" -eq 0
rm -rf "$only/console" "$only/web.test.js" "$only/ran.log" "$only/scripts/console.test.sh"

rc=0; out=$(in_only scripts/test --only 2>&1) || rc=$?
check "--only with no path is a usage error" test "$rc" -eq 2
rc=0; out=$(in_only scripts/test --nonsense 2>&1) || rc=$?
check "an unknown option is a usage error" test "$rc" -eq 2

# An option survives test-env.sh, which clears every NOGG_* variable.
rc=0; in_only scripts/test --only scripts/own.test.sh --timings "$work/t.tsv" >/dev/null 2>&1 || rc=$?
check "--timings writes one line per test" test "$(wc -l <"$work/t.tsv" | tr -d ' ')" -eq 1
check "--timings writes <seconds><TAB><name><TAB><outcome>" grep -Eq '^[0-9]+\.[0-9]{3}'$'\t''scripts/own\.test\.sh'$'\t''pass$' "$work/t.tsv"
rm -f "$only/ran.log" "$only/scripts/broken.test.sh" "$only/scripts/own_test.py"
in_only scripts/test --timings "$work/all.tsv" >/dev/null 2>&1
check "--timings covers a whole run" test "$(wc -l <"$work/all.tsv" | tr -d ' ')" -eq 3
rm -f "$only/ran.log"
rc=0; out=$(in_only scripts/test --only scripts/own.test.sh --timings "$work/no/such/dir/t.tsv" 2>&1) || rc=$?
check "an unwritable timings file does not fail the run" test "$rc" -eq 0
check "and says so" grep -q "running without timings" <<<"$out"

# Self-test exclusion still applies to what --only selects.
manifest "$only" scripts/shipped.test.sh
rm -f "$only/ran.log"
rc=0; out=$(in_only scripts/test --only scripts/shipped.test.sh 2>&1) || rc=$?
check "--only never runs a shipped self-test" test ! -e "$only/ran.log"
check "and that is no failure" test "$rc" -eq 0
in_only env NOGG_SELFTEST=1 scripts/test --only scripts/shipped.test.sh >/dev/null 2>&1
check "NOGG_SELFTEST=1 still opts in" test "$(ran "$only")" = "shipped.test.sh "

# --- parallel runs: --jobs / NOGG_TEST_JOBS ---------------------------------------
par="$work/parallel"
mkdir -p "$par/scripts/lib"
cp "$root/scripts/test" "$par/scripts/test"
cp "$root/scripts/lib/test-env.sh" "$par/scripts/lib/test-env.sh"
git -C "$par" init -q
# a and b each print a line, wait (bounded) until the other has started, then
# print a second line: they pass only side by side, and unbuffered output would
# interleave. c fails; z asks to run alone and checks nothing else still runs.
pair() { # <self> <other>
  cat >"$par/scripts/$1.test.sh" <<EOF
#!/usr/bin/env bash
cd "\$(dirname "\$0")/.."
echo "$1 first"
: >"started.$1"; echo "$1" >>ran.log
for _ in \$(seq 1 "\${PAIR_TRIES:-200}"); do [[ -e started.$2 ]] && break; sleep 0.05; done
[[ -e started.$2 ]] || { echo "$1 never saw $2"; exit 1; }
echo "$1 second"
EOF
}
pair a b
pair b a
printf '#!/usr/bin/env bash\necho c out\nexit 3\n' >"$par/scripts/c.test.sh"
cat >"$par/scripts/z.test.sh" <<'EOF'
#!/usr/bin/env bash
# nogg-test: serial
cd "$(dirname "$0")/.."
echo z >>ran.log
EOF
in_par() { (cd "$par" && rm -f ran.log started.*; "$@"); }

rc=0; out=$(in_par scripts/test --jobs 3 --timings "$work/par.tsv" 2>&1) || rc=$?
check "--jobs runs tests side by side" grep -q "^PASS - scripts/a.test.sh" <<<"$out"
check "and both of a pair pass" grep -q "^PASS - scripts/b.test.sh" <<<"$out"
check "a parallel failure still fails the run" test "$rc" -eq 1
check "with the failing test named" grep -q "^FAIL - scripts/c.test.sh" <<<"$out"
check "and its output kept" grep -q "^c out$" <<<"$out"
check "and the same summary" grep -q "^Nogging: script tests failed" <<<"$out"
check "each test's output is printed whole" python3 - "$out" <<'PY2'
import sys
lines = sys.argv[1].splitlines()
for name in "ab":
    start = lines.index(f"=== scripts/{name}.test.sh")
    assert lines[start + 1:start + 4] == [f"{name} first", f"{name} second", f"PASS - scripts/{name}.test.sh"], lines
PY2
check "a serial test runs after the parallel batch" test "$(tail -n 1 "$par/ran.log")" = z
check "--timings writes every test once, in name order" \
  test "$(cut -f2 "$work/par.tsv" | tr '\n' ' ')" = "scripts/a.test.sh scripts/b.test.sh scripts/c.test.sh scripts/z.test.sh "
rm "$par/scripts/c.test.sh"
rc=0; out=$(in_par env NOGG_TEST_JOBS=2 scripts/test 2>&1) || rc=$?
check "NOGG_TEST_JOBS sets the width" test "$rc" -eq 0
check "and a green parallel run says so" grep -q "^Nogging: all script tests passed" <<<"$out"
rc=0; out=$(in_par env NOGG_TEST_JOBS=1 PAIR_TRIES=1 scripts/test 2>&1) || rc=$?
check "NOGG_TEST_JOBS=1 runs one test at a time" grep -q "a never saw b" <<<"$out"
check "so a test that needs a partner fails there" test "$rc" -eq 1
rc=0; out=$(in_par scripts/test --jobs 0 2>&1) || rc=$?
check "--jobs 0 is a usage error" test "$rc" -eq 2
rc=0; out=$(in_par env NOGG_TEST_JOBS=many scripts/test 2>&1) || rc=$?
check "a non-numeric NOGG_TEST_JOBS is a usage error" test "$rc" -eq 2

if [[ $fail -ne 0 ]]; then
  echo "selftest scope checks failed" >&2
  exit 1
fi
echo "all selftest scope checks passed"
