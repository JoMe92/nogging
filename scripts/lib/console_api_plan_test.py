"""Tests for `nogg api plan <change>` (TASK-CAX-004): the readers are fakes, except one temporary
Git repository that proves the read takes develop's objects and never the working tree."""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api as api  # noqa: E402
import console_api_plan as plan  # noqa: E402
import session_signals as signals  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

SCHEMAS = LIB.parents[1] / "schemas/console-api/v1"
COMMIT = "a" * 40


def sources(files, commit=COMMIT, reads=None):
    """Fake readers over `{path: bytes}`; `reads` records every blob path read."""
    def names(rev, prefix):
        assert rev == commit
        return [p for p in files if p.startswith(prefix + "/")]

    def blob(rev, path, limit):
        if reads is not None:
            reads.append(path)
        return files[path][:limit]
    return plan.PlanSources(commit=lambda: commit, names=names, blob=blob,
                            redact=lambda s: s, scrub_secrets=signals.scrub_secrets)


def change(name="board-filters", base="openspec/changes", **extra):
    folder = f"{base}/{name}"
    files = {f"{folder}/proposal.md": b"## Why\n", f"{folder}/design.md": b"## Decisions\n",
             f"{folder}/tasks.md": b"- [ ] TASK-BF-001\n", f"{folder}/specs/board/spec.md": b"### Requirement: A\n"}
    files.update({f"{folder}/{k}": v for k, v in extra.items()})
    return files


def schema_ok(data):
    schema = json.loads((SCHEMAS / "plan.schema.json").read_text())
    return helpers.validate_subset({"api_version": 1, "generated_at": "2026-12-15T12:00:00Z", "data": data},
                                   schema, schema)


class PlanReadTest(unittest.TestCase):
    def test_the_four_kinds_come_in_order_with_the_commit(self):
        data = plan.plan_data("board-filters", sources(change()))
        self.assertEqual([(d["kind"], d["capability"], d["path"]) for d in data["documents"]],
                         [("proposal", None, "proposal.md"), ("design", None, "design.md"),
                          ("tasks", None, "tasks.md"), ("spec", "board", "specs/board/spec.md")])
        self.assertEqual((data["commit"], data["archived"], data["truncated"]), (COMMIT, False, False))
        self.assertTrue(schema_ok(data))

    def test_an_archived_change_is_read_by_its_archived_directory(self):
        data = plan.plan_data("2026-01-02-board-filters",
                              sources(change("2026-01-02-board-filters", "openspec/changes/archive")))
        self.assertTrue(data["archived"])
        self.assertEqual(len(data["documents"]), 4)

    def test_bounds_cut_and_mark_documents_and_the_answer(self):
        big = ("ä" * (plan.DOCUMENT_BYTES)).encode()   # twice the bound in bytes
        specs = {f"specs/cap-{i:02d}/spec.md": b"x" * (plan.DOCUMENT_BYTES - 10) for i in range(plan.SPEC_FILES + 3)}
        data = plan.plan_data("board-filters", sources(change(**{"design.md": big}, **specs)))
        docs = data["documents"]
        self.assertTrue(docs[1]["truncated"])
        self.assertLessEqual(len(docs[1]["text"].encode()), plan.DOCUMENT_BYTES)
        self.assertNotIn("\ufffd", docs[1]["text"])
        self.assertEqual(data["spec_files"], plan.SPEC_FILES + 4)
        self.assertLessEqual(sum(1 for d in docs if d["kind"] == "spec"), plan.SPEC_FILES)
        self.assertLessEqual(sum(len(d["text"].encode()) for d in docs), plan.ANSWER_BYTES)
        self.assertTrue(data["truncated"])
        self.assertTrue(any(d["truncated"] and d["text"] == "" for d in docs))
        self.assertTrue(schema_ok(data))

    def test_a_malformed_or_unknown_change_is_unknown_change(self):
        reads = []
        files = change()
        files["openspec/changes/archive/x/proposal.md"] = b"x"
        files["secret/proposal.md"] = b"x"
        for name in ("../x", "x/../../secret", "Board", "board_filters", "", "archive", None, "-a", "unknown"):
            with self.assertRaises(plan.UnknownChange, msg=name):
                plan.plan_data(name, sources(files, reads=reads))
        self.assertEqual(reads, [])
        self.assertEqual(plan.error_document("x")["code"], "unknown_change")
        self.assertIn("plan", api.VERBS)

    def test_a_token_shaped_string_is_scrubbed_and_markup_stays_text(self):
        token = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"
        body = f"## Design\n\nUse {token} here.\n<img src=x onerror=alert(1)>\n\u202eevil\x07\r\n".encode()
        text = plan.plan_data("board-filters", sources(change(**{"design.md": body})))["documents"][1]["text"]
        self.assertNotIn(token, text)
        self.assertIn("***REDACTED***", text)
        self.assertIn("<img src=x onerror=alert(1)>", text)
        self.assertNotIn("\u202e", text)
        self.assertNotIn("\x07", text)
        self.assertNotIn("\r", text)
        self.assertIn("## Design\n\n", text)

    def test_a_secret_across_the_cut_is_scrubbed_whole(self):
        token = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"
        body = b"word " * ((plan.DOCUMENT_BYTES - 10) // 5) + token.encode() + b"\n" + b"tail " * 100
        doc = plan.plan_data("board-filters", sources(change(**{"design.md": body})))["documents"][1]
        self.assertTrue(doc["truncated"])
        self.assertNotIn("ghp_A1b2", doc["text"])
        self.assertNotIn(token[:10], doc["text"])

    def test_the_example_satisfies_the_schema(self):
        schema = json.loads((SCHEMAS / "plan.schema.json").read_text())
        example = json.loads((SCHEMAS / "examples/plan.json").read_text())
        self.assertTrue(helpers.validate_subset(example, schema, schema))


class DevelopObjectsTest(unittest.TestCase):
    def test_the_reader_reads_develops_objects_and_ignores_an_uncommitted_edit(self):
        with tempfile.TemporaryDirectory() as work:
            env = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
                   "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid"}

            def git(*args):
                return subprocess.run(["git", "-C", work, *args], env=env, check=True,
                                      capture_output=True).stdout
            git("init", "-q", "-b", "develop")
            folder = Path(work, "openspec/changes/board-filters")
            folder.mkdir(parents=True)
            (folder / "proposal.md").write_text("committed\n")
            git("add", "-A")
            git("commit", "-q", "-m", "plan")
            head = git("rev-parse", "develop").decode().strip()
            (folder / "proposal.md").write_text("an unfinished edit\n")
            (folder / "design.md").write_text("not committed\n")
            src = plan.PlanSources(
                commit=lambda: git("rev-parse", "--verify", "refs/heads/develop^{commit}").decode().strip(),
                names=lambda rev, prefix: git("ls-tree", "-r", "-z", "--name-only", rev, "--", prefix + "/")
                .decode().split("\0"),
                blob=lambda rev, path, limit: git("cat-file", "blob", f"{rev}:{path}")[:limit],
                redact=lambda s: s, scrub_secrets=signals.scrub_secrets)
            data = plan.plan_data("board-filters", src)
        self.assertEqual(data["commit"], head)
        self.assertEqual([(d["kind"], d["text"]) for d in data["documents"]], [("proposal", "committed\n")])


class ReadBoundedTest(unittest.TestCase):
    """TASK-AIL-006: the plan read's Git reader stops at its bound and ends the process."""

    def run_py(self, code, limit, timeout=8):
        return plan.read_bounded([sys.executable, "-c", code], dict(os.environ), limit, timeout)

    def test_large_output_is_cut_at_bound_plus_one_and_process_ended(self):
        import time
        start = time.monotonic()
        out, cut = self.run_py("import sys,time\nw=sys.stdout.buffer\nwhile True: w.write(b'x'*65536)", 1000)
        self.assertTrue(cut)
        self.assertEqual(out, b"x" * 1001)
        self.assertLess(time.monotonic() - start, 5)

    def test_output_within_bound_is_whole(self):
        self.assertEqual(self.run_py("print('ok', end='')", 1000), (b"ok", False))

    def test_non_zero_exit_refuses(self):
        with self.assertRaises(RuntimeError):
            self.run_py("import sys; sys.stdout.write('a'); sys.exit(3)", 1000)

    def test_outliving_the_timeout_is_ended_and_refuses(self):
        with self.assertRaises(RuntimeError):
            self.run_py("import time; time.sleep(30)", 1000, timeout=0.5)

    def test_list_over_bound_is_reported_cut(self):
        out, cut = self.run_py("import sys; sys.stdout.write('a\\0' * 600)", 1000)
        self.assertTrue(cut)
        self.assertEqual(len(out), 1001)


class ReadBoundedErrorTest(unittest.TestCase):
    """TASK-AID-002: the diff read's bounded reader keeps a bounded part of standard error."""

    def run_py(self, code, limit, timeout=8, error_limit=100):
        return plan.read_bounded([sys.executable, "-c", code], dict(os.environ), limit, timeout,
                                 error_limit=error_limit)

    def test_fifty_megabytes_are_read_to_bound_plus_one_with_warning(self):
        code = ("import sys\nsys.stderr.write('warning: renameLimit ' + 'e' * 500000); sys.stderr.flush()\n"
                "w=sys.stdout.buffer\nfor _ in range(800): w.write(b'x'*65536)")
        out, cut, err = self.run_py(code, 2 << 20)
        self.assertTrue(cut)
        self.assertEqual(len(out), (2 << 20) + 1)
        self.assertEqual(len(err), 100)
        self.assertTrue(err.startswith(b"warning: renameLimit"))

    def test_chatty_stderr_never_stalls_stdout(self):
        code = "import sys\nsys.stderr.write('e' * 4000000); sys.stderr.flush(); print('ok', end='')"
        self.assertEqual(self.run_py(code, 1000), (b"ok", False, b"e" * 100))

    def test_non_zero_exit_and_timeout_refuse(self):
        with self.assertRaises(RuntimeError):
            self.run_py("import sys; sys.stderr.write('x'); sys.exit(3)", 1000)
        with self.assertRaises(RuntimeError):
            self.run_py("import time; time.sleep(30)", 1000, timeout=0.5)


if __name__ == "__main__":
    unittest.main()
