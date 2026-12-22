#!/usr/bin/env bash
# TASK-AIV-003: golden snapshots of `doctor`, `validate`, `audit` and `recover`.
# A temporary repository with several changes (live, archived, never committed,
# a dirty tasks.md), a stub `bd`, a stub `pi`, stub session records and a `git`
# wrapper that counts processes. Standard output, standard error and the exit
# code of each command must equal the committed snapshots byte for byte; the
# read-once work (architecture-improvements-5 Decision 3) passes them unedited.
# It also proves the reads: the tracker is listed once and Pi's login read once
# per `doctor`, and `recover` starts as many `git` processes for 30 changes with
# mapped Beads as for 3. No network, no real agent.
#
# NOGG_GOLDEN_UPDATE=1 rewrites the snapshots (only before a read change).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
golden="$here/fixtures/doctor-golden"
source "$here/lib/test-fixture-config.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }

real_git=$(command -v git)
real_python=$(command -v python3)

# A PATH of only what the fixture provides, so the host's tools never show.
make_bin() {  # <bin> <log>
  local bin="$1" log="$2"
  mkdir -p "$bin"
  for tool in sh bash env dirname cat sed grep sort uname id ps; do
    local p; p=$(command -v "$tool" 2>/dev/null) || continue
    ln -sf "$p" "$bin/$tool"
  done
  ln -sf "$real_python" "$bin/python3"
  cat >"$bin/git" <<EOF
#!/bin/sh
printf 'git %s\n' "\$*" >>"$log"
exec "$real_git" "\$@"
EOF
  cat >"$bin/bd" <<EOF
#!/bin/sh
printf 'bd %s\n' "\$*" >>"$log"
case "\$1" in
  list) cat "\$BD_FIXTURE" ;;
  *) echo '[]' ;;
esac
EOF
  cat >"$bin/pi" <<EOF
#!/bin/sh
printf 'pi %s\n' "\$*" >>"$log"
case "\$1" in
  --version) echo 1.9.0 ;;
  auth) echo not_ready ;;
esac
EOF
  chmod +x "$bin/git" "$bin/bd" "$bin/pi"
}

# make_repo <dir> <number of extra live changes with mapped Beads> [dirty]
make_repo() {
  local r="$1" extra="$2" dirty="${3:-}"
  mkdir -p "$r"
  "$real_git" init -q -b develop "$r"
  "$real_git" -C "$r" config user.email golden@example.invalid
  "$real_git" -C "$r" config user.name golden
  "$real_git" -C "$r" config commit.gpgsign false
  copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
  cp "$repo_root/.nogging/model-selection.json" "$r/.nogging/model-selection.json"
  # Pi's providers in three tiers, as on the delivery host: three login reads at most.
  "$real_python" - "$r/.nogging/config.json" <<'PY'
import json, sys
config = json.load(open(sys.argv[1]))
order = {"complex": ["anthropic", "openai-codex", "zai"], "standard": ["openai-codex", "anthropic", "zai"],
         "routine": ["openai-codex", "anthropic", "zai"]}
config["tier_overrides"] = {tier: {"pi": {"providers": providers}} for tier, providers in order.items()}
open(sys.argv[1], "w").write(json.dumps(config, indent=2) + "\n")
PY
  "$real_python" - "$r" "$extra" <<'PY'
import json, pathlib, sys
root, extra = pathlib.Path(sys.argv[1]), int(sys.argv[2])
changes = root / "openspec/changes"
def change(path, rows):
    path.mkdir(parents=True, exist_ok=True)
    (path / "tasks.md").write_text("## Tasks\n\n" + "".join(f"- [{m}] {t} [standard] [~100 loc] {t} title\n"
                                                         for m, t in rows))
change(changes / "alpha", [(" ", "TASK-ALP-001"), ("x", "TASK-ALP-002")])
change(changes / "beta", [(" ", "TASK-BET-001")])
change(changes / "archive/2026-01-01-old", [("x", "TASK-OLD-001")])
for i in range(extra):
    change(changes / f"extra-{i:02d}", [(" ", f"TASK-EX{i:02d}-001")])
beads = [
    {"id": "SPEC-a1", "status": "open", "labels": ["openspec:change:alpha", "openspec:task:TASK-ALP-001"]},
    {"id": "SPEC-a2", "status": "closed", "labels": ["openspec:change:alpha", "openspec:task:TASK-ALP-002"]},
    {"id": "SPEC-b1", "status": "in_progress", "assignee": "lead", "updated_at": "2020-01-01T00:00:00+00:00",
     "labels": ["openspec:change:beta", "openspec:task:TASK-BET-001"]},
    {"id": "SPEC-o1", "status": "closed", "labels": ["openspec:change:old", "openspec:task:TASK-OLD-001"]},
    {"id": "SPEC-g1", "status": "open", "labels": ["openspec:change:gamma", "openspec:task:TASK-GAM-001"]},
    {"id": "SPEC-z1", "status": "open", "labels": ["openspec:change:alpha", "openspec:task:TASK-NONE-001"]},
]
beads += [{"id": f"SPEC-x{i:02d}", "status": "open",
           "labels": [f"openspec:change:extra-{i:02d}", f"openspec:task:TASK-EX{i:02d}-001"]} for i in range(extra)]
(root / ".nogging/state/sessions").mkdir(parents=True, exist_ok=True)
(root.parent / "bd.json").write_text(json.dumps(beads))
sessions = root / ".nogging/state/sessions"
for name, state, bead in (("sf-lead-old", "stopped", "SPEC-a2"), ("sf-lead-gone", "running", "SPEC-b1")):
    (sessions / f"{name}.json").write_text(json.dumps({
        "name": name, "bead_id": bead, "role": "lead", "agent": "pi", "state": state,
        "created_at": "2020-01-01T00:00:00+00:00", "updated_at": "2020-01-01T00:00:00+00:00"}, indent=2) + "\n")
PY
  "$real_git" -C "$r" add openspec .nogging/config.json .nogging/model-selection.json
  "$real_git" -C "$r" commit -q -m "fixture"
  # A never-committed change with a mapped Bead; with `dirty`, also a dirty
  # tasks.md (kept out of the snapshot: the order of two such changes is the
  # file system's directory order).
  mkdir -p "$r/openspec/changes/gamma"
  printf -- '- [ ] TASK-GAM-001 [standard] [~100 loc] gamma\n' >"$r/openspec/changes/gamma/tasks.md"
  if [[ -n "$dirty" ]]; then printf -- '\n' >>"$r/openspec/changes/alpha/tasks.md"; fi
}

# run_cmd <repo> <bin> <name> <args...>: writes <name>.out/.err/.code, normalized.
run_cmd() {
  local r="$1" bin="$2" name="$3"; shift 3
  local code=0
  ( cd "$r" && env -i HOME="$work/home" PATH="$bin" LANG=C.UTF-8 TZ=UTC NOGGING_ROOT="$r" \
      BD_FIXTURE="$(dirname "$r")/bd.json" "$real_python" "$here/nogg" "$@" ) \
      >"$work/$name.raw.out" 2>"$work/$name.raw.err" || code=$?
  for s in out err; do
    sed -e "s#$r#<ROOT>#g" -e "s#$work#<WORK>#g" -e "s#$here#<SCRIPTS>#g" \
        -e 's#[0-9]\{8\}T[0-9]\{6\}#<STAMP>#g' -e "s#$(hostname)#<HOST>#g" \
        -e 's#researched on [0-9-]*, [0-9][0-9]* days ago#researched on <DATE>, <N> days ago#g' -e 's#updated [0-9][0-9]*[smhd] ago#updated <AGE> ago#g' \
        "$work/$name.raw.$s" >"$work/$name.$s"
  done
  echo "$code" >"$work/$name.code"
}

mkdir -p "$work/home"
log="$work/calls.log"
make_bin "$work/bin" "$log"
make_repo "$work/g/repo" 0

for cmd in doctor validate audit recover; do
  : >"$log"
  run_cmd "$work/g/repo" "$work/bin" "$cmd" "$cmd"
  cp "$log" "$work/$cmd.calls"
done

if [[ "${NOGG_GOLDEN_UPDATE:-}" == 1 ]]; then
  mkdir -p "$golden"
  for cmd in doctor validate audit recover; do
    for s in out err code; do cp "$work/$cmd.$s" "$golden/$cmd.$s"; done
  done
  echo "snapshots rewritten in $golden"
fi
for cmd in doctor validate audit recover; do
  for s in out err code; do
    if cmp -s "$work/$cmd.$s" "$golden/$cmd.$s"; then ok "$cmd $s equals the snapshot"
    else bad "$cmd $s differs from the snapshot"; diff "$golden/$cmd.$s" "$work/$cmd.$s" | head -20 || true; fi
  done
done

# T3 is optional and its project configuration is advisory.
cat >"$work/bin/t3" <<'EOF'
#!/bin/sh
echo 't3 v0.1.17'
EOF
chmod +x "$work/bin/t3"
printf '%s\n' '{"scripts":[{"name":"build"}]}' >"$work/g/repo/t3.json"
run_cmd "$work/g/repo" "$work/bin" t3missing doctor
grep -q '^NOTE  t3.*0.1.17.*tested' "$work/t3missing.out" && ok 'doctor reports T3 version' || bad 'doctor misses T3 version'
grep -q '^NOTE  t3.json.*Nogging worktree setup.*update' "$work/t3missing.out" && ok 'doctor reports missing T3 setup' || bad 'doctor misses missing T3 setup'
printf '%s\n' '{broken' >"$work/g/repo/t3.json"
run_cmd "$work/g/repo" "$work/bin" t3invalid doctor
grep -q '^NOTE  t3.json.*\(invalid\|parse\).*update' "$work/t3invalid.out" && ok 'doctor reports invalid T3 JSON' || bad 'doctor misses invalid T3 JSON'
printf '%s\n' '{"scripts":[{"name":"Nogging worktree setup"}]}' >"$work/g/repo/t3.json"
run_cmd "$work/g/repo" "$work/bin" t3present doctor
grep -q '^NOTE  t3.json.*Nogging worktree setup.*present' "$work/t3present.out" && ok 'doctor reports T3 setup present' || bad 'doctor misses T3 setup present'
grep -q '^NOTE  t3.json.*Nogging worktree setup present in the file; T3 runs it only after "Import from t3.json" in the project settings$' "$work/t3present.out" && ok 'doctor states the T3 import step' || bad 'doctor misses the T3 import step'
printf '%s\n' '#!/bin/sh' 'echo t3 0.2.0' >"$work/bin/t3"
run_cmd "$work/g/repo" "$work/bin" t3other doctor
grep -q '^NOTE  t3.*0.2.0.*tested.*0.1.17' "$work/t3other.out" && ok 'doctor compares T3 version' || bad 'doctor misses T3 baseline comparison'

# One read per source and call: the tracker list once per command, Pi's login
# state once per provider per `doctor`.
for cmd in doctor validate audit recover; do
  n=$(grep -c '^bd list' "$work/$cmd.calls" || true)
  [[ "$n" == 1 ]] && ok "$cmd lists the tracker once" || bad "$cmd lists the tracker $n times"
done
for provider in anthropic openai-codex zai; do
  n=$(grep -c "^pi auth check --provider $provider " "$work/doctor.calls" || true)
  [[ "$n" == 1 ]] && ok "doctor reads Pi's login state for $provider once" || bad "doctor reads $provider $n times"
done

# `recover` with 3 and with 30 changes with mapped Beads starts the same number
# of `git` processes (the uncommitted-change check and the task map at
# `develop`), and still reports a dirty tasks.md and a never-committed change.
declare -A gits
for n in 3 30; do
  make_repo "$work/n$n/repo" "$n" dirty
  : >"$log"
  run_cmd "$work/n$n/repo" "$work/bin" "recover$n" recover
  gits[$n]=$(grep -c '^git ' "$log" || true)
  grep -q '^  alpha: tasks.md has uncommitted changes but has 3 mapped Bead(s)$' "$work/recover$n.out" \
    && ok "recover with $n changes reports the dirty tasks.md" || bad "recover with $n changes misses the dirty tasks.md"
  grep -q '^  gamma: tasks.md has uncommitted changes but has 1 mapped Bead(s)$' "$work/recover$n.out" \
    && ok "recover with $n changes reports the never-committed change" || bad "recover with $n changes misses gamma"
done
[[ "${gits[3]}" == "${gits[30]}" ]] && ok "recover starts ${gits[3]} git processes for 3 and for 30 changes" \
  || bad "recover starts ${gits[3]} git processes for 3 changes and ${gits[30]} for 30"
exit "$fail"
