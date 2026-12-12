#!/usr/bin/env bash
# TASK-HCP-001: doctor's NOTE-only advisory for a likely slow test temporary directory
# (GitHub #397). Fixture proc files stand in for a WSL kernel and its mount table, so no
# host state, benchmark or write is needed; then one real doctor run proves the advisory
# is nonfatal and changes nothing.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo_root="$(cd "$here/.." && pwd)"
source "$here/lib/test-fixture-config.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkproc() {   # mkproc <dir> <osrelease> <mountinfo-line>...
  local d="$1" rel="$2"; shift 2
  mkdir -p "$d/sys/kernel" "$d/self"
  printf '%s\n' "$rel" > "$d/sys/kernel/osrelease"
  printf 'Linux version %s\n' "$rel" > "$d/version"
  printf '%s\n' "$@" > "$d/self/mountinfo"
}
mkproc "$work/wsl" "5.15.1-microsoft-standard-WSL2" \
  "22 1 8:16 / / rw - ext4 /dev/sdb rw" \
  "30 22 0:25 / /mnt/c rw - 9p C:\\134 rw" \
  "32 22 0:27 / /dev/shm rw - tmpfs tmpfs rw" \
  "34 22 0:29 / /mnt/my\\040tmp rw - tmpfs tmpfs rw"
mkproc "$work/plain" "6.1.0-generic" "22 1 8:16 / / rw - ext4 /dev/sda rw"
mkproc "$work/nomounts" "5.15.1-microsoft-standard-WSL2" "bogus"
mkdir -p "$work/empty"   # no proc files at all

python3 - "$here/nogg" "$work" <<'PY'
import os, sys
from pathlib import Path
from importlib.machinery import SourceFileLoader
m = SourceFileLoader("nogg_tmp_storage", sys.argv[1]).load_module()
work = Path(sys.argv[2])
fails = 0
def check(cond, msg):
    global fails
    print(("ok   - " if cond else "FAIL - ") + msg)
    if not cond: fails += 1
def notes(proc, **env): return m.test_storage_notes(env, work / proc)

n = notes("wsl", TMPDIR="/mnt/c/work/tmp")
check(len(n) == 1 and "9p at /mnt/c" in n[0] and "from TMPDIR" in n[0], "A WSL host with TMPDIR on 9p gets one note naming source and mount")
check("export TMPDIR=/dev/shm" in n[0] and "memory" in n[0] and "retention" in n[0], "The note offers a reversible tmpfs option with memory and retention warnings")
n = notes("wsl")
check(len(n) == 1 and "ext4 at /" in n[0] and "TMPDIR unset" in n[0], "An unset TMPDIR names the platform default as the source")
check(notes("wsl", TMPDIR="/dev/shm/x") == [], "A tmpfs path is quiet")
check(notes("wsl", TMPDIR="/mnt/my tmp/x") == [], "A tmpfs mount with an escaped space is quiet")
check(notes("plain", TMPDIR="/anything") == [], "A non-WSL kernel is quiet")
check(notes("nomounts", TMPDIR="/mnt/c/x") == [], "An unreadable mount table stays unknown and quiet")
check(notes("empty", TMPDIR="/mnt/c/x") == [], "Missing proc files stay quiet")
link = work / "link"; os.symlink("/dev/shm", link)
check(notes("wsl", TMPDIR=str(link)) == [], "A TMPDIR symlink resolves to the real mount")
sys.exit(1 if fails else 0)
PY

# One real doctor run: the advisory, wherever this host stands, never fails or writes.
r="$work/repo"
mkdir -p "$r/.nogging/state/sessions"
git init -q "$r"
copy_host_config "$repo_root/.nogging/config.json" "$r/.nogging/config.json"
snap() { (cd "$r/.nogging" && find state config.json | sort | xargs -d '\n' stat -c '%n %s %Y' | md5sum); }
before=$(snap)
NOGGING_ROOT="$r" TMPDIR="$work" "$here/nogg" doctor >"$work/doctor.out" 2>&1 || true
after=$(snap)
fail=0
grep -q "Traceback" "$work/doctor.out" && { echo "FAIL - doctor crashed"; fail=1; } || echo "ok   - doctor runs with the advisory wired in"
if grep -q "^NOTE  test storage:" "$work/doctor.out"; then
  grep "^FAIL.*test storage" "$work/doctor.out" && { echo "FAIL - advisory is not a NOTE"; fail=1; } || echo "ok   - a printed advisory is a NOTE"
fi
[[ "$before" == "$after" ]] && echo "ok   - nothing is written" || { echo "FAIL - state changed"; fail=1; }
exit "$fail"
