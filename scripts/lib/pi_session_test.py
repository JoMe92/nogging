"""Small tests for scripts/lib/pi_session.py (TASK-PIH-003): the session-file
resolver, the header identity checks, the concurrent owners and the readiness
marker identity. Temporary session roots and redacted fixture headers only."""
import importlib.util
import json
import os
import tempfile
import time
import unittest
from pathlib import Path

MODULE = Path(__file__).with_name("pi_session.py")
spec = importlib.util.spec_from_file_location("pi_session", MODULE)
ps = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ps)

SID = "0b7e6f4a-2c1d-4e8f-9a3b-5c6d7e8f9a0b"
OTHER = "1c8f7a5b-3d2e-4f9a-8b4c-6d7e8f9a0b1c"


def write_session(path, sid=SID, cwd="/work", **extra):
    """A fixture file: a header, one entry without any prompt text."""
    path.parent.mkdir(parents=True, exist_ok=True)
    header = {"type": "session", "version": 3, "id": sid, "timestamp": "2026-12-12T09:00:00.000Z",
              "cwd": cwd, **extra}
    path.write_text(json.dumps(header) + "\n" + json.dumps({"type": "model_change", "id": "e1"}) + "\n")
    return path


class Roots(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.home = self.base / "home"
        self.work = self.base / "work"
        self.work.mkdir(parents=True)
        self.record = {"pi_session_id": SID, "working_dir": str(self.work)}

    def tearDown(self):
        self.tmp.cleanup()

    def default_file(self, cwd=None, agent=None):
        agent = agent or self.home / ".pi" / "agent"
        cwd = str(cwd or self.work)
        encoded = "--" + cwd.lstrip("/").replace("/", "-") + "--"
        return write_session(agent / "sessions" / encoded / f"2026-12-12T09-00-00-000Z_{SID}.jsonl",
                             cwd=cwd)

    def resolve(self, env=None, record=None):
        return ps.resolve_session_file(record or self.record, env or {}, str(self.home))

    def test_default_root_is_the_agent_directory_sessions(self):
        found = self.default_file()
        self.assertEqual(self.resolve(), found)

    def test_agent_dir_variable_moves_the_default_root(self):
        agent = self.base / "agent"
        found = self.default_file(agent=agent)
        self.assertEqual(self.resolve({ps.ENV_AGENT_DIR: str(agent)}), found)

    def test_global_session_dir_setting(self):
        agent = self.home / ".pi" / "agent"
        agent.mkdir(parents=True)
        (agent / "settings.json").write_text(json.dumps({"sessionDir": "~/pi-sessions"}))
        found = write_session(self.home / "pi-sessions" / f"x_{SID}.jsonl", cwd=str(self.work))
        self.assertEqual(self.resolve(), found)

    def test_a_project_session_dir_is_honoured(self):
        """Relative to the working directory, before the global setting and the default."""
        agent = self.home / ".pi" / "agent"
        agent.mkdir(parents=True)
        (agent / "settings.json").write_text(json.dumps({"sessionDir": str(self.base / "global")}))
        write_session(self.base / "global" / f"g_{SID}.jsonl", cwd=str(self.work))
        self.default_file()
        (self.work / ".pi").mkdir()
        (self.work / ".pi" / "settings.json").write_text(json.dumps({"sessionDir": "local/sessions"}))
        found = write_session(self.work / "local" / "sessions" / f"p_{SID}.jsonl", cwd=str(self.work))
        self.assertEqual(self.resolve(), found)
        root, layout, source = ps.session_root(self.record, {}, str(self.home))
        self.assertEqual((root, layout), (self.work / "local" / "sessions", "flat"))
        self.assertIn("project", source)

    def test_environment_wins_over_settings(self):
        (self.work / ".pi").mkdir()
        (self.work / ".pi" / "settings.json").write_text(json.dumps({"sessionDir": "local"}))
        write_session(self.work / "local" / f"p_{SID}.jsonl", cwd=str(self.work))
        found = write_session(self.base / "env" / f"e_{SID}.jsonl", cwd=str(self.work))
        self.assertEqual(self.resolve({ps.ENV_SESSION_DIR: str(self.base / "env")}), found)

    def test_the_recorded_session_dir_wins_over_the_environment(self):
        """CLI over environment, as in Pi: the --session-dir a resume passed is recorded."""
        write_session(self.base / "env" / f"e_{SID}.jsonl", cwd=str(self.work))
        found = write_session(self.base / "cli" / f"c_{SID}.jsonl", cwd=str(self.work))
        record = dict(self.record, pi_session_dir=str(self.base / "cli"))
        self.assertEqual(self.resolve({ps.ENV_SESSION_DIR: str(self.base / "env")}, record), found)

    def test_the_recorded_launch_environment_is_used(self):
        found = write_session(self.base / "env" / f"e_{SID}.jsonl", cwd=str(self.work))
        record = dict(self.record, pi_launch_env={ps.ENV_SESSION_DIR: str(self.base / "env")})
        self.assertEqual(ps.resolve_session_file(record, {}, str(self.home)), found)
        # An empty recorded environment means the launch had none: the current one is ignored.
        record = dict(self.record, pi_launch_env={})
        with self.assertRaises(ps.PiSessionError):
            ps.resolve_session_file(record, {ps.ENV_SESSION_DIR: str(self.base / "env")}, str(self.home))

    def test_the_recorded_file_is_used_without_any_search(self):
        found = write_session(self.base / "anywhere" / f"r_{SID}.jsonl", cwd=str(self.work))
        self.default_file()
        record = dict(self.record, pi_session_file=str(found))
        self.assertEqual(self.resolve(record=record), found)

    def test_a_recorded_file_that_is_gone_refuses(self):
        record = dict(self.record, pi_session_file=str(self.base / f"gone_{SID}.jsonl"))
        self.default_file()
        with self.assertRaisesRegex(ps.PiSessionError, "no longer exists"):
            self.resolve(record=record)

    def test_a_recorded_file_of_another_id_refuses(self):
        record = dict(self.record, pi_session_file=str(self.base / f"x_{OTHER}.jsonl"))
        with self.assertRaisesRegex(ps.PiSessionError, "not named for session"):
            self.resolve(record=record)

    def test_no_match_says_launch_cold(self):
        with self.assertRaisesRegex(ps.PiSessionError, "no recorded messages, launch it cold"):
            self.resolve()

    def test_two_matches_refuse(self):
        self.default_file()
        self.default_file(cwd=self.base / "elsewhere")
        with self.assertRaisesRegex(ps.PiSessionError, "has 2 session files"):
            self.resolve()

    def test_recency_is_never_used(self):
        """A newer file of another session in the same directory is never chosen."""
        found = self.default_file()
        newer = write_session(found.parent / f"2026-12-12T10-00-00-000Z_{OTHER}.jsonl", sid=OTHER,
                              cwd=str(self.work))
        later = time.time() + 60
        os.utime(newer, (later, later))
        self.assertEqual(self.resolve(), found)
        with self.assertRaises(ps.PiSessionError):
            self.resolve(record=dict(self.record, pi_session_id="2d9a8b6c-4e3f-4a0b-9c5d-7e8f9a0b1c2d"))

    def test_a_relative_agent_dir_is_relative_to_the_working_directory(self):
        found = self.default_file(agent=self.work / "agent-home")
        self.assertEqual(self.resolve({ps.ENV_AGENT_DIR: "agent-home"}), found)

    def test_an_invalid_id_refuses(self):
        for bad in ("latest", SID.upper(), SID.replace("-", ""), None, ""):
            with self.assertRaises(ps.PiSessionError):
                ps.validate_session_id(bad)
        self.assertEqual(ps.validate_session_id(SID), SID)


class PiLookup(unittest.TestCase):
    """What Pi 1.4.0 itself opens for `--session-id <id> --session-dir <dir>`."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.work = self.base / "work"
        self.work.mkdir()
        self.flat = self.base / "flat"
        self.default = self.base / "agent" / "sessions" / "--default--"

    def tearDown(self):
        self.tmp.cleanup()

    def lookup(self, directory, file, default=None):
        ps.check_pi_lookup(directory, SID, str(self.work), file, default or self.default)

    def test_the_verified_file_is_the_one_pi_opens(self):
        file = write_session(self.flat / f"a_{SID}.jsonl", cwd=str(self.work))
        write_session(self.flat / f"b_{OTHER}.jsonl", sid=OTHER, cwd=str(self.work))
        self.lookup(self.flat, file)

    def test_a_linked_cwd_in_a_configured_directory_refuses(self):
        """Pi compares the cwd as text there and would create a new session."""
        link = self.base / "link"
        link.symlink_to(self.work)
        file = write_session(self.flat / f"a_{SID}.jsonl", cwd=str(link))
        with self.assertRaisesRegex(ps.PiSessionError, "as text"):
            self.lookup(self.flat, file)

    def test_a_linked_cwd_in_the_default_directory_is_opened(self):
        link = self.base / "link"
        link.symlink_to(self.work)
        file = write_session(self.default / f"a_{SID}.jsonl", cwd=str(link))
        self.lookup(self.default, file, self.default)

    def test_another_file_with_the_id_in_its_header_refuses(self):
        file = write_session(self.flat / f"a_{SID}.jsonl", cwd=str(self.work))
        write_session(self.flat / "renamed.jsonl", cwd=str(self.work))
        with self.assertRaisesRegex(ps.PiSessionError, "2 files"):
            self.lookup(self.flat, file)

    def test_a_file_pi_would_not_find_refuses(self):
        file = write_session(self.base / "elsewhere" / f"a_{SID}.jsonl", cwd=str(self.work))
        self.flat.mkdir()
        with self.assertRaisesRegex(ps.PiSessionError, "would not open"):
            self.lookup(self.flat, file)


class Headers(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.work = self.base / "work"
        self.work.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def check(self, path, workdir=None):
        ps.check_header(ps.read_header(path), SID, str(workdir or self.work), path)

    def test_the_own_session_passes(self):
        self.check(write_session(self.base / f"a_{SID}.jsonl", cwd=str(self.work)))

    def test_a_link_to_the_working_directory_is_the_same_directory(self):
        link = self.base / "link"
        link.symlink_to(self.work)
        self.check(write_session(self.base / f"a_{SID}.jsonl", cwd=str(link)))

    def test_resume_refuses_another_worktree(self):
        other = self.base / "other-worktree"
        path = write_session(self.base / f"a_{SID}.jsonl", cwd=str(other))
        with self.assertRaises(ps.PiSessionError) as caught:
            self.check(path)
        self.assertIn(str(other), str(caught.exception))
        self.assertIn(str(self.work), str(caught.exception))

    def test_resume_refuses_an_unexpected_fork(self):
        path = write_session(self.base / f"a_{SID}.jsonl", cwd=str(self.work),
                             parentSession=str(self.base / f"p_{OTHER}.jsonl"))
        with self.assertRaisesRegex(ps.PiSessionError, "fork"):
            self.check(path)

    def test_another_id_in_the_header_refuses(self):
        path = write_session(self.base / f"a_{SID}.jsonl", sid=OTHER, cwd=str(self.work))
        with self.assertRaisesRegex(ps.PiSessionError, "belongs to session"):
            self.check(path)

    def test_an_empty_file_refuses(self):
        path = self.base / f"a_{SID}.jsonl"
        path.write_text("")
        with self.assertRaisesRegex(ps.PiSessionError, "empty"):
            ps.read_header(path)

    def test_no_header_refuses(self):
        path = self.base / f"a_{SID}.jsonl"
        path.write_text(json.dumps({"type": "message"}) + "\n")
        with self.assertRaisesRegex(ps.PiSessionError, "no session header"):
            ps.read_header(path)
        path.write_text("not json\n")
        with self.assertRaisesRegex(ps.PiSessionError, "no session header"):
            ps.read_header(path)

    def test_a_linked_session_file_refuses(self):
        real = write_session(self.base / "real.jsonl", cwd=str(self.work))
        link = self.base / f"a_{SID}.jsonl"
        link.symlink_to(real)
        with self.assertRaisesRegex(ps.PiSessionError, "cannot open"):
            ps.read_header(link)


ALIVE = {4242: "1001", 4343: "2002"}


def alive(pid):
    return pid in ALIVE


def start_of(pid):
    return ALIVE.get(pid)


def marker(pid=4242, start="1001", sid=SID, written="2026-12-12T09:00:05+00:00", file=None):
    return {"protocol": 1, "pid": pid, "start_time": start, "pi_session_id": sid,
            "session_file": file, "written_at": written}


class Owners(unittest.TestCase):
    def owner(self, records=(), markers=(), herdr=(), file=None):
        return ps.concurrent_owner(SID, records=records, markers=markers, herdr_agents=herdr,
                                   alive=alive, start_of=start_of, file=file)

    def test_nobody_holds_it(self):
        records = [{"name": "sf-old", "state": "stopped", "pi_session_id": SID},
                   {"name": "sf-other", "state": "running", "pi_session_id": OTHER}]
        self.assertIsNone(self.owner(records, [("m", marker(sid=OTHER))], [{"kind": "id", "value": OTHER}]))

    def test_resume_refuses_a_concurrent_owner_record(self):
        found = self.owner([{"name": "sf-live", "state": "running", "pi_session_id": SID}])
        self.assertIn("sf-live", found)

    def test_resume_refuses_a_live_marker(self):
        self.assertIn("4242", self.owner(markers=[("/s/x.pi-inbox/ready.json", marker())]))

    def test_a_dead_or_reused_marker_process_is_no_owner(self):
        self.assertIsNone(self.owner(markers=[("m", marker(pid=999))]))
        self.assertIsNone(self.owner(markers=[("m", marker(start="other"))]))
        self.assertIsNone(self.owner(markers=[("m", {"pi_session_id": SID})]))

    def test_resume_refuses_a_herdr_agent_state(self):
        found = self.owner(herdr=[{"pane_id": "w1:p3", "kind": "id", "value": SID, "herdr_session": "nogging"}])
        self.assertIn("herdr pane w1:p3", found)
        path = f"/home/x/.pi/agent/sessions/--w--/2026-12-12T09-00-00-000Z_{SID}.jsonl"
        self.assertIn("herdr pane w1:p4", self.owner(herdr=[{"pane_id": "w1:p4", "kind": "path", "value": path}]))
        self.assertIn("herdr pane w1:p5", self.owner(herdr=[{"pane_id": "w1:p5", "kind": "new", "value": path}]))

    def test_a_herdr_pane_id_never_stands_in_for_the_session(self):
        self.assertIsNone(self.owner(herdr=[{"pane_id": SID, "label": SID}]))
        self.assertIsNone(self.owner(herdr=[{"pane_id": "w1:p6", "kind": "id", "value": f"x_{SID}.jsonl"}]))

    def test_a_marker_of_another_pid_namespace_is_no_owner(self):
        found = ps.concurrent_owner(SID, records=(), markers=[("m", dict(marker(), pid_ns="pid:[1]"))],
                                    herdr_agents=(), alive=alive, start_of=start_of, pid_ns="pid:[2]")
        self.assertIsNone(found)

    # SPEC-vomy: an OpenSpec-fenced Pi is PID 3 of its fence's namespace pid:[9]
    # and 4242 seen from here (pid:[1]).
    def fenced(self, seen):
        return ps.concurrent_owner(SID, records=(), markers=[("m", marker(pid=3) | {"pid_ns": "pid:[9]"})],
                                   herdr_agents=(), alive=alive, start_of=start_of, pid_ns="pid:[1]",
                                   locate=lambda pid, ns: seen.get((pid, ns)))

    def test_resume_refuses_a_live_fenced_marker(self):
        self.assertIn("Pi process 3", self.fenced({(3, "pid:[9]"): 4242}))

    def test_a_fenced_marker_whose_process_is_gone_or_reused_is_no_owner(self):
        self.assertIsNone(self.fenced({}))
        self.assertIsNone(self.fenced({(3, "pid:[9]"): 4343}), "4343 has another start time")
        self.assertIsNone(self.fenced({(3, "pid:[9]"): 999}), "999 is not running")


class Identity(unittest.TestCase):
    record = {"pi_session_id": SID, "started_at": "2026-12-12T09:00:00+00:00"}

    def identity(self, value, record=None):
        return ps.marker_identity(value, record or self.record, alive=alive, start_of=start_of)

    def test_no_marker_yet(self):
        self.assertEqual(self.identity(None)[0], "absent")

    def test_a_stale_marker_is_not_trusted(self):
        self.assertEqual(self.identity(marker(pid=999))[0], "absent")
        self.assertEqual(self.identity(marker(start="other"))[0], "absent")
        self.assertEqual(self.identity(marker(written="2026-12-12T08:59:00+00:00"))[0], "absent")

    def test_the_recorded_session_matches(self):
        self.assertEqual(self.identity(marker(file="/s/a.jsonl")), ("match", "/s/a.jsonl"))

    def test_a_marker_without_a_session_id_proves_nothing(self):
        self.assertEqual(self.identity(marker(sid=None))[0], "absent")

    def test_a_marker_of_another_pid_namespace_proves_nothing(self):
        verdict = ps.marker_identity(dict(marker(), pid_ns="pid:[1]"), self.record, alive=alive,
                                     start_of=start_of, pid_ns="pid:[2]")[0]
        self.assertEqual(verdict, "absent")

    def test_a_fenced_marker_proves_its_identity_through_its_host_pid(self):
        fenced = dict(marker(pid=3, file="/s/a.jsonl"), pid_ns="pid:[9]")
        def identity(seen):
            return ps.marker_identity(fenced, self.record, alive=alive, start_of=start_of, pid_ns="pid:[1]",
                                      locate=lambda pid, ns: seen.get((pid, ns)))
        self.assertEqual(identity({(3, "pid:[9]"): 4242}), ("match", "/s/a.jsonl"))
        self.assertEqual(identity({})[0], "absent", "a fenced Pi no longer running proves nothing")
        self.assertEqual(identity({(3, "pid:[9]"): 4343})[0], "absent", "nor one whose PID was reused")
        unfenced = ps.marker_identity(marker(file="/s/a.jsonl") | {"pid_ns": "pid:[1]"}, self.record,
                                      alive=alive, start_of=start_of, pid_ns="pid:[1]",
                                      locate=lambda pid, ns: self.fail("a marker of this namespace was located"))
        self.assertEqual(unfenced, ("match", "/s/a.jsonl"))

    def test_a_resumed_session_that_opens_another_id(self):
        verdict, detail = self.identity(marker(sid=OTHER))
        self.assertEqual(verdict, "mismatch")
        self.assertIn(OTHER, detail)

    def test_a_resumed_session_that_opens_another_file(self):
        record = dict(self.record, pi_session_file=f"/s/a_{SID}.jsonl")
        verdict, detail = self.identity(marker(file=f"/t/b_{SID}.jsonl"), record)
        self.assertEqual(verdict, "mismatch")
        self.assertIn("/t/b_", detail)


CLONE = "2d9a8b6c-4e3f-4a0b-9c5d-7e8f9a0b1c2d"
CLONE2 = "3e0b9c7d-5f4a-4b1c-8d6e-8f9a0b1c2d3e"


class Forks(unittest.TestCase):
    """The forks and clones a session's own readiness marker reports (SPEC-p2qe)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name) / "sessions"
        self.work = Path(self.tmp.name) / "work"
        self.work.mkdir(parents=True)
        self.base = write_session(self.dir / f"2026-12-12T09-00-00-000Z_{SID}.jsonl", cwd=str(self.work))
        self.record = {"pi_session_id": SID, "working_dir": str(self.work),
                       "started_at": "2026-12-12T09:00:00+00:00"}

    def tearDown(self):
        self.tmp.cleanup()

    def fork(self, sid, parent, directory=None, **extra):
        path = (directory or self.dir) / f"2026-12-12T09-30-00-000Z_{sid}.jsonl"
        extra.setdefault("cwd", str(self.work))
        return write_session(path, sid=sid, parentSession=str(parent), **extra)

    def forks(self, file, sid, known=(), **fields):
        value = dict(marker(sid=sid, file=str(file)), **fields)
        return ps.reported_forks(value, self.record, self.base, known)

    def test_a_clone_of_the_recorded_file_is_followed(self):
        clone = self.fork(CLONE, self.base)
        self.assertEqual(self.forks(clone, CLONE), [(CLONE, str(clone))])

    def test_the_recorded_file_itself_or_one_followed_before_adds_nothing(self):
        clone = self.fork(CLONE, self.base)
        self.assertEqual(self.forks(self.base, SID), [])
        self.assertEqual(self.forks(clone, CLONE, known=[str(clone)]), [])

    def test_a_clone_of_a_clone_brings_the_file_between(self):
        clone = self.fork(CLONE, self.base)
        again = self.fork(CLONE2, clone)
        self.assertEqual(self.forks(again, CLONE2), [(CLONE, str(clone)), (CLONE2, str(again))])
        self.assertEqual(self.forks(again, CLONE2, known=[str(clone)]), [(CLONE2, str(again))])

    def test_a_marker_of_a_dead_process_still_counts_once_written_after_the_launch(self):
        clone = self.fork(CLONE, self.base)
        self.assertEqual(self.forks(clone, CLONE, pid=999), [(CLONE, str(clone))])
        self.assertEqual(self.forks(clone, CLONE, written_at="2026-12-12T08:59:00+00:00"), [])
        self.assertEqual(ps.reported_forks(None, self.record, self.base), [])

    def test_a_new_session_or_a_fork_of_another_file_is_not_followed(self):
        fresh = write_session(self.dir / f"2026-12-12T09-30-00-000Z_{CLONE}.jsonl", sid=CLONE,
                              cwd=str(self.work))
        self.assertEqual(self.forks(fresh, CLONE), [])
        stranger = write_session(self.dir / f"2026-12-12T08-00-00-000Z_{OTHER}.jsonl", sid=OTHER,
                                 cwd=str(self.work))
        self.assertEqual(self.forks(self.fork(CLONE2, stranger), CLONE2), [])

    def test_a_file_that_does_not_prove_it_is_this_sessions_fork_is_refused(self):
        clone = self.fork(CLONE, self.base)
        self.assertEqual(self.forks(clone, CLONE2), [], "the marker's ID is not the file's")
        elsewhere = self.fork(CLONE, self.base, directory=Path(self.tmp.name) / "other")
        self.assertEqual(self.forks(elsewhere, CLONE), [], "not beside the recorded file")
        moved = self.fork(CLONE2, self.base, cwd=str(Path(self.tmp.name)))
        self.assertEqual(self.forks(moved, CLONE2), [], "another working directory")
        wrong = self.dir / f"2026-12-12T09-40-00-000Z_{CLONE2}.jsonl"
        write_session(wrong, sid=OTHER, cwd=str(self.work), parentSession=str(self.base))
        self.assertEqual(self.forks(wrong, CLONE2), [], "the header names another session")
        link = self.dir / f"2026-12-12T09-50-00-000Z_{CLONE2}.jsonl"
        link.symlink_to(clone)
        self.assertEqual(self.forks(link, CLONE2), [], "a link is never read")
        self.assertEqual(self.forks(f"x_{CLONE}.jsonl", CLONE), [], "a relative path")

    def test_a_parent_loop_ends(self):
        first = self.dir / f"2026-12-12T09-30-00-000Z_{CLONE}.jsonl"
        second = self.fork(CLONE2, first)
        write_session(first, sid=CLONE, cwd=str(self.work), parentSession=str(second))
        self.assertEqual(self.forks(second, CLONE2), [])


class OwnedJson(unittest.TestCase):
    def test_only_a_private_regular_file_is_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            good = base / "ready.json"
            good.write_text(json.dumps(marker()))
            good.chmod(0o600)
            self.assertEqual(ps.read_owned_json(good)["pid"], 4242)
            good.chmod(0o666)
            self.assertIsNone(ps.read_owned_json(good))
            good.chmod(0o600)
            link = base / "link.json"
            link.symlink_to(good)
            self.assertIsNone(ps.read_owned_json(link))
            big = base / "big.json"
            big.write_text(json.dumps({"x": "y" * 5000}))
            big.chmod(0o600)
            self.assertIsNone(ps.read_owned_json(big))
            self.assertIsNone(ps.read_owned_json(base / "absent.json"))
            self.assertEqual(ps.marker_path(base / "sf-a.json", "sf-a"),
                             base / "sf-a.pi-inbox" / "ready.json")


class HerdrAgentSessions(unittest.TestCase):
    """The herdr backend's read-only query behind the herdr owner rule."""

    def backend(self, replies):
        import sys
        sys.path.insert(0, str(MODULE.parent))
        from session_backend_herdr import HerdrBackend
        calls = []

        def run(*argv, check=False, timeout=None):
            calls.append(argv)
            namespace, command = argv[2], argv[3:]
            out, code = replies(namespace, command)
            return type("R", (), {"stdout": out, "stderr": "", "returncode": code})()

        return HerdrBackend({"session_herdr_command": "herdr"}, run), calls

    @staticmethod
    def status(running):
        return "server:\n  status: " + ("running" if running else "not running") + "\n"

    def test_reports_only_agents_with_a_session(self):
        """On the captured herdr 0.9.5 `agent list` shape (nested `agent_session`)."""
        listing = (MODULE.parent.parent / "fixtures/herdr/spike/json/agent-list-session.json").read_text()

        def replies(namespace, command):
            if command == ("status",):
                return self.status(namespace == "nogging"), 0
            return listing, 0
        backend, calls = self.backend(replies)
        found = backend.agent_sessions(["other", "nogging"])
        self.assertEqual(found[0], {"herdr_session": "nogging", "pane_id": "w1:p9", "agent": "pi",
                                    "kind": "id", "value": SID})
        self.assertEqual([a["pane_id"] for a in found], ["w1:p9", "w1:p8"])
        self.assertNotIn(("agent", "list"), [c[3:] for c in calls if c[2] == "other"])
        owner = ps.concurrent_owner(SID, records=(), markers=(), herdr_agents=found,
                                    alive=alive, start_of=start_of)
        self.assertIn("herdr pane w1:p9", owner)

    def test_an_unreadable_running_server_raises(self):
        def replies(namespace, command):
            if command == ("status",):
                return self.status(True), 0
            return "not json", 0
        backend, _ = self.backend(replies)
        from session_backend import BackendError
        with self.assertRaises(BackendError):
            backend.agent_sessions()


if __name__ == "__main__":
    unittest.main()
