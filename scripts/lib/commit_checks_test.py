"""Small tests: the commit-check modules and scripts/nogg's use of them (TASK-AIE-002).

`writer-check`, `task-tick-check` and `fast-lane-check` decide in small modules under
scripts/lib; scripts/nogg imports their names back, so each name has one definition, and
each module imports only the standard library and its named siblings.
"""
import ast
import contextlib
import importlib.machinery
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

LIB = Path(__file__).resolve().parent
NOGG = LIB.parent / "nogg"
SIBLINGS = {"openspec_guard", "plan_records", "task_tick", "writer_check", "fast_lane", "ceremony",
            "writer_authority", "testing_diff"}
MOVED = {
    "plan_records": ("TASK_RE", "changes", "task_map", "tick_task_bytes", "MappingDiagnostic", "BeadMapping",
                     "issue_id", "classify_mapping", "mapping"),
    "task_tick": ("TaskTickRefusal", "_git_out", "_task_tick_state_dir", "_task_file_facts", "_closed_bead",
                  "_bead_mapping_for_tick", "_assigned_bead_refusal", "_write_task_tick_proof",
                  "_tick_and_stage", "task_tick_check"),
    "writer_check": ("_sync_commit_proof_path", "_record_sync_commit", "process_cmdline", "_process_ancestors",
                     "_is_sync_command", "_lock_age", "_planning_writer_refusal", "_sync_writer_refusal",
                     "writer_check"),
    "fast_lane": ("ceremony_mode", "fast_lane_bead", "bead_record", "fast_lane_merge_point",
                  "fast_lane_finding", "fast_lane_check"),
}


def load_nogg():
    os.environ.pop("NOGGING_ROOT", None)
    return importlib.machinery.SourceFileLoader("nogg_commit_checks", str(NOGG)).load_module()


class OneDefinition(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.nogg = load_nogg()

    def test_nogg_names_are_the_module_objects(self):
        for module, names in MOVED.items():
            for name in names:
                with self.subTest(name=name):
                    self.assertIs(getattr(self.nogg, name), getattr(sys.modules[module], name))
                    self.assertEqual(sys.modules[module].__file__, str(LIB / f"{module}.py"))

    def test_nogg_source_defines_none_of_them(self):
        tree = ast.parse(NOGG.read_text())
        defined = {node.name for node in tree.body
                   if isinstance(node, (ast.FunctionDef, ast.ClassDef))}
        assigned = {target.id for node in tree.body if isinstance(node, ast.Assign)
                    for target in node.targets if isinstance(target, ast.Name)}
        for names in MOVED.values():
            for name in names:
                with self.subTest(name=name):
                    self.assertNotIn(name, defined)
                    self.assertNotIn(name, assigned)

    def test_the_tick_record_writer_and_check_share_one_state_directory(self):
        self.assertIs(self.nogg._TASK_TICK_HOOK_INDEX, sys.modules["task_tick"]._TASK_TICK_HOOK_INDEX)
        self.assertIs(sys.modules["writer_check"]._task_tick_state_dir, self.nogg._task_tick_state_dir)


class Imports(unittest.TestCase):
    def test_each_module_imports_only_the_standard_library_and_named_siblings(self):
        for module in MOVED:
            tree = ast.parse((LIB / f"{module}.py").read_text())
            for node in ast.walk(tree):
                names = ([alias.name for alias in node.names] if isinstance(node, ast.Import)
                         else [node.module] if isinstance(node, ast.ImportFrom) else [])
                for name in names:
                    top = name.split(".")[0]
                    with self.subTest(module=module, name=name):
                        self.assertTrue(top in SIBLINGS or top in sys.stdlib_module_names or top == "__future__",
                                        f"{module} imports {name}")
                        self.assertNotIn(top, ("marshal", "nogg_launch", "importlib"))

    def test_no_module_reads_a_path_at_import_time(self):
        allowed = {"compile", "dataclass"}  # re.compile and the dataclass decorator only
        for module in MOVED:
            tree = ast.parse((LIB / f"{module}.py").read_text())
            for node in tree.body:
                if isinstance(node, (ast.Import, ast.ImportFrom)):
                    continue
                scope = node.decorator_list if isinstance(node, (ast.FunctionDef, ast.ClassDef)) else [node]
                for call in (c for part in scope for c in ast.walk(part) if isinstance(c, ast.Call)):
                    name = getattr(call.func, "attr", None) or getattr(call.func, "id", None)
                    with self.subTest(module=module, line=call.lineno):
                        self.assertIn(name, allowed, f"{module} calls {name} at import time")

class TaskDoneDecision(unittest.TestCase):
    """beads-owned-status, Decision 2: `task-done` decides from the tracker's answer and the
    plan, starts no process but `bd show`, opens no broker socket and writes nothing."""

    @classmethod
    def setUpClass(cls):
        cls.nogg = load_nogg()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / "openspec/changes/fix").mkdir(parents=True)
        (self.root / "openspec/changes/fix/tasks.md").write_text(
            "# Tasks\n\n- [ ] TASK-FIX-001 one\n- [x] TASK-FIX-002 ticked before Beads owned status\n"
            "- [ ] TASK-FIX-003 twice\n- [ ] TASK-FIX-003 twice again\n")
        saved = self.nogg.ROOT, self.nogg.CFG
        self.addCleanup(lambda: setattr(self.nogg, "ROOT", saved[0]) or setattr(self.nogg, "CFG", saved[1]))
        self.nogg.ROOT, self.nogg.CFG = self.root, {"beads_command": "bd", "ceremony": {"mode": "always-full"}}

    def files(self):
        return {p: p.read_bytes() for p in sorted(self.root.rglob("*")) if p.is_file()}

    def decide(self, status, labels):
        bead = {"id": "SPEC-x", "status": status, "labels": labels}
        def run(args, **kwargs):
            self.assertEqual(list(args), ["bd", "show", "SPEC-x", "--json"], "task-done started another process")
            return subprocess.CompletedProcess(args, 0, json.dumps([bead]), "")
        before, out = self.files(), io.StringIO()
        env = {k: v for k, v in os.environ.items() if not k.startswith("NOGG_")}
        env["NOGG_TASK_DONE_SOCKET"] = str(self.root / "no-broker")
        with mock.patch.dict(os.environ, env, clear=True), mock.patch("subprocess.run", side_effect=run), \
                contextlib.redirect_stdout(out):
            try:
                self.nogg.task_done("SPEC-x")
                error = None
            except RuntimeError as exc:
                error = str(exc)
        self.assertEqual(self.files(), before, "task-done changed a file")
        return out.getvalue(), error

    def test_closed_beads_pass_without_a_write(self):
        for labels, said in (
                (["openspec:change:fix", "openspec:task:TASK-FIX-001"],
                 "SPEC-x is closed and maps to TASK-FIX-001; status lives in Beads; nothing to tick"),
                (["openspec:change:fix", "openspec:task:TASK-FIX-002"], "maps to TASK-FIX-002; status lives in Beads"),
                (["discovery"], "SPEC-x has no task to tick; status lives in Beads"),
                (["openspec:change:fix", "openspec:followup"], "SPEC-x has no task to tick"),
                (["openspec:change:gone", "openspec:task:TASK-GONE-001"], "TASK-GONE-001 not found in a live tasks.md")):
            with self.subTest(labels=labels):
                out, error = self.decide("closed", labels)
                self.assertIsNone(error)
                self.assertIn(said, out)
                self.assertEqual(self.decide("closed", labels), (out, None), "a second run differs")

    def test_the_refusals_stay(self):
        for status, labels, reason in (
                ("open", ["openspec:change:fix", "openspec:task:TASK-FIX-001"], "SPEC-x is not closed"),
                ("closed", ["openspec:change:fix"], "incomplete OpenSpec labels"),
                ("closed", ["openspec:change:other", "openspec:task:TASK-FIX-001"], "ambiguous or mismatched approved task"),
                ("closed", ["openspec:change:fix", "openspec:task:TASK-FIX-003"], "ambiguous or mismatched approved task"),
                ("closed", ["ceremony:fast"], "carries no openspec:task: label; fast lane is disabled"),
                ("closed", ["ceremony:fast", "ceremony:fast"], "ambiguous ceremony:fast labels")):
            with self.subTest(labels=labels, status=status):
                out, error = self.decide(status, labels)
                self.assertIn(reason, error or "")
                self.assertEqual(out, "")


if __name__ == "__main__":
    unittest.main()
