"""Check token usage delegates against the extracted CLI and the live launcher."""
import importlib.machinery
import importlib.util
from pathlib import Path
import sys
import unittest
from unittest import mock

import token_usage_cli as cli

loader = importlib.machinery.SourceFileLoader('nogg_usage_cli_test', str(Path(__file__).resolve().parents[1] / 'nogg'))
spec = importlib.util.spec_from_loader(loader.name, loader)
nogg = importlib.util.module_from_spec(spec)
sys.modules[loader.name] = nogg
loader.exec_module(nogg)


class RenderingTests(unittest.TestCase):
    def test_session_delegate_preserves_unknown_counters(self):
        tokens = dict(input_tokens=2, output_tokens=3, cache_read_tokens=0, cache_write_tokens=0)
        totals = dict(tokens=tokens, unknown_counters=dict.fromkeys(tokens, 1), events=1, inference_duration_ms=0)
        doc = dict(session='s', segment_id='seg', runtime='pi', totals=totals, wall_runtime_ms=None,
                   runtime_quality='unknown', by_model={}, attribution=[], notes=[])
        text = nogg.render_usage_session(doc)
        self.assertEqual(text, cli.render_usage_session(nogg.WORKTREE_HOST, doc))
        self.assertIn('input 2+?', text)

    def test_bead_report_uses_live_host(self):
        coverage = dict(events_in_window=0, unknown_model=0, unknown_task=0, unknown_complexity=0, untimed_events=0)
        doc = dict(window={'from': 'a', 'to': 'b'}, group_by='bead', filters={}, coarse=[], coverage=coverage,
                   pending={}, sync={}, as_of='b', notes=[])
        with mock.patch.object(nogg, 'usage_report_module') as report:
            report.return_value.render_bead_report.return_value = ['host report']
            text = nogg.render_usage_report(doc)
            self.assertEqual(text, cli.render_usage_report(nogg.WORKTREE_HOST, doc))
            self.assertIn('host report', text)

    def test_missing_module_names_file(self):
        with mock.patch.object(nogg, '_lib_import', side_effect=ModuleNotFoundError(name='token_usage_cli')):
            with self.assertRaisesRegex(RuntimeError, r'scripts/lib/token_usage_cli\.py'):
                nogg.render_usage_session({})

    def test_missing_dependency_is_not_misdiagnosed(self):
        error = ModuleNotFoundError(name='dependency')
        with mock.patch.object(nogg, '_lib_import', side_effect=error):
            with self.assertRaises(ModuleNotFoundError) as caught:
                nogg.render_usage_report({})
            self.assertIs(caught.exception, error)
