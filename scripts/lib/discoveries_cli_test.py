"""Small tests for `nogg discoveries` and the acknowledgement ledger module
(architecture-improvement-verb-groups TASK-AVG-004): the earliest timestamp wins, a malformed
ledger refuses, an unknown `--show` id exits 1, the delegates in scripts/nogg give the module's
result, and a missing module fails naming itself."""
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from pathlib import Path
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import discoveries_cli


def host(tmp, listed=(), stamp="2026-12-21T05:00:00+00:00"):
    shared = Path(tmp) / "shared"
    local = Path(tmp) / "local"
    shared.mkdir(); local.mkdir()

    def data_dir(path):
        Path(path).mkdir(parents=True, exist_ok=True)
        return Path(path)

    return SimpleNamespace(
        ROOT=Path(tmp), STATE=local, CFG={"beads_command": "bd"}, BEAD_STATUSES="open,closed",
        canonical_repository_state=lambda root: {"state_dir": str(shared)},
        data_dir=data_dir, now=lambda: stamp,
        run=lambda *a, **k: SimpleNamespace(stdout=json.dumps(list(listed))),
        labels=lambda issue: issue.get("labels") or [],
        issue_id=lambda issue: issue.get("id"))


class LedgerTest(unittest.TestCase):
    def test_the_earliest_timestamp_wins(self):
        with tempfile.TemporaryDirectory() as tmp:
            h = host(tmp)
            (h.STATE / "acknowledged-discoveries.json").write_text(
                json.dumps({"SPEC-a": "2026-01-01T00:00:00+00:00"}))
            (Path(tmp) / "shared/acknowledged-discoveries.json").write_text(
                json.dumps({"SPEC-a": "2026-06-01T00:00:00+00:00"}))
            merged = discoveries_cli.load_ack(h)
            self.assertEqual(merged["SPEC-a"], "2026-01-01T00:00:00+00:00")
            backups = list((Path(tmp) / "shared/acknowledged-discoveries.backups").iterdir())
            self.assertEqual(len(backups), 2)

    def test_a_new_acknowledgement_keeps_an_earlier_one(self):
        with tempfile.TemporaryDirectory() as tmp:
            h = host(tmp)
            ledger = discoveries_cli.acknowledgement_ledger(h)
            ledger.write_text(json.dumps({"SPEC-a": "2026-01-01T00:00:00+00:00"}))
            with contextlib.redirect_stdout(io.StringIO()):
                discoveries_cli.ack_discoveries(h, ["SPEC-a", "SPEC-b"])
            data = json.loads(ledger.read_text())
            self.assertEqual(data, {"SPEC-a": "2026-01-01T00:00:00+00:00",
                                    "SPEC-b": "2026-12-21T05:00:00+00:00"})

    def test_a_malformed_ledger_refuses(self):
        with tempfile.TemporaryDirectory() as tmp:
            h = host(tmp)
            ledger = discoveries_cli.acknowledgement_ledger(h)
            for bad in (b"[]", b"{not json", b'{"SPEC-a": 7}', b'{"": "x"}'):
                ledger.write_bytes(bad)
                with self.assertRaisesRegex(RuntimeError, "is malformed"):
                    discoveries_cli.ack_discoveries(h, ["SPEC-b"])
                self.assertEqual(ledger.read_bytes(), bad)

    def test_a_damaged_backup_refuses(self):
        with tempfile.TemporaryDirectory() as tmp:
            h = host(tmp)
            ledger = discoveries_cli.acknowledgement_ledger(h)
            ledger.write_text(json.dumps({"SPEC-a": "2026-01-01T00:00:00+00:00"}))
            with contextlib.redirect_stdout(io.StringIO()):
                discoveries_cli.ack_discoveries(h, ["SPEC-b"])
            backup = next((Path(tmp) / "shared/acknowledged-discoveries.backups").iterdir())
            backup.write_text("tampered")
            ledger.write_text(json.dumps({"SPEC-a": "2026-01-01T00:00:00+00:00"}))
            with self.assertRaisesRegex(RuntimeError, "is damaged"):
                discoveries_cli.ack_discoveries(h, ["SPEC-c"])


class ShowTest(unittest.TestCase):
    def test_an_unknown_show_id_exits_1(self):
        listed = [{"id": "SPEC-a", "status": "open", "title": "found", "labels": ["discovery"],
                   "notes": "line one"}]
        with tempfile.TemporaryDirectory() as tmp:
            h = host(tmp, listed)
            out, err = io.StringIO(), io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = discoveries_cli.show_discoveries(h, ["SPEC-a", "SPEC-zz"])
            self.assertEqual(code, 1)
            self.assertIn("[open] SPEC-a  found", out.getvalue())
            self.assertIn("SPEC-zz is not a discovery-labelled Bead", err.getvalue())
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(discoveries_cli.show_discoveries(h, ["SPEC-a"]), 0)


def bare_copy(tmp, with_module):
    scripts = Path(tmp) / "scripts"
    (scripts / "lib").mkdir(parents=True)
    (Path(tmp) / ".nogging").mkdir()
    (Path(tmp) / ".nogging/config.json").write_text("{}\n")
    shutil.copy(HERE.parent / "nogg", scripts / "nogg")
    if with_module:
        shutil.copy(HERE / "discoveries_cli.py", scripts / "lib" / "discoveries_cli.py")
    return scripts / "nogg"


class DelegateTest(unittest.TestCase):
    PROBE = ("import sys; from importlib.machinery import SourceFileLoader as L; "
             "m = L('n', sys.argv[1]).load_module()\n"
             "p = m.Path(sys.argv[2]); p.write_text('[]')\n"
             "try: m.read_acknowledgements(p)\n"
             "except RuntimeError as e: print(e)")

    def run_probe(self, with_module):
        with tempfile.TemporaryDirectory() as tmp:
            nogg = bare_copy(tmp, with_module)
            env = {**os.environ, "NOGGING_ROOT": tmp, "PYTHONDONTWRITEBYTECODE": "1"}
            return subprocess.run([sys.executable, "-c", self.PROBE, str(nogg),
                                   str(Path(tmp) / "ledger.json")],
                                  capture_output=True, text=True, env=env)

    def test_the_delegate_refuses_as_the_module_does(self):
        out = self.run_probe(True)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "ledger.json"
            path.write_text("[]")
            with self.assertRaises(RuntimeError) as direct:
                discoveries_cli.read_acknowledgements(path)
        self.assertIn("is malformed; restore or repair it before acknowledging", out.stdout, out.stderr)
        self.assertIn("is malformed; restore or repair it before acknowledging", str(direct.exception))

    def test_a_missing_module_fails_naming_itself(self):
        out = self.run_probe(False)
        self.assertIn("scripts/lib/discoveries_cli.py is not installed", out.stdout, out.stderr)


if __name__ == "__main__":
    unittest.main()
