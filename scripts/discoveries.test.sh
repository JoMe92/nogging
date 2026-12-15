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

    result, made = run()
    if os.environ["NOGG_DISCOVERIES_TEST_MODE"] == "--regenerate":
        golden.parent.mkdir(parents=True, exist_ok=True)
        golden.write_text(result.stdout)
        print(f"wrote {golden}")
        sys.exit(0)
    check("today's output equals the golden", result.returncode == 0 and result.stdout == golden.read_text(),
          result.stderr[-500:])

if failures:
    sys.exit(1)
PY
