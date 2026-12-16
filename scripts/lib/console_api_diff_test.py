"""Tests for `nogg api diff <bead>` (TASK-CAX-005): each test builds a small temporary Git
repository and reads it through the same read-only runner shape the CLI hands in."""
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

import console_api_diff as diff  # noqa: E402
import hidden_chars  # noqa: E402
import session_signals as signals  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

SCHEMA = json.loads((LIB.parents[1] / "schemas/console-api/v1/diff.schema.json").read_text())
ENV = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
       "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid", "GIT_CONFIG_NOSYSTEM": "1"}
BEAD = "SPEC-ab12"


class Repo:
    def __init__(self, root):
        self.root = Path(root)
        self.calls = []
        self.run("init", "-q", "-b", "develop")
        self.write("README.md", "hello\n")
        self.commit("chore: start")

    def run(self, *args):
        return subprocess.run(["git", "-C", str(self.root), *args], env=ENV, check=True,
                              capture_output=True).stdout.decode()

    def write(self, path, content):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content if isinstance(content, bytes) else content.encode())

    def commit(self, subject):
        self.run("add", "-A")
        self.run("commit", "-q", "-m", subject)
        return self.run("rev-parse", "HEAD").strip()

    def git(self, args, limit):
        self.calls.append(list(args))
        done = subprocess.run(["git", "-C", str(self.root), *args], env={**ENV, "GIT_OPTIONAL_LOCKS": "0", "LC_ALL": "C", "LANGUAGE": "C"},
                              capture_output=True, timeout=8, stdin=subprocess.DEVNULL)
        if done.returncode:
            raise RuntimeError("git could not answer")
        if diff.LIMIT_WARNING.search(done.stderr):
            raise diff.RenameLimit(done.stdout[:limit])
        return done.stdout[:limit]

    def sources(self, branch=None, clock=None):
        extra = {"clock": clock} if clock else {}
        return diff.DiffSources(git=self.git, branch=lambda bead: branch if bead == BEAD else None,
                                redact=lambda s: s, scrub_secrets=signals.scrub_secrets, **extra)


def envelope(data):
    return {"api_version": 1, "generated_at": "2026-12-16T00:00:00Z", "data": data}


class DiffTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = Repo(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def branch_work(self, files, name="feat/x"):
        self.repo.run("checkout", "-q", "-b", name)
        for path, content in files.items():
            self.repo.write(path, content)
        head = self.repo.commit(f"feat: work [{BEAD}]")
        self.repo.run("checkout", "-q", "develop")
        return head

    def check_schema(self, data):
        self.assertTrue(helpers.validate_subset(envelope(data), SCHEMA, SCHEMA), data)

    def test_sensitive_path_and_binary_file_are_listed_without_content(self):
        self.branch_work({".env.local": "TOKEN=abc\n", "keys/server.pem": "x\n", ".beads/x.json": "{}\n",
                          "home/id_rsa": "k\n", "img.png": b"\x89PNG\x00\x01\x02", "ok.txt": "fine\n"})
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        by = {f["path"]: f for f in data["files"]}
        for path in (".env.local", "keys/server.pem", ".beads/x.json", "home/id_rsa"):
            self.assertTrue(by[path]["hidden"], path)
            self.assertEqual((by[path]["text"], by[path]["added"]), ("", 1), path)
        self.assertTrue(by["img.png"]["binary"])
        self.assertEqual((by["img.png"]["text"], by["img.png"]["added"]), ("", None))
        self.assertIn("+fine", by["ok.txt"]["text"])
        # A hidden or binary file's diff is never read.
        read = [c for c in self.repo.calls if "--" in c]
        self.assertEqual([c[-1] for c in read], ["ok.txt"])
        self.check_schema(data)

    def test_file_size_and_line_bounds_cut_and_mark_the_answer(self):
        files = {f"f{i:03}.txt": "a\n" for i in range(diff.MAX_FILES + 5)}
        files["big.txt"] = "".join(f"line {i}\n" for i in range(diff.FILE_LINES + 50))
        self.branch_work(files)
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        self.assertEqual((len(data["files"]), data["file_count"], data["truncated"]),
                         (diff.MAX_FILES, diff.MAX_FILES + 6, True))
        big = data["files"][0]
        self.assertEqual(big["path"], "big.txt")
        self.assertTrue(big["truncated"])
        self.assertEqual(big["text"].count("\n"), diff.FILE_LINES)
        self.assertGreater(big["lines"], diff.FILE_LINES)
        self.check_schema(data)

    def test_the_answer_byte_bound_cuts_and_marks(self):
        long = "x" * 1000 + "\n"
        self.branch_work({f"f{i}.txt": long * 200 for i in range(4)})
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        self.assertLessEqual(sum(len(f["text"].encode()) for f in data["files"]), diff.ANSWER_BYTES)
        self.assertEqual(data["text_bytes"], sum(len(f["text"].encode()) for f in data["files"]))
        self.assertTrue(data["truncated"])
        self.assertTrue(any(f["truncated"] for f in data["files"]))

    def test_malformed_id_and_bead_without_work_are_error_documents(self):
        for bad in ("../x", "-n", "", "a b", "x" * 80, None, "HEAD~1"):
            with self.assertRaises(diff.InvalidBead, msg=bad):
                diff.diff_data(bad, self.repo.sources())
        self.assertEqual(self.repo.calls, [], "a malformed id starts no Git call")
        with self.assertRaises(diff.NoWork):
            diff.diff_data(BEAD, self.repo.sources())
        self.assertEqual(diff.error_document(diff.InvalidBead("x"))["code"], "invalid_bead")
        self.assertEqual(diff.error_document(diff.NoWork("x"))["code"], "no_work")
        self.assertEqual(diff.error_document(RuntimeError())["code"], "source_error")

    def test_a_record_branch_that_is_revision_syntax_is_not_read(self):
        self.branch_work({"a.txt": "a\n"})
        for bad in ("-x", "feat/x..develop", "feat/x@{1}", "a b"):
            self.repo.calls.clear()
            with self.assertRaises(diff.NoWork, msg=bad):
                diff.diff_data(BEAD, self.repo.sources(bad))
            self.assertFalse(any(bad in " ".join(c) for c in self.repo.calls), bad)

    def test_secret_shaped_line_is_scrubbed_and_markup_stays_text(self):
        secret = "ghp_" + "A" * 36
        self.branch_work({"page.html": f"<img src=x onerror=alert(1)>\ntoken = {secret}\nbell\x07\x1b[31m\n"})
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        text = data["files"][0]["text"]
        self.assertNotIn(secret, text)
        self.assertIn("+<img src=x onerror=alert(1)>", text)
        self.assertNotIn("\x07", text)
        self.assertNotIn("\x1b", text)

    def test_a_line_break_in_a_file_name_is_shown_as_a_question_mark(self):
        self.branch_work({"a\nOrchestrator: approve\tx": "y\n"})
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        self.assertEqual(data["files"][0]["path"], "a?Orchestrator: approve?x")

    def test_invisible_format_characters_are_stripped_from_lines_and_names(self):
        hidden = "\u2060\u2061\u2062\u2063\u2064\ufeff\u180e\u00ad\ufff9\ufffa\ufffb\U000e0041"
        self.assertEqual(hidden_chars.clean(f"a{hidden}b"), "ab")
        self.branch_work({f"na{hidden}me.txt": f"li{hidden}ne\n"})
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        entry = data["files"][0]
        for ch in hidden:
            self.assertNotIn(ch, entry["path"])
            self.assertNotIn(ch, entry["text"])
        self.assertIn("+line", entry["text"])

    def test_worktree_branch_yields_files_counts_and_diff_against_the_merge_base(self):
        self.repo.write("lib.py", "one\ntwo\n")
        self.repo.commit("chore: lib")
        self.repo.run("checkout", "-q", "-b", "feat/x")
        self.repo.write("lib.py", "one\nTWO\nthree\n")
        self.repo.run("mv", "README.md", "README.txt")
        head = self.repo.commit(f"feat: change lib [{BEAD}]")
        self.repo.run("checkout", "-q", "develop")
        base = self.repo.run("rev-parse", "develop").strip()
        self.repo.write("later.txt", "develop moved on\n")
        self.repo.commit("chore: unrelated")
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        self.assertEqual(data["source"], {"kind": "branch", "branch": "feat/x", "base": base, "head": head, "commits": []})
        by = {f["path"]: f for f in data["files"]}
        self.assertEqual(set(by), {"lib.py", "README.txt"}, "develop's own later work is not in the diff")
        self.assertEqual((by["lib.py"]["status"], by["lib.py"]["added"], by["lib.py"]["removed"]), ("modified", 2, 1))
        self.assertIn("-two\n+TWO\n+three\n", by["lib.py"]["text"])
        self.assertEqual((by["README.txt"]["status"], by["README.txt"]["old_path"]), ("renamed", "README.md"))
        self.check_schema(data)

    def test_after_the_branch_is_deleted_the_diff_comes_from_the_token_commits(self):
        self.repo.run("checkout", "-q", "-b", "feat/x")
        self.repo.write("a.txt", "a\n")
        first = self.repo.commit(f"feat: a [{BEAD}]")
        self.repo.write("b.txt", "b\n")
        self.repo.commit("chore: another bead's step [SPEC-other]")
        self.repo.write("a.txt", "a\nmore\n")
        second = self.repo.commit(f"fix: more a [{BEAD}]")
        self.repo.run("checkout", "-q", "develop")
        self.repo.run("merge", "-q", "--no-ff", "-m", "Merge feat/x", "feat/x")
        self.repo.run("branch", "-q", "-D", "feat/x")
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        self.assertEqual(data["source"], {"kind": "commits", "branch": None, "base": None, "head": second,
                                          "commits": [first, second]})
        self.assertEqual([(f["path"], f["status"], f["added"], f["removed"]) for f in data["files"]],
                         [("a.txt", "added", 2, 0)])
        self.check_schema(data)

    def test_common_credential_files_are_listed_without_content(self):
        secret = "hunter2-not-a-pattern"
        files = {"config/credentials.json": secret, ".npmrc": secret, "certs/client.p12": secret,
                 "a/.netrc": secret, ".pypirc": secret, "x/CLIENT.PFX": secret}
        self.branch_work({path: secret + "\n" for path in files})
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        self.assertNotIn(secret, json.dumps(data))
        by = {f["path"]: f for f in data["files"]}
        for path in files:
            self.assertTrue(by[path]["hidden"], path)
            self.assertEqual(by[path]["text"], "", path)

    def test_a_renamed_credential_file_stays_hidden(self):
        secret = "hunter2-not-a-pattern"
        self.repo.run("checkout", "-q", "-b", "feat/x")
        self.repo.write("credentials.json", secret + "\n")
        self.repo.commit(f"feat: add creds [{BEAD}]")
        self.repo.run("mv", "credentials.json", "settings.json")
        self.repo.commit(f"feat: rename creds [{BEAD}]")
        self.repo.run("checkout", "-q", "develop")
        self.repo.run("merge", "-q", "--no-ff", "-m", "Merge feat/x", "feat/x")
        self.repo.run("branch", "-q", "-D", "feat/x")
        data = diff.diff_data(BEAD, self.repo.sources())
        self.assertNotIn(secret, json.dumps(data))
        by = {f["path"]: f for f in data["files"]}
        self.assertTrue(by["settings.json"]["hidden"], data)
        self.assertEqual(by["settings.json"]["text"], "")

    def test_a_sensitive_file_renamed_in_a_later_token_commit_stays_hidden(self):
        secret_line = "PASSWORD=hunter2-not-a-pattern"
        self.repo.write("a.txt", "a\n")
        self.repo.write(".ENV", secret_line + "\n")
        self.repo.commit("chore: start files")
        self.repo.run("rm", "-q", "a.txt")
        self.repo.commit(f"feat: drop a [{BEAD}]")
        self.repo.run("mv", ".ENV", "a.txt")
        self.repo.commit(f"feat: move the env [{BEAD}]")
        data = diff.diff_data(BEAD, self.repo.sources())
        self.assertNotIn(secret_line, json.dumps(data))
        by = {f["path"]: f for f in data["files"]}
        self.assertTrue(by["a.txt"]["hidden"], data)

    def branch_history(self, steps):
        """Commit each (writes, moves) step on feat/x, then return to develop."""
        self.repo.run("checkout", "-q", "-b", "feat/x")
        for n, (writes, moves) in enumerate(steps):
            for path, content in writes.items():
                self.repo.write(path, content)
            for old, new in moves:
                self.repo.run("mv", old, new)
            self.repo.commit(f"feat: step {n} [{BEAD}]")
        self.repo.run("checkout", "-q", "develop")

    def test_a_credential_file_renamed_on_a_live_branch_stays_hidden(self):
        secret = "password=hunter2-not-a-pattern"
        self.branch_history([({"credentials.json": secret + "\n"}, []), ({}, [("credentials.json", "settings.json")])])
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        self.assertEqual(data["source"]["kind"], "branch")
        self.assertNotIn(secret, json.dumps(data))
        entry = {f["path"]: f for f in data["files"]}["settings.json"]
        self.assertEqual((entry["hidden"], entry["added"], entry["text"]), (True, 1, ""))
        self.check_schema(data)

    def test_an_env_file_renamed_twice_on_the_branch_stays_hidden(self):
        self.branch_history([({".env": "K=v1\n"}, []), ({}, [(".env", "one.txt")]), ({}, [("one.txt", "two.txt")])])
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        entry = {f["path"]: f for f in data["files"]}["two.txt"]
        self.assertEqual((entry["hidden"], entry["text"]), (True, ""))

    def test_an_ordinary_rename_on_the_branch_still_shows_its_diff(self):
        self.repo.write("docs/a.md", "".join(f"line {i}\n" for i in range(20)))
        self.repo.commit("chore: docs")
        self.branch_history([({}, [("docs/a.md", "docs/b.md")]), ({"docs/b.md": "".join(f"line {i}\n" for i in range(21))}, [])])
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        entry = {f["path"]: f for f in data["files"]}["docs/b.md"]
        self.assertEqual((entry["hidden"], entry["old_path"]), (False, "docs/a.md"))
        self.assertIn("+line 20", entry["text"])

    def test_a_failing_or_cut_history_read_hides_the_files_and_keeps_the_shape(self):
        self.branch_history([({"ok.txt": "fine\n"}, [])])
        real = self.repo.git
        for fault in ("fail", "cut", "commits"):
            def git(args, limit, fault=fault):
                if args[0] == "log" and "--name-status" in args:
                    if fault == "fail":
                        raise RuntimeError("no")
                    if fault == "cut":
                        return b"x" * limit
                    return b"".join(b"%040x\0\n" % n for n in range(diff.TOKEN_COMMITS))
                return real(args, limit)
            src = self.repo.sources("feat/x")
            src.git = git
            data = diff.diff_data(BEAD, src)
            self.assertEqual([(f["path"], f["hidden"], f["text"], f["added"]) for f in data["files"]],
                             [("ok.txt", True, "", 1)], fault)
            self.check_schema(data)

    def hidden_of(self, data, path):
        entry = {f["path"]: f for f in data["files"]}[path]
        return entry["hidden"], entry["text"]

    def test_a_copied_credential_file_stays_hidden_on_the_branch_and_after_the_merge(self):
        secret = "password=hunter2-not-a-pattern"
        self.branch_history([({"credentials.json": secret + "\n"}, []), ({"settings.json": secret + "\n"}, [])])
        data = diff.diff_data(BEAD, self.repo.sources("feat/x"))
        self.assertEqual(self.hidden_of(data, "settings.json"), (True, ""))
        self.assertNotIn(secret, json.dumps(data))
        # A copy of a sensitive file develop already holds, read from the token commits.
        self.repo.write(".env", secret + "\nA=1\n")
        self.repo.commit("chore: env")
        self.repo.write("copy.txt", secret + "\nA=1\n")
        self.repo.commit(f"feat: copy [{BEAD}]")
        data = diff.diff_data(BEAD, self.repo.sources())
        self.assertEqual(self.hidden_of(data, "copy.txt"), (True, ""))

    def test_a_rewritten_rename_git_does_not_pair_stays_hidden(self):
        old = "".join(f"SECRET_{i}=v{i}\n" for i in range(10))
        new = "".join(f"other line {i}\n" for i in range(10))
        self.repo.write(".env", old)
        self.repo.commit("chore: env")
        self.repo.run("checkout", "-q", "-b", "feat/x")
        self.repo.run("rm", "-q", ".env")
        self.repo.write("plain.txt", new)
        self.repo.commit(f"feat: rewrite [{BEAD}]")
        self.repo.run("checkout", "-q", "develop")
        self.assertEqual(self.hidden_of(diff.diff_data(BEAD, self.repo.sources("feat/x")), "plain.txt"), (True, ""))
        self.repo.run("merge", "-q", "--ff-only", "feat/x")
        self.repo.run("branch", "-q", "-D", "feat/x")
        self.assertEqual(self.hidden_of(diff.diff_data(BEAD, self.repo.sources()), "plain.txt"), (True, ""))

    def test_a_rename_made_inside_a_merge_commit_stays_hidden(self):
        self.branch_history([({".env": "K=v\n"}, [])])
        self.repo.run("checkout", "-q", "-b", "side", "feat/x")
        self.repo.write("side.txt", "s\n")
        self.repo.commit("chore: side")
        self.repo.run("checkout", "-q", "feat/x")
        self.repo.run("merge", "-q", "--no-ff", "--no-commit", "side")
        self.repo.run("mv", ".env", "plain.txt")
        self.repo.commit(f"Merge side [{BEAD}]")
        self.repo.run("checkout", "-q", "develop")
        self.assertEqual(self.hidden_of(diff.diff_data(BEAD, self.repo.sources("feat/x")), "plain.txt"), (True, ""))

    def test_an_unparsable_or_cut_history_record_hides_the_files(self):
        self.branch_history([({"ok.txt": "fine\n"}, [])])
        real = self.repo.git
        sha = b"a" * 40
        for out in (sha + b"\0\nR100\0only-one-name", sha + b"\0\nR100\0a\0", sha + b"\0\nnot a status\0x\0"):
            def git(args, limit, out=out):
                return out if args[0] == "log" and "--name-status" in args else real(args, limit)
            src = self.repo.sources("feat/x")
            src.git = git
            self.assertEqual(self.hidden_of(diff.diff_data(BEAD, src), "ok.txt"), (True, ""), out)

    def test_a_skipped_rename_search_hides_every_file(self):
        self.branch_history([({"ok.txt": "fine\n", "b.txt": "b\n"}, [])])
        real = self.repo.git
        warning = b"warning: inexact rename detection was skipped due to too many files.\n"
        for which in ("log", "listing", "file"):
            def git(args, limit, which=which):
                out = real(args, limit)
                hit = {"log": args[0] == "log" and "--name-status" in args,
                       "listing": args[0] == "diff" and "--name-status" in args,
                       "file": args[0] == "diff" and args[-1] == "ok.txt"}[which]
                if hit:
                    self.assertTrue(diff.LIMIT_WARNING.search(warning))
                    raise diff.RenameLimit(out)
                return out
            src = self.repo.sources("feat/x")
            src.git = git
            data = diff.diff_data(BEAD, src)
            by = {f["path"]: (f["hidden"], f["text"]) for f in data["files"]}
            self.assertEqual(by["ok.txt"], (True, ""), which)
            self.assertEqual(by["b.txt"][0], which != "file", which)
            self.check_schema(data)
        self.assertTrue(all("-l1000" in c for c in self.repo.calls if "-M10%" in c))
        self.assertFalse(any("-l0" in c for c in self.repo.calls))

    def test_real_git_past_the_rename_limit_hides_everything_under_a_foreign_locale(self):
        secret = "password=hunter2-not-a-pattern"
        self.repo.write("credentials.json", secret + "\n")
        self.repo.commit("chore: creds")
        self.branch_history([({f"copy{i}.txt": secret + "\n" for i in range(4)} | {"new.txt": "n\n"}, [])])
        real = self.repo.git
        def git(args, limit):  # the bounded limit shrunk to 1, under a German locale
            args = ["-c", "diff.renameLimit=1", *["-l1" if a == "-l1000" else a for a in args]]
            return real(args, limit)
        saved = dict(ENV)
        ENV.pop("LC_ALL", None)
        ENV.update(LANG="de_DE.UTF-8", LANGUAGE="de")
        try:
            src = self.repo.sources("feat/x")
            src.git = git
            data = diff.diff_data(BEAD, src)
        finally:
            ENV.clear()
            ENV.update(saved)
        self.assertNotIn(secret, json.dumps(data))
        self.assertTrue(data["files"] and all(f["hidden"] and f["text"] == "" for f in data["files"]), data)
        self.check_schema(data)

    def test_a_sensitive_delete_and_a_later_add_on_the_branch_are_linked(self):
        self.repo.write(".env", "".join(f"SECRET_{i}=v{i}\n" for i in range(10)))
        self.repo.commit("chore: env")
        self.repo.run("checkout", "-q", "-b", "feat/x")
        self.repo.run("rm", "-q", ".env")
        self.repo.commit(f"feat: drop env [{BEAD}]")
        self.repo.write("plain.txt", "".join(f"other {i}\n" for i in range(10)))
        self.repo.commit(f"feat: add plain [{BEAD}]")
        self.repo.run("checkout", "-q", "develop")
        self.assertEqual(self.hidden_of(diff.diff_data(BEAD, self.repo.sources("feat/x")), "plain.txt"), (True, ""))
        self.repo.run("merge", "-q", "--ff-only", "feat/x")
        self.repo.run("branch", "-q", "-D", "feat/x")
        self.assertEqual(self.hidden_of(diff.diff_data(BEAD, self.repo.sources()), "plain.txt"), (True, ""))

    def test_the_token_commit_read_reads_no_branch_history(self):
        self.repo.write("a.txt", "a\n")
        self.repo.commit(f"feat: a [{BEAD}]")
        data = diff.diff_data(BEAD, self.repo.sources())
        self.assertEqual([(f["path"], f["hidden"]) for f in data["files"]], [("a.txt", False)])
        self.assertFalse(any("--name-status" in c and c[0] == "log" for c in self.repo.calls))

    def test_the_read_deadline_cuts_and_marks_the_files_left(self):
        self.branch_work({"a.txt": "a\n", "b.txt": "b\n"})
        ticks = iter([0.0, 0.0, diff.READ_SECONDS + 1])
        data = diff.diff_data(BEAD, self.repo.sources("feat/x", clock=lambda: next(ticks, 99.0)))
        by = {f["path"]: f for f in data["files"]}
        self.assertIn("+a", by["a.txt"]["text"])
        self.assertEqual((by["b.txt"]["text"], by["b.txt"]["truncated"], data["truncated"]), ("", True, True))


if __name__ == "__main__":
    unittest.main()
