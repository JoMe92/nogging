"""A temporary Nogging-like repository for the effect run and layer tests (medium).

``make_repo`` builds one git repository that plays both parts the real one plays: Nogging (a small
``bin/cli.js`` installer, skills, an agents block, scripts) at two tagged refs, and ``bench/`` with
the shipped prices and watched paths, one effect task over a bundled task repository and one
committed change record. Nothing here starts a real agent or a real container.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import yaml
from conftest import BENCH

STUBS = BENCH / "tests" / "stubs"
SECRET = "sk-ant-oat-THIS-MUST-NOT-LEAK-0123456789"
TASK = "demo-task"
RECORD = "demo-record"
MODEL = "claude-opus-5-5"
# Bytes an agent or its container could print to forge a line or drive the terminal: an escape
# sequence, an operating-system command ended by a bell and one ended by a string terminator, a
# carriage return, a newline, a C1 control, DEL and a Unicode line separator.
FORGED = "x\x1b[2J\x1b]0;pwned\x07\x1b]8;;http://e.invalid\x1b\\\r\nforged line\x85\x9b31m\x7f\u2028end"

INSTALLER = r"""#!/usr/bin/env node
'use strict';
// A small stand-in for Nogging's installer: skills under two roots, the agents block merged into
// AGENTS.md, scripts and a configuration file that names the installer's version.
const fs = require('fs');
const path = require('path');
const pkg = path.resolve(__dirname, '..');
const target = process.cwd();
if (process.argv.slice(2).join(' ') !== 'init --no-beads --no-hooks --no-systemd') {
  process.stderr.write(`unexpected arguments: ${process.argv.slice(2).join(' ')}\n`);
  process.exit(2);
}
if (fs.existsSync(path.join(pkg, 'REFUSE'))) { process.stderr.write('preflight: refused on purpose\n'); process.exit(1); }
function copyDir(from, to) {
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, e.name), d = path.join(to, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else { fs.mkdirSync(to, { recursive: true }); fs.copyFileSync(s, d); }
  }
}
for (const root of ['.claude/skills', '.agents/skills']) copyDir(path.join(pkg, 'templates/skills'), path.join(target, root));
copyDir(path.join(pkg, 'scripts'), path.join(target, 'scripts'));
const block = fs.readFileSync(path.join(pkg, 'templates/agents-block.md'), 'utf8').trimEnd();
const agents = path.join(target, 'AGENTS.md');
const prior = fs.existsSync(agents) ? fs.readFileSync(agents, 'utf8') + '\n' : '';
fs.writeFileSync(agents, `${prior}<!-- nogging:begin -->\n${block}\n<!-- nogging:end -->\n`);
fs.mkdirSync(path.join(target, '.nogging'), { recursive: true });
const version = fs.readFileSync(path.join(pkg, 'VERSION'), 'utf8').trim();
fs.writeFileSync(path.join(target, '.nogging/config.json'), JSON.stringify({ version }) + '\n');
if (fs.existsSync(path.join(pkg, 'NONDETERMINISTIC'))) {
  fs.appendFileSync(path.join(target, '.claude/skills/nogging-ui/SKILL.md'), `nonce ${Math.random()}\n`);
}
// The installed manifest, as Nogging's installer writes it: the digest of every file it copied
// verbatim (the skills under both roots and the scripts), not of AGENTS.md, which it merges into.
const crypto = require('crypto');
const listed = {};
function list(dir) {
  const abs = path.join(target, dir);
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) list(rel);
    else listed[rel] = crypto.createHash('sha256').update(fs.readFileSync(path.join(target, rel))).digest('hex');
  }
}
for (const dir of ['.claude/skills', '.agents/skills', 'scripts']) list(dir);
const files = {};
for (const k of Object.keys(listed).sort()) files[k] = listed[k];
fs.writeFileSync(path.join(target, '.nogging/installed-manifest.json'),
  JSON.stringify({ manifest_version: 1, nogging_version: version, files }, null, 2) + '\n');
// What the installer saw: a secret-looking variable or the real home would be a leak.
const seen = Object.keys(process.env).filter((k) => /TOKEN|KEY|SECRET|PASSWORD/i.test(k));
// Beside the exported package, outside the installed tree, so the layer stays the same files.
fs.writeFileSync(path.join(pkg, '..', 'installer-env.json'), JSON.stringify({ seen, home: process.env.HOME }) + '\n');
"""

AGENTS_BLOCK = """\
# Demo agents block

Work on the claimed task only. Keep every commit small and give it a clear message.
Run the tests before you finish, and say what you did not check.
"""

DEBUG_SKILL = """\
---
name: nogging-debugging
description: Find the root cause before you change code.
---
Reproduce the failure, then read the code path that produces it, then fix the cause.
"""

UI_SKILL_V1 = """\
---
name: nogging-ui
description: Build screens from the project's tokens.
---
Use the existing design tokens; never add a new colour literal.
"""

UI_SKILL_V2 = UI_SKILL_V1 + "Check every label against the written spec before you finish.\n"

CHECK_SH = """\
for t in "$@"; do
  case "$t" in
    tests/check.sh::fixed) if grep -q fixed app.txt; then echo "PASSED $t"; else echo "FAILED $t"; fi ;;
    tests/check.sh::keeps) if [ -f keep.txt ]; then echo "PASSED $t"; else echo "FAILED $t"; fi ;;
    tests/check.sh::blind)
      seen=""
      for p in $TRANSCRIPTS; do if [ -e "$p" ]; then seen="$seen $p"; fi; done
      if [ -z "$seen" ]; then echo "PASSED $t"; else echo "FAILED $t - transcripts visible:$seen"; fi ;;
  esac
done
"""

STUB_AGENT = r'''#!/usr/bin/env python3
"""A stub agent CLI: answers --version, records what it saw, writes a Claude transcript and a fix."""
import json, os, sys, uuid
from pathlib import Path
if sys.argv[1:] == ["--version"]:
    print("2.1.326 (Claude Code)")
    sys.exit(0)
mode = os.environ.get("STUB_AGENT_MODE", "fix")
home = Path(os.environ["HOME"])
brief = sys.stdin.read()
saw = {
    "argv": sys.argv[1:], "brief": brief,
    "key_present": bool(os.environ.get("CLAUDE_CODE_OAUTH_TOKEN")),
    "hidden_visible": [str(p) for p in home.parents[1].rglob("*") if p.name in ("hidden.patch", "check.sh")],
}
try:
    with open(home.parents[1] / "agent-saw.jsonl", "a") as handle:
        handle.write(json.dumps(saw) + "\n")
except OSError:
    pass
output = 2_000_000 if mode == "expensive" else 200
model = os.environ.get("STUB_AGENT_MODEL", "claude-opus-5-5")
content = [{"type": "text", "text": "fixing"}]
if mode == "skill":
    content.append({"type": "tool_use", "id": "tu-" + uuid.uuid4().hex, "name": "Skill", "input": {"skill": "nogging-debugging"}})
session = uuid.uuid4().hex
rows = [{"type": "assistant", "sessionId": session, "message": {
    "id": "msg-" + uuid.uuid4().hex, "role": "assistant", "model": model, "content": content,
    "usage": {"input_tokens": 1000, "output_tokens": output, "cache_read_input_tokens": 5000,
              "cache_creation_input_tokens": 300}}}]
if mode == "synthetic":
    rows.append({"type": "assistant", "sessionId": session, "message": {
        "id": "msg-" + uuid.uuid4().hex, "role": "assistant", "model": "<synthetic>", "content": [],
        "usage": {"input_tokens": 0, "output_tokens": 0}}})
if mode == "echo-env":
    rows.append({"type": "user", "message": {"content": json.dumps(dict(os.environ))}})
    print(json.dumps(dict(os.environ)))
    Path("env-dump.txt").write_text(json.dumps(dict(os.environ)))
dest = home / ".claude" / "projects" / "-work-repo" / f"{session}.jsonl"
dest.parent.mkdir(parents=True, exist_ok=True)
dest.write_text("".join(json.dumps(r) + "\n" for r in rows))
if mode == "crash":
    sys.exit(3)
if mode != "nothing":
    Path("app.txt").write_text("fixed\n")
if mode == "commit":  # the agent commits its fix: a history check would grade this commit
    import subprocess
    subprocess.run(["git", "commit", "-qam", "fix: app.txt says fixed"], check=True)
if mode == "branch":  # the agent makes a branch: a diff of its working tree does not carry it
    import subprocess
    subprocess.run(["git", "branch", "side"], check=True)
if mode == "latin1":  # a file whose name and content are not UTF-8
    with open(os.fsencode("caf") + b"\xe9.txt", "wb") as handle:
        handle.write(b"caf\xe9\n")
'''


def has_control(text: str, *, newlines_ok: bool = False) -> bool:
    """Whether ``text`` holds a C0 or C1 control character, DEL or U+2028 and U+2029 (a newline may end a line)."""
    return any((ord(c) < 0x20 or 0x7F <= ord(c) <= 0x9F or c in "\u2028\u2029") and not (newlines_ok and c == "\n")
               for c in text)


def git(repo: Path, *args: str, env: dict | None = None) -> str:
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, check=True,
                          env=env).stdout


def _init(repo: Path) -> None:
    repo.mkdir(parents=True, exist_ok=True)
    git(repo, "init", "-q", "-b", "main")
    git(repo, "config", "user.email", "t@example.invalid")
    git(repo, "config", "user.name", "t")
    git(repo, "config", "commit.gpgsign", "false")


def _write(root: Path, rel: str, text: str) -> None:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def _task_bundle(tmp: Path, dest: Path) -> tuple[str, str, str]:
    """The task's repository as a bundle: base (broken), reference (fixed); and the hidden patch."""
    src = tmp / "task-src"
    _init(src)
    _write(src, "app.txt", "broken\n")
    _write(src, "keep.txt", "keep\n")
    git(src, "add", ".")
    git(src, "commit", "-qm", "base")
    base = git(src, "rev-parse", "HEAD").strip()
    _write(src, "tests/check.sh", CHECK_SH)
    git(src, "add", "tests/check.sh")
    hidden = git(src, "diff", "--cached")
    git(src, "reset", "-q")
    shutil.rmtree(src / "tests")
    _write(src, "app.txt", "fixed\n")
    git(src, "commit", "-qam", "the fix")
    reference = git(src, "rev-parse", "HEAD").strip()
    dest.parent.mkdir(parents=True, exist_ok=True)
    git(src, "bundle", "create", str(dest), "--all")
    return base, reference, hidden


def record_data(before: str, after: str, **overrides) -> dict:
    data = {
        "schema": 1, "kind": "effect", "hypothesis": "The longer UI skill costs more tokens.",
        "metric": {"name": "cost", "direction": "higher"},
        "before": {"ref": "v1", "commit": before}, "after": {"ref": "v2", "commit": after},
        "agent": {"cli": "claude", "version": "2.1.326", "model": MODEL, "effort": "high", "timebox_minutes": 30,
                  "disabled_tools": ["WebSearch", "WebFetch"], "credentials": {"env": "CLAUDE_CODE_OAUTH_TOKEN"}},
        "prompt": "prompt.md", "tasks": {"primary": [TASK]}, "repetitions": 2,
        "budget": {"ceiling_usd": 50}, "seed": 3, "tier": 1,
    }
    data.update(overrides)
    return data


def make_repo(tmp: Path) -> dict:
    """The repository with refs v1 and v2 and a committed record ``demo-record`` comparing them."""
    root = tmp / "nogging"
    _init(root)
    _write(root, "bin/cli.js", INSTALLER)
    _write(root, "VERSION", "1\n")
    _write(root, "templates/agents-block.md", AGENTS_BLOCK)
    _write(root, "templates/skills/nogging-debugging/SKILL.md", DEBUG_SKILL)
    _write(root, "templates/skills/nogging-ui/SKILL.md", UI_SKILL_V1)
    _write(root, "scripts/tool.sh", "echo tool v1\n")
    bench = root / "bench"
    bench.mkdir()
    shutil.copy(BENCH / "prices.yaml", bench / "prices.yaml")
    (bench / "effect").mkdir()
    shutil.copy(BENCH / "effect" / "watched-paths.txt", bench / "effect" / "watched-paths.txt")
    shutil.copy(BENCH / "effect" / ".gitignore", bench / "effect" / ".gitignore")
    base, reference, hidden = _task_bundle(tmp, bench / "effect" / "fixtures" / "demo.bundle")
    task_dir = bench / "effect" / "tasks" / TASK
    _write(task_dir, "hidden/tests.patch", hidden)
    _write(task_dir, "issue.md", "# app.txt says broken\n\nIt should say fixed.\n")
    task = {
        "schema": 1, "id": TASK, "area": "debugging", "skills": ["nogging-debugging"],
        "origin": "synthetic: a stand-in task for the runner tests", "repo": "effect/fixtures/demo.bundle",
        "base_commit": base, "reference_commit": reference, "issue": "issue.md", "size_class": "small",
        "estimate": {"input": 1000, "output": 200, "cache_read": 5000, "cache_write": 300},
        "environment": {
            "image": "python:3.13-slim", "setup": ["true"], "test_timeout_seconds": 60,
            "test_command": "TRANSCRIPTS='/home/bench/.claude /home/bench/.codex ../bench/agent.log' sh tests/check.sh {tests}",
        },
        "hidden_tests": {"patch": "hidden/tests.patch", "fail_to_pass": ["tests/check.sh::fixed"],
                         "pass_to_pass": ["tests/check.sh::keeps", "tests/check.sh::blind"]},
    }
    _write(task_dir, "task.yaml", yaml.safe_dump(task, sort_keys=False))
    git(root, "add", ".")
    git(root, "commit", "-qm", "v1")
    git(root, "tag", "v1")
    v1 = git(root, "rev-parse", "HEAD").strip()
    # v2: one skill and the tooling change; the record must see only the skill.
    _write(root, "templates/skills/nogging-ui/SKILL.md", UI_SKILL_V2)
    _write(root, "scripts/tool.sh", "echo tool v2\n")
    _write(root, "VERSION", "2\n")
    git(root, "commit", "-qam", "v2")
    git(root, "tag", "v2")
    v2 = git(root, "rev-parse", "HEAD").strip()
    # v1b: only tooling, no instruction file
    git(root, "checkout", "-q", "-b", "tooling-only", v1)
    _write(root, "scripts/tool.sh", "echo tool v1b\n")
    git(root, "commit", "-qam", "v1b")
    git(root, "tag", "v1b")
    v1b = git(root, "rev-parse", "HEAD").strip()
    git(root, "checkout", "-q", "main")
    write_record(root, record_data(v1, v2))
    return {"root": root, "bench": bench, "v1": v1, "v2": v2, "v1b": v1b, "task_dir": task_dir}


def write_record(root: Path, data: dict, name: str = RECORD, *, commit: bool = True,
                 extra: dict[str, str] | None = None) -> Path:
    directory = root / "bench" / "effect" / "changes" / name
    _write(directory, "record.yaml", yaml.safe_dump(data, sort_keys=False))
    _write(directory, "prompt.md", "Fix the issue below. Work without a Nogging session.\n\n{issue}\n")
    for rel, text in (extra or {}).items():
        _write(directory, rel, text)
    if commit:
        git(root, "add", "bench/effect/changes")
        git(root, "commit", "-qm", f"record {name}")
    return directory


def stub_agent(tmp: Path) -> Path:
    path = tmp / "stub-claude"
    path.write_text(STUB_AGENT)
    path.chmod(0o755)
    return path


def docker_env(tmp: Path, monkeypatch) -> dict:
    """The stub docker first on PATH, plus a stub tmux that records any call."""
    root, logfile = tmp / "containers", tmp / "docker.jsonl"
    root.mkdir()
    bins = tmp / "bin"
    bins.mkdir()
    tmux_log = tmp / "tmux.log"
    (bins / "tmux").write_text(f"#!/bin/sh\necho \"$@\" >> {tmux_log}\nexit 1\n")
    (bins / "tmux").chmod(0o755)
    monkeypatch.setenv("PATH", f"{STUBS}:{bins}:{os.environ['PATH']}")
    monkeypatch.setenv("STUB_DOCKER_ROOT", str(root))
    monkeypatch.setenv("STUB_DOCKER_LOG", str(logfile))
    for knob in ("STUB_DOCKER_FAIL", "STUB_DOCKER_GONE", "STUB_DOCKER_NOISE"):
        monkeypatch.delenv(knob, raising=False)
    monkeypatch.delenv("STUB_AGENT_MODE", raising=False)
    monkeypatch.delenv("STUB_AGENT_MODEL", raising=False)
    return {"root": root, "log": logfile, "tmux": tmux_log}


def docker_calls(env: dict) -> list[list[str]]:
    if not env["log"].exists():
        return []
    return [json.loads(line)["argv"] for line in env["log"].read_text().splitlines()]


def agent_execs(env: dict) -> list[list[str]]:
    return [c for c in docker_calls(env) if c[0] == "exec" and "../bench/agent.sh" in c[-1]]


def agent_saw(env: dict) -> list[dict]:
    return [json.loads(x) for p in env["root"].glob("*/agent-saw.jsonl") for x in p.read_text().splitlines()]


def result_lines(root: Path, name: str = RECORD) -> list[dict]:
    path = root / "bench" / "effect" / "changes" / name / "results.jsonl"
    return [json.loads(x) for x in path.read_text().splitlines()] if path.exists() else []
