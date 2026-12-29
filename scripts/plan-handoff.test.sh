#!/usr/bin/env bash
# `nogg plan delegate` and `nogg plan return` (t3-chat-orchestration TASK-TCO-002) in a temporary
# repository with a stub `bd` that keeps its Beads in one file. Offline: no real tracker, no T3.
#
# Covered:
#   - an open brief Bead gives a hand-off holding its note, the adopt command and the owner-entry
#     line, and writes nothing; a closed or unknown brief is refused with no hand-off;
#   - a return naming two planning commits on local develop and two Beads of the change is
#     recorded once as a `return:` note on the brief Bead;
#   - a commit without the planning trailer, a commit not on develop, a Bead of another change,
#     a closed brief, prose on the Commits: line and a run outside the main checkout are each
#     refused, and the Bead's notes are unchanged;
#   - the Lead hand-off of `nogg bead delegate` carries the same owner-entry line (scripts/bead-context.test.sh).
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
source "$root/scripts/lib/test-env.sh"
python3 - "$root" <<'PY'
import json, os, pathlib, subprocess, sys, tempfile

source = pathlib.Path(sys.argv[1])
nogg = str(source / "scripts/nogg")
STUB = r'''#!/usr/bin/env python3
import json, os, sys
argv = [a for a in sys.argv[1:] if a not in ("--readonly", "--sandbox")]
with open(os.environ["PH_LOG"], "a") as log:
    log.write(json.dumps(argv) + "\n")
path = os.environ["PH_BEADS"]
beads = json.load(open(path))
if argv[:1] == ["show"]:
    if argv[1] not in beads:
        print(f'Error fetching {argv[1]}: no issue found matching "{argv[1]}"', file=sys.stderr)
        sys.exit(1)
    print(json.dumps([beads[argv[1]]]))
elif argv[:1] == ["update"] and argv[1] in beads and argv[2:3] == ["--append-notes"] and len(argv) == 4:
    beads[argv[1]]["notes"] = (beads[argv[1]].get("notes") or "") + "\n" + argv[3]
    json.dump(beads, open(path, "w"))
elif argv[:2] == ["dep", "list"] or argv[:1] == ["list"]:
    print("[]")
else:
    print("stub bd: unexpected call", file=sys.stderr); sys.exit(9)
'''
BRIEF_NOTE = "PLANNER BRIEF: plan a one-task change named demo."

def git(cwd, *args):
    env = dict(os.environ, GIT_AUTHOR_NAME="Fixture", GIT_AUTHOR_EMAIL="fixture@example.invalid",
               GIT_COMMITTER_NAME="Fixture", GIT_COMMITTER_EMAIL="fixture@example.invalid", GIT_OPTIONAL_LOCKS="0")
    return subprocess.run(["git", "-C", str(cwd), *args], env=env, check=True, text=True, capture_output=True).stdout

failures = []
def check(name, condition, detail=""):
    print(("ok   - " if condition else "FAIL - ") + name)
    if not condition:
        failures.append(name)
        print(detail)

with tempfile.TemporaryDirectory(prefix="nogg plan handoff ") as directory:
    scratch = pathlib.Path(directory)
    main, log, beads, stub = scratch / "main", scratch / "bd.log", scratch / "beads.json", scratch / "bd"
    stub.write_text(STUB); stub.chmod(0o755)
    git(scratch, "init", "-q", "-b", "develop", str(main))
    subprocess.run(["bash", str(source / "scripts/lib/test-fixture-config.sh"),
                    str(source / ".nogging/config.json"), str(main / ".nogging/config.json")], check=True)
    config = json.loads((main / ".nogging/config.json").read_text())
    config["beads_command"] = str(stub)
    (main / ".nogging/config.json").write_text(json.dumps(config))
    (main / ".gitignore").write_text(".nogging/state/\n.nogging/locks/\n")
    (main / "AGENTS.md").write_text("## Hard rules\n\n1. Never edit `openspec/`.\n")
    git(main, "add", ".")
    git(main, "commit", "-qm", "chore: start")
    def commit(subject, trailer=True, name="f"):
        (main / f"{name}.txt").write_text(name)
        git(main, "add", ".")
        git(main, "commit", "-qm", subject + ("\n\nNogging-Writer: planning" if trailer else ""))
        return git(main, "rev-parse", "HEAD").strip()
    first = commit("docs(openspec): plan demo", name="a")
    second = commit("docs(openspec): revise demo", name="b")
    untrailed = commit("docs: no trailer", trailer=False, name="c")
    git(main, "switch", "-qc", "side")
    off_develop = commit("docs(openspec): off develop", name="d")
    git(main, "switch", "-q", "develop")

    def issue(bead, status="open", labels=(), notes=""):
        return {"id": bead, "title": f"Title of {bead}", "status": status, "labels": list(labels),
                "description": "", "notes": notes, "assignee": "Fixture Planner"}
    beads.write_text(json.dumps({
        "SPEC-brief": issue("SPEC-brief", notes="older\n" + BRIEF_NOTE),
        "SPEC-done": issue("SPEC-done", status="closed", notes=BRIEF_NOTE),
        "SPEC-one": issue("SPEC-one", labels=["openspec:change:demo"]),
        "SPEC-two": issue("SPEC-two", labels=["openspec:change:demo"]),
        "SPEC-oth": issue("SPEC-oth", labels=["openspec:change:other"])}))

    env = dict(os.environ, NOGGING_ROOT=str(main), PH_LOG=str(log), PH_BEADS=str(beads))
    env.pop("NOGG_SESSION_NAME", None)
    def run(*args, input=None, cwd=main):
        return subprocess.run([nogg, "plan", *args], env=env, text=True, input=input, capture_output=True, cwd=cwd)
    def notes(bead):
        return json.loads(beads.read_text())[bead]["notes"]
    def updates():
        return [line for line in log.read_text().splitlines() if json.loads(line)[:1] == ["update"]]

    # plan delegate: the brief, the adopt command and the owner-entry line; nothing written.
    handoff = run("delegate", "SPEC-brief", "t3x", "add-thing")
    flat = " ".join(handoff.stdout.split())
    check("delegate exits 0", handoff.returncode == 0, handoff.stderr)
    for expected in ("SPEC-brief", BRIEF_NOTE, "worktree adopt --plan t3x add-thing", "`progress: owner: <what was asked>`",
                     "nogging-planning", "Open questions: the numbered owner questions, or none"):
        check(f"delegate names {expected!r}", expected in flat, handoff.stdout)
    check("delegate writes nothing", not updates())
    closed = run("delegate", "SPEC-done", "t3x", "add-thing")
    check("a closed brief is refused without a hand-off", closed.returncode != 0 and not closed.stdout and "closed" in closed.stderr, closed)
    unknown = run("delegate", "SPEC-nope", "t3x", "add-thing")
    check("an unknown brief is refused without a hand-off", unknown.returncode != 0 and not unknown.stdout and "SPEC-nope" in unknown.stderr, unknown)
    badid = run("delegate", "SPEC-brief", "T3X", "add-thing")
    check("a planning id that is not kebab-case is refused", badid.returncode != 0 and not badid.stdout, badid)

    # plan return: valid, recorded once.
    good = (f"Change: demo\nCommits: {first} {second[:10]}\nBeads: SPEC-one SPEC-two\n"
            "Open questions:\n1. Which model for the planner?\n")
    before = notes("SPEC-brief")
    log.write_text("")
    saved = run("return", "SPEC-brief", "--file", "-", input=good)
    check("a valid return exits 0", saved.returncode == 0, saved.stderr)
    check("a valid return is recorded once", len(updates()) == 1 and notes("SPEC-brief") == before + "\nreturn:\n" + good.strip(),
          (updates(), notes("SPEC-brief")))
    path = scratch / "return.txt"
    path.write_text(good)
    log.write_text("")
    replay = run("return", "SPEC-brief", "--file", str(path))
    check("file replay of stdin does not write again", replay.returncode == 0 and
          "already recorded" in replay.stdout and not updates() and notes("SPEC-brief") == before + "\nreturn:\n" + good.strip(), replay)
    path.write_text(good.replace("Which model for the planner?", "What is the next step?"))
    from_file = run("return", "SPEC-brief", "--file", str(path))
    check("a return read from a file is recorded too", from_file.returncode == 0 and len(updates()) == 1, from_file)

    refusals = {
        "a commit without the planning trailer": (good.replace(second[:10], untrailed), untrailed[:7]),
        "a commit not on develop": (good.replace(second[:10], off_develop), off_develop[:7]),
        "an unknown commit": (good.replace(second[:10], "deadbeefcafe"), "deadbeefcafe"),
        "a Bead of another change": (good.replace("SPEC-two", "SPEC-oth"), "SPEC-oth"),
        "an unknown Bead": (good.replace("SPEC-two", "SPEC-ghost"), "SPEC-ghost"),
        "prose on the Commits: line": (good.replace(f"{first} ", f"{first} (the plan) "), "Commits"),
        "a missing heading": (good.replace("Open questions:", "Questions:"), "Open questions"),
    }
    for name, (text, mention) in refusals.items():
        before = notes("SPEC-brief")
        log.write_text("")
        refused = run("return", "SPEC-brief", "--file", "-", input=text)
        check(f"{name} is refused naming it", refused.returncode == 2 and mention in refused.stderr, refused)
        check(f"{name} leaves the notes unchanged", notes("SPEC-brief") == before and not updates())
    log.write_text("")
    done = run("return", "SPEC-done", "--file", "-", input=good)
    check("a closed brief is refused and unchanged", done.returncode == 2 and "closed" in done.stderr and not updates(), done)
    elsewhere = run("return", "SPEC-brief", "--file", "-", input=good, cwd=scratch)
    check("a run outside the main checkout is refused and writes nothing",
          elsewhere.returncode == 2 and not updates(), elsewhere)

sys.exit(1 if failures else 0)
PY
