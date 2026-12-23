#!/usr/bin/env bash
# The project context of a Pi session (pi-harness-parity TASK-PIH-002):
#
# 1. small (Node): .pi/extensions/nogging-context.ts primes Beads at start, after
#    compaction and after a reload, appends path rules, bounds `bd prime` and is
#    inert where it must be, and carries the task brief of a supervised session
#    (TASK-AWC-003) once per start, resume and compaction
#    (scripts/pi-context.test.mjs, fake pi and stub bd).
# 2. small: every SKILL.md the installer ships under .agents/skills carries the
#    frontmatter Pi needs to load it (name pattern, description), and the check
#    fails on a throwaway invalid SKILL.md.
# 3. medium (stub pi): scripts/session-launch loads the context extension after
#    the lifecycle extension and only warns when it is missing.
#
# Offline: no real pi, bd, model or network. Like floor-parity.test.sh, the Node
# step prints a SKIP line where node cannot strip types, and fails under CI.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

fail=0
ok() { echo "ok   - $1"; }
bad() { echo "FAIL - $1"; fail=1; }
skip_node() {
  if [[ -n "${CI:-}" ]]; then bad "the context extension tests cannot run under CI: $1"
  else echo "SKIP - the context extension tests did not run: $1"; fi
}

# --- 1. the extension ---------------------------------------------------------
mkdir -p "$work/home" "$work/cache" "$work/pi-agent"
if ! command -v node >/dev/null 2>&1; then
  skip_node "node is not installed"
else
  printf 'const x: number = 1;\nif (x !== 1) process.exit(1);\n' >"$work/probe.ts"
  strip=()
  if node "$work/probe.ts" >/dev/null 2>&1; then :
  elif node --experimental-strip-types "$work/probe.ts" >/dev/null 2>&1; then strip=(--experimental-strip-types)
  else strip=(none); fi
  if [[ ${strip[*]-} == none ]]; then
    skip_node "this node cannot strip TypeScript types"
  elif HOME="$work/home" XDG_CACHE_HOME="$work/cache" PI_CODING_AGENT_DIR="$work/pi-agent" \
      node ${strip[@]+"${strip[@]}"} --no-warnings --test "$root/scripts/pi-context.test.mjs" >"$work/node.out" 2>&1; then
    ok "context extension: $(grep -E '^# pass' "$work/node.out" | sed 's/^# //') Node tests"
  else
    cat "$work/node.out"
    bad "context extension tests failed"
  fi
fi

# --- 2. the shipped skills load in Pi -----------------------------------------
# Pi loads a SKILL.md only with a frontmatter description, and its name must be
# lowercase letters, digits and single hyphens, at most 64 characters (Pi's
# docs/skills.md, the Agent Skills specification). Prints one line per problem.
check_skills() {
  python3 - "$@" <<'PY'
import re, sys
from pathlib import Path

NAME = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
problems, seen = [], 0
for top in map(Path, sys.argv[1:]):
    for skill in sorted(top.rglob("SKILL.md")):
        seen += 1
        lines = skill.read_text(encoding="utf-8").splitlines()
        end = next((i for i, l in enumerate(lines[1:], 1) if l.strip() == "---"), None) \
            if lines and lines[0].strip() == "---" else None
        if end is None:
            problems.append(f"{skill}: no frontmatter"); continue
        fields = {}
        for line in lines[1:end]:
            m = re.match(r"^([A-Za-z_][\w-]*):\s*(.*)$", line)
            if m: fields[m.group(1)] = m.group(2).strip().strip("'\"")
        name, description = fields.get("name", ""), fields.get("description", "")
        if not NAME.match(name) or len(name) > 64:
            problems.append(f"{skill}: name {name!r} is not lowercase letters, digits and single hyphens of at most 64")
        if not description:
            problems.append(f"{skill}: description is missing")
        elif len(description) > 1024:
            problems.append(f"{skill}: description is longer than 1024 characters")
for p in problems:
    print(p)
if not seen:
    print("no SKILL.md found")
sys.exit(1 if problems or not seen else 0)
PY
}

# The installer's .agents/skills is the union of these sources (bin/lib/manifest.js:
# verbatimDirs and the Nogging skills of every mode).
if out=$(check_skills "$root/.agents/skills" "$root/templates/antigravity/skills" "$root/templates/skills"); then
  ok "every shipped SKILL.md carries the frontmatter Pi accepts"
else
  bad "a shipped SKILL.md is not valid for Pi: $out"
fi
mkdir -p "$work/skills/good" "$work/skills/broken" "$work/skills/badname"
printf -- '---\nname: good\ndescription: Fine.\n---\nbody\n' >"$work/skills/good/SKILL.md"
printf -- '---\nname: broken\n---\nbody\n' >"$work/skills/broken/SKILL.md"
if out=$(check_skills "$work/skills"); then
  bad "a SKILL.md without a description passed the check"
else
  [[ $out == *"skills/broken/SKILL.md: description is missing"* ]] \
    && ok "a SKILL.md without a description fails, naming that file" \
    || bad "the check did not name the broken file: $out"
fi
rm -r "$work/skills/broken"
printf -- '---\nname: Bad_Name\ndescription: x\n---\n' >"$work/skills/badname/SKILL.md"
out=$(check_skills "$work/skills") && bad "a SKILL.md with an invalid name passed" \
  || { [[ $out == *"badname/SKILL.md: name 'Bad_Name'"* ]] && ok "an invalid skill name fails" || bad "invalid name not named: $out"; }

# --- 3. the launcher loads it -------------------------------------------------
mkdir -p "$work/bin"
cat >"$work/bin/pi" <<'STUB'
#!/usr/bin/env python3
import json, os, sys
json.dump(sys.argv[1:], open(os.environ["PI_ARGV"], "w"))
STUB
chmod +x "$work/bin/pi"
export PI_ARGV="$work/pi-argv.json"
launch() { # <checkout> -> stderr in $work/err, argv in $PI_ARGV
  rm -f "$PI_ARGV"
  PATH="$work/bin:$PATH" "$root/scripts/session-launch" --agent pi --cwd "$1" --bead SPEC-ctx >/dev/null 2>"$work/err"
}
argv_has() { python3 - "$PI_ARGV" "$@" <<'PY'
import json, sys
argv, wanted = json.load(open(sys.argv[1])), sys.argv[2:]
exts = [argv[i + 1] for i, a in enumerate(argv) if a == "--extension"]
sys.exit(0 if exts == wanted else 1)
PY
}
co="$work/checkout"
mkdir -p "$co/.pi/extensions"
cp "$root/.pi/extensions/nogging-guard.ts" "$root/.pi/extensions/nogging-lifecycle.ts" \
   "$root/.pi/extensions/nogging-context.ts" "$co/.pi/extensions/"
ext="$co/.pi/extensions"
if launch "$co" && argv_has "$ext/nogging-guard.ts" "$ext/nogging-lifecycle.ts" "$ext/nogging-context.ts"; then
  ok "the launcher loads the context extension once, after the lifecycle extension"
else
  bad "context extension not passed as expected: $(cat "$PI_ARGV" 2>/dev/null) $(cat "$work/err")"
fi
rm "$ext/nogging-context.ts"
if launch "$co" && argv_has "$ext/nogging-guard.ts" "$ext/nogging-lifecycle.ts" \
    && grep -qF "Pi context extension is missing: $ext/nogging-context.ts" "$work/err"; then
  ok "a missing context extension only warns"
else
  bad "a missing context extension did not just warn: $(cat "$work/err")"
fi

[[ $fail -eq 0 ]] && echo "all pi-context checks passed"
exit "$fail"
