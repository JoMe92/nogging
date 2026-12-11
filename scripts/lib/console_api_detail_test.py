"""Tests for `nogg api session` and `nogg api output` (TASK-CON-006).

Small tests pass records, events and text in. Medium tests run the real CLI in a
temporary repository with temporary records and logs and the suite's fake herdr.
"""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
import console_api as api  # noqa: E402
import console_api_detail as detail  # noqa: E402
import session_signals as signals  # noqa: E402

_spec = importlib.util.spec_from_file_location("console_api_test_helpers", HERE / "console_api_test.py")
_helpers = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_helpers)
validate_subset = _helpers.validate_subset
SCHEMAS = ROOT / "schemas/console-api/v1"
HERDR = ROOT / "scripts/fixtures/herdr/bin/herdr"


def identity(value):
    return value


SCRUB = signals.scrub_secrets


def rec(name, **extra):
    return {"name": name, "role": "lead", "bead_id": "SPEC-1", "state": "running",
            "started_at": "2026-12-08T10:00:00Z", "agent": "claude", **extra}


class OutputSmallTests(unittest.TestCase):
    def out(self, text, lines=None, cut=False):
        return detail.output_data("lead-a", text, cut, lines, identity, SCRUB)

    def test_escape_sequences_are_removed(self):
        text = "\x1b[31mred\x1b[0m\n\x1b[2Amoved\x1b[K\n\x1b]0;title\x07tail\x1b(B\nbell\x07 bs\x08 nul\x00 c1\x9b"
        lines = self.out(text)["lines"]
        self.assertEqual(lines, ["red", "moved", "tail", "bell bs nul c1"])
        for line in lines:
            self.assertNotRegex(line, r"[\x00-\x08\x0b-\x1f\x7f-\x9f]")

    def test_a_carriage_return_keeps_what_the_terminal_shows(self):
        self.assertEqual(self.out("10%\r50%\r100%\nnext\r\nend")["lines"], ["100%", "next", "end"])

    def test_a_secret_in_the_output_is_scrubbed(self):
        token = "sk-ant-" + "a1B2c3D4e5F6g7H8i9J0"
        lines = self.out(f"export API_TOKEN={token}\nplain\nAuthorization: Bearer {token}")["lines"]
        self.assertNotIn(token, "\n".join(lines))
        self.assertIn("plain", lines)

    def test_a_secret_split_by_an_escape_is_still_scrubbed(self):
        lines = self.out("password=hunter2\x1b[0mXYZ")["lines"]
        self.assertNotIn("hunter2", "\n".join(lines))

    def test_an_email_address_in_the_output_is_scrubbed(self):
        lines = self.out("mail a@b.example now\nfrom <first.last+tag@sub.host.example>\nplain")["lines"]
        self.assertNotIn("@", "\n".join(lines))
        self.assertEqual(lines[2], "plain")
        self.assertIn("***EMAIL***", lines[0])

    def test_a_cut_read_drops_a_key_body_that_lost_its_header(self):
        body = "\n".join("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC" + str(n) for n in range(5))
        begin, end = "-----" + "BEGIN PRIVATE " + "KEY-----", "-----" + "END PRIVATE " + "KEY-----"
        text = f"partial tail\n{body}\n{end}\n\nafter the key\nlast\n"
        data = self.out(text, cut=True)
        self.assertEqual(data["lines"], ["after the key", "last"])
        whole = self.out(f"{begin}\n{body}\n{end}\nnext\n")["lines"]
        self.assertEqual(whole, ["***REDACTED***", "next"])

    def test_a_cut_read_without_a_blank_line_keeps_ordinary_text(self):
        body = "\n".join("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC" + str(n) for n in range(3))
        data = self.out(f"partial\n{body}\nreal output\nmore\n", cut=True)
        self.assertEqual(data["lines"], ["real output", "more"])
        self.assertEqual(self.out("partial\nreal output\n", cut=True)["lines"], ["real output"])

    def test_a_very_long_line_cannot_stall_the_read(self):
        import time
        started = time.monotonic()
        data = self.out("a-" * 100000 + "\nuser a@" + "b" * 100000 + "\nlast", lines=10)
        self.assertLess(time.monotonic() - started, 5)
        self.assertEqual(data["lines"][-1], "last")
        self.assertTrue(all(len(line) <= detail.MAX_LINE for line in data["lines"]))

    def test_the_line_cap_keeps_the_end(self):
        data = self.out("\n".join(f"l{n}" for n in range(500)), lines=3)
        self.assertEqual(data["lines"], ["l497", "l498", "l499"])
        self.assertTrue(data["truncated"])

    def test_the_default_is_200_lines_and_the_cap_is_1000(self):
        text = "\n".join(f"l{n}" for n in range(1500))
        self.assertEqual(len(self.out(text)["lines"]), 200)
        self.assertEqual(len(self.out(text, lines=5000)["lines"]), 1000)
        self.assertEqual(len(self.out(text, lines=0)["lines"]), 1)

    def test_the_byte_cap_is_64_kib_from_the_end(self):
        text = "\n".join("x" * 99 for _ in range(2000))
        data = self.out(text, lines=1000)
        self.assertLessEqual(sum(len(line.encode()) + 1 for line in data["lines"]), 64 * 1024)
        self.assertTrue(data["truncated"])
        self.assertGreater(len(data["lines"]), 600)

    def test_a_short_output_is_not_truncated(self):
        data = self.out("one\ntwo\n")
        self.assertEqual((data["lines"], data["truncated"]), (["one", "two"], False))

    def test_a_cut_read_drops_its_partial_first_line(self):
        data = self.out("rtial\nwhole\n", cut=True)
        self.assertEqual((data["lines"], data["truncated"]), (["whole"], True))

    def test_the_document_matches_the_published_schema(self):
        schema = json.loads((SCHEMAS / "output.schema.json").read_text())
        value = api.envelope(self.out("a\nb"))
        self.assertTrue(validate_subset(value, schema, schema))

    def test_names_are_validated(self):
        for bad in ("../x", "a/b", "", "x" * 129, ".hidden", "a b", None, 3):
            self.assertFalse(detail.valid_name(bad), bad)
        self.assertTrue(detail.valid_name("sf-lead-abc.1_x"))

    def test_live_text_wins_and_an_empty_pane_falls_back_to_the_log(self):
        records = [rec("lead-a")]
        live = detail.output_for(records, "lead-a", None, live_text=lambda r: "from pane\x1b[0m",
                                 log_text=lambda r: ("from log", False), redact=identity, scrub_secrets=SCRUB)
        self.assertEqual(live["lines"], ["from pane"])
        empty = detail.output_for(records, "lead-a", None, live_text=lambda r: "",
                                  log_text=lambda r: ("from log", False), redact=identity, scrub_secrets=SCRUB)
        self.assertEqual(empty["lines"], ["from log"])
        gone = detail.output_for(records, "nope", None, live_text=lambda r: "x",
                                 log_text=lambda r: ("x", False), redact=identity, scrub_secrets=SCRUB)
        self.assertIsNone(gone)


class LastOutputLineTests(unittest.TestCase):
    def test_the_last_line_with_words_is_plain_scrubbed_and_short(self):
        text = "first\n\x1b[32mrunning tests TOKEN-SECRET\x1b[0m\n\n  ───────  \n"
        line = detail.last_output_line(text, False, lambda v: v, lambda v: v.replace("TOKEN-SECRET", "[redacted]"))
        self.assertEqual(line, "running tests [redacted]")
        self.assertIsNone(detail.last_output_line("\n  ─── \n", False, lambda v: v, lambda v: v))
        self.assertEqual(len(detail.last_output_line("x" * 500, False, lambda v: v, lambda v: v)), detail.LAST_OUTPUT_LIMIT)


class LogReadTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="cdetail."))
        self.addCleanup(shutil.rmtree, self.dir)
        self.log = str(self.dir / "s.log")

    def test_the_end_of_a_rotated_log_is_read_oldest_first(self):
        Path(self.log + ".2").write_text("oldest\n")
        Path(self.log + ".1").write_text("older\n")
        Path(self.log).write_text("newest\n")
        text, cut = detail.read_log(self.log, 3)
        self.assertEqual((text, cut), ("oldest\nolder\nnewest\n", False))

    def test_a_missing_log_reads_as_empty(self):
        self.assertEqual(detail.read_log(self.log, 3), ("", False))

    def test_a_large_log_is_read_from_its_end_only(self):
        Path(self.log).write_text("".join(f"line {n:06d}\n" for n in range(60000)))
        text, cut = detail.read_log(self.log, 3, limit=4096)
        self.assertTrue(cut)
        self.assertLessEqual(len(text), 4096)
        self.assertTrue(text.endswith("line 059999\n"))

    def test_a_link_or_fifo_is_not_followed(self):
        target = self.dir / "target"
        target.write_text("secret\n")
        os.symlink(target, self.log)
        self.assertEqual(detail.read_log(self.log, 0), ("", False))
        os.unlink(self.log)
        os.mkfifo(self.log)
        self.assertEqual(detail.read_log(self.log, 0), ("", False))


class SessionSmallTests(unittest.TestCase):
    def build(self, records, name, events=(), signal=None, classification=None):
        return detail.session_data(
            records, name, entry=api.session_entry,
            classify=lambda r: classification or {"state": "idle", "source": "event"},
            latest_signal=lambda r: signal, read_events=lambda r: list(events),
            state_of=signals.event_state, redact=identity, scrub_secrets=SCRUB,
            decides=api.signal_decides)

    def test_a_signal_older_than_the_live_state_is_reported_but_not_current(self):
        signal = {"event": "blocked", "timestamp": "2026-12-08T10:00:00Z", "excerpt": "stuck"}
        data = self.build([rec("lead-a")], "lead-a", signal=signal, classification={
            "state": "working", "source": "event", "evidence_at": "2026-12-08T10:20:00Z"})
        self.assertEqual((data["session"]["status"], data["session"]["status_source"]), ("working", "event"))
        self.assertEqual(data["latest_signal"]["event"], "blocked")
        self.assertIs(data["signal_is_current"], False)

    def test_a_fresh_signal_is_current(self):
        signal = {"event": "done", "timestamp": "2026-12-08T10:40:00Z", "excerpt": "PR open"}
        data = self.build([rec("lead-a")], "lead-a", signal=signal, classification={
            "state": "idle", "source": "event", "evidence_at": "2026-12-08T10:20:00Z"})
        self.assertEqual(data["session"]["status"], "done")
        self.assertIs(data["signal_is_current"], True)

    def test_without_a_signal_nothing_is_current(self):
        self.assertIs(self.build([rec("lead-a")], "lead-a")["signal_is_current"], False)

    def test_history_is_ordered_and_collapses_repeats(self):
        events = [
            {"event": "turn_end", "timestamp": "2026-12-08T10:30:00Z"},
            {"event": "turn_start", "timestamp": "2026-12-08T10:10:00Z"},
            {"event": "turn_start", "timestamp": "2026-12-08T10:20:00Z"},
            {"event": "blocked", "timestamp": "2026-12-08T10:40:00Z", "excerpt": "stuck"},
        ]
        record = rec("lead-a", state="stopped", ended_at="2026-12-08T11:00:00Z")
        data = self.build([record], "lead-a", events, {"event": "blocked", "timestamp": "2026-12-08T10:40:00Z", "excerpt": "stuck"})
        self.assertEqual([h["state"] for h in data["history"]], ["started", "working", "idle", "blocked", "stopped"])
        times = [h["at"] for h in data["history"]]
        self.assertEqual(times, sorted(times))
        self.assertEqual(data["latest_signal"], {"event": "blocked", "timestamp": "2026-12-08T10:40:00Z", "excerpt": "stuck"})

    def test_the_document_matches_the_published_schema(self):
        schema = json.loads((SCHEMAS / "session.schema.json").read_text())
        data = self.build([rec("lead-a")], "lead-a", [{"event": "turn_start", "timestamp": "2026-12-08T10:10:00Z"}])
        self.assertTrue(validate_subset(api.envelope(data), schema, schema))

    def test_a_specialist_names_its_lead(self):
        records = [rec("lead-a"), rec("spec-a", role="specialist:backend-engineer")]
        self.assertEqual(self.build(records, "spec-a")["session"]["parent"], "lead-a")

    def test_an_unknown_or_invalid_name_finds_nothing(self):
        self.assertIsNone(self.build([rec("lead-a")], "lead-b"))
        self.assertIsNone(self.build([rec("lead-a")], "../lead-a"))

    def test_nothing_private_is_added_to_the_listed_fields(self):
        data = self.build([rec("lead-a", command="never", prompt="never", cwd="/home/x/y")], "lead-a")
        self.assertNotIn("command", json.dumps(data))
        self.assertEqual(data["session"]["working_directory"], "y")

    def test_a_signal_excerpt_is_scrubbed(self):
        signal = {"event": "done", "timestamp": "2026-12-08T10:40:00Z", "excerpt": "password=hunter2 done"}
        data = self.build([rec("lead-a")], "lead-a", signal=signal)
        self.assertNotIn("hunter2", json.dumps(data))


def make_repo(test):
    work = Path(tempfile.mkdtemp(prefix="cdetail."))
    test.addCleanup(shutil.rmtree, work)
    (work / "scripts").mkdir()
    (work / ".nogging/state/sessions").mkdir(parents=True)
    (work / "stub").mkdir()
    (work / "bin").mkdir()
    shutil.copy(ROOT / "scripts/nogg", work / "scripts/nogg")
    shutil.copy(ROOT / "scripts/nogg_usage.py", work / "scripts/nogg_usage.py")
    os.symlink(ROOT / "scripts/lib", work / "scripts/lib")
    shutil.copy(ROOT / "package.json", work / "package.json")
    (work / "bin/herdr").write_text(f'#!/bin/sh\nexport HERDR_STUB_DIR={work}/stub\nexec {HERDR} "$@"\n')
    (work / "bin/herdr").chmod(0o755)
    subprocess.run(["bash", "-c", f'source "{ROOT}/scripts/lib/test-fixture-config.sh"; '
                    f'copy_host_config "{ROOT}/.nogging/config.json" "{work}/.nogging/config.json" tmux'], check=True)
    config = json.loads((work / ".nogging/config.json").read_text())
    config.update({"session_herdr_command": str(work / "bin/herdr"), "session_herdr_session": "cdetail",
                   "session_repository_root": str(work), "session_state_dir": ".nogging/state/sessions",
                   "session_log_rotation_depth": 3})
    (work / ".nogging/config.json").write_text(json.dumps(config))
    subprocess.run(["git", "init", "-q", str(work)], check=True)
    return work


def nogg(work, *args, extra_env=None):
    env = {k: v for k, v in os.environ.items() if not k.startswith(("NOGG_", "HERDR_")) and k not in ("TMUX", "NOGGING_ROOT")}
    env.update(NOGGING_ROOT=str(work), HERDR_STUB_DIR=str(work / "stub"), **(extra_env or {}))
    done = subprocess.run([str(work / "scripts/nogg"), "api", *args], cwd=work, env=env, capture_output=True,
                          text=True, timeout=60, stdin=subprocess.DEVNULL)
    return done.returncode, done.stdout, done.stderr


def snapshot(work):
    return sorted((str(p.relative_to(work)), p.stat().st_mtime_ns, p.stat().st_size)
                  for p in (work / ".nogging").rglob("*") if p.is_file())


class DetailCliTests(unittest.TestCase):
    def setUp(self):
        self.work = make_repo(self)
        self.sessions = self.work / ".nogging/state/sessions"

    def write(self, name, **extra):
        record = rec(name, state="stopped", ended_at="2026-12-08T11:00:00Z", **extra)
        (self.sessions / f"{name}.json").write_text(json.dumps(record))

    def test_an_ended_session_shows_its_log_across_a_rotation(self):
        self.write("lead-a")
        (self.sessions / "lead-a.log.2").write_text("first\n")
        (self.sessions / "lead-a.log.1").write_text("\x1b[32msecond\x1b[0m\n")
        (self.sessions / "lead-a.log").write_text("third password=hunter2\n")
        code, out, _ = nogg(self.work, "output", "lead-a")
        self.assertEqual(code, 0, out)
        document = json.loads(out)
        self.assertEqual(document["data"]["lines"][:2], ["first", "second"])
        self.assertNotIn("hunter2", out)
        schema = json.loads((SCHEMAS / "output.schema.json").read_text())
        self.assertTrue(validate_subset(document, schema, schema))
        code, out, _ = nogg(self.work, "output", "lead-a", "--lines", "1")
        last = json.loads(out)["data"]
        self.assertEqual(len(last["lines"]), 1)
        self.assertTrue(last["lines"][0].startswith("third"))
        self.assertTrue(last["truncated"])

    def test_the_session_document_has_history_and_signal(self):
        self.write("lead-a")
        events = [{"schema": 2, "timestamp": "2026-12-08T10:10:00Z", "session": "lead-a", "event": "turn_start"},
                  {"schema": 2, "timestamp": "2026-12-08T10:50:00Z", "session": "lead-a", "event": "done",
                   "excerpt": "PR open"}]
        (self.sessions / "lead-a.events.jsonl").write_text("".join(json.dumps(e) + "\n" for e in events))
        code, out, _ = nogg(self.work, "session", "lead-a")
        self.assertEqual(code, 0, out)
        document = json.loads(out)
        schema = json.loads((SCHEMAS / "session.schema.json").read_text())
        self.assertTrue(validate_subset(document, schema, schema), out)
        self.assertEqual([h["state"] for h in document["data"]["history"]], ["started", "working", "done", "stopped"])
        self.assertEqual(document["data"]["latest_signal"]["excerpt"], "PR open")

    def test_an_unknown_session_is_an_error(self):
        for verb in ("session", "output"):
            for name in ("sf-lead-nope-1", "../lead-a", "x" * 300):
                code, out, _ = nogg(self.work, verb, name)
                self.assertEqual(code, 1, (verb, name))
                self.assertEqual(json.loads(out)["error"]["code"], "unknown_session")

    def test_reading_changes_nothing(self):
        self.write("lead-a")
        (self.sessions / "lead-a.log").write_text("text\n")
        before = snapshot(self.work)
        nogg(self.work, "session", "lead-a")
        nogg(self.work, "output", "lead-a")
        self.assertEqual(snapshot(self.work), before)
        self.assertFalse((self.work / "stub/calls.log").exists() and " server" in (self.work / "stub/calls.log").read_text())

    def test_live_herdr_pane_text_is_shown(self):
        env = dict(os.environ, HERDR_STUB_DIR=str(self.work / "stub"))
        (self.work / "stub/socket_path").write_text(str(self.work / "stub/h.sock"))
        server = subprocess.Popen([str(HERDR), "--session", "cdetail", "server"], env=env,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.addCleanup(lambda: (server.terminate(), server.wait(5)))
        for _ in range(250):
            if (self.work / "stub/h.sock").exists():
                break
            import time
            time.sleep(0.02)
        created = subprocess.run([str(HERDR), "--session", "cdetail", "workspace", "create", "--label", "repo",
                                  "--cwd", "/tmp", "--no-focus"], env=env, check=True, capture_output=True, text=True)
        workspace = json.loads(created.stdout)["result"]["workspace"]["workspace_id"]
        import socket
        request = {"id": "x", "method": "layout.apply", "params": {"workspace_id": workspace, "root": {
            "type": "pane", "label": "lead-live", "cwd": "/tmp", "command": ["true"], "env": {"HERDR_AGENT": "claude"}}}}
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
            client.settimeout(3)
            client.connect(str(self.work / "stub/h.sock"))
            client.sendall((json.dumps(request) + "\n").encode())
            pane = json.loads(client.makefile("r").readline())["result"]["layout"]["root"]["pane_id"]
        (self.work / f"stub/pane-{pane}.txt").write_text("live line one\n\x1b[1mlive line two\x1b[0m\n")
        record = rec("lead-live", backend="herdr", backend_ref={
            "herdr_session": "cdetail", "pane_id": pane, "label": "lead-live", "socket_path": str(self.work / "stub/h.sock")})
        (self.sessions / "lead-live.json").write_text(json.dumps(record))
        (self.sessions / "lead-live.log").write_text("only in the log\n")
        code, out, _ = nogg(self.work, "output", "lead-live")
        self.assertEqual(code, 0, out)
        lines = json.loads(out)["data"]["lines"]
        self.assertEqual(lines[:2], ["live line one", "live line two"])
        self.assertNotIn("only in the log", lines)


if __name__ == "__main__":
    unittest.main()
