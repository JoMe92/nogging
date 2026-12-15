"""The secret scrubber and the Console text guard stay byte-identical (architecture-improvements-3
Decision 3). The implementations as they stood before the per-call work was cut are frozen here;
the live ones must return the same string for every generated and real-shaped input."""
import random
import re
import sys
import unicodedata
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
# Key-block markers are assembled at run time, so no literal here looks like a key.
BEGIN = "-----" + "BEGIN "
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api_tickets as tickets  # noqa: E402
import session_signals as signals  # noqa: E402

# --- frozen before the change -------------------------------------------------------------
OLD_PRIVATE_KEY_RE = re.compile(BEGIN + r"[A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)", re.S)
OLD_SECRET_PAIR_RE = re.compile(
    r"""(["']?[\w.-]{0,64}(?:token|secret|password|passwd|api[_-]?key|private[_-]?key|credential|authorization)["']?"""
    r"""\s*[:=]\s*)(?:"[^"]*"|'[^']*'|(?:basic|bearer|token)\s+\S+|\S+)""", re.I)
OLD_SECRET_SHAPES_RE = re.compile(
    r"\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{16,}"
    r"|pypi-[A-Za-z0-9_-]{16,}|hf_[A-Za-z0-9]{16,}|sk-[A-Za-z0-9_-]{16,}|[sr]k_(?:live|test)_[A-Za-z0-9]{16,}"
    r"|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{30,}"
    r"|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_.-]{10,}"
    r"|(?-i:(?=[\w-]*[A-Z])(?=[\w-]*[a-z])(?=[\w-]*\d)[\w-]{32,}))\b"
    r"|\bbearer\s+\S+|(?<=://)[^/\s:@]+:[^/\s@]+(?=@)", re.I)


def old_scrub(text):
    text = OLD_PRIVATE_KEY_RE.sub("***REDACTED***", text)
    text = OLD_SECRET_PAIR_RE.sub(lambda match: match.group(1) + "***REDACTED***", text)
    return OLD_SECRET_SHAPES_RE.sub("***REDACTED***", text)


def old_plain(value, keep_newlines):
    value = value.replace("\r\n", "\n").replace("\r", "\n").replace("\t", " ")
    return "".join(ch for ch in value
                   if (ch == "\n" and keep_newlines) or
                   (unicodedata.category(ch) not in ("Cc", "Cf", "Zl", "Zp") and ch != "\x7f"))


# --- inputs -------------------------------------------------------------------------------
# Token shapes are assembled at run time, so no literal in this file looks like a credential.
TAIL = "A1b2C3d4" + "E5f6G7h8I9j0"
KNOWN = [
    "ghp_" + TAIL, "github_pat_" + TAIL, "glpat-" + TAIL, "npm_" + TAIL, "pypi-" + TAIL, "hf_" + TAIL,
    "sk-" + TAIL, "sk_live_" + TAIL, "rk_test_" + TAIL, "xoxb-" + "1234567890-abcdef", "AKIA" + "ABCDEFGHIJKLMNOP",
    "AIza" + "B" * 34, "eyJ" + "hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig", "Abcdefghij0123456789" + "Abcdefghij0123",
    "Authorization: Bearer abc.def", "bearer xyz", "https://user:pa55@example.org/x", "ssh://a:b@h",
    "api_key=letmein", "API-KEY: x", "password: 'quoted value'", 'TOKEN="double"', "passwd=hunter2",
    "private_key = basic abc", "my.credential:token zz", "Secret=", "x_token:", "client_secret= v",
    BEGIN + "RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----",
    BEGIN + "OPENSSH PRIVATE KEY-----\nunterminated", BEGIN + "PRIVATE KEY----- end",
    "to\u212aen=kelvin pa\u017f\u017fword=longs", "someone.person@example.org", "TOKENS are fine", "The secretary", "tokenizer", "pass word",
    "\u200bzero\u202ewidth\tTab\r\nCRLF\x7fDEL\u2028sep\u0085nel", "ümlaut ✓ 日本語",
]
ALPHABET = ("abcAZ019_-.:=@/ \n\t'\"\r\x00\u200b\u202e\u2029é" +
            "TOKEN secret Password api_key API-KEY private-key credential Authorization bearer basic "
            "ghp_ sk- AKIA eyJ ://u:p@ " + BEGIN + "RSA PRIVATE KEY----- -----END RSA PRIVATE KEY-----")


def generated(count=3000, seed=20261215):
    rng = random.Random(seed)
    words = ALPHABET.split(" ") + list(ALPHABET[:40]) + KNOWN
    for _ in range(count):
        yield "".join(rng.choice(words) + rng.choice(["", " ", "=", ": ", "\n"]) for _ in range(rng.randint(0, 25)))


def real_shaped():
    notes = Path(LIB / "testdata" / "console_api_tickets_golden.json").read_text(encoding="utf-8")
    yield notes
    yield from notes.splitlines()
    yield "\n".join(KNOWN)
    yield " ".join(KNOWN) * 3


class EquivalenceTests(unittest.TestCase):
    def inputs(self):
        yield from KNOWN
        yield from real_shaped()
        yield from generated()

    def test_the_scrubber_matches_the_frozen_one(self):
        for text in self.inputs():
            self.assertEqual(signals.scrub_secrets(text), old_scrub(text), repr(text))

    def test_the_text_guard_matches_the_frozen_one(self):
        for text in self.inputs():
            for keep in (True, False):
                self.assertEqual(tickets._plain(text, keep), old_plain(text, keep), repr(text))

    def test_every_known_shape_is_scrubbed(self):
        for text in KNOWN[:KNOWN.index("Secret=")] + KNOWN[KNOWN.index("client_secret= v"):KNOWN.index("someone.person@example.org")]:
            self.assertIn("***REDACTED***", signals.scrub_secrets(text), text)


if __name__ == "__main__":
    unittest.main()
