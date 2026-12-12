"""Tests for the Claude, Codex and Pi usage adapters, durable checkpoints, and ingestion."""
import importlib.machinery
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
import unittest.mock

from token_usage_store import Store, StoreError, fact
from token_usage_adapters import (
    ClaudeAdapter, CodexAdapter, CheckpointManager, SpoolManager,
    Ingester, read_source_lines, PiAdapter, read_pi_session, resolve_pi_session_file
)

ROOT = Path(__file__).resolve().parents[2]
loader = importlib.machinery.SourceFileLoader('nogg_adapter_test', str(ROOT / 'scripts/nogg'))
spec = importlib.util.spec_from_loader(loader.name, loader)
nogg = importlib.util.module_from_spec(spec)
import sys
sys.modules[loader.name] = nogg
loader.exec_module(nogg)


class ClaudeAdapterTests(unittest.TestCase):
    def setUp(self):
        self.adapter = ClaudeAdapter()

    def test_inclusive_cache_and_breakdowns(self):
        record = {
            'type': 'assistant',
            'sessionId': 'sess-claude-1',
            'timestamp': '2026-10-11T12:00:00Z',
            'message': {
                'id': 'msg-1',
                'role': 'assistant',
                'model': 'claude-sonnet-5-5',
                'usage': {
                    'input_tokens': 10,
                    'cache_read_input_tokens': 20,
                    'cache_creation_input_tokens': 5,
                    'output_tokens': 8,
                    'output_tokens_details': {'thinking_tokens': 3},
                    'iterations': [{'input_tokens': 10, 'output_tokens': 8}],
                    'cache_creation': {'ephemeral_1h_input_tokens': 5, 'ephemeral_5m_input_tokens': 0},
                }
            }
        }
        res = self.adapter.parse_record(record)
        self.assertIsNotNone(res)
        table, data = res
        self.assertEqual(table, 'usage_events')
        # Inclusive input = 10 (uncached) + 20 (read) + 5 (write) = 35
        self.assertEqual(data['input_tokens'], 35)
        self.assertEqual(data['cache_read_tokens'], 20)
        self.assertEqual(data['cache_write_tokens'], 5)
        self.assertEqual(data['output_tokens'], 8)
        self.assertEqual(data['thinking_tokens'], 3)
        self.assertIn('cache_summed_input', data['semantics'])
        self.assertIn('cache_read', data['semantics'])
        self.assertIn('cache_write', data['semantics'])
        self.assertIn('thinking', data['semantics'])
        self.assertEqual(data['completeness'], 'complete')

        # Allowlisted fact validation
        identity, content, valid_data = fact('usage_events', data)
        self.assertEqual(valid_data['input_tokens'], 35)

    def test_missing_cache_write_and_inconsistent_total(self):
        record = {
            'type': 'assistant',
            'sessionId': 'sess-claude-2',
            'timestamp': '2026-10-11T12:00:00Z',
            'message': {
                'id': 'msg-missing',
                'role': 'assistant',
                'model': 'claude-sonnet-5-5',
                'usage': {
                    'input_tokens': 15,
                    'cache_read_input_tokens': 5,
                    'output_tokens': 10,
                    'total_tokens': 999,  # Inconsistent with 20 + 10 = 30
                }
            }
        }
        res = self.adapter.parse_record(record)
        self.assertIsNotNone(res)
        table, data = res
        self.assertIsNone(data['cache_write_tokens'])
        self.assertEqual(data['input_tokens'], 20)
        self.assertEqual(data['provider_total_tokens'], 999)
        self.assertIn('missing_cache_write', data['semantics'])
        self.assertIn('inconsistent_provider_total', data['semantics'])
        self.assertEqual(data['completeness'], 'inconsistent')

    def test_repeated_and_revised_streaming_snapshots(self):
        base = {
            'type': 'assistant',
            'sessionId': 'sess-stream',
            'timestamp': '2026-10-11T12:00:00Z',
            'message': {
                'id': 'msg-stream-1',
                'role': 'assistant',
                'model': 'claude-sonnet-5-5',
                'usage': {
                    'input_tokens': 10,
                    'cache_read_input_tokens': 0,
                    'cache_creation_input_tokens': 0,
                    'output_tokens': 5,
                }
            }
        }
        # First snapshot
        r1 = self.adapter.parse_record(base)
        self.assertIsNotNone(r1)
        self.assertEqual(r1[1]['source_ordinal'], 0)
        self.assertEqual(r1[1]['output_tokens'], 5)

        # Repeated identical snapshot: skipped
        r2 = self.adapter.parse_record(base)
        self.assertIsNone(r2)

        # Revised streaming snapshot (output grew from 5 to 25)
        revised = json.loads(json.dumps(base))
        revised['message']['usage']['output_tokens'] = 25
        r3 = self.adapter.parse_record(revised)
        self.assertIsNotNone(r3)
        self.assertEqual(r3[1]['source_ordinal'], 1)
        self.assertEqual(r3[1]['output_tokens'], 25)

        # Incompatible revision: output dropped from 25 to 2
        corrupt = json.loads(json.dumps(base))
        corrupt['message']['usage']['output_tokens'] = 2
        r4 = self.adapter.parse_record(corrupt)
        self.assertIsNone(r4)
        self.assertTrue(any(d['type'] == 'incompatible_revision' for d in self.adapter.diagnostics))


class CodexAdapterTests(unittest.TestCase):
    def setUp(self):
        self.adapter = CodexAdapter()

    def test_context_and_token_usage_record(self):
        # 1. Session meta provides provider
        meta = {'type': 'session_meta', 'payload': {'model_provider': 'openai', 'session_id': 'sess-codex-1'}}
        self.assertIsNone(self.adapter.parse_record(meta))
        self.assertEqual(self.adapter.current_provider, 'openai')

        # 2. Turn context provides model and effort
        turn = {'type': 'turn_context', 'payload': {'model': 'gpt-6.1-sol', 'effort': 'low'}}
        self.assertIsNone(self.adapter.parse_record(turn))
        self.assertEqual(self.adapter.current_model, 'gpt-6.1-sol')
        self.assertEqual(self.adapter.current_effort, 'low')

        # 3. Token usage record
        rec = {
            'type': 'token_usage_record',
            'timestamp': '2026-10-11T12:00:00Z',
            'payload': {
                'response_id': 'resp-1',
                'session_id': 'sess-codex-1',
                'usage': {
                    'input_tokens': 100,  # Observed input already includes cache
                    'cached_input_tokens': 40,
                    'cache_write_input_tokens': 10,
                    'output_tokens': 50,
                    'reasoning_output_tokens': 15,
                    'total_tokens': 150,
                },
                'turn_token_usage': {'input_tokens': 100, 'output_tokens': 50, 'total_tokens': 150},
                'thread_token_usage': {'input_tokens': 100, 'output_tokens': 50, 'total_tokens': 150},
            }
        }
        res = self.adapter.parse_record(rec)
        self.assertIsNotNone(res)
        table, data = res
        self.assertEqual(data['input_tokens'], 100)
        self.assertEqual(data['cache_read_tokens'], 40)
        self.assertEqual(data['cache_write_tokens'], 10)
        self.assertEqual(data['output_tokens'], 50)
        self.assertEqual(data['thinking_tokens'], 15)
        self.assertEqual(data['provider_total_tokens'], 150)
        self.assertEqual(data['model'], 'gpt-6.1-sol')
        self.assertEqual(data['effort'], 'low')
        self.assertEqual(data['provider'], 'openai')
        self.assertIn('cache_inclusive_input', data['semantics'])
        self.assertEqual(data['completeness'], 'complete')

        # 4. Overlapping summary event_msg is ignored
        event_msg = {
            'type': 'event_msg',
            'payload': {'type': 'token_count', 'info': {'total_token_usage': {'input_tokens': 100}}}
        }
        self.assertIsNone(self.adapter.parse_record(event_msg))

    def test_overlapping_summaries_across_turns_not_double_charged(self):
        # Two responses in different turns with increasing turn/thread summaries
        r1 = {
            'type': 'token_usage_record',
            'payload': {
                'response_id': 'resp-turn-1',
                'session_id': 'sess-turns',
                'usage': {'input_tokens': 100, 'output_tokens': 50, 'total_tokens': 150},
                'turn_token_usage': {'input_tokens': 100, 'output_tokens': 50, 'total_tokens': 150},
                'thread_token_usage': {'input_tokens': 100, 'output_tokens': 50, 'total_tokens': 150},
            }
        }
        r2 = {
            'type': 'token_usage_record',
            'payload': {
                'response_id': 'resp-turn-2',
                'session_id': 'sess-turns',
                'usage': {'input_tokens': 120, 'output_tokens': 30, 'total_tokens': 150},
                'turn_token_usage': {'input_tokens': 220, 'output_tokens': 80, 'total_tokens': 300},
                'thread_token_usage': {'input_tokens': 220, 'output_tokens': 80, 'total_tokens': 300},
            }
        }
        summary = {
            'type': 'event_msg',
            'payload': {'type': 'token_count', 'info': {'total_token_usage': {'input_tokens': 220, 'output_tokens': 80}}}
        }
        facts = [self.adapter.parse_record(x) for x in (r1, summary, r2)]
        valid_facts = [f for f in facts if f is not None]
        self.assertEqual(len(valid_facts), 2)
        total_in = sum(f[1]['input_tokens'] for f in valid_facts)
        total_out = sum(f[1]['output_tokens'] for f in valid_facts)
        # Should be 100 + 120 = 220 input, and 50 + 30 = 80 output (not 220 + 220 + ... = double charged)
        self.assertEqual(total_in, 220)
        self.assertEqual(total_out, 80)

    def test_inconsistent_total(self):
        rec = {
            'type': 'token_usage_record',
            'payload': {
                'response_id': 'resp-bad-total',
                'session_id': 'sess-codex-2',
                'usage': {
                    'input_tokens': 100,
                    'output_tokens': 50,
                    'total_tokens': 200,  # Inconsistent with 100 + 50 = 150
                }
            }
        }
        res = self.adapter.parse_record(rec)
        self.assertIsNotNone(res)
        table, data = res
        self.assertEqual(data['provider_total_tokens'], 200)
        self.assertIn('inconsistent_provider_total', data['semantics'])
        self.assertEqual(data['completeness'], 'inconsistent')


PI_SESSION = '0b9f6a52-3c1d-4e7a-9f20-6d8e1c2b4a10'
PI_FIXTURE = ROOT / 'scripts/fixtures/pi/sessions' / f'2026-12-12T10-00-00-000Z_{PI_SESSION}.jsonl'


def pi_usage(i, o, cr, cw, total, **extra):
    return dict({'input': i, 'output': o, 'cacheRead': cr, 'cacheWrite': cw, 'totalTokens': total,
                 'cost': {'input': 0.1, 'output': 0.2, 'cacheRead': 0, 'cacheWrite': 0, 'total': 0.3}}, **extra)


def pi_assistant(entry_id, ts, usage, model='glm-5.3', **message):
    return {'type': 'message', 'id': entry_id, 'parentId': None, 'timestamp': ts,
            'message': dict({'role': 'assistant', 'content': [], 'provider': 'zai', 'model': model,
                             'usage': usage, 'stopReason': 'stop'}, **message)}


def pi_header(session_id=PI_SESSION, ts='2026-12-12T10:00:00.000Z', **extra):
    return dict({'type': 'session', 'version': 3, 'id': session_id, 'timestamp': ts, 'cwd': '/work/repo'}, **extra)


class PiAdapterTests(unittest.TestCase):
    """pi-harness-parity design Decisions 6 and 17 over redacted session files."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)

    def write(self, rows, session_id=PI_SESSION, tail=b''):
        path = self.tmp / f'2026-12-12T10-00-00-000Z_{session_id}.jsonl'
        path.write_bytes(b''.join(json.dumps(r).encode() + b'\n' for r in rows) + tail)
        return path

    @staticmethod
    def by_event(facts):
        return {values['event_id']: values for _, values in facts}

    def test_a_pi_session_is_counted_once_from_its_own_file(self):
        rows = [pi_header()] + [pi_assistant(f'b000000{n}', f'2026-12-12T10:0{n}:00.000Z',
                                             pi_usage(100 * n, 10, 1000, 0, 100 * n + 1010)) for n in (1, 2, 3)]
        path = self.write(rows)
        first, _ = read_pi_session(path, PI_SESSION)
        second, _ = read_pi_session(path, PI_SESSION)
        self.assertEqual(len(first), 3)
        self.assertEqual([fact('usage_events', v)[0] for _, v in first],
                         [fact('usage_events', v)[0] for _, v in second])
        for _, values in first:
            self.assertEqual((values['runtime'], values['provider'], values['model']), ('pi', 'zai', 'glm-5.3'))
            self.assertEqual(values['source_id'], f'pi:{PI_SESSION}')
        one = self.by_event(first)['b0000001']
        # Pi's input excludes cache reads: the stored input adds them once, never twice.
        self.assertEqual(one['input_tokens'], 1100)
        self.assertEqual(one['cache_read_tokens'], 1000)
        self.assertEqual(one['provider_total_tokens'], one['input_tokens'] + one['output_tokens'])
        self.assertEqual(one['completeness'], 'complete')
        self.assertIn('pi_input_excludes_cache', one['semantics'])
        self.assertEqual(one['raw_usage']['input_tokens'], 100)
        self.assertNotIn('cost', json.dumps(one['raw_usage']))

    def test_every_billed_entry_of_the_fixture_counts_once(self):
        facts, diagnostics = read_pi_session(PI_FIXTURE, PI_SESSION)
        events = self.by_event(facts)
        # Three assistant messages (one on an abandoned branch), the specialist
        # result, two usage entries, a compaction and a branch summary.
        self.assertEqual(sorted(events), ['a0000004', 'a0000005', 'a0000007', 'a000000a', 'a000000b',
                                          'a000000c', 'a000000d', 'specialist:call_specialist_1'])
        self.assertEqual(diagnostics, {})
        for _, values in facts:
            fact('usage_events', values)   # every fact is storable

    def test_the_model_is_the_response_model_else_the_model(self):
        events = self.by_event(read_pi_session(PI_FIXTURE, PI_SESSION)[0])
        self.assertEqual(events['a0000005']['model'], 'glm-5.3-20261201')
        self.assertEqual(events['a0000004']['model'], 'glm-5.3')
        self.assertEqual(events['a0000004']['effort'], 'medium')
        self.assertEqual(events['a0000004']['source_schema'], 'pi:assistant_message:v1')

    def test_a_missing_reasoning_field_stays_unknown(self):
        events = self.by_event(read_pi_session(PI_FIXTURE, PI_SESSION)[0])
        self.assertIsNone(events['a0000005']['thinking_tokens'])
        self.assertNotIn('thinking_in_output', events['a0000005']['semantics'])
        self.assertEqual(events['a0000004']['thinking_tokens'], 14)
        self.assertEqual(events['a0000007']['thinking_tokens'], 0)
        # Reasoning is a subset of output and is never added to it.
        self.assertEqual(events['a0000004']['output_tokens'], 41)

    def test_an_abandoned_branch_still_counts(self):
        events = self.by_event(read_pi_session(PI_FIXTURE, PI_SESSION)[0])
        abandoned = events['a0000007']
        self.assertEqual((abandoned['input_tokens'], abandoned['cache_write_tokens']), (567 + 9856 + 12, 12))
        self.assertEqual(abandoned['provider_total_tokens'], 10508)

    def test_specialist_usage_is_attributed_to_the_parent(self):
        facts = read_pi_session(PI_FIXTURE, PI_SESSION)[0]
        specialist = self.by_event(facts)['specialist:call_specialist_1']
        self.assertEqual(specialist['source_id'], f'pi:{PI_SESSION}')
        self.assertEqual(specialist['source_schema'], 'pi:specialist_result:v1')
        self.assertIn('specialist', specialist['semantics'])
        self.assertEqual((specialist['input_tokens'], specialist['output_tokens'], specialist['thinking_tokens']),
                         (3000, 300, 50))
        # The same tool call repeated (a copied entry under another ID) counts once.
        adapter = PiAdapter(PI_SESSION)
        rows = [json.loads(line) for line in PI_FIXTURE.read_text().splitlines()]
        result = next(r for r in rows if r['id'] == 'a0000009')
        twin = dict(result, id='a00000ff')
        self.assertIsNotNone(adapter.parse_record(result))
        self.assertIsNone(adapter.parse_record(twin))

    def test_cache_warming_is_counted(self):
        events = self.by_event(read_pi_session(PI_FIXTURE, PI_SESSION)[0])
        warm, other = events['a000000a'], events['a000000b']
        self.assertEqual((warm['cache_write_tokens'], warm['input_tokens'], warm['provider_total_tokens']),
                         (8000, 8000, 8000))
        self.assertIn('kind:cache_warm', warm['semantics'])
        self.assertIn('kind:prefetch', other['semantics'])
        self.assertEqual((other['provider'], other['model'], other['source_schema']),
                         ('zai', 'glm-5.3', 'pi:usage_entry:v1'))

    def test_compaction_and_branch_summary_usage_counted_with_an_unknown_model(self):
        events = self.by_event(read_pi_session(PI_FIXTURE, PI_SESSION)[0])
        self.assertEqual(events['a000000c']['source_schema'], 'pi:compaction:v1')
        self.assertEqual(events['a000000c']['input_tokens'], 15000)
        self.assertEqual(events['a000000d']['source_schema'], 'pi:branch_summary:v1')
        # Nothing in the entry proves the model: it stays unknown, never guessed.
        self.assertEqual((events['a000000c']['provider'], events['a000000c']['model']), (None, None))

    def test_an_entry_type_without_usage_is_ignored(self):
        adapter = PiAdapter(PI_SESSION)
        rows = [json.loads(line) for line in PI_FIXTURE.read_text().splitlines()]
        for row in rows:
            if row['id'] in ('a0000001', 'a0000002', 'a0000003', 'a0000006', 'a0000008', 'a000000e'):
                self.assertIsNone(adapter.parse_record(row), row['type'])
        self.assertIsNone(adapter.parse_record({'type': 'message', 'id': 'c1', 'message': 'not a dict'}))
        self.assertIsNone(adapter.parse_record(pi_assistant(None, '2026-12-12T10:00:00Z', pi_usage(1, 1, 0, 0, 2))))

    def test_unknown_counters_stay_unknown(self):
        adapter = PiAdapter(PI_SESSION)
        _, values = adapter.parse_record(pi_assistant('d1', '2026-12-12T10:00:00Z',
                                                      {'input': 10, 'output': 2, 'cacheRead': 0, 'totalTokens': 12}))
        self.assertIsNone(values['cache_write_tokens'])
        self.assertEqual(values['completeness'], 'partial')
        self.assertIn('missing_cache_write', values['semantics'])
        _, values = adapter.parse_record(pi_assistant('d2', '2026-12-12T10:00:00Z',
                                                      {'input': 10, 'output': 2.5, 'cacheWrite': 0}))
        self.assertEqual((values['input_tokens'], values['output_tokens'], values['provider_total_tokens']),
                         (None, None, None))
        _, values = adapter.parse_record(pi_assistant('d3', '2026-12-12T10:00:00Z', pi_usage(10, 2, 5, 0, 99)))
        self.assertEqual(values['completeness'], 'inconsistent')
        self.assertIn('inconsistent_provider_total', values['semantics'])

    def test_a_fork_does_not_count_its_parent_twice(self):
        parent_id = '1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5'
        parent_rows = [pi_header(parent_id), pi_assistant('e0000001', '2026-12-12T10:01:00.000Z', pi_usage(5, 5, 0, 0, 10)),
                       pi_assistant('e0000002', '2026-12-12T10:02:00.000Z', pi_usage(6, 6, 0, 0, 12))]
        parent = self.write(parent_rows, session_id=parent_id)
        own = pi_assistant('f0000001', '2026-12-12T11:01:00.000Z', pi_usage(7, 7, 0, 0, 14))
        fork = self.write([pi_header(ts='2026-12-12T11:00:00.000Z', parentSession=str(parent))]
                          + parent_rows[1:] + [own])
        parent_facts, _ = read_pi_session(parent, parent_id)
        fork_facts, diagnostics = read_pi_session(fork, PI_SESSION)
        self.assertEqual(sorted(self.by_event(parent_facts)), ['e0000001', 'e0000002'])
        self.assertEqual(sorted(self.by_event(fork_facts)), ['f0000001'])
        self.assertEqual(diagnostics, {})

    def test_a_fork_whose_parent_is_unreadable_counts_only_its_own_entries(self):
        copied = pi_assistant('e0000001', '2026-12-12T10:01:00.000Z', pi_usage(5, 5, 0, 0, 10))
        own = pi_assistant('f0000001', '2026-12-12T11:01:00.000Z', pi_usage(7, 7, 0, 0, 14))
        for parent in (str(self.tmp / 'gone_1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5.jsonl'), '/etc/passwd', 'rel.jsonl'):
            fork = self.write([pi_header(ts='2026-12-12T11:00:00.000Z', parentSession=parent), copied, own])
            facts, diagnostics = read_pi_session(fork, PI_SESSION)
            self.assertEqual(sorted(self.by_event(facts)), ['f0000001'], parent)
            self.assertEqual(diagnostics, {'fork_parent_unreadable': 1})

    def test_a_cut_off_last_line_is_read_later(self):
        rows = [pi_header(), pi_assistant('b0000001', '2026-12-12T10:01:00.000Z', pi_usage(1, 1, 0, 0, 2))]
        last = json.dumps(pi_assistant('b0000002', '2026-12-12T10:02:00.000Z', pi_usage(2, 2, 0, 0, 4))).encode()
        path = self.write(rows, tail=last[:40])
        facts, diagnostics = read_pi_session(path, PI_SESSION)
        self.assertEqual(sorted(self.by_event(facts)), ['b0000001'])
        self.assertEqual(diagnostics, {'partial_final_line': 1})
        path.write_bytes(path.read_bytes() + last[40:] + b'\n')
        facts, diagnostics = read_pi_session(path, PI_SESSION)
        self.assertEqual(sorted(self.by_event(facts)), ['b0000001', 'b0000002'])
        self.assertEqual(diagnostics, {})

    def test_a_file_of_another_session_yields_nothing(self):
        path = self.write([pi_header('1c2d3e4f-5a6b-4c7d-8e9f-a0b1c2d3e4f5'),
                           pi_assistant('b0000001', '2026-12-12T10:01:00.000Z', pi_usage(1, 1, 0, 0, 2))])
        self.assertEqual(read_pi_session(path, PI_SESSION), ([], {'session_id_mismatch': 1}))
        path.write_text(json.dumps(pi_assistant('b0000001', 'x', pi_usage(1, 1, 0, 0, 2))) + '\n')
        self.assertEqual(read_pi_session(path, PI_SESSION), ([], {'missing_header': 1}))
        link = self.tmp / f'link_{PI_SESSION}.jsonl'
        link.symlink_to(PI_FIXTURE)
        self.assertEqual(read_pi_session(link, PI_SESSION), ([], {'source_missing': 1}))

    def test_a_pi_session_without_a_recorded_id_is_not_guessed(self):
        self.write([pi_header()])
        with unittest.mock.patch('os.path.lexists') as lexists, unittest.mock.patch('os.open') as opened:
            self.assertEqual(resolve_pi_session_file({'agent': 'pi', 'working_dir': str(self.tmp)}),
                             (None, 'no recorded pi_session_id'))
            self.assertEqual(resolve_pi_session_file({'agent': 'pi', 'pi_session_id': 'Not-A-UUID'}),
                             (None, 'no recorded pi_session_id'))
            lexists.assert_not_called()
            opened.assert_not_called()

    def test_the_recorded_session_file_is_used(self):
        path = self.write([pi_header()])
        record = {'agent': 'pi', 'pi_session_id': PI_SESSION, 'pi_session_file': str(path)}
        self.assertEqual(resolve_pi_session_file(record), (str(path), None))
        self.assertEqual(resolve_pi_session_file(dict(record, pi_session_file=str(PI_FIXTURE.parent / 'x.jsonl'))),
                         (None, 'recorded pi_session_file is not named for the session'))
        path.unlink()
        self.assertEqual(resolve_pi_session_file(record), (None, 'recorded pi_session_file is gone'))

    def test_without_a_recorded_file_the_fallback_resolver_finds_it_by_id(self):
        found = self.tmp / f'x_{PI_SESSION}.jsonl'
        calls = []

        class Resolver:
            class PiSessionError(RuntimeError):
                pass

            @staticmethod
            def resolve_session_file(record, env=None, home=None):
                calls.append(record['pi_session_id'])
                if record.get('working_dir') == 'none':
                    raise Resolver.PiSessionError('Pi session has no session file')
                return found

        record = {'agent': 'pi', 'pi_session_id': PI_SESSION, 'working_dir': str(self.tmp)}
        with unittest.mock.patch.dict(sys.modules, {'pi_session': Resolver}):
            self.assertEqual(resolve_pi_session_file(record), (str(found), None))
            self.assertEqual(resolve_pi_session_file(dict(record, working_dir='none')),
                             (None, 'Pi session has no session file'))
        self.assertEqual(calls, [PI_SESSION, PI_SESSION])
        with unittest.mock.patch.dict(sys.modules, {'pi_session': None}):
            self.assertEqual(resolve_pi_session_file(record), (None, 'the Pi session resolver is not installed'))


class PiUsageSourceTests(unittest.TestCase):
    """The usage-source lookups of scripts/nogg for a Pi record."""

    def test_a_pi_record_names_its_recorded_file(self):
        record = {'agent': 'pi', 'pi_session_id': PI_SESSION, 'pi_session_file': str(PI_FIXTURE)}
        self.assertEqual(nogg.usage_source_key(record), ('pi', PI_SESSION))
        self.assertEqual(nogg.usage_source(record), {'runtime': 'pi', 'id': PI_SESSION, 'path': str(PI_FIXTURE),
                                                     'follows': []})

    def test_a_pi_record_reads_the_clones_it_followed(self):
        """SPEC-p2qe: a fork or clone kept in the record is read beside its file."""
        clone = '2d9a8b6c-4e3f-4a0b-9c5d-7e8f9a0b1c2d'
        clone_file = str(PI_FIXTURE.parent / f'2026-12-12T10-20-00-000Z_{clone}.jsonl')
        record = {'agent': 'pi', 'pi_session_id': PI_SESSION, 'pi_session_file': str(PI_FIXTURE),
                  'pi_followed_sessions': [{'id': clone, 'file': clone_file}, {'id': 7}]}
        self.assertEqual(nogg.usage_source(record)['follows'], [{'id': clone, 'path': clone_file}])
        self.assertEqual(nogg.usage_source_ids(record), {PI_SESSION, clone})

    def test_a_pi_record_without_an_id_is_an_unsupported_source(self):
        record = {'agent': 'pi', 'working_dir': '/work/repo'}
        self.assertIsNone(nogg.usage_source_key(record))
        self.assertEqual(nogg.usage_source(record), {'runtime': 'pi', 'id': None, 'path': None, 'follows': []})

    def test_pi_tier_attribution_follows_the_table(self):
        table = {'tier': 'standard', 'model': 'glm-5.3', 'model_tier_source': 'table', 'effort': 'medium'}
        routed = {'tier': 'standard', 'model': None, 'model_tier_source': None, 'effort': None}
        self.assertIs(nogg.attributed_tier_selection('pi', table), table)
        self.assertIsNone(nogg.attributed_tier_selection('pi', routed))
        self.assertIsNone(nogg.attributed_tier_selection('pi', None))
        self.assertIs(nogg.attributed_tier_selection('claude', routed), routed)


class CheckpointAndIngestionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='nogg-ingest-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.state_root = self.root / 'state'
        self.state_root.mkdir()

    def test_partial_lines_retry(self):
        source = self.root / 'claude.jsonl'
        record1 = {
            'type': 'assistant',
            'sessionId': 'sess-partial',
            'message': {
                'id': 'msg-1',
                'role': 'assistant',
                'model': 'claude-sonnet-5-5',
                'usage': {'input_tokens': 10, 'output_tokens': 5}
            }
        }
        # Write 1 complete line and 1 partial line without trailing newline
        source.write_text(json.dumps(record1) + '\n{"type": "assistant", "sessionId": "sess-part')

        ingester = Ingester(state_root=self.state_root)
        res = ingester.ingest_file(source, runtime='claude')
        self.assertEqual(res['records'], 1)
        self.assertTrue(res['has_partial_tail'])
        offset1 = res['new_offset']

        # Complete the partial line
        record2 = {
            'type': 'assistant',
            'sessionId': 'sess-partial',
            'message': {
                'id': 'msg-2',
                'role': 'assistant',
                'model': 'claude-sonnet-5-5',
                'usage': {'input_tokens': 20, 'output_tokens': 10}
            }
        }
        source.write_text(json.dumps(record1) + '\n' + json.dumps(record2) + '\n')

        res2 = ingester.ingest_file(source, runtime='claude')
        self.assertEqual(res2['records'], 1)
        self.assertFalse(res2['has_partial_tail'])
        self.assertGreater(res2['new_offset'], offset1)

    def test_rotation_and_truncation(self):
        source = self.root / 'codex.jsonl'
        rec1 = {
            'type': 'token_usage_record',
            'payload': {
                'response_id': 'resp-rot-1',
                'session_id': 'sess-rot',
                'usage': {'input_tokens': 50, 'output_tokens': 20, 'total_tokens': 70}
            }
        }
        source.write_text(json.dumps(rec1) + '\n')

        ingester = Ingester(state_root=self.state_root)
        res1 = ingester.ingest_file(source, runtime='codex')
        self.assertEqual(res1['records'], 1)

        # Truncate source file (shorter than recorded checkpoint offset)
        rec2 = {
            'type': 'token_usage_record',
            'payload': {
                'response_id': 'r2',
                'session_id': 's',
                'usage': {'input_tokens': 1, 'output_tokens': 1}
            }
        }
        source.write_text(json.dumps(rec2) + '\n')
        self.assertLess(source.stat().st_size, res1['new_offset'])

        res2 = ingester.ingest_file(source, runtime='codex')
        self.assertEqual(res2['records'], 1)
        self.assertEqual(res2['status'], 'success')

    def test_inode_rotation(self):
        source = self.root / 'rotated.jsonl'
        rec1 = {
            'type': 'token_usage_record',
            'payload': {
                'response_id': 'resp-1',
                'session_id': 'sess-inode',
                'usage': {'input_tokens': 10, 'output_tokens': 5}
            }
        }
        source.write_text(json.dumps(rec1) + '\n')
        ingester = Ingester(state_root=self.state_root)
        res1 = ingester.ingest_file(source, runtime='codex')
        self.assertEqual(res1['records'], 1)

        # Rename old file to keep its inode occupied, then create new file at original path
        temp_old = self.root / 'old_rotated.jsonl'
        source.rename(temp_old)
        rec2 = {
            'type': 'token_usage_record',
            'payload': {
                'response_id': 'resp-2',
                'session_id': 'sess-inode',
                'usage': {'input_tokens': 20, 'output_tokens': 10}
            }
        }
        source.write_text(json.dumps(rec2) + '\n')
        self.assertNotEqual(temp_old.stat().st_ino, source.stat().st_ino)

        res2 = ingester.ingest_file(source, runtime='codex')
        self.assertEqual(res2['records'], 1)
        self.assertEqual(res2['status'], 'success')


@unittest.skipUnless(shutil.which('dolt'), 'embedded Dolt not installed')
class StoreIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='nogg-store-ingest-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / 'main'
        self.repo.mkdir()
        subprocess.run(['git', '-C', str(self.repo), 'init', '-b', 'develop'], check=True, capture_output=True)
        subprocess.run(['git', '-C', str(self.repo), '-c', 'user.name=Test', '-c', 'user.email=test@example.org',
                        'commit', '--allow-empty', '-m', 'init'], check=True, capture_output=True)
        self.store = Store(self.repo, nogg.canonical_repository_state)
        self.store.initialize()
        self.device = self.store.device()

    def test_dolt_append_replay_and_spool_drain(self):
        source = self.root / 'rollout.jsonl'
        rec = {
            'type': 'token_usage_record',
            'payload': {
                'response_id': 'resp-store-1',
                'session_id': 'sess-store-1',
                'usage': {'input_tokens': 100, 'output_tokens': 25, 'total_tokens': 125}
            }
        }
        source.write_text(json.dumps(rec) + '\n')

        ingester = Ingester(store=self.store, device_id=self.device)
        res1 = ingester.ingest_file(source, runtime='codex')
        self.assertEqual(res1['status'], 'success')
        self.assertEqual(res1['records'], 1)
        rows = self.store.query('SELECT input_tokens, output_tokens FROM current_usage_events')
        self.assertEqual(rows, [{'input_tokens': 100, 'output_tokens': 25}])

        # Crash simulation: reset checkpoint offset to 0 and re-ingest
        ingester.checkpoints.save(source, 0, source.stat().st_ino, source.stat().st_size, source.stat().st_mtime_ns)
        # Re-create adapter to test replay from fresh ingestion pass
        ingester.codex_adapter = CodexAdapter()
        res_replay = ingester.ingest_file(source, runtime='codex')
        self.assertEqual(res_replay['status'], 'success')
        self.assertEqual(self.store.query('SELECT COUNT(*) AS n FROM usage_events'), [{'n': 1}])

        # Spool test: simulate Dolt unavailability
        rec2 = {
            'type': 'token_usage_record',
            'payload': {
                'response_id': 'resp-store-2',
                'session_id': 'sess-store-1',
                'usage': {'input_tokens': 50, 'output_tokens': 10, 'total_tokens': 60}
            }
        }
        source.write_text(json.dumps(rec) + '\n' + json.dumps(rec2) + '\n')

        original_append = self.store.append
        def fail_append(*_, **__):
            raise StoreError('simulated dolt store failure')
        self.store.append = fail_append

        res_spool = ingester.ingest_file(source, runtime='codex')
        self.assertEqual(res_spool['status'], 'spooled')
        self.assertEqual(len(ingester.spool.pending_batches()), 1)

        # Restore Dolt and drain spool
        self.store.append = original_append
        drained = ingester.spool.drain(self.store)
        self.assertEqual(drained, 1)
        self.assertEqual(len(ingester.spool.pending_batches()), 0)
        self.assertEqual(self.store.query('SELECT COUNT(*) AS n FROM current_usage_events'), [{'n': 2}])

    def test_claude_dolt_streaming_and_incompatible_revisions(self):
        source = self.root / 'claude_stream.jsonl'
        base = {
            'type': 'assistant',
            'sessionId': 'sess-claude-dolt',
            'message': {
                'id': 'msg-dolt-1',
                'role': 'assistant',
                'model': 'claude-sonnet-5-5',
                'usage': {
                    'input_tokens': 10,
                    'cache_read_input_tokens': 20,
                    'cache_creation_input_tokens': 5,
                    'output_tokens': 4,
                }
            }
        }
        # Snapshot 1
        source.write_text(json.dumps(base) + '\n')
        ingester = Ingester(store=self.store, device_id=self.device)
        res1 = ingester.ingest_file(source, runtime='claude')
        self.assertEqual(res1['records'], 1)
        rows1 = self.store.query('SELECT output_tokens FROM current_usage_events WHERE event_id="msg-dolt-1"')
        self.assertEqual(rows1, [{'output_tokens': 4}])

        # Snapshot 2: identical repeat (skipped)
        with source.open('a') as f:
            f.write(json.dumps(base) + '\n')
        res2 = ingester.ingest_file(source, runtime='claude')
        self.assertEqual(res2['records'], 0)

        # Snapshot 3: valid streaming revision (output grew to 30)
        revised = json.loads(json.dumps(base))
        revised['message']['usage']['output_tokens'] = 30
        with source.open('a') as f:
            f.write(json.dumps(revised) + '\n')
        res3 = ingester.ingest_file(source, runtime='claude')
        self.assertEqual(res3['records'], 1)
        rows3 = self.store.query('SELECT output_tokens FROM current_usage_events WHERE event_id="msg-dolt-1"')
        self.assertEqual(rows3, [{'output_tokens': 30}])

        # Snapshot 4: incompatible revision (output drops to 2)
        corrupt = json.loads(json.dumps(base))
        corrupt['message']['usage']['output_tokens'] = 2
        with source.open('a') as f:
            f.write(json.dumps(corrupt) + '\n')
        res4 = ingester.ingest_file(source, runtime='claude')
        self.assertEqual(res4['records'], 0)
        self.assertTrue(any(d['type'] == 'incompatible_revision' for d in res4['diagnostics']))
        # In Dolt, current_usage_events still reflects the valid revision of 30 output tokens!
        rows4 = self.store.query('SELECT output_tokens FROM current_usage_events WHERE event_id="msg-dolt-1"')
        self.assertEqual(rows4, [{'output_tokens': 30}])


if __name__ == '__main__':
    unittest.main()
