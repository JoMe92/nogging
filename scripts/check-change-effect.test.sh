#!/usr/bin/env bash
# scripts/check-change-effect on temporary repositories: an unmeasured instruction change, a stated
# reason, a stale result, a matching record, every refused record, a rebase that moved only other
# files, and the hook in scripts/check-test-integrity (design Decision 12).
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

fail=0
check() { # <description> <test-expr...>
  local desc="$1"; shift
  if "$@"; then echo "ok   - $desc"; else echo "FAIL - $desc"; fail=1; fi
}
git_() { git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false "$@"; }

SKILL=templates/skills/nogging-debugging/SKILL.md
RECORD=bench/effect/changes/rec

repo="$work/repo"
git init -q -b main "$repo"
cd "$repo"
mkdir -p scripts/lib "$(dirname "$SKILL")" bench/effect docs
cp "$root/scripts/check-change-effect" "$root/scripts/check-test-integrity" scripts/
cp "$root"/scripts/lib/testing_diff.py "$root"/scripts/lib/token_usage_*.py scripts/lib/
rm -f scripts/lib/token_usage_*_test.py
printf '%s\n' '# comment' 'AGENTS.md' 'templates/skills/' '.claude/commands/' > bench/effect/watched-paths.txt
printf 'skill v1\n' > "$SKILL"
printf 'agents v1\n' > AGENTS.md
printf 'other v1\n' > docs/other.md
git_ add -A
git_ commit -q -m "base"
git_ branch base

reset() { git_ checkout -q -f -B work base; }
run() { scripts/check-change-effect "$@" 2>&1; }
edit_skill() { printf 'skill %s\n' "$1" > "$SKILL"; git_ commit -q -am "feat: skill $1" "${@:2}"; }

# write_record <after-commit> [kind] [stub] [extra record.yaml line] [hash override]
write_record() {
  local after="$1" kind="${2:-effect}" stub="${3:-false}" extra="${4:-}" hash="${5:-}"
  mkdir -p "$RECORD"
  {
    printf 'schema: 1\nkind: %s\nbefore:\n  ref: v1\n  commit: %s\nafter:\n  ref: v2\n  commit: %s\n' \
      "$kind" "$(git rev-parse base)" "$after"
    [[ -z "$extra" ]] || printf '%s\n' "$extra"
    printf 'repetitions: 2\n'
  } > "$RECORD/record.yaml"
  [[ -n "$hash" ]] || hash=$(git hash-object "$RECORD/record.yaml")
  cat > "$RECORD/verdict.json" <<JSON
{"schema": 1, "record": "rec", "record_hash": "$hash", "kind": "$kind",
 "before_commit": "$(git rev-parse base)", "after_commit": "$after",
 "verdict": "worse", "summary": "Worse on these 2 tasks.", "stub": $stub, "calibrated": false}
JSON
}
commit_record() { git_ add -A; git_ commit -q -m "bench: record" -m "Change-Effect: ${1:-rec}"; }

# An unmeasured skill change fails.
reset; edit_skill 2
out=$(run base) && code=0 || code=$?
check "an unmeasured change exits 1" test "$code" -eq 1
check "the file is named" grep -q "$SKILL" <<<"$out"
check "both trailer forms are named" grep -q 'Change-Effect: <record>' <<<"$out"
check "the reason form is named" grep -q 'Change-Effect: not measured: <reason>' <<<"$out"
check "a comment line in the list is not a path" bash -c '! grep -q "# comment" <<<"$1"' _ "$out"

# A stated reason passes and prints the reason.
git_ commit -q --allow-empty -m "docs: why" -m "Change-Effect: not measured: typo fix"
out=$(run base) && code=0 || code=$?
check "a stated reason passes" test "$code" -eq 0
check "the reason is printed" grep -q 'typo fix' <<<"$out"

# An empty reason fails, with or without trailing spaces.
for value in "not measured:" "not measured:   "; do
  reset; edit_skill 2 -m "Change-Effect: $value"
  out=$(run base) && code=0 || code=$?
  check "an empty reason fails ('$value')" test "$code" -eq 1
  check "the empty reason is named" grep -qi 'reason' <<<"$out"
done

# A range with no watched path passes without a trailer.
reset
printf 'other v2\n' > docs/other.md
git_ commit -q -am "docs: other"
out=$(run base) && code=0 || code=$?
check "a range with no watched path passes" test "$code" -eq 0

# A matching record passes and prints its verdict; the verdict value does not fail the check.
reset; edit_skill 2
after=$(git rev-parse HEAD)
write_record "$after"; commit_record
out=$(run base) && code=0 || code=$?
check "a matching record passes" test "$code" -eq 0
check "the verdict is printed" grep -q 'worse' <<<"$out"
check "the summary is printed" grep -q 'Worse on these 2 tasks' <<<"$out"
git_ branch -f measured

# A stale result fails, naming the file.
edit_skill 3
out=$(run base) && code=0 || code=$?
check "a stale result exits 1" test "$code" -eq 1
check "the stale file is named" grep -q "$SKILL" <<<"$out"

# A rebase that moved only other files keeps the result valid.
git_ checkout -q -f -B moved base
printf 'other v3\n' > docs/other.md
git_ commit -q -am "docs: moved on"
git_ branch -f moved_base
git_ cherry-pick -x measured~1 measured >/dev/null 2>&1 || git_ cherry-pick --continue >/dev/null 2>&1 || true
check "the picked branch holds both commits" test "$(git rev-list --count moved_base..HEAD)" -eq 2
out=$(run moved_base) && code=0 || code=$?
check "a rebase over other files keeps the result valid" test "$code" -eq 0
check "the verdict is still printed after the rebase" grep -q 'worse' <<<"$out"

# A watched file the range changes that the measured commit did not change fails.
reset; edit_skill 2
after=$(git rev-parse HEAD)
printf 'agents v2\n' > AGENTS.md; git_ commit -q -am "docs: agents"
write_record "$after"; commit_record
out=$(run base) && code=0 || code=$?
check "a later watched file the record does not cover fails" test "$code" -eq 1
check "that file is named" grep -q 'AGENTS.md' <<<"$out"

# Every refusal of a named record.
refused() { # <description> <expected text> <record writer args...>
  local desc="$1" text="$2"; shift 2
  reset; edit_skill 2
  local after; after=$(git rev-parse HEAD)
  write_record "$after" "$@"
  commit_record
  local o c=0
  o=$(run base) || c=$?
  check "$desc exits 1" test "$c" -eq 1
  check "$desc is explained" grep -qi "$text" <<<"$o"
}
refused "a stub verdict" 'stub' effect true
refused "an a-a record" 'effect' a-a false
refused "a sensitivity record" 'effect' sensitivity false
refused "a record whose hash is not the committed record.yaml" 'record_hash' effect false '' 0000000000000000000000000000000000000000
refused "an after arm with a patch" 'patch' effect false '  patch: damaged.patch'
reset; edit_skill 2
after=$(git rev-parse HEAD)
write_record "$after"
python3 - "$RECORD/record.yaml" <<'PY'
import sys
p = sys.argv[1]
s = open(p).read().replace("after:\n", "after:\n  without_skills:\n    - nogging-debugging\n")
open(p, "w").write(s)
PY
hash=$(git hash-object "$RECORD/record.yaml")
sed -i "s/\"record_hash\": \"[0-9a-f]*\"/\"record_hash\": \"$hash\"/" "$RECORD/verdict.json"
commit_record
out=$(run base) && code=0 || code=$?
check "an after arm without skills exits 1" test "$code" -eq 1
check "an after arm without skills is explained" grep -q 'without_skills' <<<"$out"

# A patch or without_skills on the before arm is allowed (only the after arm decides what is measured).
reset; edit_skill 2
after=$(git rev-parse HEAD)
write_record "$after"
python3 - "$RECORD/record.yaml" <<'PY'
import sys
p = sys.argv[1]
s = open(p).read().replace("before:\n", "before:\n  without_skills:\n    - nogging-debugging\n")
open(p, "w").write(s)
PY
hash=$(git hash-object "$RECORD/record.yaml")
sed -i "s/\"record_hash\": \"[0-9a-f]*\"/\"record_hash\": \"$hash\"/" "$RECORD/verdict.json"
commit_record
out=$(run base) && code=0 || code=$?
check "skills removed from the before arm only still count as a measurement" test "$code" -eq 0

# A trailer naming a record with no verdict file, or a path, fails.
reset; edit_skill 2 -m "Change-Effect: missing"
out=$(run base) && code=0 || code=$?
check "a missing verdict file fails" test "$code" -eq 1
check "the missing record is named" grep -q 'bench/effect/changes/missing/verdict.json' <<<"$out"
reset; edit_skill 2 -m "Change-Effect: ../../etc"
out=$(run base) && code=0 || code=$?
check "a path in the trailer fails" test "$code" -eq 1

# A valid record in one commit is enough even when another trailer is bad.
reset; edit_skill 2 -m "Change-Effect: missing"
after=$(git rev-parse HEAD)
write_record "$after"; commit_record
out=$(run base) && code=0 || code=$?
check "one valid trailer in the range passes" test "$code" -eq 0

# An unresolvable base exits 2.
out=$(run no-such-ref) && code=0 || code=$?
check "an unresolvable base exits 2" test "$code" -eq 2

# The hook: scripts/check-test-integrity calls the check with the same base.
reset; edit_skill 2
out=$(scripts/check-test-integrity base 2>&1) && code=0 || code=$?
check "report mode of the hook exits 0 on a failing check" test "$code" -eq 0
check "the hook prints the failure" grep -q "$SKILL" <<<"$out"
out=$(scripts/check-test-integrity base --enforce 2>&1) && code=0 || code=$?
check "--enforce fails through scripts/check-test-integrity" test "$code" -eq 1
git_ commit -q --allow-empty -m "docs: why" -m "Change-Effect: not measured: typo fix"
out=$(scripts/check-test-integrity base --enforce 2>&1) && code=0 || code=$?
check "--enforce passes with a stated reason" test "$code" -eq 0
reset
out=$(scripts/check-test-integrity base --enforce 2>&1) && code=0 || code=$?
check "an unchanged range passes through the hook" test "$code" -eq 0

# A consumer install: no check file beside check-test-integrity, output and status as before.
consumer="$work/consumer"
git init -q -b main "$consumer"
cd "$consumer"
mkdir -p scripts/lib "$(dirname "$SKILL")" bench/effect
cp "$root/scripts/check-test-integrity" scripts/
cp "$root"/scripts/lib/testing_diff.py "$root"/scripts/lib/token_usage_*.py scripts/lib/
rm -f scripts/lib/token_usage_*_test.py
printf 'templates/skills/\n' > bench/effect/watched-paths.txt
printf 'skill v1\n' > "$SKILL"
git_ add -A; git_ commit -q -m base; git_ branch base
printf 'skill v2\n' > "$SKILL"; git_ commit -q -am "feat: skill"
out=$(scripts/check-test-integrity base --enforce 2>&1) && code=0 || code=$?
check "a consumer copy exits 0 under --enforce" test "$code" -eq 0
check "a consumer copy prints nothing about the measurement" bash -c '! grep -qi "change-effect\|measure" <<<"$1"' _ "$out"

exit "$fail"
