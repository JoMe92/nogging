"""Exercise the orchestrator delegates against their host-backed implementation."""
from contextlib import redirect_stdout
import io
import json
import importlib.machinery
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import orchestrator_cli as cli
import orchestrator_selection as sel

loader = importlib.machinery.SourceFileLoader('nogg_orchestrator_cli_test', str(Path(__file__).resolve().parents[1] / 'nogg'))
spec = importlib.util.spec_from_loader(loader.name, loader)
nogg = importlib.util.module_from_spec(spec)
sys.modules[loader.name] = nogg
loader.exec_module(nogg)


class SupervisorTests(unittest.TestCase):
    def test_restart_dispatch_refuses_inside_own_session(self):
        args = mock.Mock(orchestrator_command='restart', supervisor_only=True)
        with mock.patch.object(nogg, 'is_inside_orchestrator_session', return_value=True):
            with self.assertRaisesRegex(RuntimeError, 'within its own session') as delegated:
                nogg.orchestrator_cmd(args)
            with self.assertRaises(RuntimeError) as direct:
                cli.orchestrator_cmd(nogg.WORKTREE_HOST, args)
            self.assertEqual(str(delegated.exception), str(direct.exception))

    def test_dispatch_names_missing_module(self):
        with mock.patch.object(nogg, '_lib_import', side_effect=ModuleNotFoundError(
                name='orchestrator_cli')):
            with self.assertRaisesRegex(RuntimeError, r'scripts/lib/orchestrator_cli\.py'):
                nogg.orchestrator_cmd(mock.Mock(orchestrator_command='stop'))

    def test_run_names_main_checkout_before_any_side_effect(self):
        main = Path('/project/main')
        args = mock.Mock(orchestrator_command='run', force=True)
        with mock.patch.object(nogg, 'ROOT', Path('/project/linked')), \
                mock.patch.object(nogg, 'ORCHESTRATOR_HOME', main), \
                mock.patch.object(nogg, 'acquire_orchestrator_lock') as lock, \
                mock.patch.object(nogg, 'set_persona_identity') as identity, \
                mock.patch.object(nogg, 'session_launch') as launch:
            with self.assertRaises(RuntimeError) as delegated:
                nogg.orchestrator_cmd(args)
            with self.assertRaises(RuntimeError) as direct:
                cli.orchestrator_run(nogg.WORKTREE_HOST, force=True)
            self.assertEqual(str(delegated.exception), str(direct.exception))
            self.assertEqual(str(direct.exception),
                             f'orchestrator run must be invoked from the main checkout: {main}')
            lock.assert_not_called()
            identity.assert_not_called()
            launch.assert_not_called()


class StartTests(unittest.TestCase):
    def test_start_delegate_and_module_refuse_contention_without_writes(self):
        host = nogg.WORKTREE_HOST
        with tempfile.TemporaryDirectory() as home, \
                mock.patch.object(nogg, 'ORCHESTRATOR_LOCKS', Path(home)), \
                mock.patch.object(nogg, 'tool_on_path', return_value=True), \
                mock.patch.object(nogg, 'orchestrator_saved_state', return_value=({}, None)), \
                mock.patch.object(cli, 'orchestrator_preflight') as preflight, \
                mock.patch.object(cli, 'orchestrator_unreconciled_stop', return_value=None), \
                mock.patch.object(nogg.orchestrator_recovery_module(), 'exact_resume_verified',
                                  return_value=True), \
                mock.patch.object(nogg, '_systemctl', return_value=subprocess.CompletedProcess(
                    [], 1, 'disabled', '')) as systemctl, \
                mock.patch.object(nogg.orchestrator_selection_module(), 'write_state') as write, \
                cli._orchestrator_start_lock(host):
            with self.assertRaisesRegex(RuntimeError, 'nothing was changed') as delegated:
                nogg.orchestrator_start('codex', 'happier')
            with self.assertRaisesRegex(RuntimeError, 'another `orchestrator start`') as direct:
                cli.orchestrator_start(host, 'codex', 'happier')
            self.assertEqual(str(delegated.exception), str(direct.exception))
            self.assertEqual(preflight.call_args_list,
                             [mock.call(host, sel.Selection('codex', 'happier'))] * 2)
            self.assertEqual(systemctl.call_args_list,
                             [mock.call('is-enabled', nogg.orchestrator_unit())] * 2)
            write.assert_not_called()

    def test_second_holder_refused_until_release(self):
        with tempfile.TemporaryDirectory() as home, \
                mock.patch.object(nogg, 'ORCHESTRATOR_LOCKS', Path(home)):
            with cli._orchestrator_start_lock(nogg.WORKTREE_HOST):
                self.assertTrue((Path(home) / 'orchestrator-start.lock').is_file())
                with self.assertRaisesRegex(RuntimeError, 'another `orchestrator start`'):
                    with cli._orchestrator_start_lock(nogg.WORKTREE_HOST):
                        self.fail('second holder entered')
            with cli._orchestrator_start_lock(nogg.WORKTREE_HOST):
                pass

    def test_install_uses_live_rendered_unit(self):
        with tempfile.TemporaryDirectory() as home, \
                mock.patch.object(nogg, 'ORCHESTRATOR_HOME', Path(home)), \
                mock.patch.object(nogg, 'orchestrator_unit', return_value='test.service'), \
                mock.patch.object(nogg, '_systemctl', return_value=subprocess.CompletedProcess(
                    [], 1, 'not-found', '')) as systemctl:
            rendered = Path(home) / 'systemd' / 'test.service'
            rendered.parent.mkdir()
            rendered.touch()
            self.assertEqual(cli.orchestrator_unit_install_step(nogg.WORKTREE_HOST),
                             ['enable', str(rendered)])
            systemctl.assert_called_once_with('is-enabled', 'test.service')

    def test_selection_delegate_uses_saved_or_legacy(self):
        for saved in (None, sel.Selection('codex', 'happier')):
            with mock.patch.object(nogg, 'orchestrator_saved_state', return_value=({}, saved)):
                self.assertEqual(nogg.orchestrator_selection(), saved or sel.LEGACY)
                self.assertEqual(nogg.orchestrator_selection(),
                                 cli.orchestrator_selection(nogg.WORKTREE_HOST))


class ConversationTests(unittest.TestCase):
    conversation_id = 'abcdef01-0000-4000-8000-000000000001'

    def test_only_canonical_ids_reach_conversation_storage(self):
        cid = self.conversation_id
        host = nogg.WORKTREE_HOST
        with tempfile.TemporaryDirectory() as home, \
                mock.patch.object(Path, 'home', return_value=Path(home)), \
                mock.patch.object(nogg, 'codex_home', return_value=Path(home)):
            transcript = cli.claude_transcript_path('/main', cid)
            transcript.parent.mkdir(parents=True)
            transcript.write_text('{}\n')
            rollout = Path(home) / 'sessions/2026/12/01' / f'rollout-test-{cid}.jsonl'
            rollout.parent.mkdir(parents=True)
            payload = dict(id=cid, cwd='/main', timestamp='2026-12-01T00:00:00Z')
            rollout.write_text(json.dumps(dict(type='session_meta', payload=payload)))
            for agent in ('claude', 'codex'):
                self.assertEqual(cli.orchestrator_conversation(host, agent, cid, '/main').status, 'present')
                for invalid in ('*', '**', '../x', '', cid.upper(), 42):
                    with self.subTest(agent=agent, invalid=invalid):
                        result = cli.orchestrator_conversation(host, agent, invalid, '/main')
                        self.assertEqual(result.status, 'corrupt')
                        self.assertEqual(result.detail, f'{invalid} is not a UUID')

    def test_foreign_transcript_does_not_verify_identity(self):
        with tempfile.TemporaryDirectory() as home, mock.patch.object(Path, 'home', return_value=Path(home)):
            transcript = cli.claude_transcript_path('/other', self.conversation_id)
            transcript.parent.mkdir(parents=True)
            transcript.write_text('{}\n')
            rec = {'working_dir': '/main', 'claude_session_id': self.conversation_id}
            self.assertEqual(cli.orchestrator_conversation(
                nogg.WORKTREE_HOST, 'claude', self.conversation_id, '/main').status, 'foreign')
            self.assertFalse(nogg.orchestrator_claude_verified(rec))
            self.assertEqual(nogg.orchestrator_claude_verified(rec),
                             cli.orchestrator_claude_verified(nogg.WORKTREE_HOST, rec))

    def test_foreign_transcript_and_different_live_conversation_are_refused(self):
        selection = sel.Selection('claude', 'native')
        expected = '10000000-0000-4000-8000-000000000001'
        other = '20000000-0000-4000-8000-000000000002'
        host = nogg.WORKTREE_HOST
        with tempfile.TemporaryDirectory() as home, \
                mock.patch.object(Path, 'home', return_value=Path(home)), \
                mock.patch.object(nogg, 'ORCHESTRATOR_HOME', Path(home) / 'main'):
            name = nogg.orchestrator_session_name()
            rec = dict(role='orchestrator', name=name, agent='claude', control='native',
                       working_dir=str(nogg.ORCHESTRATOR_HOME), claude_session_id=expected)
            path = nogg.orchestrator_sessions_dir() / f'{name}.json'
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(rec))
            transcript = cli.claude_transcript_path(rec['working_dir'], expected)
            transcript.parent.mkdir(parents=True)
            transcript.write_text('{}\n')
            with mock.patch.object(nogg, 'sessions_dir', return_value=path.parent):
                self.assertEqual(nogg.orchestrator_resume_decision(selection).action, 'resume')
            self.assertTrue(nogg.orchestrator_adoption(selection)[2].ok)
            saved = nogg.orchestrator_state_path().read_bytes()
            foreign = cli.claude_transcript_path('/other', expected)
            foreign.parent.mkdir(parents=True)
            transcript.rename(foreign)
            decision = cli.orchestrator_resume_decision(host, selection)
            self.assertEqual(decision, nogg.orchestrator_resume_decision(selection))
            self.assertEqual(decision.action, 'refuse')
            self.assertIn('foreign', decision.reason)
            path.write_text(json.dumps(dict(rec, claude_session_id=other)))
            result = cli.orchestrator_adoption(host, selection)
            self.assertEqual(result, nogg.orchestrator_adoption(selection))
            self.assertFalse(result[2].ok)
            self.assertIn(f'checkpoint names {expected}', ' '.join(result[2].reasons))
            self.assertEqual(saved, nogg.orchestrator_state_path().read_bytes())

    def test_missing_conversation_module_names_file(self):
        with mock.patch.dict(sys.modules, orchestrator_cli=None):
            with self.assertRaisesRegex(RuntimeError, r'scripts/lib/orchestrator_cli\.py'):
                nogg.orchestrator_claude_verified({})


class ModelTests(unittest.TestCase):
    def test_show_uses_current_selection_even_when_table_fails(self):
        with mock.patch.object(nogg, 'orchestrator_saved_state', return_value=(None, False)), \
                mock.patch.object(nogg, 'orchestrator_live_session', return_value=None), \
                mock.patch.object(nogg, 'load_model_selection', side_effect=RuntimeError('bad table\ndetail')):
            doc = cli.orchestrator_model_document(nogg.WORKTREE_HOST)
            self.assertEqual(doc, nogg.orchestrator_model_document())
            self.assertEqual(doc['current'], 'default')
            self.assertEqual(doc['rows_error'], 'bad table')
            self.assertEqual([row['choice'] for row in doc['choices']], ['default'])
            with redirect_stdout(io.StringIO()) as out:
                nogg.orchestrator_model(as_json=True)
            self.assertEqual(json.loads(out.getvalue()), doc)

    def test_unknown_model_refused_before_state_log_or_restart(self):
        host = nogg.WORKTREE_HOST
        with mock.patch.object(cli, '_orchestrator_start_lock'), \
                mock.patch.object(nogg, 'orchestrator_saved_state', return_value=(None, None)), \
                mock.patch.object(nogg, 'orchestrator_live_session', return_value=None), \
                mock.patch.object(nogg.orchestrator_selection_module(), 'write_state') as write, \
                mock.patch.object(nogg, 'log_path_of') as log, \
                mock.patch.object(nogg, 'orchestrator_restart') as restart:
            with self.assertRaisesRegex(RuntimeError, 'not an allowed orchestrator model choice') as direct:
                cli.orchestrator_model(host, choice='unknown-model')
            with self.assertRaises(RuntimeError) as delegated:
                nogg.orchestrator_model(choice='unknown-model')
            with self.assertRaises(RuntimeError) as console:
                nogg.orchestrator_model_set('unknown-model', via='console')
            self.assertEqual(str(direct.exception), str(delegated.exception))
            self.assertEqual(str(direct.exception), str(console.exception))
            write.assert_not_called()
            log.assert_not_called()
            restart.assert_not_called()

    def test_missing_model_module_names_file(self):
        with mock.patch.dict(sys.modules, orchestrator_cli=None):
            with self.assertRaisesRegex(RuntimeError, r'scripts/lib/orchestrator_cli\.py'):
                nogg.orchestrator_model()


class StatusTests(unittest.TestCase):
    def test_failed_tmux_query_does_not_prove_absence(self):
        with mock.patch.object(nogg, '_systemctl') as ctl, \
                mock.patch.object(nogg, 'classify_orchestrator_lock') as lock, \
                mock.patch.object(nogg, 'session_backend') as backend:
            ctl.return_value.stdout = 'inactive\n'
            lock.return_value.state = 'free'
            lock.return_value.stale = False
            backend.return_value.exists.side_effect = OSError('unreachable')
            live = nogg.orchestrator_liveness()
            self.assertEqual(live, cli.orchestrator_liveness(nogg.WORKTREE_HOST))
            self.assertEqual(live.owner, 'unobservable')
            backend.return_value.proves_gone.assert_not_called()

    def test_failed_preflight_refuses_before_start(self):
        selection = nogg.orchestrator_selection_module().LEGACY
        with mock.patch.object(nogg, 'tool_on_path', return_value=False), \
                mock.patch.object(nogg, 'orchestrator_trust', return_value=sel.Trust('trusted', 'test')):
            report = cli.orchestrator_preflight_report(nogg.WORKTREE_HOST, selection)
            with self.assertRaisesRegex(RuntimeError, 'nothing was changed') as direct:
                cli.orchestrator_preflight(nogg.WORKTREE_HOST, selection)
            self.assertTrue(report[1])
            with self.assertRaisesRegex(RuntimeError, 'nothing was changed') as delegated:
                nogg.orchestrator_preflight(selection)
            self.assertEqual(str(direct.exception), str(delegated.exception))

    def test_one_status_document_per_supported_pair(self):
        host = nogg.WORKTREE_HOST
        with tempfile.TemporaryDirectory() as home, \
                mock.patch.object(nogg, 'ORCHESTRATOR_HOME', Path(home)), \
                mock.patch.object(nogg, 'ORCHESTRATOR_LOCKS', Path(home)), \
                mock.patch.object(nogg, 'orchestrator_live_session', return_value=None), \
                mock.patch.object(nogg, '_systemctl') as ctl, \
                mock.patch.object(nogg, '_linger_on', return_value=False), \
                mock.patch.object(nogg, 'tool_on_path', return_value=True), \
                mock.patch.object(nogg, 'codex_home', return_value=Path(home)), \
                mock.patch.object(cli, '_happier_signed_in', return_value=False), \
                mock.patch.object(nogg, 'orchestrator_trust', return_value=sel.Trust('trusted', 'test')):
            ctl.return_value.stdout = 'inactive\n'
            for agent, control in sel.SUPPORTED:
                with self.subTest(agent=agent, control=control):
                    state = sel.with_selection(None, sel.Selection(agent, control), 'now', 'operator')
                    sel.write_state(nogg.orchestrator_state_path(), state)
                    doc = cli.orchestrator_status_document(host)
                    self.assertEqual(doc, nogg.orchestrator_status_document())
                    self.assertEqual(doc['selection']['agent'], agent)
                    self.assertEqual(doc['selection']['control'], control)
                    self.assertEqual(doc['selection']['source'], 'saved')
                    with redirect_stdout(io.StringIO()) as output:
                        nogg.orchestrator_status(as_json=True)
                    self.assertEqual(json.loads(output.getvalue()), doc)
                    self.assertEqual(output.getvalue(), json.dumps(doc, indent=2, sort_keys=True) + '\n')


class HappierTests(unittest.TestCase):
    def test_unverified_stop_keeps_start_blocked(self):
        terminate = mock.Mock()
        rec = {'name': 'test', 'happier_lookup': 'failed'}
        with tempfile.TemporaryDirectory() as home, mock.patch.object(nogg, 'ORCHESTRATOR_HOME', Path(home)), \
                mock.patch.object(cli, 'happier_attribute', return_value=rec):
            with self.assertRaisesRegex(RuntimeError, 'not verified'):
                nogg.happier_stop(rec, terminate)
            terminate.assert_called_once_with()
            self.assertIn('nothing was started', nogg.orchestrator_unreconciled_stop())

    def test_send_delegate_matches_module_without_retry(self):
        rec = {'happier_session_id': 'remote-1'}
        args = ('test', rec, 'hello', {'session_delivery_timeout_seconds': 1})
        module = cli.orchestrator_happier_module(nogg.WORKTREE_HOST)
        with mock.patch.object(module, 'remote_state', return_value='reachable'), \
                mock.patch.object(cli, 'happier_call') as call, \
                mock.patch.object(nogg, '_scan_codex_receipt', return_value=(False, {'unknown': 'missing'})):
            call.return_value.ok = True
            result = nogg.happier_send(*args)
            self.assertEqual(result, 'happier unverified')
            self.assertEqual(result, cli.happier_send(nogg.WORKTREE_HOST, *args))
            self.assertEqual([c.kwargs['kind'] for c in call.call_args_list],
                             ['session_status', 'session_send'] * 2)

    def test_unreconciled_stop_follows_current_home(self):
        host = nogg.WORKTREE_HOST
        with tempfile.TemporaryDirectory() as home, mock.patch.object(nogg, 'ORCHESTRATOR_HOME', Path(home)):
            self.assertIsNone(nogg.orchestrator_unreconciled_stop())
            path = Path(home) / '.nogging/state/orchestrator-stop.json'
            path.parent.mkdir(parents=True)
            path.write_text('{"reasons":["still running"],"remote_session_id":"remote-1","identities":[{"pid":42}]}')
            refusal = nogg.orchestrator_unreconciled_stop()
            self.assertEqual(refusal, cli.orchestrator_unreconciled_stop(host))
            self.assertIn('still running', refusal)
            self.assertIn('nothing was started', refusal)
            self.assertIn('remote-1', refusal)
            self.assertEqual(cli.orchestrator_happier_previous_pids(host), {42})
            path.write_text('{')
            self.assertIn('evidence cannot be read', nogg.orchestrator_unreconciled_stop())

    def test_partial_stop_replaces_evidence_atomically(self):
        previous = b'{"reasons":["earlier stop"]}\n'
        identities = [{'pid': 42, 'start': '123'}]
        rec = {'name': 'local', 'happier_session_id': 'remote',
               'happier_process_identities': identities}
        answer = mock.Mock(ok=True, data={'stopped': True, 'session': {'id': 'remote', 'active': False}})
        replace = os.replace

        def observe(source, target):
            self.assertEqual(Path(target), path)
            self.assertEqual(path.read_bytes(), previous)
            replace(source, target)

        with tempfile.TemporaryDirectory() as home, mock.patch.object(nogg, 'ORCHESTRATOR_HOME', Path(home)), \
                mock.patch.object(cli, 'happier_call', return_value=answer), \
                mock.patch.object(nogg, 'live_process_start', return_value='123'), \
                mock.patch.object(nogg, 'now', return_value='today'), \
                mock.patch.object(cli.time, 'monotonic', side_effect=[0, 1000, 1000, 2000] * 2), \
                mock.patch.object(cli.os, 'kill'):
            path = cli.orchestrator_stop_evidence_path(nogg.WORKTREE_HOST)
            path.parent.mkdir(parents=True)
            path.write_bytes(previous)
            with mock.patch.object(os, 'replace', side_effect=OSError('rename failed')), \
                    self.assertRaisesRegex(OSError, 'rename failed'):
                cli.happier_stop(nogg.WORKTREE_HOST, rec, lambda: None)
            self.assertEqual(path.read_bytes(), previous)
            self.assertEqual(list(path.parent.iterdir()), [path])

            with mock.patch.object(os, 'replace', side_effect=observe) as rename, \
                    self.assertRaisesRegex(RuntimeError, 'partial, not verified'):
                cli.happier_stop(nogg.WORKTREE_HOST, rec, lambda: None)
            rename.assert_called_once()
            self.assertEqual(json.loads(path.read_bytes()), {
                'at': 'today', 'outcome': 'partial', 'session_name': 'local',
                'reasons': ['owned process(es) still run: 42 (started 123)'],
                'remote_session_id': 'remote', 'remote_stop': 'stopped',
                'remote_after': 'inactive', 'identities': identities})

    def test_preflight_refuses_before_remote_lookup(self):
        with mock.patch.object(cli, 'happier_version_problem', return_value='unsupported'), \
                mock.patch.object(cli, 'happier_remotes') as lookup:
            with self.assertRaisesRegex(RuntimeError, 'nothing was started.*unsupported'):
                nogg.orchestrator_happier_preflight()
            lookup.assert_not_called()

    def test_missing_module_names_file(self):
        with mock.patch.dict(sys.modules, orchestrator_cli=None):
            with self.assertRaisesRegex(RuntimeError, r'scripts/lib/orchestrator_cli\.py'):
                nogg._happier_signed_in()

    def test_active_server_probe(self):
        with tempfile.TemporaryDirectory() as home, mock.patch.dict(os.environ, HAPPIER_HOME_DIR=home):
            key = Path(home, 'servers', 'local', 'access.key')
            key.parent.mkdir(parents=True)
            Path(home, 'settings.json').write_text('{"activeServerId":"local"}')
            key.touch()
            self.assertFalse(nogg._happier_signed_in())
            key.write_bytes(b'x')
            self.assertTrue(nogg._happier_signed_in())
            self.assertEqual(nogg._happier_signed_in(), cli._happier_signed_in(nogg.WORKTREE_HOST))

    def test_unavailable_binary(self):
        with mock.patch.object(subprocess, 'run', side_effect=FileNotFoundError):
            answer = nogg.happier_call('session', 'list', kind='session_list')
            self.assertEqual(answer.code, 'happier-not-runnable')
            self.assertEqual(answer, cli.happier_call(nogg.WORKTREE_HOST, 'session', 'list', kind='session_list'))
            problem = nogg.happier_version_problem()
            self.assertTrue(problem)
            self.assertEqual(problem, cli.happier_version_problem(nogg.WORKTREE_HOST))

    def test_failed_lookup_keeps_captured_identities(self):
        captured = {'pid': 42, 'start': '123'}
        rec = {'name': 'test', 'happier_process_identities': [captured, captured]}
        with tempfile.TemporaryDirectory() as home, mock.patch.object(nogg, 'ORCHESTRATOR_HOME', Path(home)), \
                mock.patch.object(subprocess, 'run', side_effect=FileNotFoundError):
            self.assertEqual(nogg.happier_owned_identities(rec), [(42, '123')])
            self.assertEqual(nogg.happier_remotes(), cli.happier_remotes(nogg.WORKTREE_HOST))
            for result in (nogg.happier_attribute(rec), cli.happier_attribute(nogg.WORKTREE_HOST, rec)):
                self.assertEqual(result['happier_lookup'], 'failed')
                self.assertEqual(result['happier_lookup_code'], 'happier-not-runnable')
                self.assertEqual(result['happier_process_identities'], [captured])
                self.assertNotIn('happier_session_id', result)


if __name__ == '__main__':
    unittest.main()
