#!/usr/bin/env bash
# The launch-prompt contracts and the security-model phrases (test-slimming Decision 7).
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

python3 - "$root" <<'PY'
import re, sys
from pathlib import Path

root = Path(sys.argv[1])
bad = []

def text(rel):
    return re.sub(r"\s+", " ", (root / rel).read_text())

def require(rel, *phrases):
    value = text(rel)
    for phrase in phrases:
        if phrase.casefold() not in value.casefold():
            bad.append(f"{rel}: missing {phrase!r}")

# The launch prompts and the security model are the contract; other guidance
# prose is not tested.
require("docs/security-model.md", "`search_web`", "`read_url_content`",
        "restricted requires approval", "sanitized reasons")

host_rule = ("shared Dolt server is host-owned", "never start, stop or restart it",
             "stop and report the exact error")
for rel in (".nogging/launch-prompts/planning.md",
            ".nogging/launch-prompts/autonomous.md",
            ".nogging/launch-prompts/no-autonomous-claim.md"):
    require(rel, *host_rule)
require(".nogging/launch-prompts/orchestrator.md", "--role planning",
        "--profile trusted", "--full-access", "Dolt server is host-owned",
        "never start, stop or restart it")

# The Console section (nogging-console Decision 12): start and configure it, a link only on
# request and only in the reply, and the dashboard rules unchanged beside it.
console_rules = ("console service enable --bind <Tailscale address>", "tailscale ip -4",
                 "only when the Product Owner asks", "one link per request", "never a wildcard",
                 "a notification", "login --rotate")
require(".nogging/launch-prompts/orchestrator.md", *console_rules,
        "the Console secret or a login-code file", "neither listed nor stoppable",
        "./scripts/nogg dashboard pair", "start a network bind, with `--bind` or any other way",
        "the rule against installing a persistent service to make a launch succeed still holds")
# The Console section of the security model states the orchestrator trade-off and the
# missing state deny plainly (PR 482 review).
require("docs/security-model.md", "The Orchestration Agent: caller class `orchestrator`",
        "a compromised orchestrator session", "every descendant of the orchestrator's session process",
        "prompt rule, not a technical one", "Not yet in place: agents are not kept out of the Console state",
        "do not treat the Console secret as hidden from agents",
        "no state-changing Console action may ship before that deny is merged")
require(".claude/commands/orchestrate.md", *console_rules, "never reads the Console secret or a code file",
        "leaves no `nogg console` process running", "./scripts/nogg dashboard pair",
        "dashboard rules above are unchanged")

for line in bad:
    print("FAIL -", line)
if bad:
    sys.exit(1)
print("ok   - runtime guidance covers the HPS-006 authority, network and guard contracts")
PY
