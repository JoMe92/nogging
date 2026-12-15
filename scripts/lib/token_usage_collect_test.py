"""Host collector tests: resumes, transitions, crashes, outages, conflicts."""
import datetime as dt
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest
import contextlib
from unittest import mock

import token_usage_collect as tc
from token_usage_store import Store, StoreBudgetSpent, StoreError, StoreTimeout, StoreUnavailable, fact

T0 = '2026-10-11T10:00:00+00:00'
T1 = '2026-10-11T11:00:00+00:00'
NOW = dt.datetime(2026, 10, 11, 12, 0, tzinfo=dt.timezone.utc)


class FakeStore:
    """Store append semantics in memory: replay no-op, collisions refuse."""

    def __init__(self, root):
        self.root = Path(root)
        self.rows = {}
        self.unavailable = False

    def initialize(self):
        if self.unavailable:
            raise StoreUnavailable('down')

    def device(self):
        return None

    def append(self, records, owners=None):
        if self.unavailable:
            raise StoreUnavailable('down')
        prepared = [(t, *fact(t, v)) for t, v in records]
        for table, identity, content, _ in prepared:
            if self.rows.get((table, identity), content) != content:
                raise StoreError('conflicting fact revision')
        added = 0
        for table, identity, content, data in prepared:
            if (table, identity) not in self.rows:
                self.rows[(table, identity)] = content
                self.rows.setdefault('data', []).append((table, data))
                added += 1
        return added

    def facts(self, table):
        return [d for t, d in self.rows.get('data', []) if t == table]


def claude_line(message_id, model, ts, output=10):
    return json.dumps({'type': 'assistant', 'sessionId': 'conv', 'timestamp': ts,
                       'message': {'id': message_id, 'role': 'assistant', 'model': model,
                                   'usage': {'input_tokens': 5, 'cache_read_input_tokens': 100,
                                             'cache_creation_input_tokens': 7, 'output_tokens': output}}})


def record(name, started, **extra):
    rec = {'name': name, 'started_at': started, 'agent': 'claude', 'state': 'running',
           'role': 'lead', 'bead_id': 'SPEC-x', 'usage_segment_id': f'seg-{name}',
           'usage_attribution': [{'at': started, 'task_id': 'TASK-1', 'bead_id': 'SPEC-x',
                                  'change_id': 'change-a', 'role': 'lead', 'complexity': 'standard',
                                  'complexity_source': 'launch', 'vocabulary_version': '1'}]}
    rec.update(extra)
    return rec


PI_ID = '0b9f6a52-3c1d-4e7a-9f20-6d8e1c2b4a10'
PI_USAGE = {'input': 100, 'output': 10, 'cacheRead': 1000, 'cacheWrite': 0, 'totalTokens': 1110}


def pi_row(kind, entry_id, ts, **extra):
    return dict({'type': kind, 'id': entry_id, 'parentId': None, 'timestamp': ts}, **extra)


def pi_message(**extra):
    return dict({'role': 'assistant', 'provider': 'zai', 'model': 'glm-5.3', 'usage': PI_USAGE}, **extra)


class CollectorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = FakeStore(self.tmp / 'usage')
        self.collector = tc.Collector(self.store)
        self.transcript = self.tmp / 'conv.jsonl'
        self.source = {'runtime': 'claude', 'id': 'conv', 'path': str(self.transcript)}
        self.segments = [('seg-a', T0), ('seg-b', T1)]

    def write(self, *lines, partial=''):
        self.transcript.write_text(''.join(line + '\n' for line in lines) + partial)

    def collect(self, rec, live=True, **kwargs):
        return self.collector.collect([{'record': rec, 'live': live, 'source': self.source,
                                        'segments': self.segments}], now=kwargs.pop('now', NOW), **kwargs)

    def usage(self):
        return sorted((d['event_id'], d['segment_id'], d['model'], d['source_ordinal'])
                      for d in self.store.facts('usage_events'))

    def test_resume_and_model_transition_charge_each_event_once(self):
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'),
                   partial=claude_line('m2', 'claude-b', '2026-10-11T11:30:00.000Z')[:40])
        first = self.collect(record('a', T0))
        self.assertEqual(first['sessions']['a']['diagnostics'], {'partial_final_line': 1})
        self.assertEqual(self.usage(), [('m1', 'seg-a', 'claude-a', 0)])
        # The exact conversation resumes in a second supervised segment.
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'),
                   claude_line('m2', 'claude-b', '2026-10-11T11:30:00.000Z'))
        self.collect(record('b', T1))
        self.collect(record('b', T1))
        self.assertEqual(self.usage(), [('m1', 'seg-a', 'claude-a', 0), ('m2', 'seg-b', 'claude-b', 0)])
        inputs = [d['input_tokens'] for d in self.store.facts('usage_events')]
        self.assertEqual(inputs, [112, 112])  # cache read/write counted once inside input

    def test_streaming_revision_keeps_ordinals_across_passes(self):
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z', output=3))
        self.collect(record('a', T0))
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z', output=3),
                   claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z', output=9))
        self.collect(record('a', T0))
        self.assertEqual(self.usage(), [('m1', 'seg-a', 'claude-a', 0), ('m1', 'seg-a', 'claude-a', 1)])

    def test_codex_turn_context_survives_later_passes(self):
        rollout = self.tmp / 'rollout.jsonl'
        lines = [{'type': 'session_meta', 'payload': {'session_id': 'thread', 'model_provider': 'openai'}},
                 {'type': 'turn_context', 'payload': {'model': 'gpt-x', 'effort': 'high'}},
                 {'type': 'token_usage_record', 'timestamp': '2026-10-11T10:10:00Z',
                  'payload': {'response_id': 'r1', 'usage': {'input_tokens': 50, 'output_tokens': 5}}},
                 {'type': 'event_msg', 'payload': {'type': 'token_count'}}]
        rollout.write_text(''.join(json.dumps(l) + '\n' for l in lines))
        self.source = {'runtime': 'codex', 'id': 'thread', 'path': str(rollout)}
        rec = record('a', T0, agent='codex')
        self.collect(rec)
        lines.append({'type': 'token_usage_record', 'timestamp': '2026-10-11T10:20:00Z',
                      'payload': {'response_id': 'r2', 'usage': {'input_tokens': 60, 'output_tokens': 6}}})
        rollout.write_text(''.join(json.dumps(l) + '\n' for l in lines))
        self.collect(rec)
        self.assertEqual([(d['event_id'], d['model'], d['effort']) for d in self.store.facts('usage_events')],
                         [('r1', 'gpt-x', 'high'), ('r2', 'gpt-x', 'high')])

    def pi_source(self, rows, session_id=PI_ID):
        path = self.tmp / f'2026-10-11T10-00-00-000Z_{session_id}.jsonl'
        path.write_text(''.join(json.dumps(row) + '\n' for row in rows))
        self.source = {'runtime': 'pi', 'id': session_id, 'path': str(path)}
        return path

    def test_a_resumed_pi_session_splits_by_launch_time_and_counts_once(self):
        rows = [pi_row('session', None, '2026-10-11T10:00:00.000Z', id=PI_ID, cwd='/work'),
                pi_row('message', 'p1', '2026-10-11T10:30:00.000Z',
                       message=pi_message(responseModel='glm-5.3-0701')),
                pi_row('message', 'p2', '2026-10-11T11:30:00.000Z', message=pi_message()),
                pi_row('message', 'p3', '2026-10-11T11:40:00.000Z',
                       message={'role': 'toolResult', 'toolName': 'specialist', 'toolCallId': 'call-1',
                                'details': {'nogging_usage': dict(PI_USAGE, provider='zai', model='glm-5.3')}})]
        self.pi_source(rows)
        first = self.collect(record('a', T0, agent='pi', pi_session_id=PI_ID))
        self.assertEqual(first['sessions']['a']['diagnostics'], {})
        self.collect(record('b', T1, agent='pi', pi_session_id=PI_ID))
        self.collect(record('b', T1, agent='pi', pi_session_id=PI_ID))
        self.assertEqual(self.usage(), [('p1', 'seg-a', 'glm-5.3-0701', 0), ('p2', 'seg-b', 'glm-5.3', 0),
                                        ('specialist:call-1', 'seg-b', 'glm-5.3', 0)])
        facts = self.store.facts('usage_events')
        self.assertEqual({d['source_id'] for d in facts}, {f'pi:{PI_ID}'})
        self.assertEqual([d['input_tokens'] for d in facts], [1100, 1100, 1100])  # cache read added once
        # The specialist's usage lies in the parent's segment, so it carries the
        # parent's Bead through that segment's attribution.
        boundary = {d['segment_id']: d['bead_id'] for d in self.store.facts('attribution_events')}
        self.assertEqual(boundary['seg-b'], 'SPEC-x')

    def test_a_followed_pi_clone_counts_only_its_own_entries_under_its_own_id(self):
        """SPEC-p2qe: after /clone the session works in a new file whose header
        names the recorded one; its new turns count once, the copied ones never."""
        clone_id = '2d9a8b6c-4e3f-4a0b-9c5d-7e8f9a0b1c2d'
        base = self.pi_source([pi_row('session', None, '2026-10-11T10:00:00.000Z', id=PI_ID, cwd='/work'),
                               pi_row('message', 'p1', '2026-10-11T10:30:00.000Z', message=pi_message())])
        clone = self.tmp / f'2026-10-11T10-40-00-000Z_{clone_id}.jsonl'
        clone.write_text(''.join(json.dumps(row) + '\n' for row in [
            pi_row('session', None, '2026-10-11T10:40:00.000Z', id=clone_id, cwd='/work',
                   parentSession=str(base)),
            pi_row('message', 'p1', '2026-10-11T10:30:00.000Z', message=pi_message()),
            pi_row('message', 'c1', '2026-10-11T11:30:00.000Z', message=pi_message(model='glm-5.3-air'))]))
        self.source['follows'] = [{'id': clone_id, 'path': str(clone), 'segments': [('seg-a', T0)]}]
        report = self.collect(record('a', T0, agent='pi', pi_session_id=PI_ID))
        self.assertEqual(report['sessions']['a']['diagnostics'], {})
        self.collect(record('a', T0, agent='pi', pi_session_id=PI_ID))
        # c1 lies after seg-b's start but the clone's own segments hold only seg-a.
        self.assertEqual(self.usage(), [('c1', 'seg-a', 'glm-5.3-air', 0), ('p1', 'seg-a', 'glm-5.3', 0)])
        self.assertEqual(sorted(d['source_id'] for d in self.store.facts('usage_events')),
                         [f'pi:{PI_ID}', f'pi:{clone_id}'])
        clone.unlink()
        report = self.collect(record('a', T0, agent='pi', pi_session_id=PI_ID))
        self.assertEqual(report['sessions']['a']['diagnostics'], {'followed_source_missing': 1})

    def test_a_pi_session_without_a_recorded_id_is_unsupported(self):
        self.source = {'runtime': 'pi', 'id': None, 'path': str(self.tmp / 'never-read.jsonl')}
        with mock.patch.object(tc, 'read_pi_session') as reader:
            report = self.collect(record('a', T0, agent='pi'))
        reader.assert_not_called()
        self.assertEqual(report['sessions']['a']['diagnostics'], {'unsupported_source': 1})
        self.assertEqual(self.store.facts('usage_events'), [])
        self.source = {'runtime': 'pi', 'id': PI_ID, 'path': None}
        report = self.collect(record('a', T0, agent='pi', pi_session_id=PI_ID))
        self.assertEqual(report['sessions']['a']['diagnostics'], {'source_missing': 1})

    def test_outage_spools_then_imports_exactly_once(self):
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'))
        self.store.unavailable = True
        report = self.collect(record('a', T0))
        self.assertIn('unavailable', report['error'])
        self.assertEqual((report['spooled_batches'], self.store.facts('usage_events')), (1, []))
        stopped = record('a', T0, state='stopped', ended_at=T1)
        again = self.collect(stopped, live=False)  # nothing new except the exit fact
        self.assertEqual(again['spooled_batches'], 2)
        status = json.loads((self.collector.root / 'status.json').read_text())
        self.assertIsNone(status.get('last_success_at'))
        self.store.unavailable = False
        recovered = self.collect(stopped, live=False)
        self.assertEqual((recovered['error'], recovered['spooled_batches']), (None, 0))
        self.assertEqual(len(self.store.facts('usage_events')), 1)
        self.collect(stopped, live=False)
        self.assertEqual(len(self.store.facts('usage_events')), 1)

    def test_crash_between_spool_and_ledger_replays_idempotently(self):
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'))
        real = tc.Collector._write
        def crash(path, value):
            if path.parent.name == 'ledger':
                raise OSError('crash before checkpoint')
            return real(path, value)
        self.store.unavailable = True
        stopped = record('a', T0, state='stopped', ended_at=T1)
        with mock.patch.object(tc.Collector, '_write', staticmethod(crash)):
            with self.assertRaises(OSError):
                self.collect(stopped, live=False)
        self.store.unavailable = False
        self.collect(stopped, live=False)
        self.assertEqual(len(self.store.facts('usage_events')), 1)
        self.assertEqual(len(self.store.facts('lifecycle_events')), 2)  # start + exit, once each

    def test_crash_after_import_before_spool_removal(self):
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'))
        with mock.patch.object(Path, 'unlink', side_effect=OSError('crash')):
            with self.assertRaises(OSError):
                self.collect(record('a', T0))
        self.collect(record('a', T0))
        self.assertEqual(len(self.store.facts('usage_events')), 1)

    def test_conflict_is_quarantined_without_blocking_later_facts(self):
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'),
                   claude_line('m2', 'claude-a', '2026-10-11T10:40:00.000Z'))
        facts, _ = tc.source_facts(self.source, self.segments)
        identity, _, _ = fact(*facts[0])
        self.store.rows[('usage_events', identity)] = 'different-content'
        report = self.collect(record('a', T0))
        self.assertEqual(report['quarantined_batches'], 1)
        self.assertEqual([d['event_id'] for d in self.store.facts('usage_events')], ['m2'])
        quarantined = json.loads(next((self.collector.root / 'quarantine').glob('*.json')).read_text())
        self.assertEqual(len(quarantined['rejected']), 1)

    def test_lifecycle_runtime_evidence(self):
        self.write()
        live = self.collect(record('a', T0))
        heartbeat = [d for d in self.store.facts('lifecycle_events') if d['kind'] == 'heartbeat']
        self.assertEqual(heartbeat[0]['source_timestamp'], '2026-10-11T12:00:00.000000Z')
        # Unobserved crash: bound by last liveness evidence, not collection time.
        crashed = record('a', T0, state='failed', exit_reason='tmux session vanished during a reap',
                         ended_at='2026-10-11T15:00:00+00:00')
        self.collect(crashed, live=False, now=NOW + dt.timedelta(hours=5))
        self.collect(crashed, live=False, now=NOW + dt.timedelta(hours=6))
        exits = [d for d in self.store.facts('lifecycle_events') if d['event_id'] == 'exit']
        self.assertEqual([(d['kind'], d['source_timestamp']) for d in exits],
                         [('exit_unobserved', '2026-10-11T12:00:00.000000Z')])
        self.assertIsNone(live['error'])

    def test_observed_stop_keeps_monotonic_only_on_same_boot(self):
        self.write()
        for name, end_boot, expected in (('same', 'boot-1', 900), ('other', 'boot-2', None)):
            rec = record(name, T0, state='stopped', ended_at=T1, usage_boot_id='boot-1',
                         usage_end_boot_id=end_boot, usage_monotonic_start_ms=100,
                         usage_monotonic_end_ms=900)
            self.collect(rec, live=False)
            exit_fact = [d for d in self.store.facts('lifecycle_events')
                         if d['event_id'] == 'exit' and d['segment_id'] == f'seg-{name}'][0]
            self.assertEqual((exit_fact['kind'], exit_fact['monotonic_ms'], exit_fact['source_timestamp']),
                             ('exit', expected, '2026-10-11T11:00:00.000000Z'))

    def test_attribution_boundaries_and_legacy_records(self):
        self.write()
        rec = record('a', T0)
        rec['usage_attribution'].append(dict(rec['usage_attribution'][0], at=T1, change_id='change-b',
                                             bead_id=None, task_id=None))
        legacy = {'name': 'old', 'started_at': T0, 'agent': 'claude', 'state': 'stopped',
                  'ended_at': T1, 'bead_id': 'SPEC-old', 'role': 'lead', 'requested_model': None}
        self.collector.collect([{'record': rec, 'live': True, 'source': self.source, 'segments': self.segments},
                                {'record': legacy, 'live': False, 'source': None}], now=NOW)
        rows = sorted((d['segment_id'], d['event_id'], d['change_id'], d['task_id'], d['complexity'],
                       d['complexity_source']) for d in self.store.facts('attribution_events'))
        legacy_seg = tc.segment_id(legacy)
        self.assertEqual(rows, sorted([
            ('seg-a', 'boundary:0', 'change-a', 'TASK-1', 'standard', 'launch'),
            ('seg-a', 'boundary:1', 'change-b', None, 'standard', 'launch'),
            (legacy_seg, 'boundary:0', None, None, 'unknown', 'legacy')]))
        self.assertEqual(tc.segment_id(legacy), legacy_seg)  # stable for replay

    def test_missing_and_unsupported_sources_are_diagnosed(self):
        report = self.collector.collect([
            {'record': record('a', T0), 'live': True, 'source': self.source, 'segments': []},
            {'record': record('p', T0, agent='other'), 'live': True, 'source': {'runtime': 'other', 'id': 'x'}},
            {'record': record('n', T0), 'live': True, 'source': None}], now=NOW)
        self.assertEqual({k: v['diagnostics'] for k, v in report['sessions'].items()},
                         {'a': {'source_missing': 1}, 'p': {'unsupported_runtime': 1},
                          'n': {'no_exact_source': 1}})
        self.assertEqual(len(self.store.facts('session_segments')), 3)

    def test_no_transcript_text_is_spooled(self):
        line = json.loads(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'))
        line['message']['content'] = [{'type': 'text', 'text': 'SECRET PROMPT'}]
        self.transcript.write_text(json.dumps(line) + '\n')
        self.store.unavailable = True
        self.collect(record('a', T0))
        spooled = ''.join(p.read_text() for p in (self.collector.root / 'spool').glob('*.json'))
        self.assertNotIn('SECRET PROMPT', spooled)
        self.assertEqual(oct((self.collector.root / 'spool').stat().st_mode & 0o777), '0o700')


    def test_active_record_missing_from_tmux_records_no_exit(self):
        self.write()
        self.collect(record('a', T0))
        report = self.collect(record('a', T0), live=False, now=NOW + dt.timedelta(minutes=1))
        self.assertEqual(report['sessions']['a']['diagnostics'], {'liveness_unconfirmed': 1})
        self.assertEqual([d for d in self.store.facts('lifecycle_events') if d['event_id'] == 'exit'], [])
        # The concurrent stop then records the observed exit, not a crash bound.
        stopped = record('a', T0, state='stopped', ended_at=T1, usage_boot_id='b', usage_end_boot_id='b',
                         usage_monotonic_end_ms=5)
        self.collect(stopped, live=False)
        retired = dict(stopped, state='retired')
        shutil.rmtree(self.collector.root / 'segments')   # lost local state recomputes the same exit
        self.collect(retired, live=False)
        exits = [(d['kind'], d['monotonic_ms']) for d in self.store.facts('lifecycle_events') if d['event_id'] == 'exit']
        self.assertEqual(exits, [('exit', 5)])
        self.assertEqual(self.pending_quarantine(), 0)

    def pending_quarantine(self):
        return self.collector.pending()['quarantined_batches']

    def test_busy_collector_times_out(self):
        self.write()
        with self.collector.locked(0):
            with self.assertRaises(tc.CollectorBusy):
                self.collect(record('a', T0), lock_timeout=0)

    def test_bad_fact_and_bad_source_stay_isolated(self):
        line = json.loads(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'))
        line['duration_ms'] = 1.5   # not an allowlisted integer counter
        self.transcript.write_text(json.dumps(line) + '\n' + claude_line('m2', 'claude-a', '2026-10-11T10:40:00.000Z') + '\n')
        locked = self.tmp / 'locked.jsonl'
        locked.write_text(claude_line('x', 'claude-a', '2026-10-11T10:30:00.000Z') + '\n')
        locked.chmod(0)
        report = self.collector.collect([
            {'record': record('bad', T0), 'live': True, 'segments': [],
             'source': {'runtime': 'claude', 'id': 'other', 'path': str(locked)}},
            {'record': record('a', T0), 'live': True, 'source': self.source, 'segments': self.segments}], now=NOW)
        if os.geteuid() != 0:
            self.assertEqual(report['sessions']['bad']['diagnostics'],
                             {'source_error': 1, 'source_error_type': 'PermissionError'})
        self.assertEqual(report['sessions']['a']['diagnostics'], {'invalid_fact': 1})
        self.assertEqual([d['event_id'] for d in self.store.facts('usage_events')], ['m2'])
        self.assertEqual(self.pending_quarantine(), 1)

    def test_corrupt_ledger_only_replays(self):
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'))
        self.collect(record('a', T0))
        for ledger in (self.collector.root / 'ledger').glob('*.json'):
            ledger.write_text('{corrupt')
        (self.collector.root / 'status.json').write_text('[]')
        self.collect(record('a', T0))
        self.assertEqual(len(self.store.facts('usage_events')), 1)

    def test_persistent_data_failure_is_quarantined_after_attempts(self):
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'))
        real = self.store.append
        def append(records, owners=None):
            if any(t == 'usage_events' for t, _ in records):
                raise StoreUnavailable('dolt rejected this batch')
            return real(records, owners)
        self.store.append = append
        errors = [self.collect(record('a', T0), now=NOW + dt.timedelta(minutes=i))['error'] for i in range(3)]
        self.assertTrue(errors[0] and errors[1])
        self.assertEqual(self.pending_quarantine(), 1)
        self.assertEqual(self.collector.pending()['spooled_batches'], 0)

    def test_store_outage_never_counts_toward_quarantine(self):
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'))
        self.store.unavailable = True
        real_init = self.store.initialize
        self.store.initialize = lambda: None  # the pass-start probe still succeeds
        real_append = self.store.append
        def append(records, owners=None):
            if self.store.unavailable and any(t == 'usage_events' for t, _ in records):
                self.store.initialize = real_init  # Dolt went down mid-drain: probe now fails
                raise StoreUnavailable('down')
            return real_append(records, owners)
        self.store.append = append
        for i in range(6):
            report = self.collect(record('a', T0), now=NOW + dt.timedelta(minutes=i))
            self.assertIn('unavailable', report['error'])
        self.assertEqual(self.pending_quarantine(), 0)
        self.assertGreaterEqual(self.collector.pending()['spooled_batches'], 1)
        self.store.unavailable = False
        self.assertIsNone(self.collect(record('a', T0))['error'])
        self.assertEqual(len(self.store.facts('usage_events')), 1)

    def test_timeout_never_counts_toward_quarantine(self):
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z'))
        def append(records, owners=None):
            raise StoreTimeout('slow', 1.0)
        self.store.append = append
        for i in range(5):
            self.collect(record('a', T0), now=NOW + dt.timedelta(minutes=i))
        self.assertEqual(self.pending_quarantine(), 0)
        self.assertGreaterEqual(self.collector.pending()['spooled_batches'], 1)

    def test_batches_split_and_drain_respects_budget(self):
        self.write(*[claude_line(f'm{i}', 'claude-a', '2026-10-11T10:30:00.000Z') for i in range(120)])
        report = self.collect(record('a', T0), budget_seconds=0)
        self.assertEqual((report['imported'], report['spooled_batches']), (0, 3))
        self.collect(record('a', T0))
        self.assertEqual(len(self.store.facts('usage_events')), 120)

    def spool_three(self):
        """Three spooled batches (outage at spool time), oldest first."""
        self.store.unavailable = True
        self.write(*[claude_line(f'm{i}', 'claude-a', '2026-10-11T10:30:00.000Z') for i in range(120)])
        self.collect(record('a', T0))
        self.store.unavailable = False
        batches = sorted((self.collector.root / 'spool').glob('*.json'))
        self.assertEqual(len(batches), 3)
        return batches

    def test_a_batch_timing_out_every_pass_no_longer_blocks_later_ones(self):
        head = self.spool_three()[0]
        real = self.store.append
        def append(records, owners=None):
            if records == [tuple(r) for r in json.loads(head.read_text())['records']]:
                raise StoreTimeout('slow batch', 120)
            return real(records, owners)
        self.store.append = append
        first = self.collector.drain(30)
        self.assertEqual((first[0], self.collector.pending()['spooled_batches']), (0, 3))  # one pass: wait
        imported, error = self.collector.drain(30)
        self.assertIn('slow batch', error)
        self.assertGreater(imported, 0)
        self.assertEqual([p.name for p in (self.collector.root / 'spool').glob('*.json')], [head.name])
        self.assertEqual((self.pending_quarantine(), json.loads((self.collector.root / 'attempts.json').read_text())),
                         (0, {}))
        self.store.append = real  # the store recovers: the kept batch imports, once
        self.assertEqual(self.collector.drain(30)[1], None)
        self.assertEqual(len(self.store.facts('usage_events')), 120)
        self.assertEqual(json.loads((self.collector.root / 'stalls.json').read_text()), {})

    def test_an_outage_keeps_every_batch_and_counts_nothing(self):
        batches = self.spool_three()
        def append(records, owners=None):
            raise StoreTimeout('down', 120)
        self.store.append = append
        probe = self.store.initialize
        for _ in range(4):
            self.store.initialize = probe
            def down():
                self.store.initialize = lambda: (_ for _ in ()).throw(StoreUnavailable('down'))
            self.store.device = down  # the pass-start probe answers, Dolt then goes away
            self.assertIn('unavailable', self.collector.drain(30)[1])
        self.assertEqual(sorted((self.collector.root / 'spool').glob('*.json')), batches)
        self.assertEqual(json.loads((self.collector.root / 'attempts.json').read_text()), {})
        self.assertEqual(json.loads((self.collector.root / 'stalls.json').read_text()), {})
        self.assertEqual(self.pending_quarantine(), 0)

    def test_drain_all_empties_the_spool_and_records_success(self):
        self.spool_three()
        report = self.collector.drain_all()
        self.assertEqual((report['imported'], report['spooled_batches'], report['error'], report['interrupted']),
                         (len(self.store.rows['data']), 0, None, False))
        self.assertEqual(len(self.store.facts('usage_events')), 120)
        status = json.loads((self.collector.root / 'status.json').read_text())
        self.assertIsNotNone(status['last_success_at'])
        self.assertEqual(self.collector.drain_all()['imported'], 0)   # an empty spool stops at once

    def test_drain_all_stops_on_an_outage_keeping_every_batch(self):
        batches = self.spool_three()
        self.store.unavailable = True
        report = self.collector.drain_all()
        self.assertIn('unavailable', report['error'])
        self.assertEqual(sorted((self.collector.root / 'spool').glob('*.json')), batches)
        self.assertEqual(self.pending_quarantine(), 0)

    def test_drain_all_stops_on_an_interrupt_and_resumes_without_duplicates(self):
        self.spool_three()
        real, calls = self.store.append, []
        def append(records, owners=None):
            calls.append(1)
            if len(calls) == 2:
                raise KeyboardInterrupt
            return real(records, owners)
        self.store.append = append
        report = self.collector.drain_all()
        self.assertTrue(report['interrupted'])
        self.assertEqual(report['spooled_batches'], 2)
        self.assertEqual(report['imported'], len(self.store.rows['data']))   # the first batch counts
        self.store.append = real
        self.assertEqual(self.collector.drain_all()['spooled_batches'], 0)
        self.assertEqual(len(self.store.facts('usage_events')), 120)

    def test_drain_all_prints_progress_at_most_every_ten_seconds(self):
        self.spool_three()
        ticks = iter(range(0, 1000, 6))   # every clock read advances 6 s
        seen = []
        self.collector.drain_all(progress=lambda *a: seen.append(a), clock=lambda: next(ticks))
        stamps = [a[2] for a in seen]
        self.assertTrue(seen)
        self.assertTrue(all(b - a >= 10 for a, b in zip([0] + stamps, stamps)), stamps)

    def test_a_compaction_result_reaches_the_report(self):
        self.spool_three()
        real = self.store.append
        def append(records, owners=None):
            self.store.last_compaction = {'state': 'compacted', 'size_before': 9, 'size_after': 1}
            return real(records, owners)
        self.store.append = append
        self.assertEqual(len(self.collector.drain_all()['compactions']), 3)

    def test_the_budget_bounds_the_first_batch(self):
        batches = self.spool_three()
        seen = []
        @contextlib.contextmanager
        def bounded(deadline):
            seen.append(deadline - time.monotonic())
            yield
        self.store.bounded = bounded
        def append(records, owners=None):
            raise StoreBudgetSpent('budget spent')
        self.store.append = append
        self.assertEqual(self.collector.drain(2), (0, None))
        self.assertTrue(0 < seen[0] <= 2)
        self.assertEqual(sorted((self.collector.root / 'spool').glob('*.json')), batches)
        self.assertEqual(json.loads((self.collector.root / 'stalls.json').read_text()), {})

    def test_store_calls_stop_at_the_pass_deadline(self):
        store = Store(self.tmp, lambda _: {'state_dir': str(self.tmp / 'state')})
        with mock.patch('subprocess.run', side_effect=subprocess.TimeoutExpired('dolt', 1)) as run:
            with store.bounded(time.monotonic() + 1.5):
                with self.assertRaises(StoreBudgetSpent):
                    store.query('SELECT 1')
            self.assertLessEqual(run.call_args.kwargs['timeout'], 1.5)
            with store.bounded(time.monotonic() - 1):
                with self.assertRaises(StoreBudgetSpent):
                    store.query('SELECT 1')
            self.assertEqual(run.call_count, 1)
            with self.assertRaises(StoreTimeout) as plain:
                store.query('SELECT 1')
            self.assertNotIsInstance(plain.exception, StoreBudgetSpent)

    def test_a_zero_budget_pass_records_no_success_and_status_reports_the_oldest(self):
        batches = self.spool_three()
        self.collect(record('a', T0), budget_seconds=0)
        status = json.loads((self.collector.root / 'status.json').read_text())
        self.assertIsNone(status.get('last_success_at'))
        self.assertEqual(status['oldest_pending_at'], tc.iso(tc.Collector.spooled_at(batches[0])))

    def test_subsecond_segment_start(self):
        self.segments = [('seg-a', T0), ('seg-b', '2026-10-11T10:30:00.500000+00:00')]
        self.write(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.200Z'),
                   claude_line('m2', 'claude-a', '2026-10-11T10:30:00.700Z'))
        self.collect(record('b', '2026-10-11T10:30:00+00:00', usage_started_at='2026-10-11T10:30:00.500000+00:00'))
        self.assertEqual([(d['event_id'], d['segment_id']) for d in self.store.facts('usage_events')],
                         [('m1', 'seg-a'), ('m2', 'seg-b')])
        start = [d for d in self.store.facts('lifecycle_events') if d['event_id'] == 'start'][0]
        self.assertEqual(start['source_timestamp'], '2026-10-11T10:30:00.500000Z')


def codex_lines(count, start=0):
    rows = [] if start else [{'type': 'session_meta', 'payload': {'session_id': 'thread'}}]
    for i in range(start, start + count):
        if i % 7 == 0:
            rows.append({'type': 'turn_context', 'payload': {'model': f'gpt-{i // 7}', 'effort': 'high'}})
        rows.append({'type': 'token_usage_record', 'timestamp': f'2026-10-11T10:{i % 60:02d}:00Z',
                     'payload': {'response_id': f'r{i}', 'usage': {'input_tokens': i, 'output_tokens': 1}}})
    return [json.dumps(row) for row in rows]


def claude_lines(count, start=0):
    # Every third message streams a revision, so ordinals cross pass boundaries.
    out = []
    for i in range(start, start + count):
        out.append(claude_line(f'm{i // 3}', 'claude-a', '2026-10-11T10:30:00.000Z', output=i))
    return out


class CursorTests(unittest.TestCase):
    """Incremental passes give exactly the facts of one full read (TASK-AIW-003)."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.path = self.tmp / 't.jsonl'
        self.segments = [('seg-a', T0)]

    def full(self, runtime):
        facts, _, _ = tc.read_transcript(self.path, runtime, self.segments)
        return facts

    def passes(self, runtime, chunks):
        """Facts over passes, appending each chunk (raw text) before a pass."""
        facts, cursor = [], None
        for chunk in chunks:
            with self.path.open('a') as out:
                out.write(chunk)
            more, _, cursor = tc.read_transcript(self.path, runtime, self.segments, cursor)
            facts += more
            cursor = json.loads(json.dumps(cursor))   # as saved on disk
        return facts, cursor

    def test_two_and_three_passes_equal_one_full_read(self):
        for runtime, lines in (('claude', claude_lines(30)), ('codex', codex_lines(30))):
            text = ''.join(line + '\n' for line in lines)
            for cuts in ((len(text) // 2,), (len(text) // 3, 2 * len(text) // 3)):
                with self.subTest(runtime=runtime, cuts=cuts):
                    self.path.unlink(missing_ok=True)
                    bounds = (0, *cuts, len(text))
                    facts, _ = self.passes(runtime, [text[a:b] for a, b in zip(bounds, bounds[1:])])
                    self.assertEqual(facts, self.full(runtime))
                    self.assertTrue(facts)

    def test_a_final_line_without_newline_is_consumed_once_complete(self):
        line = claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z')
        facts, cursor = self.passes('claude', [line[:30]])
        self.assertEqual((facts, cursor['offset']), ([], 0))
        _, diagnostics, _ = tc.read_transcript(self.path, 'claude', self.segments, cursor)
        self.assertEqual(diagnostics, {'partial_final_line': 1})
        self.path.unlink()
        facts, cursor = self.passes('claude', [line[:30], line[30:], '\n', ''])
        self.assertEqual(len(facts), 1)
        self.assertEqual(cursor['offset'], len(line) + 1)

    def test_a_replaced_or_shortened_file_is_read_from_the_start(self):
        lines = claude_lines(6)
        self.path.write_text(''.join(l + '\n' for l in lines))
        _, _, cursor = tc.read_transcript(self.path, 'claude', self.segments)
        replaced = self.tmp / 'new.jsonl'
        cases = {
            'new inode': lambda: (replaced.write_text(''.join(l + '\n' for l in lines + claude_lines(3, 6))),
                                  os.replace(replaced, self.path)),
            'other first bytes': lambda: self.path.write_text(
                ''.join(l + '\n' for l in claude_lines(6, 100) + claude_lines(3, 6))),
            'shorter than the cursor': lambda: self.path.write_text(lines[0] + '\n'),
        }
        for name, change in cases.items():
            with self.subTest(name):
                self.path.write_text(''.join(l + '\n' for l in lines))
                _, _, cursor = tc.read_transcript(self.path, 'claude', self.segments)
                change()
                facts, _, _ = tc.read_transcript(self.path, 'claude', self.segments, cursor)
                self.assertEqual(facts, self.full('claude'))

    def test_codex_context_before_the_cursor_applies_after_it(self):
        facts, _ = self.passes('codex', [json.dumps({'type': 'session_meta', 'payload': {
            'session_id': 'thread', 'model_provider': 'azure'}}) + '\n' + '\n'.join(codex_lines(1)[1:]) + '\n',
            codex_lines(1, 3)[0] + '\n'])
        self.assertEqual([(v['event_id'], v['provider'], v['model'], v['source_id']) for _, v in facts],
                         [('r0', 'azure', 'gpt-0', 'codex:thread'), ('r3', 'azure', 'gpt-0', 'codex:thread')])

    def test_other_segments_or_a_foreign_cursor_read_from_the_start(self):
        self.path.write_text(''.join(l + '\n' for l in claude_lines(4)))
        _, _, cursor = tc.read_transcript(self.path, 'claude', self.segments)
        for changed in (dict(cursor, adapter={'seen': 'x'}), dict(cursor, version=0), {'offset': 'x'}):
            self.assertEqual(tc.read_transcript(self.path, 'claude', self.segments, changed)[0], self.full('claude'))
        self.segments = [('seg-a', T0), ('seg-b', T1)]
        self.assertEqual(tc.read_transcript(self.path, 'claude', self.segments, cursor)[0], self.full('claude'))


class CollectorCursorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.transcript = self.tmp / 'conv.jsonl'
        self.source = {'runtime': 'claude', 'id': 'conv', 'path': str(self.transcript)}

    def collector(self, name):
        store = FakeStore(self.tmp / name)
        return store, tc.Collector(store)

    def pass_(self, collector, now=NOW):
        return collector.collect([{'record': record('a', T0), 'live': True, 'source': self.source,
                                   'segments': [('seg-a', T0)]}], now=now)

    def append(self, lines):
        with self.transcript.open('a') as out:
            out.write(''.join(line + '\n' for line in lines))

    def test_a_crash_before_the_cursor_save_replays_with_nothing_new(self):
        store, collector = self.collector('usage')
        self.append(claude_lines(5))
        real = tc.Collector._write
        def crash(path, value):
            if path.parent.name == 'cursors':
                raise OSError('crash before the cursor save')
            return real(path, value)
        with mock.patch.object(tc.Collector, '_write', staticmethod(crash)):
            with self.assertRaises(OSError):
                self.pass_(collector)
        self.assertEqual(self.pass_(collector)['spooled'], 0)
        self.assertEqual(len(store.facts('usage_events')), 5)

    def test_a_missing_or_corrupt_cursor_reads_from_the_start(self):
        store, collector = self.collector('usage')
        self.append(claude_lines(5))
        self.pass_(collector)
        cursor = collector.cursor_path(self.source)
        for damage in (lambda: cursor.write_text('{not json'), cursor.unlink):
            damage()
            self.assertEqual(self.pass_(collector)['spooled'], 0)
            self.assertTrue(json.loads(cursor.read_text())['offset'])
        self.assertEqual(len(store.facts('usage_events')), 5)

    def test_an_unobserved_exit_is_still_bounded_by_facts_before_the_cursor(self):
        store, collector = self.collector('usage')
        self.append([claude_line('m1', 'claude-a', '2026-10-11T11:30:00.000Z')])
        target = {'record': record('a', T0, state='running'), 'live': False, 'source': self.source,
                  'segments': [('seg-a', T0)]}
        collector.collect([target], now=NOW)
        target['record'] = record('a', T0, state='failed', exit_reason='tmux session vanished')
        collector.collect([target], now=NOW)
        exits = [d for d in store.facts('lifecycle_events') if d['kind'] == 'exit_unobserved']
        self.assertEqual(exits[0]['source_timestamp'], '2026-10-11T11:30:00.000000Z')

    def test_a_large_transcript_parses_only_the_appended_lines(self):
        """Medium: several megabytes, then 100 appended lines; the stored facts,
        spool and ledger equal a fresh collector's full read."""
        filler = {'type': 'user', 'message': {'role': 'user', 'content': 'x' * 2000}}
        self.append([json.dumps(filler) if i % 4 else line for i, line in enumerate(claude_lines(4000))])
        self.assertGreater(self.transcript.stat().st_size, 3_000_000)
        store, collector = self.collector('incremental')
        self.pass_(collector)
        self.append(claude_lines(100, 4000))
        calls = []
        real = tc.ClaudeAdapter.parse_record
        def counted(adapter, data, segment_id=None):
            calls.append(1)
            return real(adapter, data, segment_id)
        with mock.patch.object(tc.ClaudeAdapter, 'parse_record', counted):
            self.pass_(collector)
        self.assertEqual(len(calls), 100)
        fresh_store, fresh = self.collector('fresh')
        fresh_store.root.mkdir()
        shutil.copy(store.root / 'device-id', fresh_store.root / 'device-id')   # the same host
        self.pass_(fresh)
        key = lambda d: (d['event_id'], d['source_ordinal'])
        self.assertEqual(sorted(store.facts('usage_events'), key=key),
                         sorted(fresh_store.facts('usage_events'), key=key))
        ledgers = lambda c: {p.name: p.read_bytes() for p in (c.root / 'ledger').glob('*.json')}
        self.assertEqual(ledgers(collector), ledgers(fresh))

    def test_spool_batches_keep_their_format(self):
        store, collector = self.collector('usage')
        store.unavailable = True
        self.append(claude_lines(2))
        self.pass_(collector)
        batch = json.loads(next((collector.root / 'spool').glob('*.json')).read_text())
        self.assertEqual(sorted(batch), ['owners', 'records'])
        self.assertEqual(sorted({table for table, _ in batch['records']}),
                         ['attribution_events', 'lifecycle_events', 'session_segments', 'usage_events'])


@unittest.skipUnless(shutil.which('dolt'), 'dolt not installed')
class DoltCollectionTests(unittest.TestCase):
    def test_real_store_pass_and_replay(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        transcript = tmp / 'conv.jsonl'
        transcript.write_text(claude_line('m1', 'claude-a', '2026-10-11T10:30:00.000Z') + '\n')
        store = Store(tmp, lambda _: {'state_dir': str(tmp / 'state')})
        collector = tc.Collector(store)
        target = {'record': record('a', T0), 'live': True, 'segments': [('seg-a', T0)],
                  'source': {'runtime': 'claude', 'id': 'conv', 'path': str(transcript)}}
        first = collector.collect([target], now=NOW)
        self.assertEqual((first['error'], first['spooled_batches']), (None, 0))
        second = collector.collect([target], now=NOW + dt.timedelta(minutes=5))
        self.assertEqual(second['imported'], 1)  # only the new heartbeat revision
        rows = store.query('SELECT COUNT(*) AS n, SUM(input_tokens) AS i FROM current_usage_events')
        self.assertEqual((int(rows[0]['n']), int(rows[0]['i'])), (1, 112))
        beats = store.query("SELECT COUNT(*) AS n FROM current_lifecycle_events WHERE event_id='liveness'")
        self.assertEqual(int(beats[0]['n']), 1)

    def test_a_multi_pass_backlog_imports_exactly_once(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        transcript = tmp / 'conv.jsonl'
        transcript.write_text(''.join(claude_line(f'm{i}', 'claude-a', '2026-10-11T10:30:00.000Z') + '\n'
                                      for i in range(120)))
        store = Store(tmp, lambda _: {'state_dir': str(tmp / 'state')})
        collector = tc.Collector(store)
        target = {'record': record('a', T0, state='stopped', ended_at=T1), 'live': False,
                  'segments': [('seg-a', T0)], 'source': {'runtime': 'claude', 'id': 'conv', 'path': str(transcript)}}
        backlog = collector.collect([target], now=NOW, budget_seconds=0)['spooled_batches']
        self.assertEqual(backlog, 3)
        passes = 0
        while collector.pending()['spooled_batches'] and passes < 20:
            collector.collect([target], now=NOW, budget_seconds=4)  # a short pass: about one batch each
            passes += 1
        self.assertEqual(collector.pending()['spooled_batches'], 0)
        rows = lambda: int(store.query('SELECT COUNT(*) AS n FROM usage_events')[0]['n'])
        self.assertEqual(rows(), 120)
        collector.collect([target], now=NOW, budget_seconds=20)  # a re-run adds no rows
        self.assertEqual(rows(), 120)


    def test_a_drain_compacts_at_a_small_threshold_and_reports_the_same(self):
        import token_usage_report as tr
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        transcript = tmp / 'conv.jsonl'
        transcript.write_text(''.join(claude_line(f'm{i}', 'claude-a', '2026-10-11T10:30:00.000Z') + '\n'
                                      for i in range(150)))
        store = Store(tmp, lambda _: {'state_dir': str(tmp / 'state')})
        collector = tc.Collector(store)
        target = {'record': record('a', T0, state='stopped', ended_at=T1), 'live': False,
                  'segments': [('seg-a', T0)], 'source': {'runtime': 'claude', 'id': 'conv', 'path': str(transcript)}}
        self.assertEqual(collector.collect([target], now=NOW, budget_seconds=0)['spooled_batches'], 4)
        real, calls = store.append, []
        def interrupted(records, owners=None):
            calls.append(1)
            if len(calls) == 2:
                raise KeyboardInterrupt
            return real(records, owners)
        store.append = interrupted
        self.assertTrue(collector.drain_all()['interrupted'])
        store.append = real
        span = (NOW - dt.timedelta(days=1), NOW)
        store.compact_bytes = 1
        report = collector.drain_all()
        self.assertEqual((report['spooled_batches'], report['error']), (0, None))
        self.assertTrue(any(c['state'] == 'compacted' for c in report['compactions']))
        self.assertEqual(int(store.query('SELECT COUNT(*) AS n FROM usage_events')[0]['n']), 150)
        meta, facts = tr.load_facts(store, span=span)
        before = tr.report(facts, meta, *span, 'day', {}, NOW)
        self.assertTrue(before['rows'])
        self.assertEqual(store.compact()['state'], 'compacted')
        self.assertEqual(tr.report(tr.load_facts(store, span=span)[1], meta, *span, 'day', {}, NOW), before)


if __name__ == '__main__':
    unittest.main()
