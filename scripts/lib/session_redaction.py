"""The one secret-redaction rule (architecture-improvements-15 Decision 2).

`scripts/nogg` binds these under its own names, `scripts/lib/loop_config.py`
imports them and the lifecycle hook path (`session_emit`) redacts with them, so
every path scrubs a record the same way. Standard library only.
"""
import os
import re

MARKER = "***REDACTED***"
# Environment variable names whose values must never reach the metadata record,
# the tmux scrollback, or the log. Matched case-insensitively as substrings.
SECRET_NAME_RE = re.compile(r"TOKEN|SECRET|PASSWORD|PASSWD|APIKEY|API_KEY|_KEY|CREDENTIAL|AUTH", re.I)
# Names that match a secret pattern but hold no credential, compared whole and
# case-insensitively (for a dotted `-c` key, its last segment). Their values are
# ordinary words: NOGG_SESSION_AUTHORITY is `restricted` or `trusted`, so
# scrubbing it blanks that word in every excerpt and signal. GIT_AUTHOR_EMAIL
# stays scrubbed: an address is no credential, but it is private.
NON_SECRET_NAMES = frozenset({"NOGG_SESSION_AUTHORITY", "GIT_AUTHOR_NAME", "GIT_AUTHOR_DATE"})


def non_secret_name(name):
    return name.strip().rsplit(".", 1)[-1].upper() in NON_SECRET_NAMES


# A dotted-key `= value` assignment whose key is secret-named, as it would
# appear inside a `-c key=value` agent config override on the recorded
# command line. The value (quoted or bare) is scrubbed even when it is a
# literal that never passed through the environment.
#
# The rule is linear in the text (TASK-SRF-002): the name is one whole run of
# name characters, found where the run starts, and the secret-name test runs on
# that run in code rather than as a pattern wrapped around it (the old
# `[\w.-]*(?:TOKEN|...)[\w.-]*` backtracked cubically on `tokentoken...`). A
# run longer than SECRET_ASSIGN_MAX_NAME is treated as secret whole: nothing that
# long is a variable name.
SECRET_ASSIGN_MAX_NAME = 256
_SECRET_PASS_SEGMENT_RE = re.compile(r"(?:^|[^A-Za-z0-9])(?:pass|pwd|passphrase)$", re.I)
_ASSIGN_HEAD_RE = re.compile(r"(?<![\w.-])([\w.-]+)\s*=\s*")
_ASSIGN_VALUE_RE = re.compile(r"\"[^\"]*\"|'[^']*'|\S+")


def secret_assign_name(name):
    """True when `name` (one run of name characters) is a secret name: it holds
    a SECRET_NAME_RE word, is or ends in a `pass`, `pwd` or `passphrase`
    segment (`DB_PWD`, not `bypass`), or is over the bound."""
    return (len(name) > SECRET_ASSIGN_MAX_NAME or bool(SECRET_NAME_RE.search(name))
            or bool(_SECRET_PASS_SEGMENT_RE.search(name)))


def redact_assignments(text, marker):
    """Replace the value of every secret-named `name=value` in `text`. A value
    that follows a name that is not secret is scanned on, so `a=--token=x` is
    still caught."""
    out, pos, scan = [], 0, 0
    while True:
        head = _ASSIGN_HEAD_RE.search(text, scan)
        if not head:
            break
        scan = head.end()
        name = head.group(1)
        if not secret_assign_name(name) or non_secret_name(name):
            continue
        value = _ASSIGN_VALUE_RE.match(text, scan)
        if value:
            out += (text[pos:scan], marker)
            pos = scan = value.end()
    out.append(text[pos:])
    return "".join(out)


_SECRET_VALUES = [None, []]


def _environment_state():
    """A cheap snapshot of the environment: the raw mapping when the platform exposes it."""
    raw = getattr(os.environ, "_data", None)
    return tuple(raw.items()) if isinstance(raw, dict) else tuple(os.environ.items())


def secret_values():
    """The secret environment values, built once for each state of the environment: a
    variable added or changed during the call is redacted afterwards."""
    state = _environment_state()
    if _SECRET_VALUES[0] != state:
        _SECRET_VALUES[:] = [state, [v for k, v in os.environ.items()
                                     if v and len(v) >= 4 and SECRET_NAME_RE.search(k) and not non_secret_name(k)]]
    return list(_SECRET_VALUES[1])


def redact(text):
    for v in secret_values():
        text = text.replace(v, MARKER)
    return redact_assignments(text, MARKER)
