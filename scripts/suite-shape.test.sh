#!/usr/bin/env bash
# Suite shape (test-slimming TASK-TSL-012): protects the keep-the-suite-small rules of
# docs/testing-policy.md. Static and offline; it reads the test files and runs nothing.
#   - a *.test.sh must not invoke another *.test.sh (a rerun);
#   - only cli.test.sh may run `npm pack` without --dry-run (the one packed install path).
# The scan is a function of a directory, so the three scenarios run on small fixtures.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

# Exemptions: "<file>:<kind>  reason". Keep this list short; each entry needs a reason.
#   rerun: the file may invoke another test file.
#   pack:  the file may run `npm pack` without --dry-run.
allow=(
  "direct-planning-isolation.test.sh:rerun  the one boundary-only run of nogg.test.sh under a poisoned session context (test-isolation, Decision 6)"
  "cli.test.sh:pack  the one packed install path (Decision 4)"
)

allowed() { # allowed <file> <kind>
  local e
  for e in "${allow[@]}"; do [[ ${e%%[[:space:]]*} == "$1:$2" ]] && return 0; done
  return 1
}

# An invocation names a test file after bash/sh/source/exec, or starts the command with its path.
# Comment lines and bare mentions (a fixture name, a message) are not invocations.
q='["'"'"']?'
run_re="(^|[[:space:];&|(])(bash|sh|source|exec)[[:space:]]+(-[A-Za-z-]+[[:space:]]+)*${q}[^[:space:]\"']*[A-Za-z0-9_-]\\.test\\.sh"
start_re="(^|[;&|(])[[:space:]]*${q}[^[:space:]\"'/]*/[^[:space:]\"']*\\.test\\.sh[\"']?([[:space:]]+[^,[:space:]]|\$)"

# scan <dir>: print one line per violation, naming the invoking file.
scan() {
  local f name line
  while IFS= read -r f; do
    name=${f#"$1"/}
    allowed "$name" rerun || { grep -v '^[[:space:]]*#' "$f" | grep -E -q -e "$run_re" -e "$start_re" \
      && echo "$name: runs another *.test.sh (a rerun; prove the rule once at its helper)"; } || true
    allowed "$name" pack || { grep -v '^[[:space:]]*#' "$f" | grep -E 'npm[[:space:]]+pack' | grep -q -v -e '--dry-run' \
      && echo "$name: runs npm pack without --dry-run (the one packed install path is cli.test.sh)"; } || true
  done < <(find "$1" -name '*.test.sh' -type f | sort)
}

fails=0
check() { # check <name> <command...>
  local n=$1; shift
  if "$@"; then echo "ok   - $n"; else echo "FAIL - $n"; fails=$((fails + 1)); fi
}
yes_hit() { [[ $1 == *"$2"* ]]; }

# --- the repository itself --------------------------------------------------------
out=$(scan "$root/scripts")
if [[ -n $out ]]; then echo "$out"; fi
check "no test file reruns another or packs outside cli.test.sh" test -z "$out"

# Every allow-list entry names an existing file and gives a reason.
for e in "${allow[@]}"; do
  key=${e%%[[:space:]]*}; reason=${e#"$key"}
  check "allow-list entry $key exists" test -f "$root/scripts/${key%%:*}"
  check "allow-list entry $key has a reason" test -n "${reason//[[:space:]]/}"
done

# --- scenarios on fixtures --------------------------------------------------------
# The fixture lines are built from pieces so that this file never matches its own patterns.
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
sh_=bash; ts=.test.sh; np="npm"; pk="pack"

mkdir "$work/rerun"
printf '#!/usr/bin/env bash\n%s "$root/scripts/agents-boundary%s"\n' "$sh_" "$ts" >"$work/rerun/a$ts"
out=$(scan "$work/rerun")
check "a test file that invokes another test file fails" yes_hit "$out" "a$ts: runs another"

mkdir "$work/start"
printf '#!/usr/bin/env bash\n"$root/scripts/other%s" --quick\n' "$ts" >"$work/start/b$ts"
out=$(scan "$work/start")
check "a test file that runs another by path fails" yes_hit "$out" "b$ts: runs another"

mkdir "$work/pack"
printf '#!/usr/bin/env bash\n%s %s --pack-destination "$d"\n' "$np" "$pk" >"$work/pack/c$ts"
out=$(scan "$work/pack")
check "a second packed install fails and names the file" yes_hit "$out" "c$ts: runs $np $pk"

mkdir "$work/dry"
printf '#!/usr/bin/env bash\n# %s %s once\n%s %s --dry-run --json\necho "see other%s"\nbash -c "x"\n' \
  "$np" "$pk" "$np" "$pk" "$ts" >"$work/dry/d$ts"
out=$(scan "$work/dry")
check "a dry-run pack, a comment and a bare name pass" test -z "$out"

((fails == 0))
