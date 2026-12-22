"""Exercise the Console write gates through both entry points."""
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from importlib.machinery import SourceFileLoader
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import evidence_roadmap_cli as commands


class EvidenceRoadmapTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        (cls.root / '.nogging').mkdir()
        (cls.root / '.nogging/config.json').write_text('{}')
        with patch.dict(os.environ, NOGGING_ROOT=tmp.name):
            cls.cli = SourceFileLoader('nogg_evidence_test', str(HERE.parent / 'nogg')).load_module()
        cls.host = cls.cli.WORKTREE_HOST

    def check_refusal(self, name, args, record):
        answers = []
        with patch.dict(os.environ), patch.object(self.cli, 'session_records', return_value=[]), \
                patch.object(self.cli, 'console_caller_facts', return_value=(record, None, False)), \
                patch.object(self.cli, '_ticket_bd') as bd, \
                patch.object(self.cli, '_ticket_bd_json') as query, \
                patch.object(self.cli, 'planning_locks') as locks:
            for entry, prefix in ((self.cli, ()), (commands, (self.host,))):
                with redirect_stdout(io.StringIO()) as out:
                    status = getattr(entry, name)(*prefix, args)
                self.assertEqual(status, 1)
                answer = json.loads(out.getvalue())
                answer.pop('generated_at')
                self.assertEqual(answer['error']['code'], 'not_allowed')
                answers.append(answer)
            self.assertEqual(*answers)
            bd.assert_not_called()
            query.assert_not_called()
            locks.assert_not_called()

    def test_conflict_gate_precedes_lock_and_beads(self):
        for role in ('lead', 'specialist', 'orchestrator', 'console'):
            for action in ('add', 'remove'):
                with self.subTest(role=role, action=action):
                    self.check_refusal('console_roadmap_command', SimpleNamespace(conflict_action=action),
                                       {'role': role})

    def test_other_lead_cannot_submit_evidence(self):
        args = SimpleNamespace(bead='SPEC-other', summary_file=str(self.root / 'absent'), screenshot=[],
                               criterion_ref=None, tested_revision=None, criterion_result=None)
        self.check_refusal('console_evidence_add', args, {'role': 'lead', 'bead': 'SPEC-mine'})

    def test_missing_module_named_by_each_delegate(self):
        with patch.dict(sys.modules, evidence_roadmap_cli=None):
            for delegate in (self.cli.console_evidence_add, self.cli.console_roadmap_command,
                             self.cli._roadmap_plan_writes, self.cli._roadmap_plan_locked):
                with self.assertRaisesRegex(RuntimeError, r'scripts/lib/evidence_roadmap_cli\.py'):
                    delegate(None)


if __name__ == '__main__':
    unittest.main()
