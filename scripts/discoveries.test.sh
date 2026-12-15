#!/usr/bin/env bash
# `nogg discoveries` against a stub tracker that counts its calls (TASK-AIV-001).
#
# 50 discoveries (blocked, open, in progress and closed; one 500-character
# title; one entry without a `notes` field; multi-line notes; two changes) and
# one Bead without the label. The golden scripts/fixtures/discoveries/full.golden
# is the command's whole output before the index existed; `--full` must print
# it byte for byte from one `bd` call.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export NOGG_DISCOVERIES_TEST_MODE="${1:-check}"  # `--regenerate` rewrites the golden
python3 - "$here" <<'PY'
import json, os, pathlib, subprocess, sys, tempfile

here = pathlib.Path(sys.argv[1])
nogg = str(here / "nogg")
golden = here / "fixtures/discoveries/full.golden"
failures = []

def check(name, ok, detail=""):
    print(("ok   - " if ok else "FAIL - ") + name + ("" if ok else f" ({detail})"))
    if not ok:
        failures.append(name)

def fixture_issues():
    issues = []
    for n in range(50):
        status = ("blocked" if n % 7 == 0 else "closed" if n % 3 == 0
                  else "in_progress" if n % 5 == 0 else "open")
        title = ("Long " + "x" * 495) if n == 5 else f"Finding number {n}"
        issue = dict(id=f"SPEC-d{n:02d}", title=title, status=status,
                     labels=["discovery", f"openspec:change:{'alpha' if n % 2 == 0 else 'beta'}"])
        if n != 10:  # bd omits an empty note
            issue["notes"] = "\n".join(f"note {n} line {k}" for k in range(1 + n % 4))
        issues.append(issue)
    issues.append(dict(id="SPEC-plain", title="Not a discovery", status="open",
                       labels=["other"], notes="never shown"))
    return issues

with tempfile.TemporaryDirectory(prefix="nogg-discoveries-") as directory:
    root = pathlib.Path(directory) / "repo"
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    subprocess.run(["bash", str(here / "lib/test-fixture-config.sh"),
                    str(here.parent / ".nogging/config.json"), str(root / ".nogging/config.json")], check=True)
    tracker = pathlib.Path(directory) / "bd"
    tracker.write_text('''#!/usr/bin/env python3
import json, os, sys
with open(os.environ["DISC_CALLS"], "a") as log:
    log.write(" ".join(sys.argv[1:]) + "\\n")
issues = json.load(open(os.environ["DISC_FIXTURE"]))
if sys.argv[1] == "list":
    print(json.dumps(issues))
elif sys.argv[1] == "show":
    print(json.dumps([i for i in issues if i["id"] == sys.argv[2]]))
else:
    sys.exit(77)
''')
    tracker.chmod(0o755)
    config = json.loads((root / ".nogging/config.json").read_text())
    config["beads_command"] = str(tracker)
    (root / ".nogging/config.json").write_text(json.dumps(config))
    fixture = pathlib.Path(directory) / "issues.json"
    fixture.write_text(json.dumps(fixture_issues()))
    calls = pathlib.Path(directory) / "calls.log"

    def run(*args):
        calls.write_text("")
        env = dict(os.environ, NOGGING_ROOT=str(root), DISC_FIXTURE=str(fixture), DISC_CALLS=str(calls),
                   XDG_STATE_HOME=str(pathlib.Path(directory) / "xdg-state"))
        result = subprocess.run([nogg, "discoveries", *args], env=env, capture_output=True, text=True)
        return result, calls.read_text().splitlines()

    result, made = run("--full")
    if os.environ["NOGG_DISCOVERIES_TEST_MODE"] == "--regenerate":
        golden.parent.mkdir(parents=True, exist_ok=True)
        golden.write_text(result.stdout)
        print(f"wrote {golden}")
        sys.exit(0)
    check("--full equals the golden of the old output", result.returncode == 0 and result.stdout == golden.read_text(),
          result.stderr[-500:])
    check("--full costs one bd call", made == [made[0]] and made[0].startswith("list"), made)

    # The index: same two count lines, one line per discovery, no note text.
    result, made = run()
    lines = result.stdout.splitlines()
    old = golden.read_text().splitlines()
    check("index keeps both count lines byte for byte", lines[:2] == old[:2], lines[:2])
    check("index costs one bd call", len(made) == 1 and made[0].startswith("list"), made)
    entries = [l for l in lines if l.startswith("[")]
    check("index has one line per discovery", len(entries) == 50, len(entries))
    check("index prints no note text", "note 7 line" not in result.stdout)
    order = [l.split()[1] for l in entries]
    old_order = [l.split()[1] for l in old if l.startswith("[")]
    check("index keeps blocked, open, closed order", order == old_order)
    long_line = next(l for l in entries if " SPEC-d05 " in l)
    title = long_line.split("  ")[1]
    check("index cuts a 500-character title to 100 with an ellipsis", len(title) == 100 and title.endswith("…"), title)
    closed = next(l for l in entries if " SPEC-d03 " in l)
    check("index carries the closed marker and the line count",
          "(closed — awaiting review)" in closed and closed.endswith("(4 note lines)"), closed)
    check("an entry without notes is an empty note", next(l for l in entries if " SPEC-d10 " in l).endswith("(0 note lines)"))
    check("index names --show and --full", "--show" in lines[-1] and "--full" in lines[-1], lines[-1])
    check("index stays small", len(result.stdout.encode()) < len(golden.read_bytes()))

    # --change keeps one change's discoveries and names it.
    result, made = run("--change", "alpha")
    entries = [l for l in result.stdout.splitlines() if l.startswith("[")]
    check("--change keeps that change's discoveries", len(entries) == 25
          and all(int(l.split()[1][-2:]) % 2 == 0 for l in entries), entries[:3])
    check("--change names the change in the count line",
          result.stdout.splitlines()[0].startswith("25 pending discoveries (") and "alpha" in result.stdout.splitlines()[0])
    check("--change costs one bd call", len(made) == 1, made)
    result, made = run("--change", "alpha", "--full")
    check("--change with --full prints the notes", "note 2 line 2" in result.stdout and "note 3 line" not in result.stdout)

    # --show prints whole blocks in the given order, an acknowledged one too.
    run("--ack", "SPEC-d03")
    result, made = run("--show", "SPEC-d03", "SPEC-d01")
    check("--show prints both blocks in order", result.returncode == 0 and result.stdout ==
          "[closed] SPEC-d03  Finding number 3  (closed — awaiting review)\n" +
          "".join(f"    note 3 line {k}\n" for k in range(4)) +
          "\n[open] SPEC-d01  Finding number 1\n    note 1 line 0\n    note 1 line 1\n", result.stdout)
    check("--show costs one bd call", len(made) == 1, made)
    result, _ = run("--show", "SPEC-plain", "SPEC-d01")
    check("--show names a Bead without the label and exits 1", result.returncode == 1
          and "SPEC-plain" in result.stderr and "never shown" not in result.stdout
          and "[open] SPEC-d01" in result.stdout, (result.returncode, result.stderr))
    result, _ = run()
    check("--ack alone is unchanged", "SPEC-d03" not in result.stdout
          and result.stdout.startswith("49 pending discoveries"))
    for args in (("--ack", "SPEC-d01", "--show", "SPEC-d02"), ("--ack", "SPEC-d01", "--full"),
                 ("--ack", "SPEC-d01", "--change", "alpha")):
        result, made = run(*args)
        check(f"{' '.join(args)} is a usage error", result.returncode == 2 and not made, result.stderr)

    # A list in which no entry carries notes (an older bd) falls back to one read per Bead.
    issues = fixture_issues()[:3]
    for issue in issues:
        issue.pop("notes", None)
    fixture.write_text(json.dumps(issues))
    result, made = run("--full")
    check("no notes in the list: one bd show per Bead", sum(c.startswith("show") for c in made) == 3, made)

# Every runtime's /plan and /discovery-review prompt shows notes with --show.
repo = here.parent
prompts = [repo / p for p in (".claude/commands/plan.md", ".claude/commands/discovery-review.md",
           ".codex/prompts/plan.md", ".codex/prompts/discovery-review.md",
           ".pi/prompts/plan.md", ".pi/prompts/discovery-review.md",
           "templates/antigravity/skills/nogging-plan/SKILL.md",
           "templates/antigravity/skills/nogging-discovery-review/SKILL.md",
           "templates/skills/nogging-planning/SKILL.md", ".nogging/launch-prompts/planning.md")]
for prompt in prompts:
    check(f"{prompt.relative_to(repo)} names --show", "discoveries --show" in prompt.read_text())

if failures:
    sys.exit(1)
PY
