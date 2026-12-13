#!/usr/bin/env bash
# TASK-ORF-003: the slow startup checks (recover, doctor, worktree implement) name their active
# phase on stderr before it blocks (GitHub #400). Medium test: a fixture repository whose `bd`
# stub waits on a barrier file, so the early flush is proven by ordering, never by sleeping.
# No network, no real agent, no real tracker.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-fixture-config.sh"

source_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
scratch=$(mktemp -d)
trap 'pkill -P $$ 2>/dev/null || true; rm -rf "$scratch"' EXIT
repo="$scratch/repo"; remote="$scratch/origin.git"; bin="$scratch/bin"; gate="$scratch/gate"
mkdir -p "$repo/.nogging/locks" "$repo/.nogging/state" "$repo/openspec/changes/demo" "$repo/scripts" "$repo/lib" "$bin" "$gate"
copy_host_config "$source_root/.nogging/config.json" "$repo/.nogging/config.json"
cp "$source_root/scripts/session-launch" "$source_root/scripts/session-log-writer" "$source_root/scripts/openspec-sandbox" "$repo/scripts/"
cp "$source_root/scripts/nogg" "$repo/nogg"; cp "$source_root"/scripts/lib/*.py "$repo/lib/"; chmod +x "$repo/nogg"
printf '%s\n' '# Tasks' '' '- [ ] TASK-DEMO-001 Implement demo' >"$repo/openspec/changes/demo/tasks.md"
printf '%s\n' '.nogging/locks/' '.nogging/state/' >"$repo/.gitignore"
git -C "$repo" init -q; git -C "$repo" config user.email agent@nogging.bot; git -C "$repo" config user.name 'Progress Test'
git -C "$repo" add -A; git -C "$repo" commit -q -m 'chore: seed [SPEC-seed]'; git -C "$repo" branch -M develop
git init -q --bare "$remote"; git -C "$repo" remote add origin "$remote"; git -C "$repo" push -q -u origin develop

# `bd`: records that it was reached, then waits (bounded) until the barrier file `release` exists.
cat >"$bin/bd" <<STUB
#!/usr/bin/env bash
touch "$gate/reached"
for _ in \$(seq 300); do [[ -e "$gate/release" ]] && break; sleep 0.1; done
if [[ -e "$gate/fail" ]]; then echo 'tracker unavailable' >&2; exit 7; fi
if [[ "\${1:-}" == list ]]; then printf '%s\n' '[{"id":"SPEC-e2e","status":"in_progress","labels":["openspec:change:demo","openspec:task:TASK-DEMO-001"]}]'; exit 0; fi
if [[ "\${1:-}" == show ]]; then printf '%s\n' '[{"id":"SPEC-e2e","status":"in_progress","labels":["openspec:change:demo","openspec:task:TASK-DEMO-001"]}]'; exit 0; fi
exit 0
STUB
chmod +x "$bin/bd"
python3 - "$repo/.nogging/config.json" "$bin/bd" <<'PY'
import json, sys
c = json.load(open(sys.argv[1])); c["beads_command"] = sys.argv[2]
open(sys.argv[1], "w").write(json.dumps(c, indent=2) + "\n")
PY

fail=0
ok()   { echo "ok   - $1"; }
bad()  { echo "FAIL - $1"; fail=1; }
nogg() { (cd "$repo" && env -u NOGG_QUIET -u NOGG_PROGRESS NOGGING_ROOT="$repo" PATH="$bin:$PATH" "$@"); }
reset() { rm -f "$gate/reached" "$gate/release" "$gate/fail"; }
wait_for() { local file=$1 text=$2; for _ in $(seq 300); do grep -q "$text" "$file" 2>/dev/null && return 0; sleep 0.1; done; return 1; }
wait_for_tracker_phase() { # <stderr file> <phase text>
  for _ in $(seq 300); do
    if grep -q "$2" "$1" 2>/dev/null && [[ -e "$gate/reached" ]]; then
      [[ ! -e "$gate/release" ]]
      return
    fi
    sleep 0.1
  done
  return 1
}

# 1. recover: the waiting phase is on stderr, flushed, while the tracker has not answered yet.
reset
nogg env NOGG_PROGRESS=1 ./nogg recover >"$scratch/r.out" 2>"$scratch/r.err" &
pid=$!
if wait_for_tracker_phase "$scratch/r.err" "reading Beads from the tracker" && kill -0 "$pid" 2>/dev/null; then
  ok "recover names the Beads phase before the tracker responds"
else bad "recover names the Beads phase before the tracker responds"; fi
grep -q "^recover: starting: inspecting locks" "$scratch/r.err" && ok "the first status line comes before any slow call" || bad "the first status line comes before any slow call"
touch "$gate/release"; wait "$pid" || true
grep -q "^recover:" "$scratch/r.out" && ok "stdout still carries the recover report" || bad "stdout still carries the recover report"
grep -q "reading Beads\|starting:" "$scratch/r.out" && bad "progress never reaches stdout" || ok "progress never reaches stdout"

# 2. a quiet run: no terminal and no opt-in, or an explicit quiet flag, prints nothing on stderr and the same stdout.
reset; touch "$gate/release"
nogg ./nogg recover >"$scratch/q.out" 2>"$scratch/q.err" || true
[[ ! -s "$scratch/q.err" ]] && ok "a piped run is quiet" || bad "a piped run is quiet"
nogg env NOGG_PROGRESS=1 NOGG_QUIET=1 ./nogg recover >"$scratch/q2.out" 2>"$scratch/q2.err" || true
[[ ! -s "$scratch/q2.err" ]] && ok "NOGG_QUIET=1 keeps a forced run quiet" || bad "NOGG_QUIET=1 keeps a forced run quiet"
nogg env NOGG_PROGRESS=1 ./nogg recover >"$scratch/p.out" 2>/dev/null || true
cmp -s "$scratch/q.out" "$scratch/p.out" && cmp -s "$scratch/q.out" "$scratch/q2.out" && ok "stdout is identical with and without progress" || bad "stdout is identical with and without progress"

# 3. failure codes and stdout survive a failing tracker.
reset; touch "$gate/release" "$gate/fail"
nogg ./nogg recover >"$scratch/f0.out" 2>"$scratch/f0.err" && code0=0 || code0=$?
nogg env NOGG_PROGRESS=1 ./nogg recover >"$scratch/f1.out" 2>"$scratch/f1.err" && code1=0 || code1=$?
[[ "$code0" == "$code1" && "$code0" != 0 ]] && ok "the failure exit code is unchanged ($code1)" || bad "the failure exit code is unchanged ($code0 vs $code1)"
cmp -s "$scratch/f0.out" "$scratch/f1.out" && ok "stdout is unchanged on failure" || bad "stdout is unchanged on failure"
# A tracker that fails at once never outlasts the delay, so only the first status shows; the error stays on stderr.
grep -q "^recover: starting:" "$scratch/f1.err" && ! grep -q "reading Beads" "$scratch/f1.err" && ok "a fast failure shows the first status and no phase line" || bad "a fast failure shows the first status and no phase line"
grep -q "tracker unavailable" "$scratch/f1.err" && ok "the tracker's own error is kept" || bad "the tracker's own error is kept"

# 4. doctor names its Beads phase before the tracker answers.
reset
nogg env NOGG_PROGRESS=1 ./nogg doctor >"$scratch/d.out" 2>"$scratch/d.err" &
pid=$!
if wait_for_tracker_phase "$scratch/d.err" "^doctor: starting: reading Beads and checking the OpenSpec mapping"; then
  ok "doctor names its first slow phase before the tracker responds"
else bad "doctor names its first slow phase before the tracker responds"; fi
touch "$gate/release"; wait "$pid" || true
grep -q "starting:" "$scratch/d.out" && bad "doctor progress never reaches stdout" || ok "doctor progress never reaches stdout"

# 5. worktree implement names the claim check, then the fetch; the allocation itself is unchanged.
reset
nogg env NOGG_PROGRESS=1 ./nogg worktree implement SPEC-e2e chore/progress-demo --path "$scratch/impl" >"$scratch/w.out" 2>"$scratch/w.err" &
pid=$!
if wait_for_tracker_phase "$scratch/w.err" "^worktree implement: starting: checking the Bead claim and owner"; then
  ok "worktree implement names the claim check before the tracker responds"
else bad "worktree implement names the claim check before the tracker responds"; fi
touch "$gate/release"; wait "$pid" && wcode=0 || wcode=$?
if [[ "$wcode" == 0 && -d "$scratch/impl/.git" || -f "$scratch/impl/.git" ]]; then ok "the worktree is still allocated"; else bad "the worktree is still allocated (exit $wcode: $(cat "$scratch/w.err" "$scratch/w.out" | tail -3))"; fi
grep -q "^implementation worktree allocated" "$scratch/w.out" && ok "stdout keeps the allocation report" || bad "stdout keeps the allocation report"
exit "$fail"
