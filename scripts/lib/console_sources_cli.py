"""Console read sources, with checkout and tool lookups supplied by scripts/nogg."""
import hashlib
import json
import os
import subprocess
from pathlib import Path


def console_pr_cache(h, results, now_fn, host):
    """The private pull request cache in `nogg`'s own cache directory, keyed by the canonical
    checkout's real path so two checkouts never share answers: one folder for the ticket page's
    pull request entries and the Delivery page's list."""
    base = os.environ.get("XDG_CACHE_HOME") or str(Path.home() / ".cache")
    key = hashlib.sha256(os.path.realpath(h.ORCHESTRATOR_HOME).encode("utf-8", "surrogateescape")).hexdigest()[:24]
    return results.PrCache(Path(base) / "nogging" / "console-pr" / key, now=now_fn, host=host)


def console_gh_pr_view(h, number, timeout):
    """`gh pr view <n> --json url,state,isDraft,statusCheckRollup`'s document; raises on any failure."""
    if not h.tool_on_path("gh"):
        raise RuntimeError("gh is not installed")
    done = subprocess.run(["gh", "pr", "view", str(int(number)), "--json", "url,state,isDraft,statusCheckRollup"],
                          cwd=h.ORCHESTRATOR_HOME, capture_output=True, encoding="utf-8", errors="replace",
                          timeout=timeout, stdin=subprocess.DEVNULL,
                          env={**os.environ, "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"})
    if done.returncode:
        raise RuntimeError("gh pr view failed")
    return json.loads(done.stdout[:1 << 20] or "null")
